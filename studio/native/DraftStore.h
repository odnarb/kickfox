#pragma once
#include <juce_core/juce_core.h>
#include <set>

namespace kf {
// One owner per editor. The caller serializes access and commits a manifest
// only after the final write of every new asset has returned successfully.
class DraftStore {
public:
    static constexpr int packet = 4 * 1024 * 1024;
    static constexpr int limit = 320 * 1024 * 1024;
    DraftStore();
    ~DraftStore();
    void setRoot(const juce::File&);
    void write(const juce::String& key, int size, int offset, const void* data, int bytes);
    void read(const juce::String& key, int size, int offset, void* data, int bytes);
    juce::var list() const;
    void retain(const std::set<juce::String>& keep);
    void reset();
private:
    struct Writer;
    juce::File root;
    std::unique_ptr<Writer> active;
};
}
