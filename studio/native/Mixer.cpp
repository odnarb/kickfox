#include "Mixer.h"
#include <algorithm>
#include <array>
#include <cmath>

namespace kf {
namespace {
constexpr double rate = 48000.0;
constexpr int chunk = 512;
constexpr double shelfQ = 0.7071067811865476;

float level(float db) noexcept { return juce::Decibels::decibelsToGain(db); }

float ceiling(float sample) noexcept {
    constexpr float knee = 0.70794578f; // -3 dBFS
    constexpr float span = 0.89125094f - knee; // -1 dBFS sample ceiling
    const float over = std::abs(sample) - knee;
    return over <= 0 ? sample : std::copysign(knee + span * std::tanh(over / span), sample);
}

// Each delay is sized once on the control thread.
struct Delay {
    std::vector<float> data;
    size_t cursor = 0;

    float read() const noexcept { return data[cursor]; }
    void push(float x) noexcept {
        data[cursor] = x;
        if (++cursor == data.size()) cursor = 0;
    }
};

// Evaluate Studio's room impulse as a delay network instead of convolving
// every sample with four 24,960-frame responses.
struct Reflection {
    struct Echo {
        Delay onset, repeat;
        float feedback, sign;
    };
    std::array<Echo, 5> echoes;
    std::array<Delay, 4> diffusion;
    float damped = 0, gain;

    explicit Reflection(int path) {
        constexpr int periods[] = {1223, 1481, 1777, 1951, 2161};
        constexpr int delays[] = {241, 167, 113, 67};
        // 0.8 direct / 0.4 cross, divided by the corresponding impulse L2 norm.
        constexpr float gains[] = {0.49443996f, 0.24815257f, 0.24914623f, 0.49998596f};
        gain = gains[path];
        const int first = (path == 1 || path == 2 ? 793 : 443) + path * 53;
        for (int i = 0; i < 5; ++i) {
            auto& e = echoes[i];
            const int period = periods[i] + 22 * path;
            e.onset.data.resize(first + i * (311 + 14 * path));
            e.repeat.data.resize(period);
            e.feedback = static_cast<float>(std::pow(0.001, period / (rate * 0.425)));
            e.sign = i % 2 ? -1.0f : 1.0f;
        }
        for (int i = 0; i < 4; ++i) diffusion[i].data.resize(delays[i] + 4 * path);
    }

    float tick(float input) noexcept {
        float x = 0;
        for (auto& e : echoes) {
            const float y = e.onset.read() + e.feedback * e.repeat.read();
            e.onset.push(input);
            e.repeat.push(y);
            x += e.sign * y;
        }
        for (auto& line : diffusion) {
            const float y = line.read() - 0.62f * x;
            line.push(x + 0.62f * y);
            x = y;
        }
        damped += 0.52f * (x - damped);
        return damped * gain;
    }
};
} // namespace

struct Mixer::Room {
    Reflection ll{0}, lr{1}, rl{2}, rr{3};
    int remaining = 0;

    void add(float l, float r, float& left, float& right) noexcept {
        // Taper the return after the last send, as in the original 520 ms IR.
        if (l != 0 || r != 0) remaining = 24960;
        const float tail = std::min(1.0f, remaining / 960.0f);
        if (remaining > 0) --remaining;
        left += tail * (ll.tick(l) + rl.tick(r));
        right += tail * (lr.tick(l) + rr.tick(r));
    }
};

struct Mixer::Lane {
    Track clip;
    size_t index;
    float ll = 0, lr = 0, rl = 0, rr = 0;
    float amount, send;
    double power = 0, smoothed = 0;
    std::array<std::array<juce::SingleThreadedIIRFilter, 2>, 3> filters;
    int bands = 0;

    Lane(const Track& t, size_t i) : clip(t), index(i), amount(t.compress * 0.01f), send(t.space * 0.005f) {
        const double fades = static_cast<double>(t.fadeIn) + t.fadeOut;
        if (fades > t.length) {
            clip.fadeIn = static_cast<int>(std::round(t.length * static_cast<double>(t.fadeIn) / fades));
            clip.fadeOut = t.length - clip.fadeIn;
        }
        // Equal-power mono pan. Stereo folds the opposite channel into the panned side.
        const float gain = level(t.gain);
        const double halfPi = juce::MathConstants<double>::halfPi;
        if (t.audio->getNumChannels() == 1) {
            ll = gain * static_cast<float>(std::cos((1 + t.pan) * halfPi / 2));
            lr = gain * static_cast<float>(std::sin((1 + t.pan) * halfPi / 2));
        } else {
            const double angle = std::abs(t.pan) * halfPi;
            ll = rr = gain;
            (t.pan > 0 ? ll : rr) = gain * static_cast<float>(std::cos(angle));
            (t.pan > 0 ? lr : rl) = gain * static_cast<float>(std::sin(angle));
        }
        using EQ = juce::IIRCoefficients;
        auto add = [&](const EQ& c) {
            for (auto& channel : filters[bands++]) channel.setCoefficients(c);
        };
        if (t.low != 0) add(EQ::makeLowShelf(rate, 150, shelfQ, level(t.low)));
        if (t.mid != 0) add(EQ::makePeakFilter(rate, 1000, 1, level(t.mid)));
        if (t.high != 0) add(EQ::makeHighShelf(rate, 6000, shelfQ, level(t.high)));
    }

