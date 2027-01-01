#include "DiskRender.h"
#include <windows.h>
#include <cmath>

namespace kf {
namespace {
constexpr int block = DiskSource::block;
}

DiskSource::DiskSource(int frames, int planes) : length(frames), channels(planes) {
    require(frames > 0 && frames <= maxFrames && (planes == 1 || planes == 2), "Invalid source dimensions.");
    const auto path = juce::File::getSpecialLocation(juce::File::tempDirectory)
        .getChildFile("Kickfox-render-" + juce::Uuid().toString() + ".tmp");
    file = CreateFileW(path.getFullPathName().toWideCharPointer(), GENERIC_READ | GENERIC_WRITE,
                       0, nullptr, CREATE_NEW, FILE_FLAG_DELETE_ON_CLOSE, nullptr);
    require(file != INVALID_HANDLE_VALUE, "Cannot create temporary audio. Check access to the temporary folder.");
}
DiskSource::~DiskSource() { CloseHandle(file); }

void DiskSource::seek(int channel, int frame) {
    LARGE_INTEGER offset;
    offset.QuadPart = (channel * length + frame) * sizeof(float);
    require(SetFilePointerEx(file, offset, nullptr, FILE_BEGIN), "Cannot seek temporary audio.");
}

void DiskSource::fill(juce::AudioBuffer<float>& page, const Track& clip, int position, int count) {
    // The mixer only dereferences samples within the overlap. Silence
    // outside it still runs through the same compressor, EQ and reverb.
    const int first = std::max(position, clip.start);
    const int last = std::min(position + count, clip.start + clip.length);
    if (last <= first) return;
    const std::lock_guard<std::mutex> lock(io); // Worker threads only, never the callback.
    const DWORD bytes = (last - first) * sizeof(float);
    for (int ch = 0; ch < channels; ++ch) {
        seek(ch, clip.offset + first - clip.start);
        DWORD got = 0;
        require(ReadFile(file, page.getWritePointer(ch, first - position), bytes, &got, nullptr)
                && got == bytes, "Could not read temporary audio. Check disk access.");
    }
}

void DiskSource::append(const float* data, int count) {
    require(data && count > 0 && count <= packet && count <= length - written,
            "Incorrect disk audio block size.");
    // Snapshot writable WebView memory before validating and persisting it.
    const std::vector<float> samples(data, data + count * channels);
    for (float sample : samples)
        require(std::isfinite(sample) && std::abs(sample) <= 32.f, "Invalid source audio level.");
    const DWORD bytes = count * sizeof(float);
    for (int ch = 0; ch < channels; ++ch) {
        seek(ch, written);
        DWORD done = 0;
        require(WriteFile(file, samples.data() + count * ch, bytes, &done, nullptr) && done == bytes,
                "Cannot write temporary audio. Free disk space and retry.");
    }
    written += count;
}

void DiskRender::begin(const juce::var& request) {
    require(!mixer, "An export is already in progress.");
    pages.clear();
    session = resolveSession(request, [&](const juce::String& key, Track& t) {
        const auto it = sources.find(key);
        require(it != sources.end() && it->second->complete(),
                "Incomplete audio for export.");
        auto& src = *it->second;
        // Multiple clips can reference different ranges of the same file.
        pages.push_back({&src, std::make_shared<juce::AudioBuffer<float>>(src.channels, block)});
        t.audio = pages.back().samples;
        return src.length;
    }, true);
    mixer = std::make_unique<Mixer>(session.mix);
}

int DiskRender::prepare(int frame, int count, bool) {
    for (size_t i = 0; i < pages.size(); ++i) {
        auto& page = pages[i];
        page.source->fill(*page.samples, session.mix.tracks[i], frame, count);
    }
    return count;
}

void DiskRender::read(float* left, float* right, int count, const std::atomic<bool>& cancelled) {
    require(mixer && left && right && count > 0 && count <= packet && count <= remaining(),
            "Invalid disk render range.");
    for (int n = 0; n < count; n += block) {
        require(!cancelled.load(), "Render cancelled.");
        const int size = std::min(block, count - n);
        mixer->process(left + n, right + n, size, position, session.end, nullptr, this);
        position += size;
    }
}

void DiskRender::window(RenderRange range, float* output, const std::atomic<bool>& cancelled) {
    // Prime EQ, compression and room state up to the selected interval.
    float scratchL[block], scratchR[block];
    while (position < range.firstFrame)
        read(scratchL, scratchR, std::min(block, range.firstFrame-position), cancelled);
    for (int n = 0; n < range.frameCount; n += packet)
        read(output + n, output + range.frameCount + n, std::min(packet, range.frameCount-n), cancelled);
}
}
