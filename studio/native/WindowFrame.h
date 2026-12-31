#pragma once
#include "FrameLayout.h"
#include <functional>
#include <string>
#include <optional>
#include <commctrl.h>

namespace caption {
inline constexpr UINT changeMode=WM_APP+93;
// A real HWND band above WebView2. Standard button windows expose accessible
// names, focus and Invoke. The parent owns move, resize and all system actions.
class Frame {
public:
    using Notify = std::function<void(const char*)>;
    void attach(HWND, Notify);
    void layout();
    void update(std::wstring title, std::wstring status, bool mixer, bool online, int disabled);
    std::optional<LRESULT> message(UINT, WPARAM, LPARAM);
    void traverse(bool reverse);
    void toggleImmersive();
    void focusMore();
    void focusEditor(bool reverse = false);
    bool hasCaptionFocus() const;
    bool immersive() const { return full; }
    const Layout& bounds() const { return area; }
    std::function<void(bool)> enterEditor;
private:
    HWND host = nullptr;
    std::array<HWND,Count> controls {};
    Layout area;
    Notify notify;
    std::wstring project = L"Kickfox Studio", status = L"Opening…";
    bool mixer=false, connected=false, full=false, active=true, keyboard=false;
    int hover=-1, pressed=-1, disabled=0;
    WINDOWPLACEMENT placement {sizeof(WINDOWPLACEMENT)};
    LONG_PTR style = 0;
    HWND previousFocus=nullptr;
    HICON wordmark=nullptr, fox=nullptr;
    HWND tooltip=nullptr;
    static LRESULT CALLBACK buttonProc(HWND,UINT,WPARAM,LPARAM,UINT_PTR,DWORD_PTR);
    void invoke(int id);
    void menu(POINT);
    void invalidate();
    void setHover(int);
    void paint(HDC);
    void draw(const DRAWITEMSTRUCT&);
    LRESULT hit(LPARAM) const;
    RECT monitor(bool work) const;
    void fitMonitor();
};
}
