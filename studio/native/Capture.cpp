#include "Capture.h"
#include "Session.h"
#include <chrono>
#include <cmath>
#include <cstdio>
#ifdef _WIN32
#include <share.h>
#endif

namespace kf {
namespace {
// One sequential file per input. Windows deletes it on the last close,
// including process termination. Portable engine tests use anonymous tmpfiles.
class TemporaryChannel final : public Capture::Channel {
public:
    TemporaryChannel() {
#ifdef _WIN32
        const auto path = juce::File::getSpecialLocation(juce::File::tempDirectory)
            .getChildFile("Kickfox-input-" + juce::Uuid().toString() + ".tmp");
        file = _wfsopen(path.getFullPathName().toWideCharPointer(), L"w+bxD", _SH_DENYRW);
#else
        file = std::tmpfile();
#endif
        require(file != nullptr, "Cannot create recording files. Check temporary folder access and disk space.");
        // No hidden CRT write backlog. Only publish frames after the OS
        // accepted a complete block for every channel.
        std::setbuf(file, nullptr);
    }
    ~TemporaryChannel() override { std::fclose(file); }

    bool append(const float* data, int count) noexcept override {
        return std::fwrite(data, sizeof(float), count, file) == size_t(count);
    }
    bool read(int offset, float* target, int count) override {
        std::clearerr(file);
        return std::fseek(file, long(offset * sizeof(float)), SEEK_SET) == 0 &&
               std::fread(target, sizeof(float), count, file) == size_t(count);
    }
private:
    std::FILE* file;
};
}

std::unique_ptr<Capture::Channel> Capture::temporaryChannel() {
    return std::make_unique<TemporaryChannel>();
}

Capture::Capture(int inputs, int capacity, OpenChannel open) : limit(capacity) {
    static_assert(std::atomic<float>::is_always_lock_free && std::atomic<int>::is_always_lock_free &&
                  std::atomic<bool>::is_always_lock_free);
    require(inputs >= 1 && inputs <= maxInputs && capacity > 0 && capacity <= maxFrames &&
            capacity <= maxSamples / inputs, "Invalid recording size.");
    queue.setSize(inputs, queueFrames);
    queue.clear(); // Commit pages before entering the real-time callback.
    for (auto& p : peaks) p.store(0);
    for (int i = 0; i < inputs; ++i) files.push_back(open());
    writer = std::thread([this] { drain(); done = true; });
}

Capture::~Capture() {
    cancelled = true;
    if (writer.joinable()) writer.join();
}

bool Capture::push(const float* const* inputs, int inputCount, int count) noexcept {
    if (failed() || stopping || !inputs || inputCount != channels() || count <= 0) return false;
    const int at = frames(), n = std::min(count, limit - at);
    if (!n) return true;
    // Monotonic positions disambiguate full and empty at wrap. Never skip
    // ahead on a slow disk, as that would silently shorten the timeline.
    if (n > queueFrames - (at - saved())) {
        overflow = true;
        return false;
    }
    const int first = at % queueFrames;
    std::array<float, maxInputs> blockPeaks {};
    for (int ch = 0; ch < inputCount; ++ch) {
        if (!inputs[ch]) return false;
        auto* out = queue.getWritePointer(ch);
        for (int i = 0; i < n; ++i) {
            const float v = inputs[ch][i];
            if (!std::isfinite(v)) return false;
            blockPeaks[ch] = std::max(blockPeaks[ch], std::abs(v));
            out[(first + i) % queueFrames] = std::clamp(v, -1.f, 1.f);
        }
    }
    for (int ch = 0; ch < inputCount; ++ch) {
        auto before = peaks[ch].load();
        while (blockPeaks[ch] > before && !peaks[ch].compare_exchange_weak(before, blockPeaks[ch])) {}
    }
    written.store(at + n);
    return true;
}

void Capture::drain() noexcept {
    while (!cancelled) {
        const bool final = stopping.load();
        const int at = saved(), first = at % queueFrames;
        const int n = std::min({4096, frames() - at, queueFrames - first});
        if (!n) {
            if (final) return;
            // The callback never waits or signals a kernel object.
            std::this_thread::sleep_for(std::chrono::milliseconds(4));
            continue;
        }
        for (int ch = 0; ch < channels(); ++ch) {
            if (!files[ch]->append(queue.getReadPointer(ch, first), n)) {
                writeFailed = true;
                return;
            }
        }
        stored.store(at + n);
    }
}

juce::String Capture::warning() const {
    if (writeFailed) return "Recording stopped because the disk write failed. Check free space.";
    if (overflow) return "Recording stopped because the disk could not keep up.";
    return {};
}

juce::Array<juce::var> Capture::levels() {
    juce::Array<juce::var> result;
    for (int i = 0; i < channels(); ++i) result.add(peaks[i].exchange(0));
    return result;
}

bool Capture::requestStop(bool discard) noexcept {
    if (discard) cancelled = true;
    stopping = true;
    return done.load();
}

int Capture::finish() {
    requestStop();
    if (writer.joinable()) writer.join();
    if (saved() < rate / 100 && failed()) throw std::runtime_error(warning().toStdString());
    require(saved() >= rate / 100, "No usable input received. Check the input and recording permission.");
    return saved();
}

void Capture::read(int channel, int offset, float* target, int count) {
    require(!writer.joinable() && channel >= 0 && channel < channels() && target &&
            offset >= 0 && count > 0 && count <= packet && offset <= saved() - count,
            "Invalid recording block.");
    require(files[channel]->read(offset, target, count), "Could not read the recorded audio.");
}
}
