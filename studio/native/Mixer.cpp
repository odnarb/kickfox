#include "Mixer.h"
#include <algorithm>
#include <array>
#include <cmath>

namespace kf {
namespace {
constexpr double rate = 48000.0;
constexpr int chunk = 512;

float level(float db) noexcept { return juce::Decibels::decibelsToGain(db); }
float reductionDb(float gain) noexcept { return -juce::Decibels::gainToDecibels(gain, -180.f); }
double pole(double ms) noexcept { return 1 - std::exp(-1000 / (rate * ms)); }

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

// Match analysis.js at 48 kHz, including its zero-padded first and last
// windows. All channels and fractional phases share one gain envelope.
struct Mixer::Limiter {
    static constexpr int taps = 32, smooth = 225, latency = taps + smooth - 2;
    using Kernel = std::array<double, taps>;
    Kernel quarter {}, half {};
    double margin = 0;
    // Mirror the first 31 slots to keep the interpolation window contiguous.
    using Ring = std::array<float, latency + taps>;
    Ring left {}, right {};
    std::array<double, smooth> history {};
    double target, release, envelope = 1, sum = smooth;
    struct Cap { double gain; int slot; };
    std::array<Cap, latency+1> caps {};
    int cursor = 0, head = 0, first = 0, size = 0;

    Limiter(double db, double ms) : target(std::pow(10., db / 20) * .999999), release(pole(ms)) {
        history.fill(1);
        auto phase = [&](Kernel& h, double offset) {
            double dc = 0;
            for (int i = 0; i < taps; ++i) {
                const double x = juce::MathConstants<double>::pi * (i - 15 - offset);
                const double window = .42 + .5 * std::cos(x/16) + .08 * std::cos(x/8);
                dc += h[i] = window * std::sin(x) / x;
            }
            double weight = 0;
            for (int i = 0; i < taps; ++i) {
                h[i] /= dc;
                weight += std::abs(h[i] * (i - 15));
            }
            margin = std::max(margin, weight / smooth);
        };
        phase(quarter, .25);
        phase(half, .5);
    }

    double detect(const float* window) const noexcept {
        double a = 0, b = 0, c = 0, largest = 0;
        for (int i = 0; i < 16; ++i) {
            const double x = window[i], y = window[31-i];
            a += x * quarter[i] + y * quarter[31-i];
            b += (x + y) * half[i];
            c += y * quarter[i] + x * quarter[31-i];
            largest = std::max(largest, std::max(std::abs(x), std::abs(y)));
        }
        // Each window's gain cap G applies to every term of the moving
        // average for all 32 samples. Consecutive gains differ by <= G/smooth.
        // Relative to the gain at tap 15 (16 for the reversed phase), the
        // interpolation error is therefore bounded by G * largest * margin.
        return std::max(std::abs(double(window[15])),
            std::max({std::abs(a), std::abs(b), std::abs(c)}) + largest * margin);
    }

    float tick(float& l, float& r) noexcept {
        left[cursor] = l;
        right[cursor] = r;
        if (cursor < taps-1) {
            left[cursor+latency+1] = l;
            right[cursor+latency+1] = r;
        }
        if (++cursor > latency) cursor = 0;
        const int start = (cursor + latency + 1 - taps) % (latency + 1);
        const double peak = std::max(detect(left.data()+start), detect(right.data()+start));
        const double cap = peak > target ? target / peak : 1;
        // Sliding minimum, including weaker peaks during a louder transient.
        if (size && caps[first].slot == cursor) {
            first = (first + 1) % (latency+1);
            --size;
        }
        while (size && caps[(first+size-1) % (latency+1)].gain >= cap) --size;
        caps[(first+size) % (latency+1)] = {cap, cursor};
        ++size;
        envelope = std::min(caps[first].gain, envelope + release * (1 - envelope));
        sum += envelope - history[head];
        history[head] = envelope;
        if (++head == smooth) head = 0;
        const auto gain = static_cast<float>(sum / smooth);
        l = gain * left[cursor];
        r = gain * right[cursor];
        return gain;
    }
};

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
    double attack = 0, release = 0, slope = 0;
    struct Reading { float peak = 0, gain = 1; };
    std::vector<Reading> delay;
    size_t cursor = 0;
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
        if (t.low != 0) add(EQ::makeLowShelf(rate, t.lowHz, t.lowQ, level(t.low)));
        if (t.mid != 0) add(EQ::makePeakFilter(rate, t.midHz, t.midQ, level(t.mid)));
        if (t.high != 0) add(EQ::makeHighShelf(rate, t.highHz, t.highQ, level(t.high)));
        if (t.compressor) {
            attack = pole(t.compressor->attack);
            release = pole(t.compressor->release);
            slope = 1 - 1 / t.compressor->ratio;
        }
    }

