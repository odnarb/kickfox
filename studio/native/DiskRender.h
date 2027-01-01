#pragma once
#include "Session.h"
#include <mutex>

namespace kf {
// A validated, immutable source after the final append. Multiple jobs can
// hold it while the editor replaces the current project.
class DiskSource {
public:
    static constexpr int block = 4096, packet = 10 * rate;
    const int length, channels;
    DiskSource(int frames, int planes);
    ~DiskSource();
    size_t size() const { return sizeof(float) * length * channels; }
    bool complete() const { return written == length; }
    void append(const float* data, int count);
    void fill(juce::AudioBuffer<float>&, const Track&, int position, int count);
private:
    friend struct DiskSourceTest;
    void seek(int channel, int frame);
    std::mutex io;
    void* file = nullptr;
    int written = 0;
};
using DiskSources = std::map<juce::String, std::shared_ptr<DiskSource>>;

class DiskRender : private MixPages {
public:
    static constexpr int packet = DiskSource::packet;
    explicit DiskRender(const DiskSources& bank) : sources(bank) {}
    void begin(const juce::var& request);
    int remaining() const { return session.end - position; }
    void read(float* left, float* right, int count, const std::atomic<bool>& cancelled);
    void window(RenderRange, float* output, const std::atomic<bool>& cancelled);

private:
    int prepare(int frame, int count, bool) override;
    struct Page {
        DiskSource* source;
        std::shared_ptr<juce::AudioBuffer<float>> samples;
    };
    DiskSources sources;
    std::vector<Page> pages;
    Session session;
    std::unique_ptr<Mixer> mixer;
    int position = 0;
};
}
