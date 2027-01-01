#pragma once
#include "Output.h"
#include "Session.h"
#include "DiskPlayback.h"
#include "FlacExport.h"
#include "DraftStore.h"
#include <windows.h>
#include <wrl.h>
#include <WebView2.h>
#include <functional>
#include <future>

namespace kf {
using Microsoft::WRL::ComPtr;

// All WebView2 interfaces are confined to the window thread. Workers access
// the mapped samples while this object retains the corresponding COM handles.
class EngineBridge {
public:
    explicit EngineBridge(bool test) : testMode(test) {}
    static constexpr UINT audioUploaded = WM_APP + 95;
    static constexpr UINT renderReady = WM_APP + 96;
    static constexpr UINT draftReady = WM_APP + 97;
    void connect(ICoreWebView2Environment* env, ICoreWebView2* view, HWND);
    void setTakeFolder(const juce::File& folder) { output.setTakeFolder(folder); }
    void setDraftFolder(const juce::File& folder) { drafts.setRoot(folder); }
    void finishDraft(int id);
    void finishUpload(int id);
    void finishRender(int id);
    void reset();
    void dispatch(const juce::var&);
    void tick();
private:
    struct Block {
        int id = 0, frames = 0, channels = 0;
        ComPtr<ICoreWebView2SharedBuffer> buffer;
        float* data = nullptr;
        int encodedBytes = 0;
    };
    Block allocate(int id, int frames, int channels);
    void transfer(const Block&, bool writable);
    void send(const juce::var&);
    void commit(int id, const juce::var&);
    void render(int id, const juce::var&);
    void renderAsync(std::function<void()>);
    void draftCommand(int id, const juce::var&);

    bool testMode;
    HWND window = nullptr;
    ComPtr<ICoreWebView2Environment12> environment;
    ComPtr<ICoreWebView2_17> web;
    Transport transport;
    Output output {transport};
    int revision = 0;
    Session current;
    DiskPlayback playback;
    DiskSources sources;
    std::shared_ptr<DiskSource> writing;
    std::future<void> upload;
    int uploadId = 0;
    juce::String loading;
    Block input, bounce;
    DraftStore drafts;
    Block draftBlock;
    std::future<juce::var> draftJob;
    std::unique_ptr<DiskRender> disk;
    std::unique_ptr<FlacExport> flac;
    int flacBytes = 0;
    std::atomic<bool> cancelled {false};
    std::future<void> worker;
};
}
