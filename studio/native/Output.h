#pragma once
#include "Capture.h"
#include <juce_audio_devices/juce_audio_devices.h>

namespace kf {
// No device is opened at launch, during import, or for an offline bounce.
class Output final : private juce::AudioIODeviceCallback,
                     private juce::AudioIODeviceType::Listener {
public:
    explicit Output(Transport& t) : transport(t) {}
    ~Output() override { close(); }
    juce::StringArray names();
    juce::String selected;
    void selectOutput(const juce::String&);
    void open();
    void tick();
    void close();
    bool failed() const { return interrupted.load() && !capture; }
    void command(const juce::var&, juce::DynamicObject&, bool test);
    std::unique_ptr<juce::AudioBuffer<float>> stopRecording();
private:
    void start(const juce::BigInteger& inputs);
    void stopDevice();
    void status(juce::DynamicObject&);
    void audioDeviceIOCallbackWithContext(const float* const*, int, float* const*, int, int,
                                         const juce::AudioIODeviceCallbackContext&) override;
    void audioDeviceAboutToStart(juce::AudioIODevice*) override {}
    void audioDeviceStopped() override { interrupted = true; }
    void audioDeviceError(const juce::String&) override { interrupted = true; }
    void audioDeviceListChanged() override { interrupted = true; }
    std::atomic<bool> interrupted {false};
    Transport& transport;
    bool asio = false;
    int buffer = 0;
    juce::String input;
    std::unique_ptr<Capture> capture;
    std::unique_ptr<juce::AudioIODeviceType> driver;
    std::unique_ptr<juce::AudioIODevice> device;
};
}
