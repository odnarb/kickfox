#pragma once
#include "TakeStore.h"
#include <juce_audio_devices/juce_audio_devices.h>

namespace kf {
// No device is opened at launch, during import, or for an offline bounce.
class Output final : private juce::AudioIODeviceCallback,
                     private juce::AudioIODeviceType::Listener {
public:
    using Driver = std::unique_ptr<juce::AudioIODeviceType>;
    using CreateDriver = std::function<Driver(bool, juce::WASAPIDeviceMode)>;
    explicit Output(Transport& t, Capture::OpenChannel openChannel = Capture::temporaryChannel, CreateDriver create = {})
        : transport(t), openChannel(std::move(openChannel)), createDriver(std::move(create)) {}
    ~Output() override { close(); }
    juce::StringArray names();
    juce::String selected;
    void selectOutput(const juce::String&);
    void open();
    void tick(juce::uint32 now = juce::Time::getMillisecondCounter());
    void close();
    bool failed() const { return interrupted.load() && !capture; }
    void command(const juce::var&, juce::DynamicObject&, bool test);
    void setTakeFolder(const juce::File& folder) { takes.setRoot(folder); persistent = true; }
    void readRecording(int channel, int offset, float* target, int count, const juce::String& takeId = {});
private:
    Driver scan(bool useAsio, juce::WASAPIDeviceMode mode = juce::WASAPIDeviceMode::shared);
    void start(const juce::BigInteger& inputs);
    void stopDevice();
    void status(juce::DynamicObject&);
    void audioDeviceIOCallbackWithContext(const float* const*, int, float* const*, int, int,
                                         const juce::AudioIODeviceCallbackContext&) override;
    void audioDeviceAboutToStart(juce::AudioIODevice*) override {}
    void audioDeviceStopped() override { interrupted = true; }
    void audioDeviceError(const juce::String&) override { interrupted = true; }
    void audioDeviceListChanged() override { devicesChanged = true; }
    std::atomic<bool> interrupted {false}, devicesChanged {false}, receivedAudio {false};
    juce::uint32 lastCallback = 0;
    Transport& transport;
    Capture::OpenChannel openChannel;
    CreateDriver createDriver;
    TakeStore takes;
    bool persistent = false;
    bool asio = false;
    int buffer = 0;
    juce::String input;
    std::unique_ptr<Capture> capture;
    std::unique_ptr<juce::AudioIODeviceType> driver;
    std::unique_ptr<juce::AudioIODevice> device;
};
}
