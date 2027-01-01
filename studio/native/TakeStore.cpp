#include "TakeStore.h"
#include "Session.h"
#include <windows.h>
#include <cmath>
#include <sstream>

namespace kf {
namespace {
using juce::File;
using juce::String;
using juce::var;
constexpr auto invalid = "Invalid recording recovery data.";
constexpr auto hex = "0123456789abcdef";
constexpr int minimum = rate / 100;

bool validId(const String& id) { return id.length() == 32 && id.containsOnly(hex); }

struct Close { void operator()(HANDLE handle) const { CloseHandle(handle); } };
using Handle = std::unique_ptr<void, Close>;

// Pin the dedicated directory against renames. All children are flat, opened
// exclusively without following links, then inspected via the same handle.
Handle openFile(const File& path, bool create, bool directory = false) {
    auto h = CreateFileW(path.getFullPathName().toWideCharPointer(),
        directory ? FILE_READ_ATTRIBUTES : GENERIC_READ | DELETE | (create ? GENERIC_WRITE : 0),
        directory ? FILE_SHARE_READ | FILE_SHARE_WRITE : 0, nullptr, create ? CREATE_NEW : OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT | (directory ? FILE_FLAG_BACKUP_SEMANTICS : 0), nullptr);
    require(h != INVALID_HANDLE_VALUE, "Cannot access the recording. Check disk space, permissions and other Studio windows.");
    Handle file(h);
    BY_HANDLE_FILE_INFORMATION info {};
    require(GetFileInformationByHandle(h, &info) && !(info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) &&
            bool(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) == directory &&
            (directory || info.nNumberOfLinks == 1), invalid);
    return file;
}

auto sizeOf(const Handle& file) {
    LARGE_INTEGER length {};
    require(GetFileSizeEx(file.get(), &length) && length.QuadPart >= 0, invalid);
    return length.QuadPart;
}

bool removeFile(const Handle& file) {
    FILE_DISPOSITION_INFO remove {TRUE};
    return SetFileInformationByHandle(file.get(), FileDispositionInfo, &remove, sizeof remove) != 0;
}

bool readSamples(HANDLE file, int offset, float* target, int count) {
    LARGE_INTEGER at {};
    at.QuadPart = offset * sizeof(float);
    DWORD bytes = count * sizeof(float), done = 0;
    return SetFilePointerEx(file, at, nullptr, FILE_BEGIN) &&
           ReadFile(file, target, bytes, &done, nullptr) && done == bytes &&
           std::all_of(target, target + count, [](float x) { return std::isfinite(x) && x >= -1 && x <= 1; });
}
}

struct TakeStore::Take {
    String id, draft;
    int start = 0, capacity = 0, frames = 0;
    juce::int64 created = 0;
    std::vector<int> armed;
    size_t next = 0;
    Handle directory, manifest;
    std::vector<Handle> files;

    Take(const File& root, const String& key, bool create) : id(key) {
        require(validId(id) && root != File{}, invalid);
        directory = openFile(root, false, true);
        manifest = openFile(root.getChildFile(id + ".kft"), create);
    }

    void validate() const {
        require(draft.length() == 36 && draft[8] == '-' && draft[13] == '-' && draft[18] == '-' &&
                draft[23] == '-' && validId(draft.removeCharacters("-")) &&
                created > 0 && created <= 9999999999999LL &&
                !armed.empty() && armed.size() <= Capture::maxInputs &&
                start >= 0 && capacity >= minimum && capacity <= maxFrames - start &&
                capacity <= Capture::maxSamples / int(armed.size()), invalid);
        int previous = 0;
        for (int ch : armed) {
            require(ch > previous && ch <= 64, invalid);
            previous = ch;
        }
    }

    // Fixed, bounded ASCII format. KFT1 is 48 kHz, mono float32 per input.
    std::string encode() const {
        String line = "KFT1 " + id + " " + draft + " " + String(created) + " " + String(start) + " " + String(capacity);
        for (int ch : armed) line += " " + String(ch);
        return (line + "\n").toStdString();
    }

    void openInputs(const File& root, bool create) {
        files.reserve(armed.size());
        for (int i = 0; i < int(armed.size()); ++i)
            files.push_back(openFile(root.getChildFile(id + "-" + String(i) + ".f32"), create));
    }

    void load(const File& root) {
        const auto length = sizeOf(manifest);
        require(length > 0 && length <= 256, invalid);
        std::string line(size_t(length), '\0');
        DWORD done = 0;
        require(ReadFile(manifest.get(), line.data(), DWORD(length), &done, nullptr) && done == length &&
                line.find_first_not_of("0123456789abcdefKFT -\n") == std::string::npos, invalid);
        std::istringstream input(line);
        input.imbue(std::locale::classic());
        std::string version, key, source;
        require(bool(input >> version >> key >> source >> created >> start >> capacity), invalid);
        draft = source;
        for (int ch; input >> ch;) armed.push_back(ch);
        validate();
        require(encode() == line, invalid); // Also binds the ID to the file name.
        openInputs(root, false);
        frames = capacity;
        for (const auto& file : files) {
            const auto bytes = sizeOf(file);
            require(bytes <= capacity * int(sizeof(float)), invalid);
            frames = std::min(frames, int(bytes / sizeof(float)));
        }
    }

