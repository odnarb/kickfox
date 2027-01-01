#include "DiskRender.h"
#include <windows.h>
#include <cmath>

namespace kf {
namespace {
constexpr int block = 4096;
}

struct DiskRender::Source {
    int length, channels, written = 0;
    HANDLE file;

    Source(int frames, int planes) : length(frames), channels(planes) {
        const auto path = juce::File::getSpecialLocation(juce::File::tempDirectory)
            .getChildFile("Kickfox-render-" + juce::Uuid().toString() + ".tmp");
        file = CreateFileW(path.getFullPathName().toWideCharPointer(), GENERIC_READ | GENERIC_WRITE,
                           0, nullptr, CREATE_NEW, FILE_FLAG_DELETE_ON_CLOSE, nullptr);
        require(file != INVALID_HANDLE_VALUE, "Cannot create temporary audio. Check access to the temporary folder.");
    }
    ~Source() { CloseHandle(file); }

    void seek(int channel, int frame) {
        LARGE_INTEGER offset;
        offset.QuadPart = (channel * length + frame) * sizeof(float);
        require(SetFilePointerEx(file, offset, nullptr, FILE_BEGIN), "Cannot seek temporary audio.");
    }

    void fill(juce::AudioBuffer<float>& page, const Track& clip, int position, int count) {
        // The mixer only dereferences samples within the overlap. Silence
        // outside it still runs through the same compressor, EQ and reverb.
        const int first = std::max(position, clip.start);
        const int last = std::min(position + count, clip.start + clip.length);
        if (last <= first) return;
        const DWORD bytes = (last - first) * sizeof(float);
        for (int ch = 0; ch < channels; ++ch) {
            seek(ch, clip.offset + first - clip.start);
            DWORD got = 0;
            require(ReadFile(file, page.getWritePointer(ch, first - position), bytes, &got, nullptr)
                    && got == bytes, "Could not read temporary audio. Export stopped.");
        }
    }
};

DiskRender::DiskRender() = default;
DiskRender::~DiskRender() = default;

void DiskRender::append(const juce::String& key, int total, int channels, int count, const float* data) {
    require(!mixer && data && count > 0 && count <= packet && count <= total && total <= maxFrames
            && (channels == 1 || channels == 2), "Invalid export source block.");
    if (!sources.count(key)) {
        const size_t bytes = sizeof(float) * channels * total;
        require(sources.size() < 64 && reserved + bytes <= (size_t(1) << 30),
                "Export needs more than 1 GiB of temporary audio. Use fewer or shorter sources.");
        sources.emplace(key, std::make_unique<Source>(total, channels));
        reserved += bytes;
    }
    auto& s = *sources.at(key);
    require(s.length == total && s.channels == channels && count <= total - s.written,
            "Mismatched export source block.");
    // Snapshot writable WebView memory before validating and persisting it.
    const std::vector<float> samples(data, data + count * channels);
    for (float sample : samples)
        require(std::isfinite(sample) && std::abs(sample) <= 32.f, "Invalid source audio level.");
    const DWORD bytes = count * sizeof(float);
    for (int ch = 0; ch < channels; ++ch) {
        s.seek(ch, s.written);
        DWORD done = 0;
        require(WriteFile(s.file, samples.data() + count * ch, bytes, &done, nullptr) && done == bytes,
                "Cannot write temporary audio. Free disk space and retry.");
    }
    s.written += count;
}

void DiskRender::begin(const juce::var& request) {
    require(!mixer, "An export is already in progress.");
    pages.clear();
    session = resolveSession(request, [&](const juce::String& key, Track& t) {
        const auto it = sources.find(key);
        require(it != sources.end() && it->second->written == it->second->length,
                "Incomplete audio for export.");
        auto& src = *it->second;
        // Multiple clips can reference different ranges of the same file.
        pages.push_back({&src, std::make_shared<juce::AudioBuffer<float>>(src.channels, block)});
        t.audio = pages.back().samples;
        return src.length;
    }, true);
    mixer = std::make_unique<Mixer>(session.mix);
}

void DiskRender::read(float* left, float* right, int count, const std::atomic<bool>& cancelled) {
    require(mixer && left && right && count > 0 && count <= packet && count <= remaining(),
            "Invalid disk render range.");
    for (int n = 0; n < count; n += block) {
        require(!cancelled.load(), "Render cancelled.");
        const int size = std::min(block, count - n);
        for (size_t i = 0; i < pages.size(); ++i) {
            auto& page = pages[i];
            page.source->fill(*page.samples, session.mix.tracks[i], position, size);
        }
        mixer->process(left + n, right + n, size, position, nullptr, true);
        position += size;
    }
}
}
