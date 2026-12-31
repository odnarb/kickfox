"""Opt-in Windows frame checks. Captures only the temporary Studio test HWND.
Run python studio/tests/window_frame.py after building. No real input, external
model, project, global keyboard injection or permanent pairing is used.
Add --check-top-edge to briefly show the test window above other windows and
check its first screen row after desktop composition.
"""
import argparse
import ctypes as c
from ctypes import wintypes as w
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import time
from unittest.mock import patch
from ui_gallery import bridge, codex_chat, pack, ScriptedEngineer, HERE, ROOT

ui = c.windll.user32
gdi = c.windll.gdi32
plus = c.windll.gdiplus
ui.SetProcessDpiAwarenessContext(c.c_void_p(-4))
for method in (ui.FindWindowExW, ui.GetDlgItem, ui.GetWindow, ui.GetDC, gdi.CreateCompatibleDC,
               gdi.CreateCompatibleBitmap, gdi.SelectObject):
    method.restype = c.c_void_p
ui.SendMessageW.argtypes = [w.HWND,w.UINT,w.WPARAM,w.LPARAM]
ui.SendMessageW.restype = w.LPARAM
ptr = c.c_void_p


class GuiThreadInfo(c.Structure):
    _fields_=[('size',w.DWORD),('flags',w.DWORD),('active',w.HWND),('focus',w.HWND),
              ('other',w.HWND*4),('caret',w.RECT)]


def shot(hwnd, path):
    """PW_RENDERFULLCONTENT includes the host caption and the WebView child."""
    r = w.RECT()
    assert ui.GetClientRect(hwnd, c.byref(r))
    width, height = r.right-r.left, r.bottom-r.top
    dc = ptr(ui.GetDC(hwnd))
    target = ptr(gdi.CreateCompatibleDC(dc))
    bitmap = ptr(gdi.CreateCompatibleBitmap(dc,width,height))
    original = ptr(gdi.SelectObject(target,bitmap))
    image = ptr()
    token = ptr()
    # GdiplusStartupInput version 1 and the Windows PNG encoder CLSID.
    options = (c.c_uint32*8)(1)
    encoder = (c.c_ubyte*16).from_buffer_copy(bytes.fromhex('06f47c55041ad3119a730000f81ef32e'))
    assert plus.GdiplusStartup(c.byref(token),c.byref(options),None)==0
    try:
        assert ui.PrintWindow(hwnd,target,3)  # PW_CLIENTONLY | PW_RENDERFULLCONTENT
        gdi.SelectObject(target,original)
        assert plus.GdipCreateBitmapFromHBITMAP(bitmap,None,c.byref(image))==0
        assert plus.GdipSaveImageToFile(image,str(path),c.byref(encoder),None)==0
    finally:
        if image: plus.GdipDisposeImage(image)
        plus.GdiplusShutdown(token)
        gdi.DeleteObject(bitmap)
        gdi.DeleteDC(target)
        ui.ReleaseDC(hwnd,dc)
    print(path.name,width,height,flush=True)


class Checkpoints(bridge.Handler):
    def dispatch(self):
        if self.path!='/api/window-check':
            return super().dispatch()
        if (self.command!='POST' or self.headers.get('Host')!=self.server.local_host
                or self.headers.get('Origin')!='http://'+self.server.local_host
                or self.headers.get('X-Kickfox-Token')!=self.server.token):
            raise bridge.Problem(403,'Private test session required.')
        name=json.loads(self.body('application/json',256))['name']
        try:
            self.server.test(name)
        except Exception as error:
            self.server.failure=error
            raise bridge.Problem(500,'Frame check failed.')
        return self.reply(200,{'ok':True})


def host_for(pid):
    hwnd=ptr()
    while True:
        hwnd=ptr(ui.FindWindowExW(None,hwnd,'KickfoxStudioWindow',None))
        assert hwnd.value, 'No temporary Studio window'
        owner=w.DWORD()
        ui.GetWindowThreadProcessId(hwnd,c.byref(owner))
        if owner.value==pid:
            return hwnd


