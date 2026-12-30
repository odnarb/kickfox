#include "Output.h"
#include <stdexcept>

namespace kf {
using Driver = std::unique_ptr<juce::AudioIODeviceType>;
using Mode = juce::WASAPIDeviceMode;

juce::StringArray Output::names() {
    Driver type(juce::AudioIODeviceType::createAudioIODeviceType_WASAPI(Mode::shared));
    if (!type) return {};
    type->scanForDevices();
    return type->getDeviceNames();
}

void Output::open() {
    if (device && device->isPlaying() && !interrupted) return;
    close();
    for (auto mode : {Mode::sharedLowLatency, Mode::shared}) {
        Driver type(juce::AudioIODeviceType::createAudioIODeviceType_WASAPI(mode));
        if (!type) continue;
        type->scanForDevices();
        auto outputs = type->getDeviceNames();
        auto name = selected.isNotEmpty() ? selected : outputs[type->getDefaultDeviceIndex(false)];
        if (name.isEmpty() || !outputs.contains(name)) continue;
        std::unique_ptr<juce::AudioIODevice> next(type->createDevice(name, {}));
        if (!next) continue;
        juce::BigInteger channels;
        channels.setRange(0, 2, true);
        const int block = mode == Mode::sharedLowLatency ? 256 : 0;
        if (next->open({}, channels, rate, block).isNotEmpty() ||
            next->getCurrentSampleRate() != rate ||
            next->getActiveOutputChannels().countNumberOfSetBits() < 2) continue;
        driver = std::move(type);
        device = std::move(next);
        driver->addListener(this);
        device->start(this);
        if (device->isPlaying()) return;
        close();
    }
    throw std::runtime_error("Cannot open a stereo 48 kHz output. Check the headphones menu and Windows sound settings.");
}

void Output::close() {
    if (driver) driver->removeListener(this);
    if (device) { device->stop(); device->close(); }
    device.reset();
    driver.reset();
    transport.reset();
    interrupted = false;
}

void Output::audioDeviceIOCallbackWithContext(const float* const*, int, float* const* outputs,
                                              int channels, int count, const juce::AudioIODeviceCallbackContext&) {
    if (channels < 2 || !outputs[0] || !outputs[1]) interrupted = true;
    const bool silent = interrupted.load();
    for (int ch = silent ? 0 : 2; ch < channels; ++ch)
        if (outputs[ch]) std::fill_n(outputs[ch], count, 0.f);
    if (!silent) transport.pull(outputs[0], outputs[1], count);
}
}