    float compression(float left, float right) noexcept {
        if (clip.compressor) {
            // Smooth requested reduction in dB. Both channels follow the
            // louder side, then mix the compressed and dry signals in phase.
            const float peak = std::max(std::abs(left), std::abs(right));
            const double over = juce::Decibels::gainToDecibels(peak) - clip.compressor->threshold;
            const double target = slope * std::max(0., over);
            smoothed += (target > smoothed ? attack : release) * (target - smoothed);
            return 1 - amount + amount * level(static_cast<float>(-smoothed));
        }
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

    void add(float* left, float* right, float* wetL, float* wetR, int count, int position,
             MixMeters* meters, int pageOffset, bool padding) noexcept {
        const auto& t = clip;
        const int offset = pageOffset < 0 ? t.offset : pageOffset;
        const auto* a = t.audio->getReadPointer(0, offset);
        const auto* b = t.audio->getNumChannels() == 2 ? t.audio->getReadPointer(1, offset) : a;
        Reading held;
        auto meter = [&](Reading sample) {
            if (!delay.empty()) {
                std::swap(delay[cursor], sample);
                if (++cursor == delay.size()) cursor = 0;
            }
            held.peak = std::max(held.peak, sample.peak);
            held.gain = std::min(held.gain, sample.gain);
        };
        for (int n = 0; n < count; ++n) {
            if (padding) {
                if (meters) meter({});
                continue;
            }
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
            if (meters) meter({std::max(std::abs(l), std::abs(r)), gain});
            if (send > 0) {
                wetL[n] += send * l;
                wetR[n] += send * r;
            }
        }
        if (meters) {
            meters->peaks[index] = std::max(meters->peaks[index], held.peak);
            meters->reduction[index] = std::max(meters->reduction[index], reductionDb(held.gain));
        }
    }
};

Mixer::Mixer(const Mix& mix)
    : master(level(mix.master)), monitor(level(mix.monitor)), limit(mix.limit) {
    if (limit && mix.ceiling) limiter = std::make_unique<Limiter>(*mix.ceiling, mix.limiterRelease);
    const bool solo = std::any_of(mix.tracks.begin(), mix.tracks.end(), [](const Track& t) { return t.solo; });
    lanes.reserve(mix.tracks.size());
    for (size_t i = 0; i < mix.tracks.size(); ++i) {
        const auto& t = mix.tracks[i];
        if (t.mute || (solo && !t.solo)) continue;
        lanes.emplace_back(t, i);
        if (limiter) lanes.back().delay.resize(Limiter::latency);
        if (t.space > 0 && !room) room = std::make_unique<Room>();
    }
}

Mixer::~Mixer() = default;

int Mixer::process(float* left, float* right, int count, int position, int stop,
                   MixMeters* meters, MixPages* pages, int loopStart) {
    juce::ScopedNoDenormals guard;
    // Prime once, including on seeks. A stalled device reader may resume
    // halfway through priming without advancing the audible timeline.
    float discardL[Limiter::latency], discardR[Limiter::latency];
    const int latency = limiter ? Limiter::latency : 0;
    int done = 0;
    while (done < count) {
        int frame = position + done + primed;
        if (frame >= stop && loopStart >= 0)
            frame = loopStart + (frame - stop) % (stop - loopStart);
        const bool padding = frame >= stop;
        const bool warm = primed < latency;
        int n = warm ? latency - primed : count - done;
        if (!padding) {
            n = std::min(n, stop - frame);
            if (pages) {
                n = pages->prepare(frame, n, meters != nullptr);
                if (n <= 0) return done ? done : n;
            }
        }
        mixBlock(warm ? discardL : left + done, warm ? discardR : right + done,
                 n, frame, meters, pages != nullptr, padding);
        if (warm) primed += n;
        else done += n;
    }
    return done;
}

void Mixer::mixBlock(float* left, float* right, int count, int position,
                     MixMeters* meters, bool paged, bool padding) noexcept {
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
        for (auto& lane : lanes) lane.add(left, right, wetL, wetR, size, position, meters,
                                         paged ? position - start : -1, padding);
        float minimum = 1;
        for (int i = 0; i < size; ++i) {
            if (room && !padding) room->add(wetL[i], wetR[i], left[i], right[i]);
            float l = left[i] * master;
            float r = right[i] * master;
            if (limiter) {
                const float gain = limiter->tick(l, r);
                if (primed == Limiter::latency) minimum = std::min(minimum, gain);
            } else if (limit) {
                const float peak = std::max(std::abs(l), std::abs(r));
                l = ceiling(l);
                r = ceiling(r);
                if (meters && peak > 0)
                    minimum = std::min(minimum, std::max(std::abs(l), std::abs(r)) / peak);
            }
            left[i] = monitor * l;
            right[i] = monitor * r;
        }
        if (meters) meters->limiterReduction = std::max(meters->limiterReduction, reductionDb(minimum));
        position += size;
        left += size;
        right += size;
        count -= size;
    }
}

} // namespace kf
