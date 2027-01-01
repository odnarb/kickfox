#pragma once
#include "Transport.h"
#include <functional>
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
// Resolve the lane's buffer and return its full source length, even if the
// buffer holds just the next page of a disk-backed export.
using ResolveAudio = std::function<int(const juce::String&, Track&)>;
Session resolveSession(const juce::var& request, const ResolveAudio&, bool offline);

struct RenderRange {
    int firstFrame, frameCount;
};
RenderRange parseRenderRange(const juce::var& request, int songFrames);

// Offline session, two output planes of range.frameCount floats each.
// Returns false on cancellation. In that case discard both output planes.
bool renderRange(const Session&, RenderRange range, float* left, float* right,
                 const std::atomic<bool>& cancelled);
}
