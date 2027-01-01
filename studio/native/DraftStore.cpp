#include "DraftStore.h"
#include "SafeStorage.h"
#include <cstdint>
#include <cstring>

namespace kf {
namespace {
using juce::File;
using juce::String;
using namespace storage;
constexpr auto invalid = "Invalid or incomplete draft audio.";
constexpr auto failed = "Cannot save draft audio. Check free disk space and permissions.";

bool validKey(const String& key) {
    return key.length() == 32 && key.containsOnly("0123456789abcdef");
}

void validate(const String& key, int size, int offset, const void* data, int bytes) {
    require(validKey(key) && size > 0 && size <= DraftStore::limit && data &&
            offset >= 0 && offset < size && offset % DraftStore::packet == 0 &&
            bytes == std::min(DraftStore::packet, size - offset), invalid);
}

// KFD1: little-endian Windows header, then packets each followed by a
// 64-bit checksum. Bind the header to its filename and each packet to its
// position so accidental substitution is detected during recovery.
struct Header {
    char magic[4], id[32];
    int size;
};
static_assert(sizeof(Header) == 40);

uint64_t checksum(const void* data, int bytes, int offset) {
    // Word-at-a-time FNV-style checksum for accidental damage.
    auto src = static_cast<const unsigned char*>(data);
    uint64_t sum = 14695981039346656037ULL ^ uint64_t(offset);
    while (bytes >= 8) {
        uint64_t word;
        std::memcpy(&word, src, 8);
        sum = (sum ^ word) * 1099511628211ULL;
        bytes -= 8;
        src += 8;
    }
    while (bytes-- > 0) sum = (sum ^ *src++) * 1099511628211ULL;
    return sum;
}

void put(const Handle& file, const void* data, DWORD bytes) {
    DWORD done = 0;
    require(WriteFile(file.get(), data, bytes, &done, nullptr) && done == bytes, failed);
}

void get(const Handle& file, void* data, DWORD bytes) {
    DWORD done = 0;
    require(ReadFile(file.get(), data, bytes, &done, nullptr) && done == bytes, invalid);
}

int inspect(const Handle& file, const String& key, bool complete) {
    Header header {};
    get(file, &header, sizeof header);
    require(!std::memcmp(header.magic, "KFD1", 4) && !std::memcmp(header.id, key.toRawUTF8(), 32) &&
            header.size > 0 && header.size <= DraftStore::limit, invalid);
    if (complete) {
        const int packets = 1 + (header.size - 1) / DraftStore::packet;
        require(sizeOf(file) == 40 + header.size + packets * 8, invalid);
    }
    return header.size;
}

template<class Visit>
void visitFiles(const File& root, Visit visit) {
    require(root != File{}, invalid);
    if (!root.exists()) return;
    const auto directory = openFile(root, false, true);
    for (const auto& path : root.findChildFiles(File::findFiles, false, "*.kfd")) {
        const auto key = path.getFileNameWithoutExtension();
        if (!validKey(key) || path.getFileName() != key + ".kfd") continue;
        try { visit(key, openFile(path, false)); }
        catch (const std::runtime_error&) { /* Locked, damaged or unrelated file. */ }
    }
}
}

struct DraftStore::Writer {
    String key;
    int size, next = 0;
    Handle directory, file;
    Writer(const File& root, const String& id, int length)
        : key(id), size(length), directory(openFile(root, false, true)),
          file(openFile(root.getChildFile(key + ".kfd"), true)) {}
};

DraftStore::DraftStore() = default;
DraftStore::~DraftStore() = default;
void DraftStore::reset() { active.reset(); }
void DraftStore::setRoot(const File& path) { reset(); root = path; }

void DraftStore::write(const String& key, int size, int offset, const void* data, int bytes) {
    validate(key, size, offset, data, bytes);
    if (!offset) {
        require(!active && root != File{} && root.createDirectory().wasOk(), failed);
        active = std::make_unique<Writer>(root, key, size);
    }
    require(active && active->key == key && active->size == size && active->next == offset, invalid);
    try {
        if (!offset) {
            Header header {{'K','F','D','1'}, {}, size};
            std::memcpy(header.id, key.toRawUTF8(), 32);
            put(active->file, &header, sizeof header);
        }
        const auto sum = checksum(data, bytes, offset);
        put(active->file, data, DWORD(bytes));
        put(active->file, &sum, sizeof sum);
        active->next += bytes;
        if (active->next == size) {
            require(FlushFileBuffers(active->file.get()) != 0, failed);
            reset();
        }
    } catch (...) {
        removeFile(active->file);
        reset();
        throw;
    }
}

void DraftStore::read(const String& key, int size, int offset, void* data, int bytes) {
    validate(key, size, offset, data, bytes);
    require(root != File{}, invalid);
    const auto directory = openFile(root, false, true);
    const auto file = openFile(root.getChildFile(key + ".kfd"), false);
    require(inspect(file, key, true) == size, invalid);
    LARGE_INTEGER at {};
    at.QuadPart = sizeof(Header) + offset + (offset / packet) * sizeof(uint64_t);
    require(SetFilePointerEx(file.get(), at, nullptr, FILE_BEGIN), invalid);
    get(file, data, DWORD(bytes));
    uint64_t sum;
    get(file, &sum, sizeof sum);
    require(sum == checksum(data, bytes, offset), "Damaged draft audio.");
}

juce::var DraftStore::list() const {
    juce::Array<juce::var> result;
    visitFiles(root, [&](const String& key, const Handle& file) {
        const auto size = inspect(file, key, true);
        juce::DynamicObject::Ptr item = new juce::DynamicObject();
        item->setProperty("key", key);
        item->setProperty("size", size);
        result.add(juce::var(item.get()));
    });
    return juce::var(result);
}

void DraftStore::retain(const std::set<String>& keep) {
    for (const auto& key : keep) require(validKey(key), invalid);
    visitFiles(root, [&](const String& key, const Handle& file) {
        if (keep.count(key)) return;
        inspect(file, key, false); // Include interrupted uploads with a valid header.
        removeFile(file);
    });
}
}
