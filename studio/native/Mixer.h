#pragma once

#include <juce_audio_basics/juce_audio_basics.h>
#include <memory>
#include <vector>

namespace kf {

// Times are frames at 48 kHz. The caller validates clip bounds before construction.
struct Track {
    std::shared_ptr<const juce::AudioBuffer<float>> audio;
    int start = 0, offset = 0, length = 0, fadeIn = 0, fadeOut = 0;
    float gain = 0, pan = 0, low = 0, mid = 0, high = 0, compress = 0, space = 0;
    bool mute = false, solo = false;
};

struct Mix {
    std::vector<Track> tracks;
    float master = 0, monitor = 0;
    bool limit = false;
};

class Mixer {
public:
    explicit Mixer(const Mix&);
    ~Mixer();

    // Overwrite both outputs and accumulate track peaks in the caller's 64 slots.
    // Loop wraps preserve filter/room state. Use a fresh instance on seek.
    // For paged exports each lane's buffer begins at this call's timeline position.
    void process(float* left, float* right, int count, int position, float* peaks,
                 bool paged = false) noexcept;

private:
    struct Lane;
    struct Room;
    std::vector<Lane> lanes;
    std::unique_ptr<Room> room;
    float master, monitor;
    bool limit;
};

} // namespace kf
