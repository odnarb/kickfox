// Each selected effect runs in its own short-lived process. No plug-in code
// is loaded on Studio's audio or window thread. The helper supplies the path.
#include <juce_audio_processors_headless/juce_audio_processors_headless.h>
#include <juce_audio_formats/juce_audio_formats.h>
#include <cmath>
#include <stdexcept>

using namespace juce;
namespace {
constexpr int rate = 48000, block = 512;
void check(bool ok, String why) { if (!ok) throw std::runtime_error(why.toStdString()); }
void render(AudioPluginInstance& effect, const File& dir) {
    WavAudioFormat wav;
    const auto input = dir.getChildFile("in.wav");
    std::unique_ptr<AudioFormatReader> reader(wav.createReaderFor(input.createInputStream().release(), true));
    check(reader && reader->numChannels == 2 && reader->sampleRate == rate &&
        reader->lengthInSamples > 0 && reader->lengthInSamples <= 1200 * rate, "Invalid effect input.");
    auto output = dir.getChildFile("out.wav").createOutputStream();
    check(output && output->openedOk(), "Cannot write effect output.");
    std::unique_ptr<AudioFormatWriter> writer(wav.createWriterFor(output.get(), rate, 2, 24, {}, 0));
    check(writer != nullptr, "Cannot create effect audio.");
    output.release();
    effect.setNonRealtime(true);
    effect.prepareToPlay(rate, block);
    const auto latency = effect.getLatencySamples();
    check(latency >= 0 && latency < 10 * rate, "Unsupported effect latency.");
    const auto length = static_cast<int>(reader->lengthInSamples);
    AudioBuffer<float> audio(2, block);
    MidiBuffer midi;
    for (int i = 0; i < length + latency; i += block) {
        audio.clear();
        midi.clear();
        if (i < length)
            check(reader->read(&audio, 0, std::min(block, length-i), i, true, true), "Cannot read source.");
        effect.processBlock(audio, midi);
        int first = std::max(0, latency-i);
        int count = std::min(block, length+latency-i) - first;
        if (count <= 0) continue;
        for (int c = 0; c < 2; ++c)
            for (int j = first; j < first + count; ++j) {
                float sample = audio.getSample(c,j);
                check(std::isfinite(sample) && std::abs(sample) <= 1.00001f, "Effect clipped. Lower its output and retry.");
            }
        check(writer->writeFromAudioSampleBuffer(audio,first,count), "Cannot write processed audio.");
    }
    effect.releaseResources();
}
void run(const String& file, const File& dir) {
    VST3PluginFormatHeadless format;
    OwnedArray<PluginDescription> descriptions;
    format.findAllTypesForFile(descriptions, file);
    const auto job = JSON::parse(dir.getChildFile("job.json"));
    const int index = job["index"];
    var result(new DynamicObject);
    auto& data = *result.getDynamicObject();
    Array<var> choices;
    for (auto* desc : descriptions) choices.add(desc->name);
    check(index >= 0 && index < choices.size(), "No compatible VST3 effect was found.");
    data.setProperty("effects", choices);
    String error;
    auto plugin = format.createInstanceFromDescription(*descriptions[index], rate, block, error);
    check(plugin != nullptr, "The effect could not start. " + error);
    plugin->disableNonMainBuses();
    plugin->setPlayConfigDetails(2, 2, rate, block);
    check(plugin->getTotalNumInputChannels()==2 && plugin->getTotalNumOutputChannels()==2,
          "Choose a stereo audio effect. MIDI-only and sidechain effects are unsupported.");
    auto& params = plugin->getParameters();
    Array<var> info;
    auto* edits = job["values"].getDynamicObject();
    for (int i = 0; i < params.size() && info.size() < 256; ++i) {
        auto* p = params[i];
        if (!p->isAutomatable() || p->isMetaParameter()) continue;
        auto key = String(i);
        if (edits && edits->hasProperty(Identifier(key))) {
            const float value = edits->getProperty(Identifier(key));
            check(value >= 0 && value <= 1, "Parameter outside range.");
            p->setValueNotifyingHost(value);
        }
        var item(new DynamicObject);
        item.getDynamicObject()->setProperty("id",i);
        item.getDynamicObject()->setProperty("name",p->getName(100));
        item.getDynamicObject()->setProperty("value",p->getValue());
        item.getDynamicObject()->setProperty("display",p->getCurrentValueAsText());
        info.add(item);
    }
    data.setProperty("parameters", info);
    if (static_cast<bool>(job["process"])) render(*plugin, dir);
    check(dir.getChildFile("result.json").replaceWithText(JSON::toString(result)), "Cannot save effect metadata.");
}
}
int wmain(int argc, wchar_t** argv) {
    if (argc != 3) return 2;
    ScopedJuceInitialiser_GUI init;
    const File dir{String(argv[2])};
    try { run(argv[1], dir); return 0; }
    catch (const std::exception& e) {
        dir.getChildFile("error.txt").replaceWithText(String::fromUTF8(e.what()));
        return 1;
    }
}
