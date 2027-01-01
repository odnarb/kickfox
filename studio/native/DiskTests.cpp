#include "DiskRender.h"
#include <cmath>
#include <iostream>
#include <limits>

namespace {
using namespace kf;
template<class F> void reject(F action) {
    try { action(); }
    catch (const std::runtime_error&) { return; }
    throw std::runtime_error("Accepted an invalid export operation");
}

void compare() {
    const auto request = juce::JSON::parse(R"({
        "mix":{"master":-1,"monitor":-24,"limit":true,"tracks":[
        {"media":"a","id":"one","start":0.043,"in":0.071,"out":10.3,
         "fadeIn":0.11,"fadeOut":0.5,"gain":4,"mute":false,"solo":false,
         "pan":0.6,"low":4,"mid":-2,"high":2,"compress":75,"space":50},
        {"media":"b","id":"two","start":0,"in":0,"out":10.5,
         "fadeIn":0,"fadeOut":0,"gain":-3,"mute":false,"solo":false,
         "pan":-0.4,"low":0,"mid":0,"high":0,"compress":0,"space":0},
        {"media":"a","id":"three","start":9.922,"in":1.15,"out":1.27,
         "fadeIn":0.05,"fadeOut":0.07,"gain":-7,"mute":false,"solo":false,
         "pan":0,"low":0,"mid":0,"high":0,"compress":20,"space":15}
        ]},"loop":[0.1,0.2]})");
    constexpr int total = 11 * rate;
    DiskRender disk;
    Sources sources;
    reject([&] { disk.begin(request); });
    for (int channels : {1,2}) {
        const auto key = channels == 1 ? "a" : "b";
        auto audio = std::make_shared<juce::AudioBuffer<float>>(channels, total);
        sources.emplace(key, audio);
        for (int offset = 0; offset < total; offset += DiskRender::packet) {
            const int size = std::min(DiskRender::packet, total - offset);
            std::vector<float> block(size * channels);
            for (int ch = 0; ch < channels; ++ch) {
                auto* dst = audio->getWritePointer(ch, offset);
                for (int i = 0; i < size; ++i)
                    dst[i] = block[ch * size + i] = 0.6f * std::sin(0.07f * (ch + 1) * (offset + i));
            }
            disk.append(key, total, channels, size, block.data());
            if (!offset) {
                reject([&] { disk.begin(request); });
                reject([&] { disk.append(key, total-1, channels, size, block.data()); });
            }
        }
    }
    const auto s = parseSession(request, sources, true);
    std::atomic<bool> cancel{false};
    std::vector<float> l(s.end), r(s.end), a(s.end), b(s.end);
    require(renderRange(s, {0,s.end}, l.data(), r.data(), cancel), "No reference render");
    disk.begin(request);
    reject([&] { disk.begin(request); });
    reject([&] { disk.append("a", total, 1, 1, a.data()); });
    cancel = true;
    reject([&] { disk.read(a.data(), b.data(), 1, cancel); });
    cancel = false;
    for (int count : {13, DiskRender::packet, s.end - DiskRender::packet - 13}) {
        const int pos = s.end - disk.remaining();
        disk.read(a.data() + pos, b.data() + pos, count, cancel);
    }
    require(!disk.remaining() && a == l && b == r, "Paged render differs from full render");
    reject([&] { disk.read(a.data(), b.data(), 1, cancel); });
}
}

int main() {
    try {
        compare();
        DiskRender d;
        float bad = std::numeric_limits<float>::quiet_NaN();
        reject([&] { d.append("bad", 1, 1, 1, &bad); });
        reject([&] { d.append("bad", maxFrames, 2, DiskRender::packet + 1, &bad); });
        std::cout << "Disk export matches the full mix with shared clips, fades, pan, FX and partial blocks.\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