    float compression(float left, float right) noexcept {
        // Two 9 ms poles smooth stereo energy before the -18 dB, 4:1 soft knee.
        constexpr double alpha = 0.002312137612;
        const double l = std::min(4.0f, std::abs(left));
        const double r = std::min(4.0f, std::abs(right));
        power += alpha * ((l*l + r*r) * 0.5 - power);
        smoothed += alpha * (power - smoothed);
        if (smoothed < 0.00794328235) return 1;
        const double above = 10 * std::log10(smoothed) + 18;
        const double excess = above < 3 ? (above + 3) * (above + 3) / 12 : above;
        return 1 + amount * (level(static_cast<float>(-0.75 * excess)) - 1);
    }

    void add(float* left, float* right, float* wetL, float* wetR,
             int count, int position, float* peaks, int pageOffset) noexcept {
        const auto& t = clip;
        const int offset = pageOffset < 0 ? t.offset : pageOffset;
        const auto* a = t.audio->getReadPointer(0, offset);
        const auto* b = t.audio->getNumChannels() == 2 ? t.audio->getReadPointer(1, offset) : a;
        float peak = 0;
        for (int n = 0; n < count; ++n) {
            const int frame = position + n - t.start;
            float x = 0, y = 0;
            if (frame >= 0 && frame < t.length) {
                float fade = 1;
                if (frame < t.fadeIn) fade = static_cast<float>(frame) / t.fadeIn;
                else if (frame > t.length - t.fadeOut) fade = static_cast<float>(t.length - frame) / t.fadeOut;
                const int sample = pageOffset < 0 ? frame : n;
                x = a[sample] * fade;
                y = b[sample] * fade;
            }
            for (int k = 0; k < bands; ++k) {
                x = filters[k][0].processSingleSampleRaw(x);
                y = filters[k][1].processSingleSampleRaw(y);
            }
            const float gain = amount > 0 ? compression(x, y) : 1.0f;
            const float l = gain * (ll*x + rl*y);
            const float r = gain * (lr*x + rr*y);
            left[n] += l;
            right[n] += r;
            peak = std::max(peak, std::max(std::abs(l), std::abs(r)));
            if (send > 0) {
                wetL[n] += send * l;
                wetR[n] += send * r;
            }
        }
        if (peaks) peaks[index] = std::max(peaks[index], peak);
    }
};

Mixer::Mixer(const Mix& mix)
    : master(level(mix.master)), monitor(level(mix.monitor)), limit(mix.limit) {
    const bool solo = std::any_of(mix.tracks.begin(), mix.tracks.end(), [](const Track& t) { return t.solo; });
    lanes.reserve(mix.tracks.size());
    for (size_t i = 0; i < mix.tracks.size(); ++i) {
        const auto& t = mix.tracks[i];
        if (t.mute || (solo && !t.solo)) continue;
        lanes.emplace_back(t, i);
        if (t.space > 0 && !room) room = std::make_unique<Room>();
    }
}

Mixer::~Mixer() = default;

void Mixer::process(float* left, float* right, int count, int position, float* peaks, bool paged) noexcept {
    juce::ScopedNoDenormals guard;
    float wetL[chunk], wetR[chunk];
    const int start = position;
    while (count > 0) {
        const int size = std::min(chunk, count);
        juce::FloatVectorOperations::clear(left, size);
        juce::FloatVectorOperations::clear(right, size);
        if (room) {
            juce::FloatVectorOperations::clear(wetL, size);
            juce::FloatVectorOperations::clear(wetR, size);
        }
        for (auto& lane : lanes) lane.add(left, right, wetL, wetR, size, position, peaks,
                                        paged ? position - start : -1);
        for (int i = 0; i < size; ++i) {
            if (room) room->add(wetL[i], wetR[i], left[i], right[i]);
            const float l = left[i] * master;
            const float r = right[i] * master;
            left[i] = monitor * (limit ? ceiling(l) : l);
            right[i] = monitor * (limit ? ceiling(r) : r);
        }
        position += size;
        left += size;
        right += size;
        count -= size;
    }
}

} // namespace kf
