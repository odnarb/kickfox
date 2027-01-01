#include "Output.h"
#include "Session.h"
#include <chrono>
#include <iostream>

namespace {
using namespace kf;
using namespace juce;
using namespace std::chrono_literals;

template <class Condition>
void waitFor(Condition condition) {
    const auto deadline = std::chrono::steady_clock::now() + 8s;
    while (!condition()) {
        require(std::chrono::steady_clock::now() < deadline, "Timed out waiting for the disk worker");
        std::this_thread::sleep_for(1ms);
    }
}

// Exercise the production JUCE listener, callback and command boundary without
// opening hardware. Enumerations are independent of the device already open.
struct Interface {
    struct Type;
    Type* driver = nullptr;
    AudioIODeviceCallback* callback = nullptr;
    bool input = true, output = true, running = false;

    struct Device final : AudioIODevice {
        Interface& state;
        BigInteger inputs, outputs;
        explicit Device(Interface& s) : AudioIODevice("Stereo", "Test"), state(s) {}
        StringArray getOutputChannelNames() override { return {"L","R"}; }
        StringArray getInputChannelNames() override { return {"1","2","3","4","5","6","7","8"}; }
        Array<double> getAvailableSampleRates() override { return {48000.}; }
        Array<int> getAvailableBufferSizes() override { return {480}; }
        int getDefaultBufferSize() override { return 480; }
        String open(const BigInteger& in, const BigInteger& out, double hz, int) override {
            require(hz == 48000, "Unexpected sample rate");
            inputs = in;
            outputs = out;
            return {};
        }
        void close() override { stop(); }
        bool isOpen() override { return true; }
        void start(AudioIODeviceCallback* callback) override {
            state.callback = callback;
            callback->audioDeviceAboutToStart(this);
            state.running = true;
        }
        void stop() override {
            if (state.callback) state.callback->audioDeviceStopped();
            state.callback = nullptr;
            state.running = false;
        }
        bool isPlaying() override { return state.running; }
        String getLastError() override { return {}; }
        int getCurrentBufferSizeSamples() override { return 480; }
        double getCurrentSampleRate() override { return 48000; }
        int getCurrentBitDepth() override { return 24; }
        BigInteger getActiveOutputChannels() const override { return outputs; }
        BigInteger getActiveInputChannels() const override { return inputs; }
        int getOutputLatencyInSamples() override { return 0; }
        int getInputLatencyInSamples() override { return 0; }
    };

    struct Type final : AudioIODeviceType {
        Interface& state;
        explicit Type(Interface& s) : AudioIODeviceType("Test"), state(s) {}
        ~Type() override { if (state.driver == this) state.driver = nullptr; }
        void scanForDevices() override {}
        StringArray getDeviceNames(bool in) const override {
            if (in ? !state.input : !state.output) return {};
            return {in ? "Inputs" : "Stereo"};
        }
        int getDefaultDeviceIndex(bool) const override { return 0; }
        int getIndexOfDevice(AudioIODevice*, bool in) const override { return getDeviceNames(in).isEmpty() ? -1 : 0; }
        bool hasSeparateInputsAndOutputs() const override { return true; }
        AudioIODevice* createDevice(const String&, const String&) override {
            state.driver = this;
            return new Device(state);
        }
        void changed() { callDeviceChangeListeners(); }
    };

