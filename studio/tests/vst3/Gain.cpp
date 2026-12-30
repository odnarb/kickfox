// Offline integration fixture only. A non-block-aligned delay verifies the
// host drains latency correctly at both boundaries of the input file.
#include <juce_audio_processors/juce_audio_processors.h>

class FixtureGain final : public juce::AudioProcessor {
    static constexpr int delay = 37;
    juce::AudioParameterFloat* gain;
    float ring[2][delay] {};
    int position = 0;
public:
    FixtureGain() : AudioProcessor(BusesProperties()
        .withInput("Input", juce::AudioChannelSet::stereo(), true)
        .withOutput("Output", juce::AudioChannelSet::stereo(), true)) {
        addParameter(gain = new juce::AudioParameterFloat(
            juce::ParameterID{"gain", 1}, "Gain", 0.f, 1.f, 1.f));
    }
    const juce::String getName() const override { return "FixtureGain"; }
    void prepareToPlay(double, int) override {
        setLatencySamples(delay);
        position = 0;
        for (auto& channel : ring) std::fill_n(channel, delay, 0.f);
    }
    void releaseResources() override {}
    bool isBusesLayoutSupported(const BusesLayout& b) const override {
        return b.getMainInputChannelSet() == juce::AudioChannelSet::stereo() &&
               b.getMainOutputChannelSet() == juce::AudioChannelSet::stereo();
    }
    void processBlock(juce::AudioBuffer<float>& b, juce::MidiBuffer&) override {
        const float scale = gain->get();
        for (int i = 0; i < b.getNumSamples(); ++i) {
            for (int c = 0; c < 2; ++c) {
                auto& delayed = ring[c][position];
                const float x = b.getSample(c, i);
                b.setSample(c, i, delayed * scale);
                delayed = x;
            }
            position = (position + 1) % delay;
        }
    }
    bool acceptsMidi() const override { return false; }
    bool producesMidi() const override { return false; }
    double getTailLengthSeconds() const override { return 0; }
    bool hasEditor() const override { return false; }
    juce::AudioProcessorEditor* createEditor() override { return nullptr; }
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram(int) override {}
    const juce::String getProgramName(int) override { return {}; }
    void changeProgramName(int, const juce::String&) override {}
    void getStateInformation(juce::MemoryBlock&) override {}
    void setStateInformation(const void*, int) override {}
};

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new FixtureGain(); }
