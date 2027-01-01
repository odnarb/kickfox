#include "FlacExport.h"
#include "Session.h"
#include <juce_audio_formats/juce_audio_formats.h>
#include <iostream>
#include <limits>
#include <set>

namespace {
using namespace kf;
std::atomic<bool> running{false}, cancelled{true};
template<class F> void rejects(F fn) {
    try { fn(); }
    catch (const std::runtime_error&) { return; }
    throw std::runtime_error("Expected FLAC error.");
}

std::set<juce::String> scratch() {
    std::set<juce::String> files;
    const auto folder = juce::File::getSpecialLocation(juce::File::tempDirectory);
    for (auto& file : folder.findChildFiles(juce::File::findFiles, false, "Kickfox-flac-*.tmp"))
        files.insert(file.getFileName());
    return files;
}

void invalid() {
    float zero = 0, bad = std::numeric_limits<float>::infinity();
    rejects([] { FlacExport f(0, {}, {}); });
    rejects([] { FlacExport f(maxFrames + 1, {}, {}); });
    rejects([] { FlacExport f(1, juce::String::repeatedString("x", 4097), {}); });
    FlacExport f(1, {}, {});
    rejects([&] { f.finish(running); });
    rejects([&] { f.append(nullptr, &zero, 1, running); });
    rejects([&] { f.append(&zero, &zero, 2, running); });
    rejects([&] { f.append(&zero, &bad, 1, running); });
    rejects([&] { f.append(&zero, &zero, 1, cancelled); });
    f.append(&zero, &zero, 1, running);
    rejects([&] { f.finish(cancelled); });
    rejects([&] { f.read(0, &zero, 1); });
}

void roundTrip(int n, const juce::String& title, const juce::String& artist) {
    constexpr float unit = 1.0f / 8388608;
    const float values[] = { -0.5f*unit, -1.5f*unit, 0.5f*unit, 1.5f*unit, -1, 1, 2, -2, 0, 0.75f, -0.25f };
    const int expected[] = { 0, -1, 1, 2, -8388608, 8388607, 8388607, -8388608, 0, 6291456, -2097152 };
    std::vector<float> left(n), right(n);
    for (int i = 0; i < n; ++i) {
        left[i] = values[i % 11];
        right[i] = values[(i + 3) % 11];
    }
    FlacExport f(n, title, artist);
    f.append(left.data(), right.data(), 1, running);
    if (n > 1) f.append(left.data()+1, right.data()+1, n-1, running);
    const int size = f.finish(running);
    std::vector<unsigned char> bytes(size);
    rejects([&] { f.finish(running); });
    rejects([&] { f.append(left.data(), right.data(), 1, running); });
    rejects([&] { f.read(-1, bytes.data(), 1); });
    rejects([&] { f.read(size, bytes.data(), 1); });
    rejects([&] { f.read(0, nullptr, 1); });
    for (int i = 0; i < size; i += 17)
        f.read(i, bytes.data() + i, std::min(17, size - i));
    juce::MemoryInputStream tags(bytes.data(), bytes.size(), false);
    require(tags.setPosition(42) && tags.readByte() == char(0x84), "Comment type.");
    const int end = 46 + (int(bytes[43]) << 16) + (int(bytes[44]) << 8) + bytes[45];
    tags.skipNextBytes(3);
    const int vendor = tags.readInt();
    tags.skipNextBytes(vendor);
    require(tags.readInt() == int(title.isNotEmpty()) + int(artist.isNotEmpty()), "Comment count.");
    auto check = [&](const juce::String& field) {
        const auto length = tags.readInt();
        const auto pos = tags.getPosition();
        require(length == int(field.getNumBytesAsUTF8()) && pos + length <= size
                && std::memcmp(bytes.data()+pos, field.toRawUTF8(), length) == 0, "Comment bytes.");
        tags.skipNextBytes(length);
    };
    if (title.isNotEmpty()) check("TITLE=" + title);
    if (artist.isNotEmpty()) check("ARTIST=" + artist);
    require(tags.getPosition() == end && end < size, "Comment length.");
    juce::FlacAudioFormat format;
    std::unique_ptr<juce::AudioFormatReader> reader(format.createReaderFor(
        new juce::MemoryInputStream(bytes.data(), bytes.size(), false), true));
    require(reader && reader->lengthInSamples == n && reader->numChannels == 2
            && reader->bitsPerSample == 24 && reader->sampleRate == 48000, "Export format.");
    std::vector<int> l(n), r(n);
    int* out[] = { l.data(), r.data() };
    require(reader->read(out, 2, 0, n, false), "Decode.");
    for (int i = 0; i < n; ++i)
        require(l[i] == expected[i % 11] * 256 && r[i] == expected[(i + 3) % 11] * 256, "PCM mismatch.");
    require(reader->read(out, 2, 0, 1, false) && reader->read(out, 2, n-1, 1, false)
            && r[0] == expected[(n + 2) % 11] * 256, "Tail seek.");
}
}

int main() {
    try {
        const auto initial = scratch();
        invalid();
        kf::require(initial == scratch(), "Cancelled scratch cleanup.");
        roundTrip(1, {}, {});
        roundTrip(4096, "Solo", {});
        roundTrip(16391, juce::String::fromUTF8("Caf\xc3\xa9 = \xf0\x9f\x8e\xa7"),
                  juce::String::fromUTF8("\xe6\x9d\xb1\xe4\xba\xac"));
        roundTrip(480013, {}, "Artist");
        kf::require(initial == scratch(), "Verified scratch cleanup.");
        std::cout << "FLAC tests passed.\n";
        return 0;
    } catch (const std::exception& e) { std::cerr << e.what() << '\n'; return 1; }
}