    Transport transport;
    Output audio;
    explicit Interface(Capture::OpenChannel open = Capture::temporaryChannel)
        : audio(transport, std::move(open), [this](bool, auto) { return std::make_unique<Type>(*this); }) {
        command(R"({"op":"configureAudio","input":"Inputs","output":"Stereo","buffer":0})");
    }
    var command(var request) {
        var result(new DynamicObject);
        audio.command(request.isString() ? JSON::parse(request.toString()) : request, *result.getDynamicObject(), false);
        return result;
    }
    var start(int count, int frames) {
        auto request = JSON::parse(R"({"op":"recordStart","startFrame":123,"draftId":"00000000-1111-2222-3333-444444444444"})");
        Array<var> armed;
        for (int ch = 0; ch < count; ++ch) armed.add(count == 2 ? 1 + ch * 2 : ch + 1);
        request.getDynamicObject()->setProperty("armed", armed);
        request.getDynamicObject()->setProperty("capacity", frames);
        return command(request);
    }
    var status() { return command(R"({"op":"recordStatus"})"); }
    var stop(bool discard = false) {
        return command(discard ? R"({"op":"recordCancel","poll":true})" : R"({"op":"recordStop","poll":true})");
    }
    var settle(bool discard = false) {
        var result;
        waitFor([&] { result = stop(discard); return !bool(result["draining"]); });
        return result;
    }
    void take(const char* op, const var& id) {
        var request(new DynamicObject);
        request.getDynamicObject()->setProperty("op", op);
        request.getDynamicObject()->setProperty("takeId", id);
        command(request);
    }
    // Different exact, bounded values on each input, changing on every frame.
    static float sample(int channel, int frame) { return ((channel << 20) + (frame % 1048576)) / 8388608.f; }
    void send(int channels, int at) {
        require(callback != nullptr, "Missing callback");
        float input[8][480], stereo[2][480];
        const float* ins[8];
        float* outs[] = {stereo[0], stereo[1]};
        for (int ch = 0; ch < channels; ++ch) {
            ins[ch] = input[ch];
            for (int i = 0; i < 480; ++i) input[ch][i] = sample(ch, at+i);
        }
        for (auto& side : stereo) std::fill_n(side, 480, 1.f);
        callback->audioDeviceIOCallbackWithContext(ins, channels, outs, 2, 480, {});
        for (auto& side : stereo)
            for (auto v : side) require(v == 0, "Input was monitored");
    }
    void verify(int channels, int frames, const String& id = {}) {
        std::vector<float> data(rate);
        for (int ch = 0; ch < channels; ++ch)
            for (int at = 0; at < frames; at += rate) {
                const auto n = std::min(frames - at, rate);
                audio.readRecording(ch, at, data.data(), n, id);
                for (int i = 0; i < n; ++i)
                    require(data[i] == sample(ch, at+i), "Gap, duplication or changed input order");
            }
    }
};

void disconnect(const File& root) {
    Interface f;
    f.audio.setTakeFolder(root);
    const auto id = f.start(2, rate)["takeId"];
    f.send(2, 0);
    f.driver->changed(); // An unrelated device appeared.
    f.audio.tick();
    require(f.running && !bool(f.status()["interrupted"]), "Unrelated hot-plug stopped the take");
    f.send(2, 480);
    f.input = false;
    f.driver->changed();
    f.audio.tick();
    require(!f.running && bool(f.status()["interrupted"]), "Missing input not detected");
    const auto end = f.settle();
    require(int(end["frames"]) == 960 && end["warning"].toString().contains("interrupted"),
            "Lost partial take warning or length");
    f.take("takeRelease", id);
    const auto takes = f.command(R"({"op":"takeList"})")["takes"];
    require(takes.size() == 1 && int(takes[0]["frames"]) == 960 && int(takes[0]["startFrame"]) == 123 &&
            int(takes[0]["armed"][1]) == 3, "Incomplete recording was not recoverable");
    f.take("takeClaim", id);
    f.verify(2, 960, id.toString());
    f.take("takeErase", id);

    bool refused = false;
    try { f.start(2, rate); } catch (const std::runtime_error&) { refused = true; }
    require(refused && !f.running, "Silently opened a substitute device");
    f.input = true;
    for (int cause = 0; cause < 6; ++cause) {
        f.start(2, rate);
        f.send(2, 0);
        f.audio.tick(10);
        switch (cause) {
            case 0: f.callback->audioDeviceError("Driver lost"); break;
            case 1: f.callback->audioDeviceStopped(); break;
            case 2: f.running = false; break;
            case 3: f.audio.tick(2010); break; // Driver still claims to be running.
            case 4: f.output = false; f.driver->changed(); break;
            case 5: f.send(1, 480); break; // One input disappeared.
        }
        f.audio.tick(201);
        require(!f.callback && bool(f.status()["interrupted"]), "Missed a recording interruption");
        const auto result = f.settle();
        require(int(result["frames"]) == 480 && result["warning"].toString().isNotEmpty(), "Lost aligned prefix");
        f.settle(true);
        f.output = true;
    }
    f.start(2, rate);
    f.send(2, 0);
    require(f.settle()["warning"].toString().isEmpty(), "Interruption leaked to the next take");
    f.settle(true);
    f.audio.open();
    f.input = false;
    f.driver->changed();
    f.audio.tick();
    require(!f.audio.failed(), "Input loss affected output-only playback");
    f.output = false;
    f.driver->changed();
    f.audio.tick();
    require(f.audio.failed(), "Missed output loss");
    f.audio.close();
    f.output = true;
    f.audio.open();
    require(!f.audio.failed() && f.running, "Output could not reopen");
    std::cout << "Device loss, hot-plug, callback timeout, recoverable inputs 1+3 and reopen passed.\n";
}

// Hold a single lane at a deterministic write boundary. Other lanes use
// ordinary temporary files. Backlog is measured in audio frames, so a busy
// test machine cannot shorten or extend the simulated stall.
struct SlowChannel final : Capture::Channel {
    std::unique_ptr<Capture::Channel> file = Capture::temporaryChannel();
    std::atomic<bool> blocked {false}, waiting {false};
    bool fail = false;
    int written = 0;
    bool append(const float* data, int count) noexcept override {
        if (blocked) {
            waiting = true;
            const auto deadline = std::chrono::steady_clock::now() + 5s;
            while (blocked) {
                if (std::chrono::steady_clock::now() > deadline) return false;
                std::this_thread::sleep_for(1ms);
            }
            waiting = false;
        }
        if (fail && written >= 4096) return false;
        written += count;
        return file->append(data, count);
    }
    bool read(int offset, float* data, int count) override { return file->read(offset, data, count); }
};

void stress() {
    constexpr int inputs = 8, queue = Capture::queueFrames;
    SlowChannel* slow = nullptr;
    int index = 0;
    Interface f([&]() -> std::unique_ptr<Capture::Channel> {
        if (index++ % inputs != 5) return Capture::temporaryChannel();
        auto channel = std::make_unique<SlowChannel>();
        slow = channel.get();
        return channel;
    });
    int at = 0;
    auto fill = [&] {
        slow->blocked = true;
        for (int i = 0; i < queue; i += 480) {
            f.send(inputs, at);
            at += 480;
        }
        waitFor([&] { return slow->waiting.load(); });
        const auto s = f.status();
        require(int(s["frames"]) == at && int(s["saved"]) == at - queue && !bool(s["interrupted"]),
                "Queue stopped before its bound or published a partial block");
    };
    f.start(inputs, 61*rate);
    for (int cycle = 0; cycle < 30; ++cycle) {
        fill();
        slow->blocked = false;
        waitFor([&] { return int(f.status()["saved"]) == at; });
    }
    auto complete = f.settle();
    require(int(complete["frames"]) == 60*rate && complete["warning"].toString().isEmpty(),
            "Wrong sustained recording length");
    f.verify(inputs, at);
    f.settle(true);
    std::cout << "Verified 60 seconds x 8 inputs, 30 full writer stalls, 23040000 samples.\n";
    for (int action = 0; action < 4; ++action) {
        f.start(inputs, 2*queue);
        at = 0;
        slow->fail = action == 3;
        fill();
        if (action == 0) f.send(inputs, at); // One more callback would overflow.
        if (action == 1) f.callback->audioDeviceError("Input gone");
        f.audio.tick();
        const bool cancel = action == 2;
        const auto pending = f.stop(cancel);
        require(bool(pending["draining"]) && !f.callback && int(pending["saved"]) == 0,
                "Device still active or window thread blocked on slow writer");
        slow->blocked = false;
        const auto result = f.settle(cancel);
        if (cancel) continue;
        const auto frames = int(result["frames"]);
        const auto warning = result["warning"].toString();
        if (action == 3)
            require(frames >= 4096 && frames < 8192 && warning.contains("write failed"),
                    "Did not stop at the last aligned write");
        else
            require(frames == queue && warning.contains(action == 0 ? "keep up" : "interrupted"),
                    "Incorrect interruption warning or lost queued audio");
        f.verify(inputs, frames);
        f.settle(true);
    }
    std::cout << "Overflow, disconnect during drain, cancel and channel-six write failure passed.\n";
}
}

int main() {
    try {
        const auto root = juce::File::getSpecialLocation(juce::File::tempDirectory)
            .getChildFile("Kickfox-stress-" + juce::Uuid().toString());
        disconnect(root);
        kf::require(root.deleteFile(), "Recovery files leaked");
        stress();
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
