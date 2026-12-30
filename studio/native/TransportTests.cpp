#include "Session.h"
#include "Capture.h"
#ifdef KICKFOX_DEVICE_TESTS
#include "Output.h"
#include <windows.h>
#endif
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

void captureTest() {
    Capture take(2, 1000);
    float a[512], b[512];
    std::fill_n(a, 512, .25f);
    std::fill_n(b, 512, -.5f);
    const float* inputs[] {a, b};
    require(take.push(inputs, 2, 512) && take.frames() == 512, "Capture first block");
    auto meters = take.levels();
    require((float)meters[0] == .25f && (float)meters[1] == .5f && (float)take.levels()[0] == 0,
            "Independent peak holds");
    require(!take.push(inputs, 1, 512), "Dropped channel accepted");
    b[10] = std::numeric_limits<float>::quiet_NaN();
    require(!take.push(inputs, 2, 512) && take.frames() == 512, "Partial invalid input committed");
    b[10] = -2.f;
    a[0] = b[0] = 1.f;
    require(take.push(inputs, 2, 512) && take.full(), "Last partial block");
    auto audio = take.finish();
    require(audio->getNumSamples() == 1000 && audio->getSample(0,511) == .25f &&
            audio->getSample(1,511) == -.5f && audio->getSample(0,512) == 1.f &&
            audio->getSample(1,512) == 1.f && audio->getSample(1,522) == -1.f,
            "Multitrack alignment and clipping");
    Capture shortTake(2, 4096);
    require(shortTake.push(inputs, 2, 512), "Short capture");
    auto trimmed = shortTake.finish();
    require(trimmed->getNumSamples() == 512 && trimmed->getSample(1,10) == -1.f,
            "Early stop should keep valid samples only");
    std::cout << "Multitrack alignment, meter and capture bounds passed.\n";
}

#ifdef KICKFOX_DEVICE_TESTS
void deviceTest() {
    Transport t;
    Output output(t);
    juce::var result(new juce::DynamicObject);
    auto command = [&](const char* json) {
        output.command(juce::JSON::parse(json), *result.getDynamicObject(), true);
    };
    command(R"({"op":"configureAudio","buffer":128,"asio":false})");
    require((int)result["buffer"] == 128 && !(bool)result["active"], "No hardware at configure");
    for (auto json : {R"({"op":"configureAudio","buffer":65})", R"({"op":"recordStart"})",
                      R"({"op":"recordStatus"})"}) {
        try { command(json); }
        catch (const std::exception&) { continue; }
        throw std::runtime_error("Invalid device command accepted.");
    }
    std::cout << "Device checks passed.\n";
}

// Opt in explicitly. Capture one channel for one second, discard all samples,
// and report only callback timing. Never write audio or monitor the input.
void inputProbe() {
    juce::ScopedJuceInitialiser_GUI juce;
    std::unique_ptr<juce::AudioIODeviceType> type(
        juce::AudioIODeviceType::createAudioIODeviceType_WASAPI(juce::WASAPIDeviceMode::shared));
    require(type != nullptr, "WASAPI is unavailable.");
    type->scanForDevices();
    const auto name = type->getDeviceNames(true)[type->getDefaultDeviceIndex(true)];
    require(name.isNotEmpty(), "No default input available.");
    Transport t;
    Output output(t);
    juce::var result(new juce::DynamicObject);
    auto settings = juce::JSON::parse(R"({"op":"configureAudio","buffer":0,"asio":false})");
    settings.getDynamicObject()->setProperty("input", name);
    output.command(settings, *result.getDynamicObject(), false);
    output.command(juce::JSON::parse(R"({"op":"recordStart","armed":[1],"capacity":48000})"),
                   *result.getDynamicObject(), false);
    auto status = juce::JSON::parse(R"({"op":"recordStatus"})");
    const auto start = GetTickCount64();
    while (GetTickCount64() - start < 3000) {
        MSG msg;
        while (PeekMessage(&msg, nullptr, 0, 0, PM_REMOVE)) {
            TranslateMessage(&msg);
            DispatchMessage(&msg);
        }
        output.command(status, *result.getDynamicObject(), false);
        require(!(bool)result["interrupted"], "Input interrupted.");
        if ((bool)result["full"]) {
            auto take = output.stopRecording();
            const int frames = take->getNumSamples();
            take->clear();
            take.reset();
            require(frames == 48000, "Wrong input length.");
            std::cout << "Discarded 48000 input frames. Driver input latency "
                      << (int)result["inputLatency"]/48.0 << " ms.\n";
            return;
        }
        Sleep(10);
    }
    throw std::runtime_error("No input callback received.");
}

// Optional, output-only integration check. Never request input or set volume.
void silentProbe(bool asio) {
    juce::ScopedJuceInitialiser_GUI juce;
    Transport t;
    Output output(t);
    juce::var result(new juce::DynamicObject);
    auto settings = juce::JSON::parse(R"({"op":"audioSettings"})");
    settings.getDynamicObject()->setProperty("asio", asio);
    if (asio) {
        output.command(settings, *result.getDynamicObject(), false);
        auto names = result["outputs"];
        require(names.size() > 0, "No ASIO devices found.");
        auto config = juce::JSON::parse(R"({"op":"configureAudio","asio":true,"buffer":0})");
        config.getDynamicObject()->setProperty("output", names[0]);
        output.command(config, *result.getDynamicObject(), false);
    }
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
                output.command(settings, *result.getDynamicObject(), false);
                std::cout << result["driver"].toString() << " processed 48000 silent stereo frames. "
                          << (int)result["actualBuffer"] << " samples, output latency "
                          << (int)result["outputLatency"] / 48.0 << " ms, xruns "
                          << (int)result["xruns"] << " (-1 = unavailable).\n";
                return;
            }
        }
        Sleep(10);
    }
    throw std::runtime_error("No audio callback received.");
}
#endif
}

int main(int argc, char** argv) {
    try {
        if (argc == 1) {
            transportTest();
            captureTest();
#ifdef KICKFOX_DEVICE_TESTS
            deviceTest();
#endif
        }
#ifdef KICKFOX_DEVICE_TESTS
        else if (argc == 2 && std::string(argv[1]) == "--silent-output") silentProbe(false);
        else if (argc == 2 && std::string(argv[1]) == "--silent-asio") silentProbe(true);
        else if (argc == 2 && std::string(argv[1]) == "--test-default-input") inputProbe();
#endif
        else throw std::runtime_error("Unknown or unavailable device test.");
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
    return 0;
}
