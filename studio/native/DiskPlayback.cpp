#include "DiskPlayback.h"
#include <algorithm>
#include <chrono>

namespace kf {
namespace {
constexpr int block = DiskSource::block;
constexpr int ahead = 8;
constexpr int emptyPage = -1, writing = -2, reading = 1 << 24;
using Audio = juce::AudioBuffer<float>;
static_assert(std::atomic<int>::is_always_lock_free);
struct Slot {
    std::atomic<int> page {emptyPage};
    std::vector<Audio> lanes;
};
}

struct DiskPlayback::Window final : PlaybackPages {
    std::vector<std::shared_ptr<DiskSource>> files;
    std::vector<Track> clips;
    std::vector<std::shared_ptr<Audio>> scratch;
    // Two pages for a loop wrap and two for the outgoing voice after a
    // seek, in addition to the forward window. Both can straddle a page.
    std::array<Slot, ahead + 4> slots;
    const int loop, stop;
    std::atomic<int> wanted;
    std::atomic<int> outgoing {-2};
    std::atomic<bool> failed {false};
    std::atomic<bool> retired {false};

    Window(const Session& s, std::vector<std::shared_ptr<DiskSource>> sources, int frame)
        : files(std::move(sources)), clips(s.mix.tracks),
          loop(s.loopEnd ? s.loopStart / block : -1), stop(s.loopEnd ? s.loopEnd : s.end),
          wanted(std::max(0, frame) / block) {
        for (const auto& source : files) {
            scratch.push_back(std::make_shared<Audio>(source->channels, block));
            for (auto& slot : slots) {
                slot.lanes.emplace_back(source->channels, block);
                slot.lanes.back().clear();
            }
        }
    }

    bool matches(const Session& s, const std::vector<std::shared_ptr<DiskSource>>& sources) const {
        if (files != sources || loop != (s.loopEnd ? s.loopStart / block : -1) ||
            stop != (s.loopEnd ? s.loopEnd : s.end)) return false;
        for (size_t i = 0; i < clips.size(); ++i) {
            const auto& a = clips[i];
            const auto& b = s.mix.tracks[i];
            if (a.start != b.start || a.offset != b.offset || a.length != b.length) return false;
        }
        return !failed.load();
    }

    void request(int page) noexcept {
        const int previous = wanted.load();
        if (page == previous) return;
        if (page != previous+1) outgoing.store(previous);
        wanted.store(page);
    }

    // Reader thread only. Never replace a page while a callback borrows it.
    void fetch(int page, int first) {
        if (retired.load() || page * block >= stop) return;
        const int old = outgoing.load();
        Slot* free = nullptr;
        int before = emptyPage;
        for (auto& slot : slots) {
            const int index = slot.page.load();
            if (index == page || index == (page | reading)) return;
            if (index >= reading || (index >= first && index < first+ahead) ||
                (index >= 0 && (index == old || index == old+1 ||
                 (loop >= 0 && (index == loop || index == loop+1))))) continue;
            if (free && before == emptyPage) continue;
            free = &slot;
            before = index;
        }
        if (!free || wanted.load() != first ||
            !free->page.compare_exchange_strong(before, writing)) return;
        for (size_t i = 0; i < files.size(); ++i) {
            // A slow read can outlive a seek, project switch or shutdown.
            // Finish the in-flight read, then skip the rest of the stale work.
            const int now = wanted.load();
            const bool wrap = loop >= 0 && (page == loop || page == loop+1);
            if (retired.load() || (!wrap && (page < now || page >= now+ahead))) {
                free->page.store(emptyPage);
                return;
            }
            files[i]->fill(free->lanes[i], clips[i], page * block, block);
        }
        free->page.store(page);
    }

    void prefetch() {
        if (failed.load()) return;
        try {
            const int first = wanted.load();
            fetch(first, first);
            if (loop >= 0) { fetch(loop,first); fetch(loop+1,first); }
            for (int i = 1; i < ahead && first == wanted.load(); ++i) fetch(first+i,first);
        } catch (...) { failed.store(true); }
    }

    int prepare(int frame, int count, bool prioritize) noexcept override {
        if (failed.load()) return -1;
        const int page = frame / block, offset = frame % block;
        if (prioritize) request(page);
        Slot* slot = nullptr;
        for (auto& candidate : slots) {
            if (candidate.page.load() != page) continue;
            int expected = page;
            if (candidate.page.compare_exchange_strong(expected, page | reading)) slot = &candidate;
            break;
        }
        if (!slot) return 0;
        const int n = std::min(count, block-offset);
        for (size_t i = 0; i < scratch.size(); ++i) {
            const auto& clip = clips[i];
            if (clip.start >= frame+n || clip.start+clip.length <= frame) continue;
            for (int ch = 0; ch < scratch[i]->getNumChannels(); ++ch)
                scratch[i]->copyFrom(ch, 0, slot->lanes[i], ch, offset, n);
        }
        slot->page.store(page);
        return n;
    }
};

DiskPlayback::DiskPlayback() : worker([this] { run(); }) {}
DiskPlayback::~DiskPlayback() {
    {
        std::lock_guard<std::mutex> lock(mutex);
        quit = true;
        if (current) current->retired.store(true);
    }
    wake.notify_one();
    worker.join();
}

void DiskPlayback::run() {
    std::unique_lock<std::mutex> lock(mutex);
    while (!quit) {
        if (!current) {
            wake.wait(lock, [&] { return quit || current; });
            continue;
        }
        auto pages = current;
        lock.unlock();
        pages->prefetch();
        lock.lock();
        wake.wait_for(lock, std::chrono::milliseconds(2), [&] { return quit || pages != current; });
    }
}

void DiskPlayback::clear() {
    std::lock_guard<std::mutex> lock(mutex);
    if (current) current->retired.store(true);
    current.reset();
}

Session DiskPlayback::prepare(const juce::var& request, const DiskSources& sources, int frame) {
    std::vector<std::shared_ptr<DiskSource>> files;
    auto s = resolveSession(request, [&](const juce::String& key, Track&) {
        const auto it = sources.find(key);
        require(it != sources.end() && it->second->complete(), "Reopen the missing playback source.");
        files.push_back(it->second);
        return it->second->length;
    }, false);
    std::lock_guard<std::mutex> lock(mutex);
    // Faders, EQ, fades and A/B edits with unchanged placement reuse pages.
    if (!current || !current->matches(s, files)) {
        auto replacement = std::make_shared<Window>(s, std::move(files), frame);
        if (current) current->retired.store(true);
        current = std::move(replacement);
    } else if (frame >= 0) current->request(frame / block);
    for (size_t i = 0; i < s.mix.tracks.size(); ++i) s.mix.tracks[i].audio = current->scratch[i];
    s.pages = current;
    wake.notify_one();
    return s;
}
}