def check_top_edge(hwnd):
    # PrintWindow captures the painted client before DWM adds its frame.
    # Only sample the test caption, away from rounded corners and glyphs.
    ui.WindowFromPoint.restype=ptr
    ui.GetAncestor.restype=ptr
    assert ui.SetWindowPos(hwnd,ptr(-1),0,0,0,0,0x13)  # topmost, no activation
    try:
        time.sleep(.35)
        c.windll.dwmapi.DwmFlush()
        area,origin=w.RECT(),w.POINT()
        assert ui.GetClientRect(hwnd,c.byref(area))
        assert ui.ClientToScreen(hwnd,c.byref(origin))
        dc=ptr(ui.GetDC(None))
        assert dc.value
        try:
            for percent in (15,40,50,65,85):
                x,y=origin.x+area.right*percent//100,origin.y
                owner=ptr(ui.WindowFromPoint(w.POINT(x,y+2)))
                assert ui.GetAncestor(owner,2)==hwnd.value,'Test window obscured'
                top=gdi.GetPixel(dc,x,y)
                inside=gdi.GetPixel(dc,x,y+2)
                assert top==inside and top!=-1,('Caption seam',x,y,top,inside)
        finally:
            ui.ReleaseDC(None,dc)
    finally:
        ui.SetWindowPos(hwnd,ptr(-2),0,0,0,0,0x13)  # remove topmost
    print('Composited top edge passed', 'maximized' if ui.IsZoomed(hwnd) else 'restored')


