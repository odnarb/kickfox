#pragma once
#include "DiskRender.h"
#include <condition_variable>
#include <thread>

namespace kf {
// The controller owns one reader thread. Session and Transport keep their
// pages alive until the callback finishes its crossfade.
class DiskPlayback {
public:
    DiskPlayback();
    ~DiskPlayback();
    Session prepare(const juce::var&, const DiskSources&, int frame);
    void clear();
private:
    struct Window;
    void run();
    std::mutex mutex;
    std::condition_variable wake;
    std::shared_ptr<Window> current;
    bool quit = false;
    std::thread worker;
};
}