    var metadata() const {
        juce::DynamicObject::Ptr out = new juce::DynamicObject();
        juce::Array<var> channels;
        for (int ch : armed) channels.add(ch);
        out->setProperty("id", id);
        out->setProperty("draftId", draft);
        out->setProperty("startFrame", start);
        out->setProperty("armed", channels);
        out->setProperty("frames", frames);
        out->setProperty("createdMs", created);
        return var(out.get());
    }

    bool discard() const {
        for (const auto& file : files)
            if (!removeFile(file)) return false;
        return removeFile(manifest);
    }

    struct Writer final : Capture::Channel {
        std::shared_ptr<Take> owner;
        HANDLE file;
        int written = 0;
        Writer(std::shared_ptr<Take> take, HANDLE h) : owner(std::move(take)), file(h) {}

        bool append(const float* data, int count) noexcept override {
            if (!data || count <= 0 || count > owner->capacity - written) return false;
            DWORD bytes = count * sizeof(float), done = 0;
            if (!WriteFile(file, data, bytes, &done, nullptr) || done != bytes) return false;
            written += count;
            return true;
        }
        bool read(int offset, float* target, int count) override {
            return offset >= 0 && target && count > 0 && offset <= written - count &&
                   readSamples(file, offset, target, count);
        }
    };
};

void TakeStore::setRoot(const File& path) {
    require(!active, "Finish the current recording first.");
    root = path;
}

String TakeStore::begin(const String& draftId, int startFrame, const std::vector<int>& armed, int capacity) {
    require(!active && root != File{} && root.createDirectory().wasOk(), "Cannot create the recording folder.");
    auto take = std::make_shared<Take>(root, juce::Uuid().toString(), true);
    try {
        take->draft = draftId;
        take->start = startFrame;
        take->armed = armed;
        take->capacity = capacity;
        take->created = juce::Time::currentTimeMillis();
        take->validate();
        take->openInputs(root, true);
        const auto line = take->encode();
        DWORD done = 0;
        require(WriteFile(take->manifest.get(), line.data(), DWORD(line.size()), &done, nullptr) &&
                done == line.size() && FlushFileBuffers(take->manifest.get()), "Could not save recording details.");
    } catch (...) { take->discard(); throw; }
    active = take;
    return take->id;
}

std::unique_ptr<Capture::Channel> TakeStore::openChannel() {
    require(active && !active->frames && active->next < active->files.size(), invalid);
    return std::make_unique<Take::Writer>(active, active->files[active->next++].get());
}

juce::Array<var> TakeStore::list() const {
    juce::Array<var> result;
    if (root == File{} || !root.exists()) return result;
    const auto directory = openFile(root, false, true);
    for (const File& path : root.findChildFiles(File::findFiles, false, "*.kft")) {
        auto id = path.getFileNameWithoutExtension();
        if (!validId(id) || path.getFileName() != id + ".kft" || id == activeId()) continue;
        try {
            Take take(root, id, false);
            take.load(root);
            if (take.frames < minimum) {
                // A torn or truncated channel must never cause another
                // channel's audio to be deleted just by opening Studio.
                if (std::all_of(take.files.begin(), take.files.end(),
                                [](const auto& file) { return sizeOf(file) == 0; }))
                    take.discard();
                continue;
            }
            int index = 0;
            while (index < result.size() && juce::int64(result.getReference(index)["createdMs"]) >= take.created) ++index;
            if (index < 100) result.insert(index, take.metadata());
            if (result.size() > 100) result.removeLast();
        } catch (const std::runtime_error&) { /* In use, incomplete or damaged. */ }
    }
    return result;
}

var TakeStore::claim(const String& id) {
    require(!active, "Finish the current recording first.");
    auto take = std::make_shared<Take>(root, id, false);
    take->load(root);
    require(take->frames >= minimum, "The recording has too little audio to recover.");
    active = take;
    return take->metadata();
}

void TakeStore::read(int channel, int offset, float* target, int count) {
    require(active && channel >= 0 && channel < int(active->files.size()) && target && offset >= 0 &&
            count > 0 && count <= Capture::packet && offset <= active->frames - count, invalid);
    require(readSamples(active->files[channel].get(), offset, target, count), "The recovered recording contains invalid audio.");
}

String TakeStore::activeId() const { return active ? active->id : String{}; }

void TakeStore::erase() {
    require(active && active.use_count() == 1, "Close the recording before discarding it.");
    auto take = std::move(active);
    require(take->discard(), "Could not remove the recording files.");
}
}
