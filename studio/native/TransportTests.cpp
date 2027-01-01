#include "Session.h"
#include "Capture.h"
#ifdef KICKFOX_DEVICE_TESTS
#include "Output.h"
#include "DiskPlayback.h"
#include <windows.h>
#endif
#include <iostream>
#include <chrono>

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
    auto& mix = *request["mix"].getDynamicObject();
    auto& track = *request["mix"]["tracks"][0].getDynamicObject();
    auto parse = [&] { return parseSession(request, sources, false).mix; };
    auto reject = [&](juce::DynamicObject& object, const char* name, juce::var value) {
        object.setProperty(name, value);
        try { parse(); }
        catch (const std::runtime_error&) { object.removeProperty(name); return; }
        throw std::runtime_error("Accepted invalid DSP control");
    };
    reject(mix, "ceiling", .1);
    reject(mix, "limiterRelease", 1001);
    reject(track, "lowHz", 29);
    reject(track, "midHz", 12001);
    reject(track, "highHz", 20001);
    reject(track, "lowQ", .29);
    reject(track, "midQ", 4.1);
    reject(track, "highQ", "1");
    reject(track, "threshold", -61);
    reject(track, "ratio", 0);
    reject(track, "attack", .09);
    reject(track, "release", true);
    mix.setProperty("limiterRelease", 300);
    require(!parse().ceiling && !parse().tracks.front().compressor, "Changed classic modes");
    mix.removeProperty("limiterRelease");
    mix.setProperty("ceiling", -12);
    track.setProperty("attack", .1);
    const auto modern = parse();
    const auto& c = modern.tracks.front().compressor;
    require(modern.ceiling == -12 && modern.limiterRelease == 100 && c &&
            c->attack == .1 && c->threshold == -18 && c->ratio == 4 && c->release == 100,
            "Partial DSP controls did not activate defaults");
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
    s.mix.tracks[0].compress = 50;
    s.mix.tracks[0].compressor = Track::Compressor{-20, 2, .1, 100};
    s.mix.master = 12;
    s.mix.limit = true;
    s.mix.ceiling = -6;
    s.loopStart = 500;
    s.loopEnd = 517; // many wraps during lookahead and each device callback
    t.submit(s, 64, 516);
    pull(64, 501, true);
    require(m.reduction[0] > 1 && m.reduction[0] < 3 && m.limiterReduction > 4,
            "Missing compressor or limiter reduction");
    const float previous = l[511];
    s.mix.ceiling = -10;
    t.submit(s, 65);
    pull(65, 503, true);
    // The initial transient still affects the release. Compare against a
    // fresh render of this exact loop, rather than assuming a settled gain.
    float refL[512], refR[512];
    Mixer(s.mix).process(refL, refR, 512, 501, s.loopEnd, nullptr, nullptr, s.loopStart);
    require(std::abs(l[0] - previous) < .001f && l[511] < previous * .7f &&
            std::equal(l+192, l+512, refL+192),
            "Replacement voice lost lookahead or crossfade");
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
    require(take.finish() == 1000, "Final block exceeded take length");
    float left[12], right[12];
    take.read(0, 511, left, 12);
    take.read(1, 511, right, 12);
    require(left[0] == .25f && right[0] == -.5f && left[1] == 1.f &&
            right[1] == 1.f && right[11] == -1.f,
            "Multitrack alignment and clipping");
    Capture shortTake(2, 4096);
    require(shortTake.push(inputs, 2, 512), "Short capture");
    require(shortTake.finish() == 512, "Early stop should keep valid samples only");
    shortTake.read(1, 10, right, 1);
    require(right[0] == -1.f, "Early stop did not drain");
    std::cout << "Multitrack alignment, meter and capture bounds passed.\n";
}

// The opt-in device timing probe also uses this sink to avoid writing input.
struct Discard final : Capture::Channel {
    bool append(const float*, int) noexcept override { return true; }
    bool read(int, float*, int) override { return false; }
};
std::unique_ptr<Capture::Channel> discardChannel() { return std::make_unique<Discard>(); }

