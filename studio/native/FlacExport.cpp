#include "FlacExport.h"
#include "Session.h"
#include <juce_audio_formats/juce_audio_formats.h>
#include <windows.h>
#include <algorithm>
#include <climits>
#include <cmath>
#include <cstdint>

namespace kf {
namespace {
constexpr int block = 4096;

struct Scratch {
    HANDLE file;
    int size = 0, position = 0;
    bool failed = false;

    Scratch() {
        auto path = juce::File::getSpecialLocation(juce::File::tempDirectory)
            .getChildFile("Kickfox-flac-" + juce::Uuid().toString() + ".tmp");
        file = CreateFileW(path.getFullPathName().toWideCharPointer(), GENERIC_READ | GENERIC_WRITE,
                           0, nullptr, CREATE_NEW, FILE_FLAG_DELETE_ON_CLOSE, nullptr);
        require(file != INVALID_HANDLE_VALUE, "Cannot create temporary FLAC file.");
    }
    ~Scratch() { CloseHandle(file); }
    Scratch(const Scratch&) = delete;
    Scratch& operator=(const Scratch&) = delete;
    bool seek(juce::int64 offset) {
        LARGE_INTEGER target;
        target.QuadPart = offset;
        if (failed || offset < 0 || offset > INT_MAX || !SetFilePointerEx(file, target, nullptr, FILE_BEGIN)) {
            failed = true;
            return false;
        }
        position = static_cast<int>(offset);
        return true;
    }
    bool write(const void* data, size_t bytes) {
        DWORD done = 0;
        if (failed || bytes > size_t(INT_MAX - position)
            || !WriteFile(file, data, static_cast<DWORD>(bytes), &done, nullptr) || done != bytes) {
            failed = true;
            return false;
        }
        position += static_cast<int>(done);
        size = std::max(position, size);
        return true;
    }
    int read(void* dest, int count) {
        DWORD got = 0;
        if (failed || count < 0 || !ReadFile(file, dest, count, &got, nullptr) || got != DWORD(count)) {
            failed = true;
            return 0;
        }
        position += count;
        return count;
    }
};

// The codec takes ownership of each stream. Both borrow the same exclusive handle.
struct Output final : juce::OutputStream {
    Scratch& disk;
    explicit Output(Scratch& d) : disk(d) {}
    juce::int64 getPosition() override { return disk.position; }
    bool setPosition(juce::int64 p) override { return disk.seek(p); }
    bool write(const void* data, size_t n) override { return disk.write(data, n); }
    void flush() override {} // Unbuffered adapter, all writes already visible to ReadFile.
};

struct Input final : juce::InputStream {
    Scratch& disk;
    explicit Input(Scratch& d) : disk(d) {}
    juce::int64 getPosition() override { return disk.position; }
    bool setPosition(juce::int64 p) override { return disk.seek(p); }
    juce::int64 getTotalLength() override { return disk.size; }
    bool isExhausted() override { return disk.failed || disk.position >= disk.size; }
    int read(void* data, int n) override { return disk.read(data, std::min(n, disk.size - disk.position)); }
};

int pcm(float sample) {
    require(std::isfinite(sample), "Invalid FLAC sample.");
    // WAV uses Math.round, including ties towards positive infinity.
    const double rounded = std::floor(double(sample) * 8388608.0 + 0.5);
    return int(std::clamp(rounded, -8388608.0, 8388607.0)) * 256; // JUCE left-aligns integer PCM.
}

struct Checksum {
    // Separate rolling checksums keep the result independent of packet boundaries.
    uint64_t channel[2] = { 14695981039346656037ULL, 14695981039346656037ULL };
    void add(int* const* data, int frames) {
        for (int c = 0; c < 2; ++c)
            for (int i = 0; i < frames; ++i)
                channel[c] = (channel[c] ^ (uint32_t(data[c][i]) >> 8)) * 1099511628211ULL;
    }
};
}

struct FlacExport::Impl {
    Scratch disk;
    juce::FlacAudioFormat format;
    std::unique_ptr<juce::AudioFormatWriter> writer;
    juce::MemoryOutputStream comments;
    int fields = 0, total, written = 0;
    int samples[2][block];
    Checksum source;
    bool verified = false;

    Impl(int frames, const juce::String& title, const juce::String& artist) : total(frames) {
        require(total > 0 && total <= maxFrames, "Invalid FLAC length.");
        auto tag = [&](const char* key, const juce::String& value) {
            if (value.isEmpty()) return;
            require(value.getNumBytesAsUTF8() <= 4096, "FLAC tag too long.");
            const auto field = juce::String(key) + value;
            const auto bytes = field.getNumBytesAsUTF8();
            require(comments.writeInt(int(bytes)) && comments.write(field.toRawUTF8(), bytes),
                    "Cannot prepare FLAC tags.");
            ++fields;
        };
        tag("TITLE=", title);
        tag("ARTIST=", artist);
        // Leave space before the stream so inserting tags never moves audio frames.
        require(disk.seek(comments.getDataSize()), "Cannot reserve FLAC tags.");
        std::unique_ptr<juce::OutputStream> out = std::make_unique<Output>(disk);
        writer = format.createWriterFor(out, juce::AudioFormatWriterOptions().withSampleRate(rate)
            .withNumChannels(2).withBitsPerSample(24).withQualityOptionIndex(5));
        require(writer && !disk.failed, "Cannot start FLAC encoding.");
    }

