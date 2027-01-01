#pragma once

#include <juce_audio_basics/juce_audio_basics.h>
#include <array>
#include <memory>
#include <optional>
#include <vector>

namespace kf {

// Times are frames at 48 kHz. The caller validates clip bounds before construction.
struct Track {
    std::shared_ptr<const juce::AudioBuffer<float>> audio;
    int start = 0, offset = 0, length = 0, fadeIn = 0, fadeOut = 0;
    float gain = 0, pan = 0, low = 0, mid = 0, high = 0, compress = 0, space = 0;
    bool mute = false, solo = false;
    double lowHz = 150, midHz = 1000, highHz = 6000;
    double lowQ = 0.7071067811865476, midQ = 1, highQ = 0.7071067811865476;
    struct Compressor {
        double threshold = -18, ratio = 4, attack = 10, release = 100;
    };
    std::optional<Compressor> compressor;
};

struct Mix {
    std::vector<Track> tracks;
    float master = 0, monitor = 0;
    bool limit = false;
    std::optional<double> ceiling;
    double limiterRelease = 100;
};

struct MixMeters {
    std::array<float, 64> peaks {}, reduction {};
    float limiterReduction = 0;
};

struct MixPages {
    virtual ~MixPages() = default;
    virtual int prepare(int frame, int count, bool prioritize) = 0;
};

class Mixer {
public:
    explicit Mixer(const Mix&);
    ~Mixer();

    // Returns frames produced, zero on a page stall or negative on read failure.
    // The caller handles output loop wraps. Use a fresh instance on seek.
    int process(float* left, float* right, int count, int position, int stop,
                MixMeters* meters = nullptr, MixPages* pages = nullptr, int loopStart = -1);

private:
    struct Lane;
    struct Room;
    struct Limiter;
    std::vector<Lane> lanes;
    std::unique_ptr<Room> room;
    std::unique_ptr<Limiter> limiter;
    int primed = 0;
    float master, monitor;
    bool limit;
    void mixBlock(float*, float*, int, int, MixMeters*, bool paged, bool padding) noexcept;
};

} // namespace kf
