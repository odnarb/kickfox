"""Layout and keyboard smoke tests with an isolated WebView2 fixture.

Run python studio/verify.py with Playwright Chromium or set CHROMIUM_PATH.
Each size gets a fresh draft store, a 1x screen and reduced motion. Inspect the
actual rendered boxes and hit targets without taking platform-dependent images.
"""
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

APP = Path(os.environ['KF_TEST_PAGE'])
SIZES = ((1440, 900), (1280, 720), (1920, 1080), (860, 760))
ARRANGE = '#workspaceModes [data-act=workspace][data-view=arrange]'
MIX = '#workspaceModes [data-act=workspace][data-view=mix]'
NAME = re.compile(r'\S')


def settle(page):
    # Wait for font metrics, CSS layout, ResizeObserver and canvas drawing.
    page.evaluate("""async () => {
        await document.fonts.ready;
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    }""")


def target(locator):
    """A visible target must be named, in the viewport and free of overlays."""
    expect(locator).to_be_visible()
    expect(locator).to_be_enabled()
    expect(locator).to_have_accessible_name(NAME)
    failure = locator.evaluate("""e => {
        const r = e.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left+r.width/2, r.top+r.height/2);
        if (r.left < -1 || r.top < -1 || r.right > innerWidth+1 || r.bottom > innerHeight+1)
            return ['outside viewport', r.toJSON()];
        if (!hit || !e.contains(hit))
            return ['covered or clipped', r.toJSON(), hit?.outerHTML.slice(0,150)];
        if (e.tabIndex < 0 && e.getAttribute('role') !== 'tab')
            return ['not keyboard reachable',e.outerHTML.slice(0,150)];
    }""")
    assert not failure, (locator, failure)
    return locator


def shell(page):
    settle(page)
    bad = page.evaluate("""() => ['html', 'body', '#app', 'header', 'footer'].flatMap(s=>{
        const e = document.querySelector(s), r=e.getBoundingClientRect();
        return r.left < -1 || r.right > innerWidth+1 || r.top < -1 ||
          r.bottom > innerHeight+1 || e.scrollWidth > e.clientWidth+1 ?
          [[s, r.toJSON(), e.scrollWidth, e.clientWidth]] : [];
    })""")
    assert not bad, ('shell overflow', bad)
    for selector in ('#project', 'header [data-act=export]', '#play', '#counter',
                     '#compare [data-act=a]', '#compare [data-act=b]'):
        target(page.locator(selector))


def arrange(page):
    shell(page)
    for s in ('#bar', '#timeline', '#inspect'):
        expect(page.locator(s)).to_be_visible()
    boxes = page.evaluate("""() => ['#bar','#timeline','#inspect'].map(
        s => document.querySelector(s).getBoundingClientRect().toJSON())""")
    assert boxes[0]['bottom'] <= boxes[1]['top'] + 1, boxes
    assert boxes[1]['bottom'] <= boxes[2]['top'] + 1, boxes
    expect(page.locator('#timeline .clip canvas')).to_have_count(2)
    waveforms = page.locator('#timeline .clip canvas').evaluate_all("""items => items.map(c=>{
        const r=c.getBoundingClientRect();
        const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
        return [Math.round(r.width),Math.round(r.height),data.some(v=>v !== 0)];
    })""")
    assert all(w >= 120 and h >= 30 and drawn for w,h,drawn in waveforms), waveforms
    return waveforms


def modal(page, trigger, inside=None):
    """Enter opens a named dialog. Escape returns focus to its owner."""
    button = target(page.locator(trigger))
    button.press('Enter')
    dialog = page.locator('dialog[open]')
    expect(dialog).to_be_visible()
    expect(dialog).to_have_accessible_name(NAME)
    assert dialog.evaluate("d => d.contains(document.activeElement)")
    if inside:
        target(dialog.locator(inside))
    page.keyboard.press('Escape')
    expect(dialog).not_to_be_visible()
    expect(button).to_be_focused()


