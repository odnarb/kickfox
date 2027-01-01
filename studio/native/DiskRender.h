#pragma once
#include "Session.h"

namespace kf {
// One export at a time. Only append() and read() do sample I/O, both on a
// worker. Jobs have no externally supplied file names or persistent handles.
class DiskRender {
public:
    static constexpr int packet = 10 * rate;
    DiskRender();
    ~DiskRender();
    void append(const juce::String& key, int total, int channels, int count, const float* data);
    void begin(const juce::var& request);
    int remaining() const { return session.end - position; }
    void read(float* left, float* right, int count, const std::atomic<bool>& cancelled);

private:
    struct Source;
    struct Page {
        Source* source;
        std::shared_ptr<juce::AudioBuffer<float>> samples;
    };
    std::map<juce::String, std::unique_ptr<Source>> sources;
    std::vector<Page> pages;
    Session session;
    std::unique_ptr<Mixer> mixer;
    size_t reserved = 0;
    int position = 0;
};
}
