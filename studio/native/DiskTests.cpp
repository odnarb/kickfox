#include "DiskPlayback.h"
#include <chrono>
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

// Simulate a stalled reader without putting sleeps or disk I/O in pull().
struct Gate final : PlaybackPages {
    std::shared_ptr<PlaybackPages> pages;
    int state = 0;
    int prepare(int frame, int count, bool prioritize) noexcept override {
        return state > 0 ? pages->prepare(frame, count, prioritize) : state;
    }
};

void ready(const Session& s, int frame, bool moveCursor = true) {
    for (int tries = 0; tries < 500; ++tries) {
        if (s.pages->prepare(frame, 1, moveCursor) == 1) return;
        std::this_thread::sleep_for(std::chrono::milliseconds(2));
    }
    throw std::runtime_error("Playback page unavailable");
}

void compareLive(juce::var request, const DiskSources& files, const Sources& sources) {
    DiskPlayback cache;
    Transport baseline, live;
    auto s = cache.prepare(request, files, 9501);
    auto ref = parseSession(request, sources, false);
    auto submit = [&](int revision, int frame) {
        live.submit(s, revision, frame);
        baseline.submit(ref, revision, frame);
    };
    auto compareBlock = [&](int count) {
        float a[4096], b[4096], x[4096], y[4096];
        Meter m, n;
        live.pull(a,b,count);
        baseline.pull(x,y,count);
        require(live.poll(m) && baseline.poll(n), "Missing callback report");
        if (m.failed || m.buffering) {
            std::cerr << "Stalled at " << m.frame << " revision " << m.revision
                      << " target " << n.frame << " size " << count << '\n';
            throw std::runtime_error("Reader stalled");
        }
        require(m.frame == n.frame && m.playing == n.playing && m.revision == n.revision,
                "Transport position changed");
        if (m.peaks != n.peaks || m.reduction != n.reduction || m.limiterReduction != n.limiterReduction ||
            !std::equal(a, a+count, x) || !std::equal(b, b+count, y)) {
            std::cerr << "Revision " << m.revision << " at " << m.frame << ", samples " << count
                      << ", first " << a[0] << " vs " << x[0] << ", last " << a[count-1]
                      << " vs " << x[count-1] << '\n';
            throw std::runtime_error("Disk transport diverged from the in-memory mix");
        }
    };
    ready(s,4800);
    ready(s,9501);
    submit(1,9501);
    for (int count : {32,256,4096,109,2048,480,1600}) compareBlock(count);
    request["mix"].getDynamicObject()->setProperty("master",-4);
    auto update = cache.prepare(request, files, -1);
    require(update.pages == s.pages, "A fader move flushed source pages");
    s = update;
    ref = parseSession(request, sources, false);
    submit(2,-1);
    compareBlock(512);
    request.getDynamicObject()->removeProperty("loop");
    s = cache.prepare(request, files, 470001);
    ref = parseSession(request, sources, false);
    ready(s,470001);
    ready(s,474096,false); // Inspect read-ahead without advancing the playback cursor.
    submit(3,470001);
    compareBlock(4096);
    ready(s,1001);
    submit(4,1001);
    compareBlock(512);
    live.pause(5);
    baseline.pause(5);
    compareBlock(512);

    auto gate = std::make_shared<Gate>();
    gate->pages = s.pages;
    s.pages = gate;
    live.submit(s,6,1001);
    float l[512], r[512];
    Meter m;
    for (int i = 0; i < 100; ++i) {
        live.pull(l,r,512);
        require(live.poll(m) && m.playing && m.buffering && m.frame == 1001 && !m.failed &&
                m.left == 0 && m.right == 0, "Slow reader advanced the transport or leaked stale audio");
    }
    gate->state = 1;
    live.pull(l,r,512);
    require(live.poll(m) && m.frame == 1513 && !m.buffering && m.left > 0, "Reader failed to resume");
    gate->state = -1;
    live.pull(l,r,512);
    require(live.poll(m) && m.failed && !m.playing && m.frame == 1513, "Read error was not surfaced");
}

void compare(bool modern) {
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
    if (modern) {
        auto& mix = *request["mix"].getDynamicObject();
        mix.setProperty("ceiling", -7);
        mix.setProperty("limiterRelease", 50);
        auto& lane = *request["mix"]["tracks"][0].getDynamicObject();
        lane.setProperty("threshold", -25);
        lane.setProperty("ratio", 3);
        lane.setProperty("attack", .5);
        lane.setProperty("release", 25);
        lane.setProperty("lowHz", 300);
        lane.setProperty("midHz", 500);
        lane.setProperty("highHz", 8000);
        lane.setProperty("lowQ", 1.2);
        lane.setProperty("midQ", 3.1);
        lane.setProperty("highQ", .35);
    }
    constexpr int total = 11 * rate;
    DiskSources files;
    Sources sources;
    reject([&] { DiskRender(files).begin(request); });
    for (int channels : {1,2}) {
        const auto key = channels == 1 ? "a" : "b";
        auto audio = std::make_shared<juce::AudioBuffer<float>>(channels, total);
        sources.emplace(key, audio);
        auto file = std::make_shared<DiskSource>(total, channels);
        files.emplace(key,file);
        for (int offset = 0; offset < total; offset += DiskRender::packet) {
            const int size = std::min(DiskRender::packet, total - offset);
            std::vector<float> block(size * channels);
            for (int ch = 0; ch < channels; ++ch) {
                auto* dst = audio->getWritePointer(ch, offset);
                for (int i = 0; i < size; ++i)
                    dst[i] = block[ch * size + i] = 0.6f * std::sin(0.07f * (ch + 1) * (offset + i));
            }
            file->append(block.data(),size);
            if (!offset) {
                reject([&] { DiskRender(files).begin(request); });
                reject([&] { file->append(block.data(),size); });
            }
        }
    }
    const auto s = parseSession(request, sources, true);
    std::atomic<bool> cancel{false};
    std::vector<float> l(s.end), r(s.end), a(s.end), b(s.end);
    require(renderRange(s, {0,s.end}, l.data(), r.data(), cancel), "No reference render");
    DiskRender disk(files);
    disk.begin(request);
    reject([&] { disk.begin(request); });
    reject([&] { files.at("a")->append(a.data(),1); });
    cancel = true;
    reject([&] { disk.read(a.data(), b.data(), 1, cancel); });
    cancel = false;
    DiskRender analysis(files);
    analysis.begin(request);
    analysis.window({rate+17,998},a.data(),cancel);
    require(std::equal(a.begin(), a.begin()+998, l.begin()+rate+17) &&
            std::equal(a.begin()+998, a.begin()+1996, r.begin()+rate+17), "Lost DSP history");
    compareLive(request,files,sources);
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
        compare(false);
        compare(true);
        DiskSource d(1,1);
        float bad = std::numeric_limits<float>::quiet_NaN();
        reject([&] { d.append(&bad,1); });
        reject([&] { d.append(&bad,DiskRender::packet + 1); });
        std::cout << "Disk playback, crossfades, seeks, stalls, loop wrap, analysis and export passed.\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
