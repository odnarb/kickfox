#include "WindowFrame.h"
#include <dwmapi.h>
#include <windowsx.h>
#include <shlwapi.h>
using std::min;
using std::max;
#include <gdiplus.h>

namespace caption {
namespace {
constexpr COLORREF ground=RGB(23,26,30), text=RGB(211,216,223), soft=RGB(167,177,191),
    dim=RGB(125,135,150), selected=RGB(48,53,61), accent=RGB(255,163,110);
constexpr int baseID=410;
constexpr const wchar_t* labels[] = {L"Window menu", L"Project", L"Arrange", L"Mixer", L"Codex",
    L"Save project", L"Import audio", L"Export mix", L"More actions", L"Minimize", L"Maximize", L"Close"};
constexpr const char* actions[] = {"", "project", "arrange", "mix", "connect","save","import","export","more"};
void block(HDC dc, RECT r, COLORREF color, int curve=0) {
    auto brush=CreateSolidBrush(color);
    if (curve) {
        auto old=SelectObject(dc,brush), pen=SelectObject(dc,GetStockObject(NULL_PEN));
        RoundRect(dc,r.left,r.top,r.right+1,r.bottom+1,curve,curve);
        SelectObject(dc,pen); SelectObject(dc,old);
    } else FillRect(dc,&r,brush);
    DeleteObject(brush);
}
HFONT font(int height, bool bold=false, bool glyph=false) {
    return CreateFontW(-height,0,0,0,bold?FW_SEMIBOLD:FW_NORMAL,FALSE,FALSE,FALSE,DEFAULT_CHARSET,
        OUT_DEFAULT_PRECIS,CLIP_DEFAULT_PRECIS,CLEARTYPE_QUALITY,DEFAULT_PITCH,
        glyph?L"Segoe MDL2 Assets":L"Segoe UI");
}
void label(HDC dc, RECT r, const wchar_t* s,int height,COLORREF color,bool bold=false,bool glyph=false,UINT align=DT_CENTER) {
    auto f=font(height,bold,glyph);
    auto old=SelectObject(dc,f);
    SetBkMode(dc,TRANSPARENT); SetTextColor(dc,color);
    DrawTextW(dc,s,-1,&r,DT_VCENTER|DT_SINGLELINE|DT_NOPREFIX|DT_END_ELLIPSIS|align);
    SelectObject(dc,old); DeleteObject(f);
}
HICON resourceIcon(int id,int w,int h) {
    auto module=GetModuleHandle(nullptr);
    auto r=FindResourceW(module,MAKEINTRESOURCEW(id),RT_RCDATA);
    if (!r) return nullptr;
    auto data=static_cast<BYTE*>(LockResource(LoadResource(module,r)));
    auto bytes=SizeofResource(module,r);
    // Rasterize from the original PNG once per DPI change. DrawIconEx's
    // default nearest-neighbor scaling loses details at caption sizes.
    HICON result=nullptr;
    Gdiplus::GdiplusStartupInput options;
    ULONG_PTR token=0;
    if (Gdiplus::GdiplusStartup(&token,&options,nullptr)==Gdiplus::Ok) {
        if (auto stream=SHCreateMemStream(data,bytes)) {
            {
                Gdiplus::Bitmap src(stream);
                Gdiplus::Bitmap dst(w,h,PixelFormat32bppPARGB);
                Gdiplus::Graphics g(&dst);
                g.SetInterpolationMode(Gdiplus::InterpolationModeHighQualityBicubic);
                g.SetPixelOffsetMode(Gdiplus::PixelOffsetModeHalf);
                if (g.DrawImage(&src,0,0,w,h)==Gdiplus::Ok) dst.GetHICON(&result);
            }
            stream->Release();
        }
        Gdiplus::GdiplusShutdown(token);
    }
    return result?result:CreateIconFromResourceEx(data,bytes,TRUE,0x00030000,w,h,LR_DEFAULTCOLOR);
}
int controlForHit(int ht) {
    return ht==HTMAXBUTTON?Maximize:ht==HTMINBUTTON?Minimize:ht==HTCLOSE?Close:-1;
}
}

void Frame::attach(HWND parent, Notify send) {
    host=parent;
    notify=std::move(send);
    BOOL dark=TRUE;
    DwmSetWindowAttribute(host,20,&dark,sizeof(dark)); // DWMWA_USE_IMMERSIVE_DARK_MODE
    // The caption paints the entire client area. Extending DWM glass even
    // one pixel here exposes a bright seam above the GDI-painted header.
    INITCOMMONCONTROLSEX cc {sizeof(cc),ICC_WIN95_CLASSES};
    InitCommonControlsEx(&cc);
    tooltip=CreateWindowExW(WS_EX_TOPMOST,TOOLTIPS_CLASSW,nullptr,WS_POPUP|TTS_ALWAYSTIP|TTS_NOPREFIX,
        0,0,0,0,host,nullptr,nullptr,nullptr);
    SendMessage(tooltip,TTM_SETMAXTIPWIDTH,0,480);
    for (int i=0;i<Count;++i) {
        auto b=CreateWindowExW(0,L"BUTTON",labels[i],WS_CHILD|WS_TABSTOP|BS_OWNERDRAW,
            0,0,1,1,host,reinterpret_cast<HMENU>(static_cast<INT_PTR>(baseID+i)),GetModuleHandle(nullptr),nullptr);
        controls[i]=b;
        SetWindowSubclass(b,buttonProc,i,reinterpret_cast<DWORD_PTR>(this));
        TOOLINFOW ti {sizeof(ti)};
        ti.hwnd=host; ti.uFlags=TTF_IDISHWND|TTF_SUBCLASS; ti.uId=reinterpret_cast<UINT_PTR>(b);
        ti.lpszText=LPSTR_TEXTCALLBACKW;
        SendMessage(tooltip,TTM_ADDTOOLW,0,reinterpret_cast<LPARAM>(&ti));
    }
    SetWindowPos(host,nullptr,0,0,0,0,SWP_NOSIZE|SWP_NOMOVE|SWP_NOACTIVATE|SWP_NOZORDER|SWP_FRAMECHANGED);
    layout();
}

void Frame::update(std::wstring name,std::wstring saved,bool mix,bool online,int blocked) {
    bool resize=name!=project||status!=saved;
    if (name!=project) SetWindowTextW(host,(name+L" · Kickfox Studio").c_str());
    project=std::move(name); status=std::move(saved); mixer=mix; connected=online; disabled=blocked;
    SetWindowTextW(controls[Project],(L"Project · "+project+L" · "+status).c_str());
    SetWindowTextW(controls[Codex],connected?L"Codex enabled":L"Connect Codex");
    SetWindowTextW(controls[Mixer],mixer?L"Mixer selected":L"Mixer");
    SetWindowTextW(controls[Arrange],mixer?L"Arrange":L"Arrange selected");
    for (int i=Project;i<=More;++i) EnableWindow(controls[i],!(blocked&(1<<i)));
    if (resize) layout();
    else invalidate();
}

void Frame::layout() {
    if (!host || IsIconic(host)) return;
    UINT dpi=GetDpiForWindow(host);
    RECT client {};
    GetClientRect(host,&client);
    int border=IsZoomed(host)?0:GetSystemMetricsForDpi(SM_CXSIZEFRAME,dpi)+GetSystemMetricsForDpi(SM_CXPADDEDBORDER,dpi);
    auto dc=GetDC(host);
    auto f=font(MulDiv(14,dpi,96),true);
    auto old=SelectObject(dc,f);
    SIZE extent {};
    GetTextExtentPoint32W(dc,project.data(),static_cast<int>(project.size()),&extent);
    SelectObject(dc,old); DeleteObject(f); ReleaseDC(host,dc);
    if (!wordmark || dpi!=static_cast<UINT>(area.dpi)) {
        if (wordmark) DestroyIcon(wordmark);
        if (fox) DestroyIcon(fox);
        wordmark=resourceIcon(102,MulDiv(78,dpi,96),MulDiv(15,dpi,96));
        fox=resourceIcon(101,MulDiv(29,dpi,96),MulDiv(29,dpi,96));
    }
    area.calculate(client.right,client.bottom,dpi,border,extent.cx,status.find(L"Saving")==0,full);
    for (int i=0;i<Count;i++) {
        auto r=area.buttons[i];
        if (IsRectEmpty(&r)) ShowWindow(controls[i],SW_HIDE);
        else SetWindowPos(controls[i],nullptr,r.left,r.top,r.right-r.left,r.bottom-r.top,
                          SWP_NOZORDER|SWP_NOACTIVATE|SWP_SHOWWINDOW);
    }
    SetWindowTextW(controls[Maximize],IsZoomed(host)?L"Restore":L"Maximize");
    invalidate();
}
void Frame::invalidate(){
    InvalidateRect(host,nullptr,FALSE);
    for (auto b:controls) InvalidateRect(b,nullptr,FALSE);
}
void Frame::paint(HDC dc) {
    RECT r {};
    GetClientRect(host,&r);
    block(dc,r,ground);
    if (full) return;
    auto px=[&](int x){return area.px(x);};
    int h=area.height, x=area.buttons[Minimize].left-px(area.compact?5:10);
    block(dc,{0,h-1,r.right,h},RGB(54,59,66));
    block(dc,{x,h/2-px(10),x+1,h/2+px(10)},RGB(61,67,76));
    if (area.wide) {
        if (wordmark) DrawIconEx(dc,px(52),h/2-px(7),wordmark,px(78),px(15),0,nullptr,DI_NORMAL);
        label(dc,{px(130),0,px(182),h},L"Studio",px(14),active?text:dim,true);
        block(dc,{px(185),h/2-px(10),px(185)+1,h/2+px(10)},selected);
    }
    auto s=area.status;
    bool saving=status.find(L"Saving")==0;
    bool failed=status.find(L"unavailable")!=std::wstring::npos;
    if (!area.wide&&!saving) {
        label(dc,s,failed?L"\uE7BA":L"\uE74E",px(14),failed?accent:soft,false,true);
    } else {
        label(dc,s,failed?L"Save a file":saving?L"Saving…":status.c_str(),px(13),failed||saving?accent:active?soft:dim);
    }
}
void Frame::draw(const DRAWITEMSTRUCT& d) {
    int i=static_cast<int>(d.CtlID)-baseID;
    if (i<0||i>=Count) return;
    auto px=[&](int x){return area.px(x);};
    RECT r=d.rcItem;
    auto dc=CreateCompatibleDC(d.hDC);
    auto bitmap=CreateCompatibleBitmap(d.hDC,r.right,r.bottom);
    auto old=SelectObject(dc,bitmap);
    bool down=pressed==i||(d.itemState&ODS_SELECTED), enabled=IsWindowEnabled(d.hwndItem);
    bool hot=enabled&&(i==hover||down), chosen=(i==Mixer&&mixer)||(i==Arrange&&!mixer);
    COLORREF ink=!enabled||!active?dim:hot||chosen?RGB(245,246,248):text;
    block(dc,r,ground);
    auto bg=hot?(i==Close?RGB(196,43,28):RGB(54,60,69)):chosen?selected:
            i==Codex&&connected?RGB(33,54,49):i==Export?RGB(39,44,51):ground;
    if (bg!=ground) block(dc,r,bg,i>=Minimize?0:px(9));
    auto glyph=[&](const wchar_t* g,RECT rect,int size=15){label(dc,rect,g,px(size),ink,false,true);};
    auto pair=[&](const wchar_t* g,const wchar_t* name){
        if (area.dip(area.child.right+area.rim)<=835&&(i==Arrange||i==Mixer))
            return label(dc,r,name,px(13),ink,chosen);
        auto icon=r;icon.left=px(7);icon.right=px(25);
        label(dc,icon,g,px(14),chosen?accent:ink,false,true);
        auto rest=r;rest.left=px(23);rest.right-=px(4);
        label(dc,rest,name,px(area.compact?13:14),ink,chosen);
    };
    switch (i) {
        case Fox: {
            auto icon=fox?fox:reinterpret_cast<HICON>(GetClassLongPtrW(host,GCLP_HICON));
            DrawIconEx(dc,(r.right-px(29))/2,(r.bottom-px(29))/2,icon,px(29),px(29),0,nullptr,DI_NORMAL);
            break;
        }
        case Project:
            label(dc,{px(7),0,r.right-px(23),r.bottom},project.c_str(),px(area.compact?13:14),ink,true,false,DT_LEFT);
            glyph(L"\uE70D",{r.right-px(21),0,r.right-px(4),r.bottom},10);break;
        case Arrange:pair(L"\uE81E",L"Arrange");break;
        case Mixer:pair(L"\uE9E9",L"Mixer");break;
        case Codex:
            block(dc,{px(8),r.bottom/2-px(3),px(14),r.bottom/2+px(3)},connected?RGB(102,223,193):soft,px(6));
            label(dc,{px(14),0,r.right,r.bottom},L"Codex",px(14),ink);break;
        case Save:glyph(L"\uE74E",r);break;
        case Import:pair(L"\uE8B5",L"Import");break;
        case Export:pair(L"\uE896",L"Export");break;
        case More:glyph(L"\uE712",r);break;
        case Minimize:glyph(L"\uE921",r,11);break;
        case Maximize:glyph(IsZoomed(host)?L"\uE923":L"\uE922",r,11);break;
        case Close:glyph(L"\uE8BB",r,11);break;
    }
    if (keyboard&&GetFocus()==d.hwndItem) {
        auto brush=CreateSolidBrush(RGB(255,215,156));
        InflateRect(&r,-px(3),-px(3));
        for (int n=0;n<px(2);n++) {FrameRect(dc,&r,brush);InflateRect(&r,-1,-1);}
        DeleteObject(brush);
    }
    BitBlt(d.hDC,0,0,d.rcItem.right,d.rcItem.bottom,dc,0,0,SRCCOPY);
    SelectObject(dc,old);DeleteObject(bitmap);DeleteDC(dc);
}

void Frame::setHover(int next) {
    if (hover==next) return;
    if (hover>=0) InvalidateRect(controls[hover],nullptr,FALSE);
    hover=next;
    if (hover>=0) InvalidateRect(controls[hover],nullptr,FALSE);
}
LRESULT Frame::hit(LPARAM l) const {
    POINT point {GET_X_LPARAM(l),GET_Y_LPARAM(l)};
    ScreenToClient(host,&point);
    RECT c {};
    GetClientRect(host,&c);
    return area.hit(point,c.right,c.bottom);
}
void Frame::menu(POINT p) {
    auto m=GetSystemMenu(host,FALSE);
    if (!m) return;
    auto enable=[&](UINT id,bool on){EnableMenuItem(m,id,MF_BYCOMMAND|(on?MF_ENABLED:MF_GRAYED));};
    bool normal=!full&&!IsZoomed(host);
    enable(SC_RESTORE,!normal);enable(SC_SIZE,normal);enable(SC_MOVE,normal);enable(SC_MAXIMIZE,normal);
    auto cmd=TrackPopupMenu(m,TPM_RETURNCMD|TPM_RIGHTBUTTON,p.x,p.y,0,host,nullptr);
    if (cmd) PostMessage(host,WM_SYSCOMMAND,cmd,0);
}
void Frame::invoke(int id) {
    if (id<0||id>=Count||!IsWindowEnabled(controls[id])) return;
    if (id==Fox) {
        POINT p{area.buttons[Fox].left,area.height};
        ClientToScreen(host,&p); menu(p);
    } else if (id>=Minimize) {
        PostMessage(host,WM_SYSCOMMAND,id==Minimize?SC_MINIMIZE:id==Close?SC_CLOSE:
                    IsZoomed(host)?SC_RESTORE:SC_MAXIMIZE,0);
    } else notify(actions[id]);
}
bool Frame::hasCaptionFocus() const {
    return std::find(controls.begin(),controls.end(),GetFocus())!=controls.end();
}
void Frame::focusEditor(bool reverse) {
    if (enterEditor) enterEditor(reverse);
}
void Frame::focusMore() {
    if (full) return;
    keyboard=true;SetFocus(controls[More]);
}
void Frame::traverse(bool reverse) {
    keyboard=true;
    int start=reverse?Count:-1;
    for(int i=0;i<Count;i++) if (GetFocus()==controls[i]) start=i;
    for(int i=start+(reverse?-1:1);i>=0&&i<Count;i+=reverse?-1:1) {
        if (IsWindowVisible(controls[i])&&IsWindowEnabled(controls[i])) {SetFocus(controls[i]);return;}
    }
    focusEditor(reverse);
}
LRESULT CALLBACK Frame::buttonProc(HWND hwnd,UINT msg,WPARAM w,LPARAM l,UINT_PTR id,DWORD_PTR ref) {
    auto& f=*reinterpret_cast<Frame*>(ref);
    switch (msg) {
        case WM_NCHITTEST:
            if (f.hit(l)!=HTCLIENT) return HTTRANSPARENT;
            break;
        case WM_MOUSEMOVE: {
            f.setHover(static_cast<int>(id));
            TRACKMOUSEEVENT track {sizeof(track),TME_LEAVE,hwnd,0};TrackMouseEvent(&track);
            break;
        }
        case WM_MOUSELEAVE: if(f.hover==static_cast<int>(id)) f.setHover(-1);break;
        case WM_LBUTTONDOWN: f.keyboard=false;break;
        case WM_KEYDOWN:
            if (w==VK_TAB) {f.traverse(GetKeyState(VK_SHIFT)<0);return 0;}
            if (w==VK_ESCAPE) {f.focusEditor();return 0;}
            if (w==VK_F11) {if(!(l&(1<<30)))PostMessage(f.host,changeMode,0,0);return 0;}
            if (w==VK_RETURN) {if(!(l&(1<<30))) f.invoke(static_cast<int>(id));return 0;}
            break;
        case WM_NCDESTROY:RemoveWindowSubclass(hwnd,buttonProc,id);break;
    }
    return DefSubclassProc(hwnd,msg,w,l);
}

RECT Frame::monitor(bool work) const {
    MONITORINFO info {sizeof(info)};
    GetMonitorInfo(MonitorFromWindow(host,MONITOR_DEFAULTTONEAREST),&info);
    return work?info.rcWork:info.rcMonitor;
}
void Frame::fitMonitor(){
    RECT r=monitor(!full);
    SetWindowPos(host,nullptr,r.left,r.top,r.right-r.left,r.bottom-r.top,SWP_NOZORDER|SWP_NOACTIVATE|SWP_FRAMECHANGED);
}
void Frame::toggleImmersive() {
    if (!full) {
        GetWindowPlacement(host,&placement);
        style=GetWindowLongPtr(host,GWL_STYLE);
        previousFocus=hasCaptionFocus()?GetFocus():nullptr;
        full=true;
        if (previousFocus) focusEditor();
        SetWindowLongPtr(host,GWL_STYLE,(style&~(WS_OVERLAPPEDWINDOW|WS_MAXIMIZE))|WS_POPUP|WS_SYSMENU|WS_MINIMIZEBOX);
        fitMonitor();
    } else {
        full=false;
        SetWindowLongPtr(host,GWL_STYLE,style&~WS_MAXIMIZE);
        if (!MonitorFromRect(&placement.rcNormalPosition,MONITOR_DEFAULTTONULL)) {
            auto r=monitor(true);
            OffsetRect(&placement.rcNormalPosition,r.left-placement.rcNormalPosition.left,r.top-placement.rcNormalPosition.top);
        }
        SetWindowPlacement(host,&placement);
        SetWindowPos(host,nullptr,0,0,0,0,SWP_NOSIZE|SWP_NOMOVE|SWP_NOACTIVATE|SWP_NOZORDER|SWP_FRAMECHANGED);
    }
    layout();
    notify(full?"entered":"exited");
    if (!full && previousFocus && IsWindowVisible(previousFocus)) SetFocus(previousFocus);
}

std::optional<LRESULT> Frame::message(UINT msg,WPARAM w,LPARAM l) {
    if (!host) return {};
    LRESULT result=0;
    if (msg==WM_NCHITTEST) {
        // DWM may still report the old invisible title-bar button locations.
        // Use its result only inside our corresponding visible target.
        bool handled=DwmDefWindowProc(host,msg,w,l,&result);
        auto code=hit(l);
        return handled&&result==code?result:code;
    }
    int id=controlForHit(static_cast<int>(w));
    switch (msg) {
        case WM_NCCALCSIZE:
            if (!full&&IsZoomed(host)) {
                // A maximized overlapped HWND can extend beyond rcWork by
                // the entire system frame. Keep that area non-client.
                auto& bounds=*reinterpret_cast<RECT*>(l);
                MONITORINFO info {sizeof(info)};
                RECT visible {};
                if (GetMonitorInfo(MonitorFromRect(&bounds,MONITOR_DEFAULTTONEAREST),&info)&&
                    IntersectRect(&visible,&bounds,&info.rcWork)) bounds=visible;
            }
            return 0;
        case WM_NCACTIVATE: return DefWindowProc(host,msg,w,-1);
        case WM_NCPAINT: return 0;
        case WM_ERASEBKGND: return 1;
        case WM_PAINT: {
            PAINTSTRUCT ps {};
            auto dc=BeginPaint(host,&ps); paint(dc);EndPaint(host,&ps);return 0;
        }
        case WM_DRAWITEM:
            if (w>=baseID&&w<baseID+Count) { draw(*reinterpret_cast<DRAWITEMSTRUCT*>(l));return TRUE; }
            break;
        case WM_ACTIVATE: active=LOWORD(w)!=WA_INACTIVE;invalidate();break;
        case WM_NOTIFY:
            if (reinterpret_cast<NMHDR*>(l)->code==TTN_GETDISPINFOW) {
                auto tip=reinterpret_cast<NMTTDISPINFOW*>(l);
                int index=GetDlgCtrlID(reinterpret_cast<HWND>(tip->hdr.idFrom))-baseID;
                if (index>=0 && index<Count) tip->lpszText=index==Project?project.data():
                    const_cast<LPWSTR>(index==Maximize&&IsZoomed(host)?L"Restore":labels[index]);
                return 0;
            }
            break;
        case WM_COMMAND:
            if (HIWORD(w)==BN_CLICKED&&LOWORD(w)>=baseID&&LOWORD(w)<baseID+Count) {
                invoke(LOWORD(w)-baseID);return 0;
            }
            break;
        case WM_NCMOUSEMOVE:{
            setHover(id);
            TRACKMOUSEEVENT track{sizeof(track),TME_NONCLIENT|TME_LEAVE,host,0};
            TrackMouseEvent(&track);
            break;
        }
        case WM_NCMOUSELEAVE: setHover(-1);break;
        case WM_NCLBUTTONDOWN:case WM_NCLBUTTONDBLCLK:
            if (id>=0) {pressed=id;SetCapture(host);invalidate();return 0;}
            break;
        case WM_CAPTURECHANGED:pressed=-1;invalidate();break;
        case WM_LBUTTONUP:
            if (pressed>=0) {
                int button=pressed;
                POINT p {GET_X_LPARAM(l),GET_Y_LPARAM(l)};
                ReleaseCapture();
                if (PtInRect(&area.buttons[button],p)) invoke(button);
                return 0;
            }
            break;
        case WM_NCRBUTTONUP:
            if (w==HTCAPTION) {menu({GET_X_LPARAM(l),GET_Y_LPARAM(l)});return 0;}
            break;
        case WM_SYSCOMMAND:
            if ((w&0xfff0)==SC_KEYMENU&&l==VK_SPACE){invoke(Fox);return 0;}
            if (full&&(w&0xfff0)==SC_RESTORE&&!IsIconic(host)) {PostMessage(host,changeMode,0,0);return 0;}
            break;
        case changeMode:toggleImmersive();return 0;
        case WM_GETMINMAXINFO: {
            auto& mm=*reinterpret_cast<MINMAXINFO*>(l);
            auto r=monitor(true),m=monitor(false);
            mm.ptMaxPosition={r.left-m.left,r.top-m.top};
            mm.ptMaxSize={r.right-r.left,r.bottom-r.top};
            int dpi=GetDpiForWindow(host);
            mm.ptMinTrackSize={MulDiv(780,dpi,96),MulDiv(600,dpi,96)};
            return 0;
        }
        case WM_DPICHANGED:{
            RECT r=*reinterpret_cast<RECT*>(l);
            if (full||IsZoomed(host)) fitMonitor();
            else SetWindowPos(host,nullptr,r.left,r.top,r.right-r.left,r.bottom-r.top,SWP_NOZORDER|SWP_NOACTIVATE);
            layout(); break;
        }
        case WM_DISPLAYCHANGE:if (full||IsZoomed(host)) fitMonitor();break;
        case WM_DESTROY:
            if (wordmark) DestroyIcon(wordmark);
            if (fox) DestroyIcon(fox);
            break;
    }
    if ((msg==WM_NCMOUSEMOVE||msg==WM_NCMOUSELEAVE)&&DwmDefWindowProc(host,msg,w,l,&result)) return result;
    return {};
}
}
