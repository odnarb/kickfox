#pragma once
#include "Capture.h"

namespace kf {
// Message-thread owner of at most one take. Destroy Capture before erasing.
// Releasing the lock (including at shutdown) leaves the files recoverable.
class TakeStore {
public:
    TakeStore() = default;
    TakeStore(const TakeStore&) = delete;
    TakeStore& operator=(const TakeStore&) = delete;

    void setRoot(const juce::File&);
    juce::String begin(const juce::String& draftId, int startFrame, const std::vector<int>& armed, int capacity);
    std::unique_ptr<Capture::Channel> openChannel();
    juce::Array<juce::var> list() const;
    juce::var claim(const juce::String& id);
    void read(int channel, int offset, float* target, int count);
    juce::String activeId() const;
    void release() { active.reset(); }
    void erase();
private:
    struct Take;
    juce::File root;
    std::shared_ptr<Take> active;
};
}
