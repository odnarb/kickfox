#pragma once
#include "Mixer.h"
#include <array>
#include <atomic>
#include <memory>
#include <vector>

namespace kf {
constexpr int rate = 48000;
// Implementations may only copy already prepared samples on the device
// thread. Zero asks the transport to hold its place, negative signals failure.
struct PlaybackPages {
    virtual ~PlaybackPages() = default;
    virtual int prepare(int frame, int count, bool prioritize) noexcept = 0;
};
struct Session {
    Mix mix;
    std::vector<juce::String> ids;
    int end = 0, loopStart = 0, loopEnd = 0;
    std::shared_ptr<PlaybackPages> pages;
};

struct Meter {
    int revision = 0, frame = 0;
    bool playing = false, buffering = false, failed = false;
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
            : mixer(s.mix), pages(s.pages), revision(rev), frame(pos), end(s.end), a(s.loopStart), b(s.loopEnd) {}
        Mixer mixer;
        std::shared_ptr<PlaybackPages> pages;
        int revision, frame, end, a, b;
        bool buffering = false, failed = false;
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
