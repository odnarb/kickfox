#include "Capture.h"
#include "Session.h"
#include <cmath>

namespace kf {
Capture::Capture(int inputs, int capacity) {
    static_assert(std::atomic<float>::is_always_lock_free);
    require(inputs >= 1 && inputs <= maxInputs && capacity > 0 && capacity <= maxSamples / inputs,
            "Invalid recording size.");
    audio = std::make_unique<juce::AudioBuffer<float>>(inputs, capacity);
    audio->clear(); // Commit pages before entering the real-time callback.
    for (auto& p : peaks) p.store(0);
}

bool Capture::push(const float* const* inputs, int channels, int count) noexcept {
    if (!inputs || channels != audio->getNumChannels() || count <= 0) return false;
    const int at = frames(), n = std::min(count, audio->getNumSamples() - at);
    if (!n) return true;
    for (int ch = 0; ch < channels; ++ch) {
        if (!inputs[ch]) return false;
        auto* out = audio->getWritePointer(ch, at);
        float peak = 0;
        for (int i = 0; i < n; ++i) {
            const float v = inputs[ch][i];
            if (!std::isfinite(v)) return false;
            peak = std::max(peak, std::abs(v));
            out[i] = std::clamp(v, -1.f, 1.f);
        }
        auto before = peaks[ch].load();
        while (peak > before && !peaks[ch].compare_exchange_weak(before, peak)) {}
    }
    written.store(at + n);
    return true;
}

juce::Array<juce::var> Capture::levels() {
    juce::Array<juce::var> result;
    for (int i = 0; i < audio->getNumChannels(); ++i)
        result.add(peaks[i].exchange(0));
    return result;
}

std::unique_ptr<juce::AudioBuffer<float>> Capture::finish() {
    require(frames() >= rate / 100, "No usable input received. Check the input and recording permission.");
    audio->setSize(audio->getNumChannels(), frames(), true, false, true);
    return std::move(audio);
}
}
