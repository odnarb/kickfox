#include "FrameLayout.h"
#include <cstdio>
#include <cstdlib>

static void check(bool ok, const char* note) {
    if (!ok) { std::fprintf(stderr, "Frame check failed: %s\n", note); std::exit(1); }
}
int main() {
    using namespace caption;
    for (int dpi : {96,120,144,192}) {
        auto px=[=](int n){return MulDiv(n,dpi,96);};
        for (int w : {780, 835, 860, 955, 956, 1140, 1141, 1320, 1321, 1440, 1600, 1920}) {
            for (int h : {600, 640, 720, 800, 880, 900, 1000}) {
                for (bool saving : {false,true}) {
                    int x=px(w), y=px(h);
                    Layout a;
                    a.calculate(x,y,dpi,px(8),px(saving?800:46),saving,false);
                    auto hit=[&](int left,int top){return a.hit({left,top},x,y);};
                    check(a.drag.right-a.drag.left>=px(116)-1,"drag span");
                    check(a.buttons[Project].right-a.buttons[Project].left>=px(50),"project button");
                    check(a.buttons[Close].right==x,"right edge");
                    check(a.buttons[Minimize].right==a.buttons[Maximize].left &&
                          a.buttons[Maximize].right==a.buttons[Close].left,"shared pixel boundaries");
                    check(a.child.left==a.rim && a.child.top==a.height &&
                          a.child.right==x-a.rim && a.child.bottom==y-a.rim,"editor inset");
                    check(hit(a.drag.left,a.height/2)==HTCAPTION &&
                          hit(a.drag.right,a.height/2)==HTCLIENT,"caption boundaries");
                    check(hit(1,1)==HTTOPLEFT && hit(x-1,1)==HTTOPRIGHT &&
                          hit(1,y-1)==HTBOTTOMLEFT && hit(x-1,y-1)==HTBOTTOMRIGHT,"corners");
                    check(hit(1,y/2)==HTLEFT && hit(x-1,y/2)==HTRIGHT &&
                          hit(x/2,1)==HTTOP && hit(x/2,y-1)==HTBOTTOM,"edges");
                    for (int i=0;i<Count;i++) {
                        auto r=a.buttons[i];
                        bool folded=w<=1140 && i>=Save && i<=Export;
                        check(bool(IsRectEmpty(&r))==folded,"button reflow");
                        if (!folded) {
                            int code=hit((r.left+r.right)/2,(r.top+r.bottom)/2);
                            check(code==(i==Maximize?HTMAXBUTTON:i==Minimize?HTMINBUTTON:i==Close?HTCLOSE:HTCLIENT),"button ownership");
                        }
                    }
                    a.calculate(x,y,dpi,0,px(100),saving,false);
                    check(hit(x-1,0)==HTCLOSE && hit(0,y-1)==HTCLIENT,"maximized edges");
                    a.calculate(x,y,dpi,0,0,saving,true);
                    check(a.height==0 && a.child.bottom==y && hit(x/2,0)==HTCLIENT,"immersive");
                }
            }
        }
    }
    std::puts("Caption geometry, layout breakpoints, hit targets and shared edges passed at four DPI settings.");
}