def desktop(page):
    loc = page.locator
    js = page.evaluate
    initial = js('mix')
    modal(page, 'header [data-act=connect]')
    modal(page, '#project', '[data-act=open]')
    modal(page, '#counter', '[data-act=seek]')
    modal(page, '#compare [data-act=versions]', '[data-act=versionSave]')
    modal(page, 'header [data-act=export]', '[data-act=render]')
    for s in ('header [data-act=save]', 'header [data-act=import]', '#bar [data-act=zoomin]',
              '#inspect [data-tab=clip]', '#inspect [data-tab=master]'):
        target(loc(s))
    # Transport changes should neither discard a pending clip form nor commit it.
    clip_tab = loc('#inspect [data-tab=clip]')
    clip_tab.press('Enter')
    expect(clip_tab).to_be_focused()
    pending = loc('#f-clip')
    pending.fill('Pending clip label')
    for _ in range(2):
        loc('footer [data-act=loop]').click()
        expect(pending).to_have_value('Pending clip label')
        assert js('mix') == initial
    pending.fill(initial['tracks'][0]['name'])
    loc('#inspect [data-tab=master]').click()
    loc('#limit').click()
    expect(loc('#limit')).to_be_focused()
    assert js('mix.limit')
    loc('header [data-act=undo]').click()
    assert js('mix') == initial
    loc('#inspect [data-tab=mixer]').click()

    # Verify a live transport and both track controls survive the workspace change.
    target(loc('#play')).click()
    page.wait_for_function('engine.playing')
    target(loc(MIX)).press('Enter')
    expect(loc('#console')).to_be_visible()
    shell(page)
    assert js('engine.playing'), 'Mix view interrupted playback'
    loc('#play').click()
    page.wait_for_function('!engine.playing')
    gains = loc('#console [data-param=gain]')
    expect(gains).to_have_count(2)
    for i in range(2):
        target(gains.nth(i))
    gains.nth(1).press('ArrowUp')
    expect(gains.nth(1)).to_be_focused()
    changed = js('mix')
    assert changed['tracks'][0] == initial['tracks'][0], 'Fader changed the wrong track'
    assert changed['tracks'][1]['gain'] != initial['tracks'][1]['gain'], 'Keyboard fader did not commit'
    page.keyboard.press('Control+z')
    assert js('mix') == initial, 'Focused fader swallowed Undo'
    target(loc('header [data-act=redo]')).click()
    assert js('mix') == changed
    target(loc('#compare [data-act=a]')).click()
    expect(loc('#compare [data-act=a]')).to_be_focused()
    assert js('audible()') == initial and js('mix') == changed
    target(loc('#compare [data-act=b]')).click()
    expect(loc('#compare [data-act=b]')).to_be_focused()
    assert js('audible()') == changed
    target(loc('header [data-act=undo]')).click()
    assert js('mix') == initial
    target(loc('header [data-act=redo]')).click()
    assert js('mix') == changed
    target(loc(ARRANGE)).click()
    target(loc('header [data-act=undo]')).click()
    assert js('mix') == initial
    arrange(page)
    # The review actions must stay reachable even if the list itself scrolls.
    target(loc('#aside [data-act=ai]')).click()
    expect(loc('#aside [data-act=ai]')).to_be_focused()
    target(loc('#aside [data-act=demoPass]')).click()
    page.wait_for_function('proposal && engine.playing')
    settle(page)
    for name in ('keep', 'reject'):
        target(loc(f'#aside [data-act="{name}"]'))
    last = loc('#aside [data-edit]').last
    last.click()
    expect(last).to_be_focused()
    expect(last).not_to_be_checked()
    expect(loc('header [data-act=export]')).to_be_disabled()
    page.keyboard.press('Escape')
    page.wait_for_function('!proposal && !engine.playing')
    expect(loc('header [data-act=export]')).to_be_enabled()
    assert js('mix') == initial


def check(browser, width, height):
    context = browser.new_context(viewport={'width': width, 'height': height}, device_scale_factor=1,
                                  reduced_motion='reduce', locale='en-US')
    page = context.new_page()
    page.add_init_script(path=Path(__file__).with_name("host_fixture.js"))
    page.set_default_timeout(8000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    try:
        page.goto(APP.as_uri())
        page.wait_for_function("ready && !document.querySelector('#app').inert")
        assert page.evaluate('!engine.playing && !proposal && dur() === 35')
        waves = arrange(page)
        target(page.locator(ARRANGE))
        target(page.locator(MIX))
        panel = page.locator('#aside')
        if width == 860 and not panel.is_visible():
            target(page.locator('[data-act=panel]:visible').first).click()
            expect(panel).to_be_visible()
            settle(page)
        target(panel.locator('[data-act=automix]'))
        target(panel.locator('[data-act=ai]'))
        if width in (1280, 1440):
            desktop(page)
        if width == 860 and panel.locator('[data-act=panel]').is_visible():
            panel.locator('[data-act=panel]').click()
            settle(page)
            shell(page)
        assert not errors, errors
        print(f'{width}×{height} passed. Waveform boxes {waves}')
    except Exception:
        print(f'Failed at {width}×{height}. Browser errors {errors}')
        raise
    finally:
        context.close()


if __name__ == '__main__':
    if not APP.is_file():
        raise SystemExit('Run via studio/verify.py.')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),
                                     args=['--autoplay-policy=no-user-gesture-required', '--disable-gpu'])
        try:
            for size in SIZES:
                check(browser, *size)
        finally:
            browser.close()
