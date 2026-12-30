#pragma once
#include "Mixer.h"
#include <array>
#include <atomic>
#include <memory>
#include <vector>

namespace kf {
constexpr int rate = 48000;
struct Session {
    Mix mix;
    std::vector<juce::String> ids;
    int end = 0, loopStart = 0, loopEnd = 0;
};

struct Meter {
    int revision = 0, frame = 0;
    bool playing = false;
    float left = 0, right = 0;
    std::array<float, 64> peaks {};
};

// One message-thread producer, one audio callback. All voice construction,
// source ownership and reclamation are kept off the audio thread.
class Transport {
public:
    void submit(const Session&, int revision, int frame = -1);
    void pause(int revision);
    bool poll(Meter&);
    void reset(); // only with callback stopped
    void pull(float* l, float* r, int count) noexcept;
private:
    struct Voice {
        Voice(const Session& s, int rev, int pos)
            : mixer(s.mix), revision(rev), frame(pos), end(s.end), a(s.loopStart), b(s.loopEnd) {}
        Mixer mixer;
        int revision, frame, end, a, b;
        std::atomic<bool> finished {false};
        bool read(float*, float*, int, float*) noexcept;
    };
    static constexpr int ramp = 192;
    std::vector<std::unique_ptr<Voice>> owned;
    std::atomic<Voice*> pending {nullptr};
    Voice* active = nullptr;
    Voice* fading = nullptr;
    int remaining = 0;
    std::array<Meter, 128> reports;
    juce::AbstractFifo fifo {128};
};
}
