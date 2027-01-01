#include "EngineBridge.h"
#include "WindowFrame.h"
#include "StudioHelper.h"
#include "SmokeScript.h"
#include <shlwapi.h>
#include <shlobj.h>
#include <regex>
#include <utility>
#include <string>

namespace {
using namespace Microsoft::WRL;
using juce::File;
using juce::String;
using kf::require;

String takeString(wchar_t* value) {
    String s(value);
    CoTaskMemFree(value);
    return s;
}

String entryPoint(bool paired) {
    if (paired) {
        // The optional launcher passes the one-time URL over stdin, never argv.
        char line[256] {};
        DWORD length = 0;
        require(ReadFile(GetStdHandle(STD_INPUT_HANDLE), line, sizeof(line)-1, &length, nullptr) && length,
                "Cannot read the local Studio session.");
        const std::string url(line, length);
        require(std::regex_match(url, std::regex(R"(http://127\.0\.0\.1:[0-9]{1,5}/#[a-zA-Z0-9_-]{32,90})")),
                "Expected a local Kickfox Studio session.");
        return url;
    }
    const auto file = File::getSpecialLocation(File::currentExecutableFile).getSiblingFile("Kickfox-Studio.html");
    require(file.existsAsFile(), "Build Kickfox-Studio.html alongside the Studio executable.");
    wchar_t uri[4096];
    DWORD size = 4096;
    require(SUCCEEDED(UrlCreateFromPathW(file.getFullPathName().toWideCharPointer(), uri, &size, 0)),
            "Cannot open this Studio installation path.");
    return String(uri);
}

class Window {
public:
    Window(bool testing, String entry, bool probe, bool unavailable)
        : smoke(testing), windowTest(probe), helperUnavailable(unavailable), url(std::move(entry)), engine(smoke) {}
    ~Window() {
        engine.reset();
        if (controller) controller->Close();
    }

    int run(HINSTANCE instance) {
        WNDCLASSW wc {};
        wc.lpfnWndProc = windowProc;
        wc.hInstance = instance;
        auto icon = FindResourceW(instance, MAKEINTRESOURCEW(101), RT_RCDATA);
        if (icon) {
            auto* bytes = static_cast<BYTE*>(LockResource(LoadResource(instance, icon)));
            wc.hIcon = CreateIconFromResourceEx(bytes, SizeofResource(instance, icon),
                                               TRUE, 0x00030000, 64, 64, LR_DEFAULTCOLOR);
        }
        wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
        wc.lpszClassName = L"KickfoxStudioWindow";
        require(RegisterClassW(&wc) != 0, "Could not create the Studio window.");
        const bool compact = smoke && url.startsWith("http:");
        RECT bounds {0, 0, compact ? 1280L : 1440L, compact ? 720L : 900L};
        HIGHCONTRASTW hc {sizeof(hc)};
        SystemParametersInfoW(SPI_GETHIGHCONTRAST,sizeof(hc),&hc,0);
        custom = !(hc.dwFlags&HCF_HIGHCONTRASTON) && juce::SystemStats::getEnvironmentVariable("KICKFOX_STOCK_FRAME","")!="1";
        if (!custom) AdjustWindowRectEx(&bounds, WS_OVERLAPPEDWINDOW, FALSE, 0);
        window = CreateWindowW(wc.lpszClassName, L"Kickfox Studio", WS_OVERLAPPEDWINDOW|WS_CLIPCHILDREN,
            CW_USEDEFAULT, CW_USEDEFAULT, bounds.right - bounds.left, bounds.bottom - bounds.top,
            nullptr, nullptr, instance, this);
        require(window != nullptr, "Cannot create the Studio window.");
        if (custom) {
            frame.enterEditor=[this](bool reverse) {
                if (controller) controller->MoveFocus(reverse ? COREWEBVIEW2_MOVE_FOCUS_REASON_PREVIOUS : COREWEBVIEW2_MOVE_FOCUS_REASON_NEXT);
            };
            frame.attach(window,[this](const char* command){
                layout();
                if (controller && frame.hasCaptionFocus() && strcmp(command,"entered") && strcmp(command,"exited"))
                    controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                if (web) web->PostWebMessageAsString(String(command).toWideCharPointer());
            });
        }
        if (!smoke) ShowWindow(window, SW_SHOWMAXIMIZED);
        File profile;
        if (smoke) {
            profile = File::getSpecialLocation(File::tempDirectory).getChildFile("Kickfox-test-" + juce::Uuid().toString());
        } else {
            PWSTR folder = nullptr;
            require(SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &folder)),
                    "Windows local application data is unavailable.");
            profile = File(takeString(folder)).getChildFile("Kickfox/Studio/WebView2");
        }
        require(profile.createDirectory().wasOk(), "Cannot create Studio's local browser profile.");
        engine.setTakeFolder(profile.getParentDirectory().getChildFile(
            smoke ? "Kickfox-test-recovery" : "Recordings"));
        SetTimer(window, 1, 33, nullptr);
        if (smoke) SetTimer(window, 2, 60000, nullptr);
        auto ready = Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [this](HRESULT hr, ICoreWebView2Environment* env) -> HRESULT {
                if (FAILED(hr) || !env) return fail("WebView2 could not initialise.", hr);
                environment = env;
                auto created = Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                    [this](HRESULT code, ICoreWebView2Controller* ctl) -> HRESULT {
                        if (FAILED(code) || !ctl) return fail("Cannot create the WebView2 controller.", code);
                        try { setup(ctl); }
                        catch (const std::exception& e) { return fail(e.what()); }
                        return S_OK;
                    });
                const auto r = env->CreateCoreWebView2Controller(window, created.Get());
                return FAILED(r) ? fail("Cannot start WebView2.", r) : S_OK;
            });
        const auto hr = CreateCoreWebView2EnvironmentWithOptions(nullptr,
            profile.getFullPathName().toWideCharPointer(), nullptr, ready.Get());
        if (FAILED(hr)) fail("Install Microsoft Edge WebView2 Runtime to open Kickfox Studio.", hr);
        MSG event;
        while (GetMessage(&event, nullptr, 0, 0) > 0) {
            TranslateMessage(&event);
            DispatchMessage(&event);
        }
        return (int)event.wParam;
    }

