#pragma once
#include "Transport.h"
#include <functional>
#include <thread>

namespace kf {
// One audio producer and one disk consumer. The owner must stop the device
// before finishing, reading or destroying the take.
class Capture {
public:
    static constexpr int maxInputs = 8, queueFrames = 2 * rate, packet = rate;
    static constexpr int maxSamples = 320 * 1024 * 1024 / 3; // Project's 24-bit media budget.

    struct Channel {
        virtual ~Channel() = default;
        virtual bool append(const float*, int count) noexcept = 0;
        virtual bool read(int offset, float*, int count) = 0;
    };
    using OpenChannel = std::function<std::unique_ptr<Channel>()>;
    static std::unique_ptr<Channel> temporaryChannel();

    Capture(int inputs, int capacity, OpenChannel open = temporaryChannel);
    ~Capture();
    bool push(const float* const* inputs, int channels, int count) noexcept;
    int frames() const { return written.load(); }
    int saved() const { return stored.load(); }
    int channels() const { return queue.getNumChannels(); }
    bool full() const { return frames() == limit; }
    bool failed() const { return overflow.load() || writeFailed.load(); }
    juce::String warning() const;
    juce::Array<juce::var> levels();
    // After the device is stopped, allow the editor to poll for a slow
    // writer to exit without blocking the window thread on disk I/O.
    bool requestStop(bool discard = false) noexcept;
    int finish();
    void read(int channel, int offset, float* target, int count);
private:
    void drain() noexcept;
    const int limit;
    juce::AudioBuffer<float> queue;
    std::vector<std::unique_ptr<Channel>> files;
    std::atomic<int> written {0}, stored {0};
    std::atomic<bool> overflow {false}, writeFailed {false}, stopping {false}, cancelled {false};
    std::atomic<bool> done {false};
    std::array<std::atomic<float>, maxInputs> peaks;
    std::thread writer;
};
}
