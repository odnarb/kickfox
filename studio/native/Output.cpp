#include "Output.h"
#include "Session.h"

namespace kf {
using namespace juce;
namespace {
using Mode = WASAPIDeviceMode;
using Driver = std::unique_ptr<AudioIODeviceType>;

Driver scan(bool asio, Mode mode = Mode::shared) {
    Driver type(asio ? AudioIODeviceType::createAudioIODeviceType_ASIO()
                     : AudioIODeviceType::createAudioIODeviceType_WASAPI(mode));
    if (type) type->scanForDevices();
    return type;
}

Array<var> list(const StringArray& names) {
    Array<var> a;
    for (auto& name : names) a.add(name);
    return a;
}
}

StringArray Output::names() {
    auto type = scan(false);
    return type ? type->getDeviceNames() : StringArray{};
}

void Output::selectOutput(const String& name) {
    require(!capture, "Finish recording before switching devices.");
    close();
    asio = false;
    selected = name;
}

void Output::open() {
    require(!capture, "Finish recording before starting playback.");
    if (device && device->isPlaying() && !interrupted) return;
    close();
    start({});
}

void Output::start(const BigInteger& inputs) {
    const bool recording = !inputs.isZero();
    for (auto mode : {Mode::sharedLowLatency, Mode::shared}) {
        if (asio && mode == Mode::shared) break;
        auto type = scan(asio, mode);
        if (!type) continue;
        const auto outputs = type->getDeviceNames();
        const auto name = selected.isNotEmpty() ? selected : outputs[type->getDefaultDeviceIndex(false)];
        if (name.isEmpty() || !outputs.contains(name)) continue;
        const auto source = recording ? (asio ? name : input) : String{};
        if (recording && !type->getDeviceNames(true).contains(source)) continue;
        std::unique_ptr<AudioIODevice> next(type->createDevice(name, source));
        if (!next) continue;
        if (recording && inputs.getHighestBit() >= next->getInputChannelNames().size()) continue;
        BigInteger channels;
        channels.setRange(0, 2, true);
        const int block = buffer ? buffer : (!asio && mode == Mode::sharedLowLatency ? 256 : 0);
        if (next->open(inputs, channels, rate, block).isNotEmpty() ||
            next->getCurrentSampleRate() != rate ||
            next->getActiveInputChannels() != inputs ||
            next->getActiveOutputChannels().countNumberOfSetBits() < 2) continue;
        driver = std::move(type);
        device = std::move(next);
        driver->addListener(this);
        device->start(this);
        if (device->isPlaying()) return;
        stopDevice();
        interrupted = false;
    }
    throw std::runtime_error(recording
        ? "Cannot record at 48 kHz. Check input permission, armed channel numbers, stereo output and buffer size."
        : "Cannot open stereo output at 48 kHz. Check the device and buffer size in Audio settings.");
}

void Output::stopDevice() {
    if (driver) driver->removeListener(this);
    if (device) { device->stop(); device->close(); }
    device.reset();
    driver.reset();
    transport.reset();
}

void Output::close() {
    stopDevice();
    capture.reset();
    takes.release();
    interrupted = false;
}

void Output::tick() {
    if (capture && device && (interrupted || capture->failed() || capture->full())) {
        const bool fault = interrupted.load();
        stopDevice();
        interrupted = fault;
    }
}

void Output::status(DynamicObject& result) {
    result.setProperty("active", device != nullptr);
    if (!device) return;
    result.setProperty("driver", driver->getTypeName());
    result.setProperty("actualBuffer", device->getCurrentBufferSizeSamples());
    result.setProperty("inputLatency", device->getInputLatencyInSamples());
    result.setProperty("outputLatency", device->getOutputLatencyInSamples());
    result.setProperty("xruns", device->getXRunCount());
}

void Output::command(const var& request, DynamicObject& result, bool test) {
    const auto op = request["op"].toString();
    if (op == "audioSettings" || op == "configureAudio") {
        const bool apply = op == "configureAudio";
        const bool useAsio = request.hasProperty("asio") ? (bool)request["asio"] : asio;
        auto type = test ? Driver{} : scan(useAsio);
        const auto outs = type ? type->getDeviceNames() : StringArray{};
        const auto ins = type ? type->getDeviceNames(true) : StringArray{};
        if (apply) {
            require(!capture, "Finish recording before switching devices.");
            auto out = request["output"].toString(), in = request["input"].toString();
            const int block = integer(request["buffer"], 0, 4096);
            require(!block || (block >= 32 && !(block & (block - 1))), "Invalid buffer size.");
            require((!useAsio && out.isEmpty()) || outs.contains(out), "Choose an available output.");
            require(in.isEmpty() || (ins.contains(in) && (!useAsio || in == out)), "Choose an available input.");
            close();
            selected = out;
            input = in;
            buffer = block;
            asio = useAsio;
        }
        result.setProperty("outputs", list(outs));
        result.setProperty("inputs", list(ins));
        result.setProperty("asio", useAsio);
        result.setProperty("output", useAsio == asio ? selected : String{});
        result.setProperty("input", useAsio == asio ? input : String{});
        result.setProperty("buffer", buffer);
        status(result);
    } else if (op == "recordStart") {
        require(!test && !capture && takes.activeId().isEmpty() && input.isNotEmpty(), "Select a recording input first.");
        const auto* armed = request["armed"].getArray();
        require(armed && armed->size() >= 1 && armed->size() <= Capture::maxInputs, "Arm 1 to 8 inputs.");
        BigInteger inputs;
        std::vector<int> numbers;
        for (auto& item : *armed) {
            int ch = integer(item, 1, 64) - 1;
            require(ch > inputs.getHighestBit(), "Input channels must be in order and unique.");
            inputs.setBit(ch);
            numbers.push_back(ch + 1);
        }
        const int capacity = integer(request["capacity"], rate / 100,
                                     std::min(maxFrames, Capture::maxSamples / armed->size()));
        close();
        try {
            auto open = openChannel;
            if (persistent) {
                const int frame = integer(request["startFrame"], 0, maxFrames-capacity);
                result.setProperty("takeId", takes.begin(request["draftId"].toString(), frame, numbers, capacity));
                open = [this] { return takes.openChannel(); };
            }
            capture = std::make_unique<Capture>(armed->size(), capacity, open);
            start(inputs);
            status(result);
        } catch (...) {
            stopDevice();
            const bool empty = !capture || capture->frames() < rate/100;
            capture.reset();
            if (empty && takes.activeId().isNotEmpty()) takes.erase();
            else takes.release();
            interrupted = false;
            throw;
        }
    } else if (op == "recordStatus") {
        require(capture != nullptr, "No recording is active.");
        result.setProperty("frames", capture->frames());
        result.setProperty("full", capture->full());
        result.setProperty("interrupted", interrupted.load() || capture->failed());
        result.setProperty("levels", capture->levels());
        status(result);
    } else if (op == "recordStop") {
        require(capture != nullptr, "No recording is active.");
        const bool fault = interrupted.load();
        stopDevice();
        interrupted = false;
        result.setProperty("frames", capture->finish());
        result.setProperty("channels", capture->channels());
        result.setProperty("warning", capture->failed() ? capture->warning() :
                           fault ? String("The input device was interrupted.") : String{});
    } else if (op == "recordCancel") {
        if (capture) {
            stopDevice();
            capture.reset();
            interrupted = false;
            if (takes.activeId().isNotEmpty()) takes.erase();
        }
    } else if (op == "takeList") {
        result.setProperty("takes", takes.list());
    } else if (op == "takeClaim") {
        require(!capture && takes.activeId().isEmpty(), "Finish the current take first.");
        result.setProperty("take", takes.claim(identifier(request["takeId"])));
    } else if (op == "takeErase" || op == "takeRelease") {
        require(takes.activeId() == identifier(request["takeId"]), "This recording has changed.");
        if (capture) {
            stopDevice();
            capture.reset();
            interrupted = false;
        }
        if (op == "takeErase") takes.erase();
        else takes.release();
    } else throw std::runtime_error("Unknown device command.");
}

void Output::readRecording(int channel, int offset, float* target, int count, const String& takeId) {
    require(takes.activeId() == takeId, "This recording has changed.");
    if (capture) {
        require(!device, "Stop the recording before reading it.");
        capture->read(channel, offset, target, count);
    } else {
        require(takeId.isNotEmpty(), "Select a recording to recover.");
        takes.read(channel, offset, target, count);
    }
}

void Output::audioDeviceIOCallbackWithContext(const float* const* inputs, int inputCount,
                                              float* const* outputs, int channels, int count,
                                              const AudioIODeviceCallbackContext&) {
    if (channels < 2 || !outputs[0] || !outputs[1]) interrupted = true;
    const bool silent = interrupted.load() || capture != nullptr;
    for (int ch = silent ? 0 : 2; ch < channels; ++ch)
        if (outputs[ch]) std::fill_n(outputs[ch], count, 0.f);
    if (!silent) transport.pull(outputs[0], outputs[1], count);
    if (capture && !interrupted && !capture->push(inputs, inputCount, count)) interrupted = true;
}
}
