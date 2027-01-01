#include "Session.h"
#include <cmath>
#include <set>

namespace kf {
using juce::var;
namespace {
double number(const var& v, double low, double high) {
    require(v.isInt() || v.isInt64() || v.isDouble(), "Missing numeric mix control.");
    const double n = v;
    require(n >= low && n <= high, "Mix control is outside its supported range.");
    return n;
}
void optionalControl(const var& object, const juce::Identifier& name, double& value, double low, double high) {
    if (object.hasProperty(name)) value = number(object[name], low, high);
}
int frames(const var& v) {
    return static_cast<int>(std::round(number(v, 0, 1200.001) * rate));
}
bool flag(const var& v) {
    require(v.isBool(), "Invalid mix switch.");
    return v;
}
}
int integer(const var& v, int lo, int hi) {
    const double n = number(v, lo, hi);
    require(std::floor(n) == n, "Expected an integer.");
    return static_cast<int>(n);
}
juce::String identifier(const var& v) {
    auto key = v.toString();
    require(v.isString() && key.isNotEmpty() && key.length() <= 80 &&
        key.containsOnly("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-"),
        "Invalid channel or source identifier.");
    return key;
}

Session parseSession(const var& request, const Sources& sources, bool offline) {
    return resolveSession(request, [&](const juce::String& key, Track& t) {
        const auto src = sources.find(key);
        require(src != sources.end(), "Audio is missing. Reopen the project.");
        t.audio = src->second;
        return t.audio->getNumSamples();
    }, offline);
}

Session resolveSession(const var& request, const ResolveAudio& resolve, bool offline) {
    const auto& mix = request["mix"];
    const auto* tracks = mix["tracks"].getArray();
    require(tracks && tracks->size() >= 1 && tracks->size() <= 64, "Expected 1 to 64 channels.");
    Session s;
    s.mix.master = (float)number(mix["master"], -60, 12);
    s.mix.limit = flag(mix["limit"]);
    if (mix.hasProperty("ceiling")) s.mix.ceiling = number(mix["ceiling"], -12, 0);
    optionalControl(mix, "limiterRelease", s.mix.limiterRelease, 10, 1000);
    // Both export and analysis ignore listening compensation and playback loops.
    if (!offline) s.mix.monitor = (float)number(mix["monitor"], -160, 0);
    std::set<juce::String> ids;
    for (const auto& item : *tracks) {
        const auto id = identifier(item["id"]);
        require(ids.insert(id).second, "Repeated channel identifier.");
        Track t;
        const int available = resolve(identifier(item["media"]), t);
        t.start = frames(item["start"]);
        t.offset = frames(item["in"]);
        const auto end = frames(item["out"]);
        t.length = end - t.offset;
        require(t.length > 0 && end <= available &&
                t.start + t.length <= maxFrames, "Clip timing exceeds its source or the song limit.");
        t.fadeIn = frames(item["fadeIn"]);
        t.fadeOut = frames(item["fadeOut"]);
        require(t.fadeIn + t.fadeOut <= t.length + 2, "Fades exceed the clip length.");
        t.gain = (float)number(item["gain"], -60, 12);
        t.pan = (float)number(item["pan"], -1, 1);
        t.low = (float)number(item["low"], -12, 12);
        t.mid = (float)number(item["mid"], -12, 12);
        t.high = (float)number(item["high"], -12, 12);
        optionalControl(item, "lowHz", t.lowHz, 30, 500);
        optionalControl(item, "midHz", t.midHz, 100, 12000);
        optionalControl(item, "highHz", t.highHz, 2000, 20000);
        optionalControl(item, "lowQ", t.lowQ, .3, 4);
        optionalControl(item, "midQ", t.midQ, .3, 4);
        optionalControl(item, "highQ", t.highQ, .3, 4);
        t.compress = (float)number(item["compress"], 0, 100);
        if (item.hasProperty("threshold") || item.hasProperty("ratio") ||
            item.hasProperty("attack") || item.hasProperty("release")) {
            auto& c = t.compressor.emplace();
            optionalControl(item, "threshold", c.threshold, -60, 0);
            optionalControl(item, "ratio", c.ratio, 1, 20);
            optionalControl(item, "attack", c.attack, .1, 100);
            optionalControl(item, "release", c.release, 10, 1000);
        }
        t.space = (float)number(item["space"], 0, 100);
        t.mute = flag(item["mute"]);
        t.solo = flag(item["solo"]);
        s.end = std::max(s.end, t.start + t.length);
        s.mix.tracks.push_back(std::move(t));
        s.ids.push_back(id);
    }
    if (!offline && !request["loop"].isVoid()) {
        const auto& range = request["loop"];
        require(range.isArray() && range.size() == 2, "Invalid loop.");
        s.loopStart = frames(range[0]);
        s.loopEnd = frames(range[1]);
        require(s.loopStart < s.loopEnd && s.loopEnd <= s.end, "Loop outside song.");
    }
    return s;
}

RenderRange parseRenderRange(const var& request, int songFrames) {
    require(songFrames >= 1 && songFrames <= maxFrames, "Invalid song length.");
    if (!request.hasProperty("firstFrame") && !request.hasProperty("frameCount"))
        return {0, songFrames};
    // A single analysis window is capped at one minute plus filter context.
    const int first = integer(request["firstFrame"], 0, songFrames - 1);
    const int count = integer(request["frameCount"], 1, std::min(songFrames - first, 60 * rate + 32));
    return {first, count};
}

bool renderRange(const Session& s, RenderRange range, float* left, float* right,
                 const std::atomic<bool>& cancelled) {
    require(left && right && s.end > 0 && s.end <= maxFrames && range.firstFrame >= 0 &&
            range.frameCount > 0 && range.firstFrame <= s.end - range.frameCount,
            "Invalid render range.");
    if (cancelled.load()) return false;
    Mixer mixer(s.mix);
    // EQ, compression and room tails depend on the prefix. Advance the same
    // mixer from frame zero without allocating or exporting the prefix.
    constexpr int block = 4096;
    float discardL[block], discardR[block];
    for (int n = 0; n < range.firstFrame; n += block) {
        if (cancelled.load()) return false;
        mixer.process(discardL, discardR, std::min(block, range.firstFrame - n), n, s.end);
    }
    for (int n = 0; n < range.frameCount; n += block) {
        if (cancelled.load()) return false;
        mixer.process(left + n, right + n, std::min(block, range.frameCount - n),
                      range.firstFrame + n, s.end);
    }
    return !cancelled.load();
}
}
