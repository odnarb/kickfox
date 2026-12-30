#pragma once
#include "Transport.h"
#include <map>
#include <stdexcept>

namespace kf {
constexpr int maxFrames = 1200 * rate;
using Sources = std::map<juce::String, std::shared_ptr<const juce::AudioBuffer<float>>>;

inline void require(bool condition, const char* error) {
    if (!condition) throw std::runtime_error(error);
}

int integer(const juce::var&, int lo, int hi);
juce::String identifier(const juce::var&);
Session parseSession(const juce::var& request, const Sources&, bool offline);
}
