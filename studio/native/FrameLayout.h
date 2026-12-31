#pragma once
#include <windows.h>
#include <array>
#include <algorithm>

namespace caption {
enum Control { Fox, Project, Arrange, Mixer, Codex, Save, Import, Export, More, Minimize, Maximize, Close, Count };
struct Layout {
    std::array<RECT, Count> buttons {};
    RECT drag {}, status {}, child {};
    int height = 0, rim = 0, dpi = 96;
    bool wide = false, compact = false;
    int px(int dip) const { return MulDiv(dip, dpi, 96); }
    int dip(int pixels) const { return MulDiv(pixels, 96, dpi); }

    void calculate(int width, int total, int scale, int border, int nameWidth, bool saving, bool immersive) {
        *this = {};
        dpi = scale;
        child = {0,0,width,total};
        if (immersive) return;
        int w = dip(width), h = dip(total);
        wide = w > 1320;
        compact = w <= 955;
        height = px(h <= 696 ? 46 : h <= 804 ? 50 : h <= 880 ? 52 : 56);
        rim = border;
        child = {rim, height, width-rim, total-rim};
        auto place = [&](int id, int left, int right, int size) {
            int top = (height-px(size))/2;
            buttons[id] = {px(left), top, px(right), top+px(size)};
        };
        int cap = compact ? 42 : 46;
        for (int n=0; n<3; ++n)
            buttons[Minimize+n] = {width-px(cap*(3-n)),0,width-px(cap*(2-n)),height-1};
        int x = w - 3*cap - (compact ? 9 : 19);
        auto fromRight = [&](int id, int length) {
            place(id, x-length, x, 33); x -= length+5;
        };
        fromRight(More, 32);
        if (w>1140) {
            fromRight(Export, 83); fromRight(Import, 78); fromRight(Save, 33);
            x -= 20;
        }
        fromRight(Codex, compact ? 67 : 78);
        place(Fox, 12, 47, 35);
        x = wide ? 190 : 50;
        int mode = w<=835 ? 132 : compact ? 176 : 202;
        int state = saving ? 78 : wide ? 104 : 31;
        int gap = compact ? 6 : 12;
        int available = dip(buttons[Codex].left)-x-state-gap-mode-116;
        int project = std::min(available, std::clamp(dip(nameWidth)+39, 65, wide ? 192 : compact ? 99 : 154));
        place(Project, x, x+project, 34);
        x += project;
        status = {px(x),0,px(x+state),height-1};
        x += state+gap;
        place(Arrange,x,x+mode/2+5,34);
        place(Mixer,x+mode/2+7,x+mode,34);
        drag = {buttons[Mixer].right, rim, buttons[Codex].left,height};
    }

    LRESULT hit(POINT p, int width, int total) const {
        if (rim) {
            bool left=p.x<rim, right=p.x>=width-rim, top=p.y<rim, bottom=p.y>=total-rim;
            if (top && left) return HTTOPLEFT;
            if (top && right) return HTTOPRIGHT;
            if (bottom && left) return HTBOTTOMLEFT;
            if (bottom && right) return HTBOTTOMRIGHT;
            if (left) return HTLEFT;
            if (right) return HTRIGHT;
            if (top) return HTTOP;
            if (bottom) return HTBOTTOM;
        }
        if (PtInRect(&drag,p)) return HTCAPTION;
        if (PtInRect(&buttons[Maximize],p)) return HTMAXBUTTON;
        if (PtInRect(&buttons[Minimize],p)) return HTMINBUTTON;
        if (PtInRect(&buttons[Close],p)) return HTCLOSE;
        return HTCLIENT;
    }
};
}
