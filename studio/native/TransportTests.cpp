#include "Session.h"
#include "Output.h"
#include <windows.h>
#include <iostream>

namespace {
using namespace kf;

Session sample() {
    auto buffer = std::make_shared<juce::AudioBuffer<float>>(2, 24000);
    for (int i = 0; i < 2; ++i) std::fill_n(buffer->getWritePointer(i), 24000, .3f);
    Sources sources {{"source", buffer}};
    auto request = juce::JSON::parse(R"({
        "mix":{"tracks":[{"media":"source","id":"t","start":0,"in":0,"out":0.5,
        "fadeIn":0,"fadeOut":0,"gain":0,"mute":false,"solo":false,"pan":0,
        "low":0,"mid":0,"high":0,"compress":0,"space":0}],
        "master":0,"monitor":-6,"limit":false},"loop":[0.1,0.2]})");
    auto s = parseSession(request, sources, false);
    require(s.loopStart == 4800 && s.loopEnd == 9600 && s.mix.monitor == -6, "Live settings");
    const auto offline = parseSession(request, sources, true);
    require(!offline.loopEnd && offline.mix.monitor == 0 && offline.end == 24000, "Render isolation");
    request["mix"]["tracks"][0].getDynamicObject()->setProperty("out", 0.9);
    try { parseSession(request, sources, false); }
    catch (const std::exception&) { return s; }
    throw std::runtime_error("Accepted an invalid source interval");
}

void transportTest() {
    auto s = sample();
    Transport t;
    Meter m;
    float l[512], r[512];
    auto pull = [&](int revision, int position, bool playing) {
        t.pull(l, r, 512);
        require(t.poll(m) && m.frame == position && m.revision == revision && m.playing == playing,
                "Transport position/revision mismatch");
    };
    t.submit(s, 1, 9500);
    pull(1, 5212, true);
    require(m.peaks[0] > .29f && m.left > .149f && m.right < .151f, "Monitor gain and channel meter");
    s.mix.monitor = 0;
    t.submit(s, 2);
    pull(2, 5724, true);
    require(l[0] < .151f && l[511] > .29f, "A/B transition");
    t.submit(s, 3, 7070);
    for (int i = 4; i <= 60; ++i) t.submit(s, i);
    pull(60, 7582, true);
    t.pause(61);
    pull(61, 7582, false);
    require(l[511] == 0 && r[511] == 0, "Pause left output");
    s.loopStart = s.loopEnd = 0;
    t.submit(s, 62, 23700);
    pull(62, 24000, false);
    require(l[299] > .29f && l[300] == 0, "End sample");
    t.submit(s, 63);
    pull(63, 24000, false);
    require(l[0] == 0 && r[511] == 0, "Late update restarted playback");
    std::cout << "Session, loop, transition, seek, pause, end and meter checks passed.\n";
}

// Optional integration check. Use only an empty, zero-filled source and
// the current Windows shared output. Never request input or set volume.
void silentProbe() {
    juce::ScopedJuceInitialiser_GUI juce;
    Transport t;
    Output output(t);
    output.open();
    Session silence;
    silence.end = 48000;
    t.submit(silence, 1, 0);
    Meter m;
    const auto start = GetTickCount64();
    while (GetTickCount64() - start < 3500) {
        MSG msg;
        while (PeekMessage(&msg, nullptr, 0, 0, PM_REMOVE)) {
            TranslateMessage(&msg);
            DispatchMessage(&msg);
        }
        require(!output.failed(), "Output was interrupted.");
        if (t.poll(m)) {
            require(m.left == 0 && m.right == 0, "Expected silence");
            if (m.frame == silence.end && !m.playing) {
                std::cout << "WASAPI processed 48000 silent stereo frames.\n";
                return;
            }
        }
        Sleep(10);
    }
    throw std::runtime_error("No audio callback received.");
}
}

int main(int argc, char** argv) {
    try {
        if (argc == 2 && std::string(argv[1]) == "--silent-output") silentProbe();
        else transportTest();
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
    return 0;
}
