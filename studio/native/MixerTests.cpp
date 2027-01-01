#include "Mixer.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <iostream>
#include <stdexcept>

namespace {
using namespace kf;
using Buffer = juce::AudioBuffer<float>;

void near(float actual, float expected, const char* label, float tolerance = 1e-5f) {
    if (!(std::abs(actual - expected) <= tolerance)) {
        std::cerr << label << " got " << actual << ", expected " << expected << '\n';
        throw std::runtime_error(label);
    }
}

Track constant(int count, float l, float r) {
    auto audio = std::make_shared<Buffer>(2, count);
    std::fill_n(audio->getWritePointer(0), count, l);
    std::fill_n(audio->getWritePointer(1), count, r);
    Track t;
    t.audio = audio;
    t.length = count;
    return t;
}

struct Output : MixMeters {
    std::vector<float> l, r;

    Output(const Mix& mix, int count, int block = 48000, int start = 0)
        : l(count, 99), r(count, 99) {
        Mixer engine(mix);
        for (int i = 0; i < count; i += block)
            engine.process(l.data() + i, r.data() + i, std::min(block, count-i), start+i, start+count, this);
    }
};

void timing() {
    auto a = constant(16, .2f, -.3f), b = constant(16, .4f, .3f);
    a.fadeOut = b.fadeIn = 8;
    b.start = 8;
    Output blend(Mix{{a, b}}, 25, 3);
    for (int i = 0; i <= 8; ++i) {
        near(blend.l[8+i], .2f + .2f*i/8, "left fade");
        near(blend.r[8+i], -.3f + .6f*i/8, "right fade");
    }
    near(blend.r[24], 0, "exclusive end");
    auto mono = std::make_shared<Buffer>(1, 16);
    for (int i = 0; i < 16; ++i) mono->setSample(0, i, i * .1f);
    a.audio = mono;
    a.start = 2;
    a.offset = 4;
    a.length = 8;
    a.fadeIn = 8;
    Output trimmed(Mix{{a}}, 10, 3, 1);
    near(trimmed.l[0], 0, "leading gap");
    near(trimmed.r[3], .6f * .5f * .70710678f, "mono trim and fade");
    near(trimmed.l[5], .8f * .70710678f, "overlapping fades scaled");
    near(trimmed.r[9], 0, "source out");
}

void routing() {
    auto a = constant(4, .2f, -.3f), b = constant(4, 1, 1);
    a.pan = 1;
    a.solo = true;
    a.gain = 6;
    Output solo(Mix{{b, a}, -6, -12}, 6, 2);
    near(solo.l[0], 0, "hard pan");
    near(solo.r[0], -.1f * std::pow(10.f, -.6f), "fold, master and monitor");
    near(solo.peaks[0], 0, "solo isolation");
    near(solo.peaks[1], .1f * std::pow(10.f, .3f), "peak held before master");
    a.mute = true;
    near(Output(Mix{{a, b}}, 4).r[0], 0, "muted solo");
}

void effects() {
    auto tone = std::make_shared<Buffer>(2, 48000);
    tone->clear();
    for (int i = 0; i < 48000; ++i)
        tone->setSample(0, i, .2f * static_cast<float>(std::sin(juce::MathConstants<double>::pi * i / 24)));
    Track t;
    t.audio = tone;
    t.length = 48000;
    t.mid = 6;
    Output eq(Mix{{t}}, 48000);
    near(*std::max_element(eq.l.begin()+24000, eq.l.end()), .2f * std::pow(10.f, .3f), "1 kHz gain", .0005f);
    near(eq.r[12000], 0, "EQ isolation");

    auto impulse = constant(1, 1, 0);
    impulse.space = 100;
    Output room(Mix{{impulse}}, 30000);
    near(room.l[0], 1, "dry impulse");
    near(room.r[0], 0, "dry isolation");
    for (const auto* channel : {&room.l, &room.r}) {
        auto onset = std::find_if(channel->begin()+1, channel->end(), [](float x){ return std::abs(x) > 1e-5f; });
        if (onset < channel->begin()+440 || onset >= channel->begin()+1000 ||
            *std::max_element(channel->begin()+1000, channel->begin()+4000) < .001f)
            throw std::runtime_error("missing early reflections or diffusion");
        for (int i = 26000; i < 30000; ++i) near((*channel)[i], 0, "room decay");
    }
    t.low = 4;
    t.high = -3;
    t.compress = 75;
    t.space = 50;
    Mix chain{{t, impulse}, 8, 0, true};
    Output whole(chain, 48000), parts(chain, 48000, 137);
    if (whole.l != parts.l || whole.r != parts.r || whole.peaks != parts.peaks)
        throw std::runtime_error("DSP changed with block boundaries");
}

void dynamics() {
    auto a = constant(16000, .8f, -.8f);
    a.compress = 100;
    Output linked(Mix{{a}}, 16000);
    const float expected = .8f * std::pow(10.f, -.75f * (20 * std::log10(.8f) + 18) / 20);
    near(linked.l[0], .8f, "no lookahead");
    near(linked.l[12000], expected, "linked compression", .0001f);
    near(linked.r[12000], -expected, "opposite polarity", .0001f);
    a.compress = 0;
    Output loud(Mix{{a}, 18, 0, true}, 1);
    near(loud.l[0], .89125094f, "positive ceiling");
    near(loud.r[0], -.89125094f, "negative ceiling");
    near(Output(Mix{{a}, 18, -6, true}, 1).l[0], std::pow(10.f, -.35f), "monitor after limiter");
    near(Output(Mix{{a}, -6, 0, true}, 1).l[0], .8f * std::pow(10.f, -.3f), "below knee");
}

void adjustable() {
    auto a = constant(16000, 1, -.25f);
    a.compress = 50;
    a.compressor = Track::Compressor{-20, 2, 10, 100};
    Output parallel(Mix{{a}}, a.length);
    const float gain = .5f + .5f * std::pow(10.f, -.5f);
    near(parallel.l.back(), gain, "parallel compression");
    near(parallel.r.back(), -.25f * gain, "stereo link");
    near(parallel.reduction[0], -20 * std::log10(gain), "effective reduction");
    a.compress = 100;
    auto audio = std::make_shared<Buffer>(*a.audio);
    for (int ch : {0, 1}) std::fill_n(audio->getWritePointer(ch, 8000), 8000, .01f);
    a.audio = audio;
    Output full(Mix{{a}}, a.length, 41);
    near(-20 * std::log10(full.l[479]), 10 * (1 - std::exp(-1.f)), "10 ms attack", .0001f);
    near(-20 * std::log10(full.r[12799] / .01f), 10 * std::exp(-1.f), "100 ms release", .0001f);
    a.compressor->ratio = 1;
    near(Output(Mix{{a}}, a.length).reduction[0], 0, "unity ratio");

    // Compare a non-default three-band impulse response with JUCE in series.
    audio->clear();
    audio->setSample(0, 0, .5f);
    a.low = 6; a.lowHz = 300; a.lowQ = 2;
    a.mid = -9; a.midHz = 2500; a.midQ = 3;
    a.high = 9; a.highHz = 12000; a.highQ = .4;
    Output eq(Mix{{a}}, 1024, 19);
    using EQ = juce::IIRCoefficients;
    juce::SingleThreadedIIRFilter low, mid, high;
    low.setCoefficients(EQ::makeLowShelf(48000, 300, 2, juce::Decibels::decibelsToGain(6.f)));
    mid.setCoefficients(EQ::makePeakFilter(48000, 2500, 3, juce::Decibels::decibelsToGain(-9.f)));
    high.setCoefficients(EQ::makeHighShelf(48000, 12000, .4, juce::Decibels::decibelsToGain(9.f)));
    for (int i = 0; i < 1024; ++i) {
        const float x = low.processSingleSampleRaw(i ? 0.f : .5f);
        near(eq.l[i], high.processSingleSampleRaw(mid.processSingleSampleRaw(x)), "parametric EQ");
    }
}

// Direct convolution at 4x, including every zero-padded edge window.
double truePeak(const std::vector<float>& data) {
    double peak = 0;
    for (float x : data) peak = std::max(peak, std::abs(double(x)));
    for (double phase : {.25, .5, .75}) {
        double taps[32], sum = 0;
        for (int i = 0; i < 32; ++i) {
            const double x = (i - 15 - phase) * juce::MathConstants<double>::pi;
            sum += taps[i] = std::sin(x)/x * (.42 + .5*std::cos(x/16) + .08*std::cos(x/8));
        }
        for (int i = -31; i < int(data.size()); ++i) {
            double value = 0;
            for (int j = 0; j < 32; ++j)
                if (i+j >= 0 && i+j < int(data.size())) value += data[i+j] * taps[j];
            peak = std::max(peak, std::abs(value/sum));
        }
    }
    return peak;
}

void limiting() {
    constexpr int n = 16519;
    auto audio = std::make_shared<Buffer>(2, n);
    audio->clear();
    // Samples at +/-0.8 sit below the ceiling. The 12 kHz signal between
    // them peaks above full scale across both DSP and page boundaries.
    for (int i = 3000; i < 5100; ++i) audio->setSample(0, i, i%4 < 2 ? .8f : -.8f);
    audio->setSample(1, 0, .2f);
    audio->setSample(1, 4096, -.25f);
    audio->setSample(1, 8191, 16);
    audio->setSample(1, 8192, 16);
    audio->setSample(1, 11000, .25f);
    audio->setSample(1, n-1, -2);
    Track t;
    t.audio = audio;
    t.length = n;
    Mix mix{{t}, 0, 0, true};
    mix.ceiling = -1;
    mix.limiterRelease = 10;
    Output whole(mix, n), parts(mix, n, 13);
    if (whole.l != parts.l || whole.r != parts.r || whole.peaks != parts.peaks ||
        whole.limiterReduction != parts.limiterReduction)
        throw std::runtime_error("Limiter changed at a block boundary");
    const double ceiling = std::pow(10., -.05);
    const auto peak = truePeak(whole.l);
    if (peak > ceiling || peak < ceiling * .97 || truePeak(whole.r) > ceiling)
        throw std::runtime_error("Intersample ceiling");
    near(whole.r.front(), .2f, "first frame");
    near(whole.r[4096], -.25f * whole.l[4096] / .8f, "linked limiter");
    if (whole.r.back() > -.85f || whole.limiterReduction < 24)
        throw std::runtime_error("Lost final impulse or limiter meter");
    mix.limiterRelease = 1000;
    if (Output(mix, n).r[11000] > whole.r[11000] * .2f)
        throw std::runtime_error("Limiter release");
    mix.limit = false;
    near(Output(mix, n).r[8191], 16, "limiter bypass");
    mix.limit = true;
    mix.tracks[0] = constant(1, .8f, -.3f);
    near(Output(mix, 1).l.front(), .8f, "shorter than lookahead");
}
} // namespace

int main() {
    try {
        timing();
        routing();
        effects();
        dynamics();
        adjustable();
        limiting();
        std::cout << "Studio native mixer checks passed\n";
        return 0;
    } catch (const std::exception& e) {
        std::cerr << e.what() << '\n';
        return 1;
    }
}