def checkpoints(proc, output, check_edge=False):
    hwnd=host_for(proc.pid)
    def resize(width,height):
        dpi=ui.GetDpiForWindow(hwnd)
        width,height=round(width*dpi/96),round(height*dpi/96)
        assert ui.SetWindowPos(hwnd,1,12,12,width,height,0x0050)  # HWND_BOTTOM, show without activation
        time.sleep(.34)
        return width,height

    def hit(x,y):
        point=w.POINT(x,y)
        assert ui.ClientToScreen(hwnd,c.byref(point))
        return ui.SendMessageW(hwnd,0x84,0,(point.x&0xffff)|((point.y&0xffff)<<16))

    def button(i):
        b=ptr(ui.GetDlgItem(hwnd,410+i))
        assert b.value
        return b

    def click(i):
        ui.SendMessageW(button(i),0xF5,0,0)  # BM_CLICK
        time.sleep(.16)

    def focus():
        info=GuiThreadInfo()
        info.size=c.sizeof(info)
        assert ui.GetGUIThreadInfo(ui.GetWindowThreadProcessId(hwnd,None),c.byref(info))
        return info.focus

    def maximized():
        assert ui.IsZoomed(hwnd)
        # resize() places the test window at the primary screen origin.
        work,client,point=w.RECT(),w.RECT(),w.POINT()
        assert ui.SystemParametersInfoW(0x30,0,c.byref(work),0)  # SPI_GETWORKAREA
        assert ui.GetClientRect(hwnd,c.byref(client))
        assert ui.ClientToScreen(hwnd,c.byref(point))
        measured=(point.x,point.y,point.x+client.right,point.y+client.bottom)
        expected=(work.left,work.top,work.right,work.bottom)
        assert measured==expected,(measured,expected)
        print('Maximized client bounds',measured,flush=True)

    def cancel_close():
        click(11)
        for _ in range(60):
            popup=ptr(ui.GetWindow(hwnd,6))  # GW_ENABLEDPOPUP of our own test window
            if popup.value and popup.value!=hwnd.value and not ui.IsWindowEnabled(hwnd):
                owner=w.DWORD()
                ui.GetWindowThreadProcessId(popup,c.byref(owner))
                assert owner.value==proc.pid and ui.GetDlgItem(popup,2),'Missing Cancel'
                ui.SendMessageW(popup,0x111,2,0)  # WM_COMMAND, IDCANCEL
                assert ui.IsWindowEnabled(hwnd)
                return
            time.sleep(.05)
        raise AssertionError('No warning before losing a preview')

    def verify(name):
        if name=='loaded':
            x,y=resize(1440,900)
            hits=[hit(a,b) for a,b in [(1,1),(x//2,1),(x-2,1),(1,y//2),(x-2,y//2),
                                       (1,y-2),(x//2,y-2),(x-2,y-2)]]
            assert hits==[13,12,14,10,11,16,15,17],hits
            assert hit(x//2,25)==2, 'Missing HTCAPTION'
            assert hit(x-round(69*ui.GetDpiForWindow(hwnd)/96),25)==9, 'Missing HTMAXBUTTON'
            assert hit(30,25)==1, 'Fox must never move the window'
            assert ui.GetSystemMenu(hwnd,False)
        elif name=='arrange':
            assert not ui.IsWindowEnabled(button(5))
            shot(hwnd,output/'01-Arrange.png')
            resize(860,720)
        elif name=='compact':
            assert not ui.IsWindowVisible(button(5)) and ui.IsWindowVisible(button(8))
            shot(hwnd,output/'03-Compact.png')
        elif name=='cancel-close':
            cancel_close()
        elif name=='minimum':
            resize(780,600)
            shot(hwnd,output/'07-Minimum.png')
            resize(860,720)
        elif name=='chat':
            shot(hwnd,output/'04-Chat.png')
            resize(1440,900)
        elif name=='immersive':
            assert not ui.IsWindowVisible(button(8))
            shot(hwnd,output/'11-Immersive.png')
        elif name=='restored':
            assert ui.IsWindowVisible(button(8))
            r=w.RECT()
            ui.GetWindowRect(hwnd,c.byref(r))
            assert abs(r.right-r.left-round(1440*ui.GetDpiForWindow(hwnd)/96))<=1
        elif name=='more':
            resize(860,720)
            click(8)
            shot(hwnd,output/'05-Overflow.png')
        elif name=='caption-focus':
            assert focus()==button(8).value,'Escape did not restore More focus'
            ui.SendMessageW(button(8),0x100,9,0)  # WM_KEYDOWN, Tab
            assert focus()==button(9).value,'Tab did not reach Minimize'
            ui.SendMessageW(button(9),0x100,0x7a,0)  # F11 from the caption
        elif name=='caption-restored':
            assert focus()==button(9).value,'F11 lost caption focus'
        elif name=='saving':
            resize(1440,900)
            shot(hwnd,output/'06-Saving.png')
        elif name=='switch':
            resize(1600,1000)
            click(3)
        elif name=='mixer':
            shot(hwnd,output/'02-Mixer.png')
            # The blank band, never one of the workspace controls.
            x,y=round(800*ui.GetDpiForWindow(hwnd)/96),round(25*ui.GetDpiForWindow(hwnd)/96)
            assert hit(x,y)==2
            p=w.POINT(x,y)
            ui.ClientToScreen(hwnd,c.byref(p))
            ui.SendMessageW(hwnd,0xA3,2,(p.x&0xffff)|((p.y&0xffff)<<16))  # WM_NCLBUTTONDBLCLK
            time.sleep(.35)
            maximized()
            shot(hwnd,output/'02-Mixer-maximized.png')
        elif name=='fullscreen':
            assert not ui.IsWindowVisible(button(8))
        elif name=='end':
            maximized()
            if check_edge:
                check_top_edge(hwnd)
            ui.SendMessageW(hwnd,0x112,0xf120,0)  # SC_RESTORE
            assert not ui.IsZoomed(hwnd)
            if check_edge:
                check_top_edge(hwnd)
        else:
            raise AssertionError(name)
    return verify


def run(exe,output,check_edge=False):
    output.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory() as temp:
        folder=Path(temp)
        grant=folder/'session.json'
        page=folder/'window.html'
        pack(page)
        script='window.studyMixer='+ (HERE/'gallery_session.js').read_text(encoding='utf-8')+';\n'
        script+=(HERE/'window_study.js').read_text(encoding='utf-8')
        page.write_text(page.read_text(encoding='utf-8').replace('</body>','<script>'+script+'</script></body>'),encoding='utf-8')
        with patch.object(bridge,'PAIR_FILE',grant),patch.object(bridge,'models',return_value=[]), \
                patch.object(codex_chat,'ChatSession',ScriptedEngineer),bridge.StudioServer(0,page=page) as server:
            server.RequestHandlerClass=Checkpoints
            server.failure=None
            env=dict(os.environ,TEMP=temp,TMP=temp,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--disable-gpu')
            with subprocess.Popen([exe,'--bridge','--window-test'],stdin=subprocess.PIPE,cwd=temp,env=env) as proc:
                server.test=lambda name:checkpoints(proc,output,check_edge)(name)
                threading.Thread(target=server.serve_forever,daemon=True).start()
                try:
                    proc.communicate(('http://'+server.local_host+'/#'+server.token).encode('ascii'),timeout=70)
                finally:
                    server.shutdown()
                if server.failure: raise server.failure
                if proc.returncode:
                    report=folder/'native-test.txt'
                    raise AssertionError(report.read_text(encoding='utf-8') if report.exists() else proc.returncode)
                assert not grant.exists()
        time.sleep(.5)
    print('Native caption, resize hit targets, A/B, chat, immersive, overflow and workspace controls passed.')


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--exe',type=Path,default=ROOT.parent/'builds/Kickfox-Studio/Kickfox-Studio.exe')
    p.add_argument('--output',type=Path,default=ROOT.parent/'.work/frameless/window')
    p.add_argument('--check-top-edge',action='store_true')
    a=p.parse_args()
    run(a.exe.resolve(strict=True),a.output.resolve(),a.check_top_edge)
