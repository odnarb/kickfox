#include "Transport.h"
#include <algorithm>
#include <cmath>

namespace kf {
void Transport::submit(const Session& s, int revision, int frame) {
    auto voice = std::make_unique<Voice>(s, revision, frame);
    owned.push_back(std::move(voice));
    // Coalesce fast fader moves but never lose an outstanding play or seek.
    auto* next = owned.back().get();
    auto* before = pending.exchange(nullptr);
    if (before) {
        if (frame < 0) next->frame = before->frame;
        before->finished = true;
    }
    pending.store(next);
}
void Transport::pause(int revision) { submit({}, revision); }

void Transport::reset() {
    pending.store(nullptr);
    active = fading = nullptr;
    remaining = 0;
    owned.clear();
    fifo.reset();
}

bool Transport::poll(Meter& out) {
    owned.erase(std::remove_if(owned.begin(), owned.end(), [](const auto& v) {
        return v->finished.load();
    }), owned.end());
    auto group = fifo.read(fifo.getNumReady());
    bool received = false;
    group.forEach([&](int index) {
        const auto& m = reports[(size_t)index];
        if (!received || out.revision != m.revision) out = m;
        else {
            out.frame = m.frame;
            out.playing = m.playing;
            out.buffering = m.buffering;
            out.failed = m.failed;
            out.left = std::max(out.left, m.left);
            out.right = std::max(out.right, m.right);
            out.limiterReduction = std::max(out.limiterReduction, m.limiterReduction);
            for (size_t i = 0; i < out.peaks.size(); ++i) {
                out.peaks[i] = std::max(out.peaks[i], m.peaks[i]);
                out.reduction[i] = std::max(out.reduction[i], m.reduction[i]);
            }
        }
        received = true;
    });
    return received;
}

bool Transport::Voice::read(float* l, float* r, int count, MixMeters* meters) noexcept {
    const int stop = b > a ? b : end;
    buffering = false;
    while (count > 0 && frame < stop && !failed) {
        const int n = mixer.process(l, r, std::min(count, stop - frame), frame, stop,
                                    meters, pages.get(), b > a ? a : -1);
        if (n <= 0) {
            failed = n < 0;
            buffering = !failed;
            break;
        }
        frame += n;
        if (b > a && frame == b) frame = a;
        l += n;
        r += n;
        count -= n;
    }
    std::fill_n(l, count, 0.f);
    std::fill_n(r, count, 0.f);
    return !failed && frame < stop;
}

void Transport::pull(float* l, float* r, int count) noexcept {
    if (auto* next = pending.exchange(nullptr)) {
        // A late fader update must not restart a song after its final sample.
        const bool ended = next->frame < 0 && !active;
        if (next->frame < 0) next->frame = active ? active->frame : next->end;
        if (next->end > 0) next->frame = std::min(next->frame, next->end);
        if (!ended && next->b > next->a && (next->frame < next->a || next->frame >= next->b))
            next->frame = next->a;
        if (fading) fading->finished.store(true);
        fading = active;
        remaining = ramp;
        active = next;
    }
    if (!active) {
        std::fill_n(l, count, 0.f);
        std::fill_n(r, count, 0.f);
        return;
    }
    Meter meter;
    meter.revision = active->revision;
    meter.playing = active->read(l, r, count, &meter);
    meter.frame = active->frame;
    meter.buffering = active->buffering;
    meter.failed = active->failed;
    if (remaining > 0) {
        const int length = std::min(count, remaining);
        float oldL[ramp] {}, oldR[ramp] {};
        if (fading) fading->read(oldL, oldR, length, nullptr);
        for (int i = 0; i < length; ++i) {
            const float old = float(remaining--) / ramp;
            l[i] += old * (oldL[i] - l[i]);
            r[i] += old * (oldR[i] - r[i]);
        }
        if (remaining == 0 && fading) {
            fading->finished.store(true);
            fading = nullptr;
        }
    }
    if (meter.buffering) remaining = ramp;
    for (int i = 0; i < count; ++i) {
        meter.left = std::max(meter.left, std::abs(l[i]));
        meter.right = std::max(meter.right, std::abs(r[i]));
    }
    auto slot = fifo.write(1);
    slot.forEach([&](int i) { reports[(size_t)i] = meter; });
    if (!meter.playing && remaining == 0 && slot.blockSize1 + slot.blockSize2 > 0) {
        active->finished.store(true);
        active = nullptr;
    }
}
}