    void finalizeHeader() {
        // Pinned JUCE writes STREAMINFO then a final empty VORBIS_COMMENT.
        // Check that exact layout and retain libFLAC's vendor string.
        constexpr int prefix = 4 + 4 + 34;
        const int extra = int(comments.getDataSize());
        unsigned char header[prefix + 8];
        require(disk.seek(extra) && disk.read(header, sizeof(header))
                && std::memcmp(header, "fLaC", 4) == 0 && juce::ByteOrder::bigEndianInt(header + 4) == 34
                && (header[21] & 15) == 0 && juce::ByteOrder::bigEndianInt(header + 22) == unsigned(total),
                "Incomplete FLAC stream.");
        const auto vendor = juce::ByteOrder::littleEndianInt(header + prefix + 4);
        require(vendor <= 4096 && juce::ByteOrder::bigEndianInt(header + prefix) == 0x84000008u + vendor,
                "Unexpected FLAC metadata layout.");
        juce::MemoryOutputStream tags;
        unsigned char tail[4096 + 4];
        require(disk.read(tail, int(vendor + 4)) && juce::ByteOrder::littleEndianInt(tail + vendor) == 0
                && disk.position < disk.size, "Missing FLAC audio or invalid tags.");
        if (!fields) return;
        require(tags.write(header, prefix) && tags.writeIntBigEndian(int(0x84000008u + vendor + extra))
                && tags.writeInt(int(vendor)) && tags.write(tail, vendor) && tags.writeInt(fields)
                && tags.write(comments.getData(), extra) && int(tags.getDataSize()) == disk.position
                && disk.seek(0) && disk.write(tags.getData(), tags.getDataSize()), "Cannot write FLAC tags.");
    }
};

FlacExport::FlacExport(int frames, const juce::String& title, const juce::String& artist)
    : impl(std::make_unique<Impl>(frames, title, artist)) {}
FlacExport::~FlacExport() = default;

void FlacExport::append(const float* left, const float* right, int count, const std::atomic<bool>& cancelled) {
    auto& f = *impl;
    require(f.writer && left && right && count > 0 && count <= f.total - f.written, "Invalid FLAC block.");
    int* data[] = { f.samples[0], f.samples[1], nullptr };
    const int* channels[] = { data[0], data[1], nullptr };
    for (int start = 0; start < count; start += block) {
        require(!cancelled.load(), "Render cancelled.");
        const int n = std::min(block, count - start);
        for (int i = 0; i < n; ++i) {
            data[0][i] = pcm(left[start + i]);
            data[1][i] = pcm(right[start + i]);
        }
        require(f.writer->write(channels, n) && !f.disk.failed, "Cannot encode FLAC. Check free disk space.");
        f.source.add(data, n);
        f.written += n;
    }
}

int FlacExport::finish(const std::atomic<bool>& cancelled) {
    auto& f = *impl;
    require(f.writer && f.written == f.total, "Invalid or incomplete FLAC export.");
    require(!cancelled.load(), "Render cancelled.");
    f.writer.reset(); // Flush final partial frame and patch STREAMINFO.
    require(!f.disk.failed, "Cannot finish FLAC. Check free disk space.");
    f.finalizeHeader();
    require(f.disk.seek(0), "Cannot rewind FLAC.");
    std::unique_ptr<juce::AudioFormatReader> reader(f.format.createReaderFor(new Input(f.disk), true));
    require(reader && reader->numChannels == 2 && reader->sampleRate == rate
            && reader->bitsPerSample == 24 && reader->lengthInSamples == f.total, "FLAC format check failed.");
    Checksum decoded;
    int* data[] = { f.samples[0], f.samples[1] };
    for (int pos = 0; pos < f.total; pos += block) {
        require(!cancelled.load(), "Render cancelled.");
        const int n = std::min(block, f.total - pos);
        require(reader->read(data, 2, pos, n, false) && !f.disk.failed, "Cannot decode FLAC.");
        decoded.add(data, n);
    }
    require(decoded.channel[0] == f.source.channel[0] && decoded.channel[1] == f.source.channel[1],
            "FLAC samples failed verification.");
    require(!cancelled.load(), "Render cancelled.");
    f.verified = true;
    return f.disk.size;
}

void FlacExport::read(int byteOffset, void* dest, int count) {
    auto& f = *impl;
    require(f.verified && dest && count > 0 && count <= 1024 * 1024
            && byteOffset >= 0 && byteOffset <= f.disk.size - count, "Invalid FLAC read.");
    require(f.disk.seek(byteOffset) && f.disk.read(dest, count) == count, "Cannot read temporary FLAC.");
}
}
