#include "EngineBridge.h"
#include "SmokeScript.h"
#include <shlwapi.h>
#include <shlobj.h>
#include <regex>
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
    Window(bool testing, String entry) : smoke(testing), url(std::move(entry)), engine(smoke) {}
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
        AdjustWindowRectEx(&bounds, WS_OVERLAPPEDWINDOW, FALSE, 0);
        window = CreateWindowW(wc.lpszClassName, L"Kickfox Studio", WS_OVERLAPPEDWINDOW,
            CW_USEDEFAULT, CW_USEDEFAULT, bounds.right - bounds.left, bounds.bottom - bounds.top,
            nullptr, nullptr, instance, this);
        require(window != nullptr, "Cannot create the Studio window.");
        if (!smoke) ShowWindow(window, SW_SHOWMAXIMIZED);
        PWSTR folder = nullptr;
        require(SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &folder)),
                "Windows local application data is unavailable.");
        auto profile = File(takeString(folder)).getChildFile("Kickfox/Studio/WebView2");
        if (smoke) profile = File::getSpecialLocation(File::tempDirectory).getChildFile("Kickfox-test-" + juce::Uuid().toString());
        require(profile.createDirectory().wasOk(), "Cannot create Studio's local browser profile.");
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
    String url;
    kf::EngineBridge engine;
    HWND window = nullptr;
    ComPtr<ICoreWebView2Environment> environment;
    ComPtr<ICoreWebView2Controller> controller;
    ComPtr<ICoreWebView2> web;
    ComPtr<ICoreWebView2DownloadOperation> testDownload;
    bool awaitingDownload = false;

    HRESULT fail(String reason, HRESULT status = S_OK) {
        if (FAILED(status)) reason += " (" + String::toHexString((int)status) + ")";
        if (smoke) File::getCurrentWorkingDirectory().getChildFile("native-test.txt").replaceWithText(reason);
        else MessageBoxW(window, reason.toWideCharPointer(), L"Kickfox Studio", MB_OK | MB_ICONERROR);
        PostQuitMessage(1);
        return S_OK;
    }

    void layout() {
        if (!controller) return;
        RECT rect {};
        GetClientRect(window, &rect);
        controller->put_Bounds(rect);
    }

    static LRESULT CALLBACK windowProc(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
        if (msg == WM_NCCREATE)
            SetWindowLongPtr(hwnd, GWLP_USERDATA, (LONG_PTR)reinterpret_cast<CREATESTRUCT*>(l)->lpCreateParams);
        auto* self = reinterpret_cast<Window*>(GetWindowLongPtr(hwnd, GWLP_USERDATA));
        if (self) switch (msg) {
            case WM_SIZE: self->layout(); return 0;
            case WM_SETFOCUS:
                if (self->controller) self->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                break;
            case WM_TIMER:
                if (w == 2) return self->fail(!self->awaitingDownload ? "Native editor self-test timed out."
                    : self->testDownload ? "Export download did not finish." : "Export did not start a download.");
                self->engine.tick();
                if (self->awaitingDownload && self->testDownload) self->checkDownload();
                return 0;
            case WM_GETMINMAXINFO: reinterpret_cast<MINMAXINFO*>(l)->ptMinTrackSize = {780, 600}; return 0;
            case WM_CLOSE: PostQuitMessage(0); return 0;
        }
        return DefWindowProc(hwnd, msg, w, l);
    }

    bool isEditor(const String& uri) const {
        return uri.upToFirstOccurrenceOf("#", false, false) == url.upToFirstOccurrenceOf("#", false, false);
    }

    void setup(ICoreWebView2Controller* ctl) {
        controller = ctl;
        require(SUCCEEDED(ctl->get_CoreWebView2(&web)), "Cannot access the Studio editor.");
        engine.connect(environment.Get(), web.Get());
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
                if (smoke && msg.hasProperty("test")) {
                    if (msg["test"].toString() != "ok") return fail(msg["test"].toString());
                    if (url.startsWith("http:")) {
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
                if (smoke) web->ExecuteScript(smokeScript, nullptr);
                return S_OK;
            }).Get(), &token);
        auto injected = Callback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>(
            [this](HRESULT hr, LPCWSTR) -> HRESULT {
                if (FAILED(hr)) return fail("Native audio could not be attached.", hr);
                const auto nav = web->Navigate(url.toWideCharPointer());
                return FAILED(nav) ? fail("Cannot open Studio.", nav) : S_OK;
            });
        require(SUCCEEDED(web->AddScriptToExecuteOnDocumentCreated(
            LR"(Object.defineProperty(window,'kickfoxNative',{value:true}))", injected.Get())), "Cannot attach native audio.");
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
            capture();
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
    const bool testing = option == "--self-test" || option == "--bridge --self-test";
    try {
        Window app(testing, entryPoint(option == "--bridge" || option == "--bridge --self-test"));
        return app.run(instance);
    } catch (const std::exception& e) {
        if (testing) File::getCurrentWorkingDirectory().getChildFile("native-test.txt").replaceWithText(e.what());
        else MessageBoxW(nullptr, String(e.what()).toWideCharPointer(), L"Kickfox Studio", MB_OK|MB_ICONERROR);
        return 1;
    }
}
