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

struct Output {
    std::vector<float> l, r;
    std::array<float, 64> peaks{};

    Output(const Mix& mix, int count, int block = 48000, int start = 0)
        : l(count, 99), r(count, 99) {
        Mixer engine(mix);
        for (int i = 0; i < count; i += block)
            engine.process(l.data() + i, r.data() + i, std::min(block, count-i), start+i, peaks.data());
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
} // namespace

int main() {
    try {
        timing();
        routing();
        effects();
        dynamics();
        std::cout << "Studio native mixer checks passed\n";
        return 0;
    } catch (const std::exception& e) {
        std::cerr << e.what() << '\n';
        return 1;
    }
}
