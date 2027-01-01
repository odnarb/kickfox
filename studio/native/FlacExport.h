#pragma once
#include <atomic>
#include <memory>

namespace juce { class String; }

namespace kf {
// Single worker, in order. Only a successful finish enables byte reads.
class FlacExport {
public:
    FlacExport(int totalFrames, const juce::String& title, const juce::String& artist);
    ~FlacExport();
    void append(const float* left, const float* right, int count, const std::atomic<bool>& cancelled);
    int finish(const std::atomic<bool>& cancelled);
    void read(int byteOffset, void* dest, int count);
private:
    struct Impl;
    std::unique_ptr<Impl> impl;
};
}
