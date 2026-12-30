#pragma once
#include "Transport.h"

namespace kf {
// One audio-thread producer. The UI may read progress and peaks while running,
// but only takes ownership of the samples after the device callback has stopped.
class Capture {
public:
    static constexpr int maxInputs = 8;
    static constexpr int maxSamples = 32 * 1024 * 1024;
    Capture(int inputs, int capacity);
    bool push(const float* const* inputs, int channels, int count) noexcept;
    int frames() const { return written.load(); }
    bool full() const { return frames() == audio->getNumSamples(); }
    juce::Array<juce::var> levels();
    std::unique_ptr<juce::AudioBuffer<float>> finish();
private:
    std::unique_ptr<juce::AudioBuffer<float>> audio;
    std::atomic<int> written {0};
    std::array<std::atomic<float>, maxInputs> peaks;
};
}
