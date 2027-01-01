#include "Session.h"
#include <algorithm>
#include <cmath>
#include <iostream>

namespace {
using namespace kf;

void rangeTest() {
    const auto whole = parseRenderRange(juce::JSON::parse("{}"), maxFrames);
    require(whole.firstFrame == 0 && whole.frameCount == maxFrames, "Full render was capped");
    const auto region = parseRenderRange(juce::JSON::parse(R"({"firstFrame":3,"frameCount":2880032})"), 2880035);
    require(region.firstFrame == 3 && region.frameCount == 2880032, "Missing analysis context");
    for (const char* json : {
        R"({"firstFrame":0})", R"({"frameCount":12})", R"({"firstFrame":null,"frameCount":1})",
        R"({"firstFrame":-1,"frameCount":2})", R"({"firstFrame":0.25,"frameCount":1})",
        R"({"firstFrame":0,"frameCount":0})", R"({"firstFrame":0,"frameCount":0.5})",
        R"({"firstFrame":0,"frameCount":2880033})", R"({"firstFrame":2999999,"frameCount":2})"
    }) {
        try { parseRenderRange(juce::JSON::parse(json), 3000000); }
        catch (const std::runtime_error&) { continue; }
        throw std::runtime_error("Invalid render range accepted");
    }
}

void renderTest() {
    // A sustained signal followed by silence exposes missing compressor or room history.
    auto source = std::make_shared<juce::AudioBuffer<float>>(2, rate);
    source->clear();
    std::fill_n(source->getWritePointer(0), 16000, .4f);
    std::fill_n(source->getWritePointer(1), 16000, -.25f);
    auto request = juce::JSON::parse(R"({
        "mix":{"tracks":[{"media":"pcm","id":"one","start":0,"in":0,"out":1,
        "fadeIn":0,"fadeOut":0,"gain":0,"mute":false,"solo":false,"pan":0,
        "low":4,"mid":-2,"high":2,"compress":75,"space":50}],
        "master":-3,"monitor":-24,"limit":true},"loop":[0.1,0.2]})");
    const auto s = parseSession(request, {{"pcm",source}}, true);
    std::atomic<bool> cancel {false};
    std::vector<float> l(rate), r(rate);
    const auto whole = parseRenderRange(request, s.end);
    require(renderRange(s, whole, l.data(), r.data(), cancel), "Full render interrupted");
    require(!s.mix.ceiling && !s.mix.tracks[0].compressor, "Legacy settings activated a new processor");
    auto bus = request["mix"];
    auto track = bus["tracks"][0];
    auto reject = [&](juce::var& target, const char* key, juce::var invalid) {
        target.getDynamicObject()->setProperty(key, invalid);
        try { parseSession(request, {{"pcm",source}}, true); }
        catch (const std::runtime_error&) {
            target.getDynamicObject()->removeProperty(key);
            return;
        }
        throw std::runtime_error("Accepted an invalid processor setting");
    };
    reject(bus, "ceiling", .01);
    reject(bus, "limiterRelease", false);
    reject(track, "lowHz", 0);
    reject(track, "midQ", .29);
    reject(track, "highHz", 20001);
    reject(track, "threshold", "-18");
    reject(track, "ratio", .9);
    reject(track, "attack", 0);
    reject(track, "release", 1001);
    track.getDynamicObject()->setProperty("midHz", 1000);
    bus.getDynamicObject()->setProperty("limiterRelease", 80);
    const auto classic = parseSession(request, {{"pcm",source}}, true);
    std::vector<float> aClassic(rate), bClassic(rate);
    require(renderRange(classic, whole, aClassic.data(), bClassic.data(), cancel) &&
            aClassic == l && bClassic == r, "Dormant controls changed a legacy render");
    require(std::abs(l[200]) > .1f && std::abs(r[200]) > .05f, "Monitor leaked into bounce");
    require(std::any_of(l.begin() + 16500, l.begin() + 20000,
            [](float v) { return std::abs(v) > .001f; }), "Missing room tail after source");
    for (RenderRange span : {RenderRange{0, 1}, {517, 16000}, {16500, 4997}, {rate - 1, 1}}) {
        std::vector<float> a(span.frameCount + 2, 99), b(span.frameCount + 2, 99);
        require(renderRange(s, span, a.data() + 1, b.data() + 1, cancel), "Region interrupted");
        require(a.front() == 99 && b.front() == 99 && a.back() == 99 && b.back() == 99,
                "Render wrote outside requested range");
        require(std::equal(a.begin() + 1, a.end() - 1, l.begin() + span.firstFrame) &&
                std::equal(b.begin() + 1, b.end() - 1, r.begin() + span.firstFrame),
                "Region differs from full song");
    }
    cancel = true;
    float x = 99, y = 99;
    require(!renderRange(s, {rate - 1, 1}, &x, &y, cancel) && x == 99 && y == 99,
            "Cancelled render wrote samples");
}
}

int main() {
    try {
        rangeTest();
        renderTest();
        std::cout << "Full render, region bounds, DSP history and cancellation passed.\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