void diskCaptureTest() {
    auto rejects = [](auto fn) {
        try { fn(); }
        catch (const std::runtime_error&) { return true; }
        return false;
    };
    constexpr int block = 4093, total = 3 * Capture::queueFrames + 731;
    {
        Capture eight(8, rate);
        juce::AudioBuffer<float> data(8, rate);
        for (int ch = 0; ch < 8; ++ch) {
            auto* plane = data.getWritePointer(ch);
            for (int i = 0; i < rate; ++i) plane[i] = (ch * rate + i) / float(8 * rate);
        }
        for (int i = 0; i < rate; i += 480) {
            const float* inputs[8];
            for (int ch = 0; ch < 8; ++ch) inputs[ch] = data.getReadPointer(ch, i);
            require(eight.push(inputs, 8, 480), "Eight-channel recording failed");
        }
        require(eight.finish() == rate, "Eight-channel length changed");
        std::vector<float> result(rate);
        for (int ch = 0; ch < 8; ++ch) {
            eight.read(ch, 0, result.data(), rate);
            require(std::equal(result.begin(), result.end(), data.getReadPointer(ch)), "Input order changed");
        }
    }
    float a[block], b[block];
    const float* inputs[]{a, b};
    Capture take(2, Capture::maxSamples / 2);
    require(rejects([&]{ take.read(0, 0, a, 1); }), "Read during recording");
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(10);
    for (int i = 0; i < total; i += block) {
        while (i - take.saved() > Capture::queueFrames / 2) {
            require(!take.failed() && std::chrono::steady_clock::now() < deadline, "Disk writer stalled");
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        for (int n = 0; n < block; ++n) {
            a[n] = (i+n) / float(total);
            b[n] = -a[n];
        }
        require(take.push(inputs, 2, std::min(block, total-i)), "FIFO rejected valid input");
    }
    require(take.saved() > 2 * Capture::queueFrames && take.finish() == total, "No live disk progress");
    for (int i = 0; i < total; i += block) {
        const int count = std::min(block, total-i);
        take.read(1, i, b, count);
        take.read(0, i, a, count);
        for (int n = 0; n < count; ++n)
            require(a[n] == (i+n) / float(total) && b[n] == -a[n], "FIFO wrap changed samples");
    }
    require(rejects([&]{ take.read(0, total-1, a, 2); }) &&
            rejects([&]{ take.read(1, 0, b, Capture::packet+1); }) &&
            rejects([&]{ take.read(2, 0, a, 1); }), "Unbounded disk read");
    static std::atomic<bool> blocked;
    blocked = true;
    struct SlowDisk final : Capture::Channel {
        bool append(const float*, int) noexcept override {
            while (blocked) std::this_thread::sleep_for(std::chrono::milliseconds(1));
            return true;
        }
        bool read(int, float*, int) override { return false; }
    };
    Capture slow(1, total, []() -> std::unique_ptr<Capture::Channel> {
        return std::make_unique<SlowDisk>();
    });
    bool accepted = true;
    for (int i = 0; i < Capture::queueFrames; i += 480)
        accepted &= slow.push(inputs, 1, 480);
    const bool overran = !slow.push(inputs, 1, 480);
    blocked = false;
    require(accepted && overran && slow.failed() && !slow.push(inputs, 1, block) &&
            slow.finish() == Capture::queueFrames,
            "FIFO overflow should stop at the last accepted block");
    struct FailsAfterOne final : Capture::Channel {
        bool first = true;
        bool append(const float*, int) noexcept override {
            if (!first) return false;
            first = false;
            return true;
        }
        bool read(int, float*, int) override { return false; }
    };
    Capture failed(2, total, []() -> std::unique_ptr<Capture::Channel> {
        return std::make_unique<FailsAfterOne>();
    });
    std::vector<float> zero(5000);
    const float* silent[]{zero.data(), zero.data()};
    require(failed.push(silent, 2, 5000) && failed.finish() == 4096 && failed.failed() &&
            failed.warning().isNotEmpty(), "Write failure did not preserve the complete prefix");
    {
        Capture discard(2, total);
        require(discard.push(inputs, 2, block), "Cancellation setup failed");
    }
    std::cout << "Live disk recording, wraps, drain, bounded reads, cancellation and partial failures passed.\n";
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

// Opt in explicitly. Never write audio or monitor the input. For physical
// disconnect checks, insist on the named endpoint and never follow a fallback.
void inputProbe(juce::String requested = {}, bool disconnect = false, bool list = false) {
    juce::ScopedJuceInitialiser_GUI juce;
    std::unique_ptr<juce::AudioIODeviceType> type(
        juce::AudioIODeviceType::createAudioIODeviceType_WASAPI(juce::WASAPIDeviceMode::shared));
    require(type != nullptr, "WASAPI is unavailable.");
    type->scanForDevices();
    const auto names = type->getDeviceNames(true);
    if (list) {
        for (auto& n : names) std::cout << n << '\n';
        return;
    }
    const auto name = requested.isNotEmpty() ? requested : names[type->getDefaultDeviceIndex(true)];
    require(name.isNotEmpty() && names.contains(name), "Requested input is not available.");
    Transport t;
    Output output(t, discardChannel);
    juce::var result(new juce::DynamicObject);
    auto settings = juce::JSON::parse(R"({"op":"configureAudio","buffer":0,"asio":false})");
    settings.getDynamicObject()->setProperty("input", name);
    output.command(settings, *result.getDynamicObject(), false);
    auto begin = juce::JSON::parse(R"({"op":"recordStart","armed":[1]})");
    begin.getDynamicObject()->setProperty("capacity", (disconnect ? 45 : 1) * rate);
    output.command(begin, *result.getDynamicObject(), false);
    auto status = juce::JSON::parse(R"({"op":"recordStatus"})");
    const auto start = GetTickCount64();
    bool ready = false;
    while (GetTickCount64() - start < (disconnect ? 46000 : 3000)) {
        MSG msg;
        while (PeekMessage(&msg, nullptr, 0, 0, PM_REMOVE)) {
            TranslateMessage(&msg);
            DispatchMessage(&msg);
        }
        output.tick();
        output.command(status, *result.getDynamicObject(), false);
        if (disconnect && !ready && int(result["frames"]) >= rate / 4) {
            std::cout << "Receiving callbacks. Disconnect the named input now." << std::endl;
            ready = true;
        }
        if (disconnect && bool(result["interrupted"])) {
            require(ready, "Device stopped before the disconnect check.");
            output.command(juce::JSON::parse(R"({"op":"recordStop"})"), *result.getDynamicObject(), false);
            require(result["warning"].toString().containsIgnoreCase("device") &&
                    int(result["channels"]) == 1 && int(result["frames"]) >= rate / 4,
                    "Missing device warning or invalid recording length.");
            std::cout << "Detected interruption. Discarded " << int(result["frames"]) << " frames. "
                      << result["warning"].toString() << std::endl;
            output.close();
            for (int i = 0; i < 20; ++i) {
                type.reset(juce::AudioIODeviceType::createAudioIODeviceType_WASAPI(juce::WASAPIDeviceMode::shared));
                require(type != nullptr, "WASAPI is unavailable.");
                type->scanForDevices();
                if (!type->getDeviceNames(true).contains(name)) return;
                Sleep(100);
            }
            throw std::runtime_error("Could not confirm removal of the named input.");
        }
        require(!(bool)result["interrupted"], "Input interrupted.");
        if ((bool)result["full"]) {
            require(!disconnect, "Reached 45 seconds without a disconnect.");
            output.command(juce::JSON::parse(R"({"op":"recordStop"})"), *result.getDynamicObject(), false);
            const int frames = (int)result["frames"];
            output.close();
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
    DiskPlayback cache;
    auto file = std::make_shared<DiskSource>(rate, 2);
    std::vector<float> zero(2 * rate);
    file->append(zero.data(), rate);
    const auto mix = juce::JSON::parse(R"({
        "mix":{"tracks":[{"media":"pcm","id":"silent","start":0,"in":0,"out":1,
        "fadeIn":0,"fadeOut":0,"gain":0,"mute":false,"solo":false,"pan":0,
        "low":0,"mid":0,"high":0,"compress":0,"space":0}],
        "master":0,"monitor":0,"limit":false}})");
    const auto silence = cache.prepare(mix, {{"pcm",file}}, 0);
    const auto pending = GetTickCount64();
    while (!silence.pages->prepare(0, 1, true)) {
        require(GetTickCount64() - pending < 3000, "Could not prime disk silence.");
        Sleep(2);
    }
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
            require(!m.failed && !m.buffering && m.left == 0 && m.right == 0, "Disk silence stalled");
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
            diskCaptureTest();
#ifdef KICKFOX_DEVICE_TESTS
            deviceTest();
#endif
        }
#ifdef KICKFOX_DEVICE_TESTS
        else if (argc == 2 && std::string(argv[1]) == "--list-inputs") inputProbe({}, false, true);
        else if (argc == 3 && (std::string(argv[1]) == "--test-input" || std::string(argv[1]) == "--test-disconnect")) {
            const auto name = juce::String::fromUTF8(argv[2]);
            require(name.isNotEmpty(), "Choose an input by name.");
            inputProbe(name, std::string(argv[1]) == "--test-disconnect");
        }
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