private:
    bool smoke;
    bool windowTest;
    bool helperUnavailable;
    String url;
    kf::EngineBridge engine;
    HWND window = nullptr;
    ComPtr<ICoreWebView2Environment> environment;
    ComPtr<ICoreWebView2Controller> controller;
    ComPtr<ICoreWebView2> web;
    ComPtr<ICoreWebView2DownloadOperation> testDownload;
    bool awaitingDownload = false;
    caption::Frame frame;
    static constexpr UINT closeChecked=WM_APP+94;
    bool custom=false, closePending=false;
    int closeState=-1;
    std::vector<ComPtr<ICoreWebView2DownloadOperation>> saving;

    // A click only starts the download. A slow drive can still fail or the
    // user can cancel it. Match completion by the unique blob URL, never by
    // a file name that might be shared by simultaneous saves.
    void pollDownloads() {
        for (auto it = saving.begin(); it != saving.end();) {
            COREWEBVIEW2_DOWNLOAD_STATE state {};
            const bool known = SUCCEEDED((*it)->get_State(&state));
            if (known && state == COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS) {
                ++it;
                continue;
            }
            LPWSTR uri = nullptr;
            if (SUCCEEDED((*it)->get_Uri(&uri))) {
                juce::var message(new juce::DynamicObject);
                auto& result = *message.getDynamicObject();
                result.setProperty("op", "download");
                result.setProperty("url", takeString(uri));
                result.setProperty("complete", known && state == COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED);
                web->PostWebMessageAsJson(juce::JSON::toString(message, true).toWideCharPointer());
            }
            it = saving.erase(it);
        }
    }

    HRESULT fail(String reason, HRESULT status = S_OK) {
        if (FAILED(status)) reason += " (" + String::toHexString((int)status) + ")";
        if (smoke) File::getCurrentWorkingDirectory().getChildFile("native-test.txt").replaceWithText(reason);
        else MessageBoxW(window, reason.toWideCharPointer(), L"Kickfox Studio", MB_OK | MB_ICONERROR);
        PostQuitMessage(1);
        return S_OK;
    }

    void layout() {
        if (custom) frame.layout();
        if (!controller || IsIconic(window)) return;
        RECT rect {};
        GetClientRect(window, &rect);
        controller->put_Bounds(custom?frame.bounds().child:rect);
    }

    void requestClose() {
        if (!web) {PostQuitMessage(0);return;}
        if (closePending) return;
        closePending=true;
        const auto checked=Callback<ICoreWebView2ExecuteScriptCompletedHandler>(
            [this](HRESULT hr,LPCWSTR answer)->HRESULT {
                const String reply=SUCCEEDED(hr)&&answer?String(answer):String();
                closeState=reply=="2"?2:reply=="0"?0:1;
                // Leave the WebView2 event handler before entering a modal message loop.
                PostMessage(window,closeChecked,0,0);
                return S_OK;
            });
        if (FAILED(web->ExecuteScript(L"window.kickfoxCloseState?.()",checked.Get()))) checked->Invoke(E_FAIL,nullptr);
    }

    void finishClose() {
        if (!closePending||closeState<0) return;
        int choice=std::exchange(closeState,-1);
        for (auto& op:saving) {
            COREWEBVIEW2_DOWNLOAD_STATE state {};
            if (SUCCEEDED(op->get_State(&state))&&state==COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS)
                choice=2;
        }
        if (choice==2) {
            MessageBoxW(window,L"Finish saving, exporting or recording before closing Studio.",L"Kickfox Studio",MB_OK);
        } else if (choice==0 || MessageBoxW(window,L"Close Studio? Unsaved work and unaccepted previews will be lost. No proposed changes will be applied.",
                L"Kickfox Studio",MB_OKCANCEL|MB_DEFBUTTON2|MB_ICONWARNING)==IDOK) {
            PostQuitMessage(0);
        }
        closePending=false;
    }

    static LRESULT CALLBACK windowProc(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
        if (msg == WM_NCCREATE)
            SetWindowLongPtr(hwnd, GWLP_USERDATA, (LONG_PTR)reinterpret_cast<CREATESTRUCT*>(l)->lpCreateParams);
        auto* self = reinterpret_cast<Window*>(GetWindowLongPtr(hwnd, GWLP_USERDATA));
        if (self && self->custom) {
            auto handled=self->frame.message(msg,w,l);
            if (handled) return *handled;
        }
        if (self) switch (msg) {
            case WM_MOVE:
                if (self->controller) self->controller->NotifyParentWindowPositionChanged();
                break;
            case WM_DPICHANGED:
                if (self->custom) { self->layout();return 0; }
                break;
            case WM_SIZE: self->layout(); return 0;
            case WM_SETFOCUS:
                if (self->controller) self->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                break;
            case kf::EngineBridge::audioUploaded: self->engine.finishUpload((int)w); return 0;
            case kf::EngineBridge::renderReady: self->engine.finishRender((int)w); return 0;
            case kf::EngineBridge::draftReady: self->engine.finishDraft((int)w); return 0;
            case WM_TIMER:
                if (w == 2) return self->fail(!self->awaitingDownload ? "Native editor self-test timed out."
                    : self->testDownload ? "Export download did not finish." : "Export did not start a download.");
                self->engine.tick();
                self->pollDownloads();
                if (self->awaitingDownload && self->testDownload) self->checkDownload();
                return 0;
            case WM_GETMINMAXINFO: reinterpret_cast<MINMAXINFO*>(l)->ptMinTrackSize = {780, 600}; return 0;
            case WM_CLOSE: self->requestClose(); return 0;
            case closeChecked: self->finishClose(); return 0;
        }
        return DefWindowProc(hwnd, msg, w, l);
    }

    bool isEditor(const String& uri) const {
        return uri.upToFirstOccurrenceOf("#", false, false) == url.upToFirstOccurrenceOf("#", false, false);
    }

    void setup(ICoreWebView2Controller* ctl) {
        controller = ctl;
        require(SUCCEEDED(ctl->get_CoreWebView2(&web)), "Cannot access the Studio editor.");
        engine.connect(environment.Get(), web.Get(), window);
        // Use the effective WebView2 profile, including any test override. The
        // offline editor and fixed local helper have separate IndexedDB origins.
        // Temporary helper ports keep their existing browser-only drafts.
        const bool offline = url.startsWith("file:");
        const bool diskDraft = offline || url.startsWith("http://127.0.0.1:47637/");
        if (diskDraft) {
            ComPtr<ICoreWebView2Environment7> profile;
            LPWSTR path = nullptr;
            require(SUCCEEDED(environment.As(&profile)) && SUCCEEDED(profile->get_UserDataFolder(&path)) && path,
                    "Cannot locate Studio's draft storage.");
            engine.setDraftFolder(File(takeString(path)).getChildFile(
                offline ? "Kickfox-Draft-Offline" : "Kickfox-Draft-Local"));
        }
        layout();
        ctl->put_IsVisible(TRUE);
        ComPtr<ICoreWebView2Settings> settings;
        web->get_Settings(&settings);
        settings->put_IsStatusBarEnabled(FALSE);
        settings->put_AreDefaultContextMenusEnabled(FALSE);
        settings->put_AreDevToolsEnabled(FALSE);
        ComPtr<ICoreWebView2Controller2> appearance;
        if (SUCCEEDED(controller.As(&appearance))) appearance->put_DefaultBackgroundColor({255,8,15,30});
        EventRegistrationToken token {};
        if (custom) {
            settings->put_IsZoomControlEnabled(FALSE);
            controller->add_MoveFocusRequested(Callback<ICoreWebView2MoveFocusRequestedEventHandler>(
                [this](auto*,ICoreWebView2MoveFocusRequestedEventArgs* e)->HRESULT {
                    COREWEBVIEW2_MOVE_FOCUS_REASON reason;
                    e->get_Reason(&reason);
                    if (!frame.immersive()) {
                        e->put_Handled(TRUE);
                        frame.traverse(reason==COREWEBVIEW2_MOVE_FOCUS_REASON_PREVIOUS);
                    }
                    return S_OK;
                }).Get(),&token);
            controller->add_AcceleratorKeyPressed(Callback<ICoreWebView2AcceleratorKeyPressedEventHandler>(
                [this](auto*,ICoreWebView2AcceleratorKeyPressedEventArgs* e)->HRESULT {
                    UINT key=0; COREWEBVIEW2_KEY_EVENT_KIND kind; INT lparam=0;
                    e->get_VirtualKey(&key); e->get_KeyEventKind(&kind); e->get_KeyEventLParam(&lparam);
                    if (kind!=COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN&&kind!=COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN) return S_OK;
                    bool system=(lparam&(1<<29))!=0;
                    if (key==VK_F11 || (system&&(key==VK_SPACE||key==VK_F4))) {
                        e->put_Handled(TRUE);
                        if (!(lparam&(1<<30))) {
                            if (key==VK_F11) PostMessage(window,caption::changeMode,0,0);
                            else PostMessage(window,WM_SYSCOMMAND,key==VK_SPACE?SC_KEYMENU:SC_CLOSE,VK_SPACE);
                        }
                    }
                    return S_OK;
                }).Get(),&token);
        }
        if (!smoke) {
            ComPtr<ICoreWebView2_4> downloads;
            if (SUCCEEDED(web.As(&downloads))) downloads->add_DownloadStarting(
                Callback<ICoreWebView2DownloadStartingEventHandler>([this](auto*,ICoreWebView2DownloadStartingEventArgs* e)->HRESULT {
                    ComPtr<ICoreWebView2DownloadOperation> op;
                    if (SUCCEEDED(e->get_DownloadOperation(&op))) saving.push_back(op);
                    return S_OK;
                }).Get(),&token);
        }
        // The isolated bridge test exercises the real download path without
        // opening a save dialog or placing any file in the user's Downloads.
        if (smoke) {
            ComPtr<ICoreWebView2_4> downloads;
            require(SUCCEEDED(web.As(&downloads)), "Cannot intercept the test export.");
            const auto handler = Callback<ICoreWebView2DownloadStartingEventHandler>(
                [this](ICoreWebView2*, ICoreWebView2DownloadStartingEventArgs* args) -> HRESULT {
                    const auto target = File::getCurrentWorkingDirectory().getChildFile("native-test.wav");
                    args->put_Handled(TRUE);
                    if (target.exists() || FAILED(args->put_ResultFilePath(target.getFullPathName().toWideCharPointer())) ||
                        FAILED(args->get_DownloadOperation(&testDownload))) {
                        args->put_Cancel(TRUE);
                        return fail("Cannot redirect the test export.");
                    }
                    saving.push_back(testDownload);
                    return S_OK;
                });
            require(SUCCEEDED(downloads->add_DownloadStarting(handler.Get(), &token)), "Cannot attach test export.");
        }
        web->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                LPWSTR uri = nullptr;
                args->get_Uri(&uri);
                if (!isEditor(takeString(uri))) args->put_Cancel(TRUE);
                else engine.reset();
                return S_OK;
            }).Get(), &token);
        web->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>(
            [](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
                return args->put_Handled(TRUE);
            }).Get(), &token);
        web->add_ProcessFailed(Callback<ICoreWebView2ProcessFailedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
                COREWEBVIEW2_PROCESS_FAILED_KIND kind;
                args->get_ProcessFailedKind(&kind);
                if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED ||
                    kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED) {
                    engine.reset();
                    return fail("The Studio interface closed unexpectedly. Reopen Studio to recover your draft.");
                }
                return S_OK;
            }).Get(), &token);
        web->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                LPWSTR text = nullptr;
                args->get_Source(&text);
                if (!isEditor(takeString(text))) return S_OK;
                text = nullptr;
                if (FAILED(args->get_WebMessageAsJson(&text))) return S_OK;
                const auto json = takeString(text);
                if (json.length() > 262144) return S_OK;
                const auto msg = juce::JSON::parse(json);
                if (custom && msg.hasProperty("caption")) {
                    const auto command=msg["caption"].toString();
                    if (command=="state" && msg["title"].isString() && msg["status"].isString()
                        && msg["mixer"].isBool() && msg["connected"].isBool() && msg["disabled"].isInt()) {
                        frame.update(msg["title"].toString().substring(0,512).toWideCharPointer(),
                                     msg["status"].toString().substring(0,64).toWideCharPointer(),
                                     bool(msg["mixer"]),bool(msg["connected"]),int(msg["disabled"]));
                    } else if (command=="toggle") frame.toggleImmersive();
                    else if (command=="exit"&&frame.immersive()) frame.toggleImmersive();
                    else if (command=="focusMore") frame.focusMore();
                    return S_OK;
                }
                if (smoke && msg.hasProperty("test")) {
                    if (msg["test"].toString() != "ok") return fail(msg["test"].toString());
                    if (windowTest && !bool(msg["download"])) {PostQuitMessage(0);return S_OK;}
                    if (windowTest || url.startsWith("http:")) {
                        awaitingDownload = true;
                        SetTimer(window, 2, 15000, nullptr);
                        return S_OK;
                    }
                    return capture();
                }
                engine.dispatch(msg);
                return S_OK;
            }).Get(), &token);
        web->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [this](ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs* args) -> HRESULT {
                BOOL ok = FALSE;
                args->get_IsSuccess(&ok);
                if (!ok) return fail("Could not load the local Studio editor.");
                if (smoke&&!windowTest) web->ExecuteScript(smokeScript, nullptr);
                return S_OK;
            }).Get(), &token);
        auto injected = Callback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>(
            [this](HRESULT hr, LPCWSTR) -> HRESULT {
                if (FAILED(hr)) return fail("Native audio could not be attached.", hr);
                const auto nav = web->Navigate(url.toWideCharPointer());
                return FAILED(nav) ? fail("Cannot open Studio.", nav) : S_OK;
            });
        const auto flags=String("Object.defineProperty(window,'kickfoxNative',{value:true});")+
            "Object.defineProperty(window,'kickfoxDiskRender',{value:true});"+
            "Object.defineProperty(window,'kickfoxFlac',{value:true});"+
            "Object.defineProperty(window,'kickfoxDiskPlayback',{value:true});"+
            "Object.defineProperty(window,'kickfoxRecovery',{value:true});"+
            (diskDraft?"Object.defineProperty(window,'kickfoxDiskDraft',{value:true});":"")+
            (helperUnavailable?"Object.defineProperty(window,'kickfoxHelperUnavailable',{value:true});":"")+
            (!smoke&&url.startsWith("http:")&&!url.startsWith("http://127.0.0.1:47637/")?
                "Object.defineProperty(window,'kickfoxTemporaryDraft',{value:true});":"")+
            (custom?"Object.defineProperty(window,'kickfoxCaption',{value:true});":"");
        require(SUCCEEDED(web->AddScriptToExecuteOnDocumentCreated(flags.toWideCharPointer(),injected.Get())), "Cannot attach native audio.");
    }

    void checkDownload() {
        COREWEBVIEW2_DOWNLOAD_STATE state;
        if (FAILED(testDownload->get_State(&state))) {
            fail("Cannot check the test download.");
        } else if (state == COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED) {
            COREWEBVIEW2_DOWNLOAD_INTERRUPT_REASON reason {};
            testDownload->get_InterruptReason(&reason);
            fail("WebView2 interrupted the download, reason " + String((int)reason));
        } else if (state == COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED) {
            awaitingDownload = false;
            if (windowTest) PostQuitMessage(0);
            else capture();
        }
    }

    HRESULT capture() {
        auto folder = File::getCurrentWorkingDirectory();
        ComPtr<IStream> stream;
        const auto path = folder.getChildFile("native-test.png").getFullPathName();
        if (FAILED(SHCreateStreamOnFileEx(path.toWideCharPointer(), STGM_WRITE|STGM_CREATE|STGM_SHARE_EXCLUSIVE,
            FILE_ATTRIBUTE_NORMAL, TRUE, nullptr, &stream))) return fail("Cannot save the UI capture.");
        const auto done = Callback<ICoreWebView2CapturePreviewCompletedHandler>(
            [this, stream, folder](HRESULT hr) -> HRESULT {
                if (FAILED(hr)) return fail("Cannot capture WebView2.", hr);
                stream->Commit(STGC_DEFAULT);
                folder.getChildFile("native-test.txt").replaceWithText("Native UI, callback, A/B, mixer and full 35 s render passed.");
                PostQuitMessage(0);
                return S_OK;
            });
        const auto result = web->CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, stream.Get(), done.Get());
        return FAILED(result) ? fail("Capture request failed.", result) : S_OK;
    }
};
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR command, int) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    juce::ScopedJuceInitialiser_GUI juce;
    const auto option = String(command).trim();
    const bool probe=option=="--bridge --window-test";
    const bool packaged = option == "--package-test" || option == "--window-test";
    const bool testing = probe || packaged || option == "--self-test" || option == "--bridge --self-test";
    try {
        // Legacy launchers already own their relay. Shift + open retains access
        // to drafts from the old file-based offline editor.
        const bool external=probe || option=="--bridge" || option=="--bridge --self-test";
        const bool automatic=packaged || (option.isEmpty() && !(GetAsyncKeyState(VK_SHIFT)&0x8000));
        auto entry=entryPoint(external);
        StudioHelper helper;
        bool unavailable=false;
        if (automatic) {
            const auto folder=File::getSpecialLocation(File::currentExecutableFile).getParentDirectory().getFullPathName();
            const auto url=helper.start(folder.toWideCharPointer());
            unavailable=url.empty();
            if (!unavailable) entry=String(url);
        }
        Window app(testing, std::move(entry),probe || option=="--window-test",unavailable);
        return app.run(instance);
    } catch (const std::exception& e) {
        if (testing) File::getCurrentWorkingDirectory().getChildFile("native-test.txt").replaceWithText(e.what());
        else MessageBoxW(nullptr, String(e.what()).toWideCharPointer(), L"Kickfox Studio", MB_OK|MB_ICONERROR);
        return 1;
    }
}
