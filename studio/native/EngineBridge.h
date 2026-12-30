#pragma once
#include "Output.h"
#include "Session.h"
#include <windows.h>
#include <wrl.h>
#include <WebView2.h>
#include <future>

namespace kf {
using Microsoft::WRL::ComPtr;

// All WebView2 interfaces are confined to the window thread. Render workers
// receive only a snapshot and the mapped output region held by this object.
class EngineBridge {
public:
    explicit EngineBridge(bool test) : testMode(test) {}
    void connect(ICoreWebView2Environment* env, ICoreWebView2* view);
    void reset();
    void dispatch(const juce::var&);
    void tick();
private:
    struct Block {
        int id = 0, frames = 0, channels = 0;
        ComPtr<ICoreWebView2SharedBuffer> buffer;
        float* data = nullptr;
    };
    Block allocate(int id, int frames, int channels);
    void transfer(const Block&, bool writable);
    void send(const juce::var&);
    void commit(const juce::String&);
    void render(int id, Session session, RenderRange range);

    bool testMode;
    ComPtr<ICoreWebView2Environment12> environment;
    ComPtr<ICoreWebView2_17> web;
    Transport transport;
    Output output {transport};
    int revision = 0;
    Session current;
    Sources sources;
    juce::String loading;
    Block input, bounce;
    std::atomic<bool> cancelled {false};
    std::future<void> worker;
};
}
