"""Layout and keyboard smoke tests with an isolated WebView2 fixture.

Run python studio/verify.py with Playwright Chromium or set CHROMIUM_PATH.
Each size gets a fresh draft store and reduced motion. Inspect the
actual rendered boxes and hit targets without taking platform-dependent images.
"""
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

APP = Path(os.environ['KF_TEST_PAGE'])
# CSS viewport and emulated device scale, independent of Windows display settings.
SIZES = ((1440, 900, 1), (1280, 720, 1), (1920, 1080, 1), (1600, 1000, 1),
         (1366, 768, 1), (1024, 768, 1), (860, 760, 1),
         (860, 720, 1), (1440, 900, 1.25), (1280, 720, 1.5))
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
    bad = page.evaluate("""() => ['html','body','#app','header','footer','#bar','#aside'].flatMap(s=>{
        const e = document.querySelector(s), r=e.getBoundingClientRect();
        if (!e.clientWidth) return [];
        return r.left < -1 || r.right > innerWidth+1 || r.top < -1 ||
          r.bottom > innerHeight+1 || e.scrollWidth > e.clientWidth+1 ?
          [[s, r.toJSON(), e.scrollWidth, e.clientWidth]] : [];
    })""")
    assert not bad, ('shell overflow', bad)
    if page.locator('#aside').is_visible():
        assert page.evaluate("""() => {
            const panel=document.querySelector('#aside').getBoundingClientRect();
            return panel.width >= (innerWidth<=955 ? 320 : 344) && document.querySelector('#desk').getBoundingClientRect().right <= panel.left+1;
        }"""), 'Assistant covered the workspace'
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


def undo_edit(page):
    undo = page.locator('header [data-act=undo]')
    if not undo.is_visible():
        target(page.locator('#more')).click()
        undo = page.locator('#moreMenu [data-command=undo]')
    target(undo).click()


def handles(page):
    """Exercise both edge and fade targets with real pointer coordinates."""
    initial = page.evaluate('mix')
    for mode, key, dx in [('fadeIn','fadeIn',24), ('fadeOut','fadeOut',-24),
                          ('trimL','in',24), ('trimR','out',-24)]:
        box = page.locator('.clip').first.locator(f'[data-handle={mode}]').bounding_box()
        assert box['width'] >= 24 and box['height'] >= 24, (mode, box)
        x, y = box['x']+box['width']/2, box['y']+box['height']/2
        page.mouse.move(x, y)
        page.mouse.down()
        assert page.evaluate('drag?.k') == mode
        page.mouse.move(x+dx, y)
        expect(page.locator('#editContext')).to_be_visible()
        page.mouse.up()
        assert page.evaluate('mix.tracks[0]')[key] != initial['tracks'][0][key]
        undo_edit(page)
        assert page.evaluate('mix') == initial


def desktop(page):
    loc = page.locator
    js = page.evaluate
    initial = js('mix')
    # Only the selected clip and its lane selector own Delete.
    js("document.activeElement.blur()")
    page.keyboard.press("Backspace")
    loc(".lane.selected [data-act=mute]").press("Delete")
    assert js("mix") == initial
    loc(".clip.selected").press("Delete")
    assert js("mix.tracks.length") == len(initial['tracks'])-1
    loc("header [data-act=undo]").click()
    assert js("mix") == initial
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


def preview_join(page):
    """Only the B proposal's active fades can be tuned. Panning never seeks."""
    loc = page.locator
    js = page.evaluate
    view = js('[zoom, viewStart]')
    js("""() => {
        const pass = KFGuide.parse(JSON.stringify({edits:[
            {track:'T1',fadeOut:1}, {track:'T2',fadeIn:1}, {track:'master',gain:-1.5}
        ]}), mix, selection)
        proposalStart({...pass,source:'Prepared demo',title:'Foxfire crossfade',focus:[14,21]}, false)
    }""")
    settle(page)
    assert js('[viewStart, geometry().visible]') == [13, 9]
    handle = loc('[data-tune][data-handle=fadeOut]')
    handle.click()
    expect(loc('#f-adjust')).to_be_visible()
    page.keyboard.press('Escape')
    box = handle.bounding_box()
    x, y = box['x'] + box['width']/2, box['y'] + box['height']/2
    revision = js('mixRevision')
    original = js('mix')
    staged = js('proposal.mix')
    page.mouse.move(x, y)
    page.mouse.down()
    assert js('drag?.k') == 'fadeOut'
    page.mouse.move(x + .4 * loc('.ruler').bounding_box()['width']/9, y)
    page.mouse.up()
    fade = js('proposal.mix.tracks[0].fadeOut')
    assert abs(fade - .6) < .05, fade
    staged['tracks'][0]['fadeOut'] = fade
    assert js('proposal.mix') == staged and js('mix') == original
    assert js('mixRevision') == revision
    target(loc('#compare [data-act=a]')).click()
    expect(loc('[data-tune]')).to_have_count(0)
    assert js('audible()') == original
    target(loc('#compare [data-act=b]')).click()
    expect(handle).to_be_visible()
    assert js('audible()') == staged

    state = '[engine.position, loop, range, proposal.mix, mix, mixRevision]'
    before = js(state)
    rail = target(loc('#scrub'))
    box = rail.bounding_box()
    rail.click(position={'x': box['width']/4, 'y': box['height']/2})
    start = js('viewStart')
    assert 0 < start < 13
    rail.press('ArrowRight')
    assert abs(js('viewStart') - start - 1) < .01
    assert js(state) == before
    target(loc('#aside [data-act=reject]')).click()
    assert js('mix') == original and js('mixRevision') == revision
    assert js('[zoom, viewStart]') == view


def review(page):
    loc = page.locator
    js = page.evaluate
    initial = js('mix')
    view = js('[zoom, viewStart]')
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
    target(loc('#compare [data-act=a]')).click()
    expect(loc('#compare [data-act=a]')).to_have_attribute('aria-pressed', 'true')
    state = '({selection, listenA, edits:proposal.edits, revision:mixRevision, range, loop})'
    before = js(state)
    export = loc('header [data-act=export]')
    expect(export).to_be_disabled()
    page.keyboard.press('Escape')
    expect(loc('#aside')).to_be_hidden()
    expect(loc('#connect')).to_be_focused()
    expect(loc('#reviewCount')).to_be_visible()
    expect(export).to_be_disabled()
    assert js(state) == before
    target(loc('#connect')).click()
    expect(loc('.reviewList')).to_be_visible()
    expect(last).not_to_be_checked()
    expect(export).to_be_disabled()
    assert js(state) == before
    target(loc('#aside [data-act=reject]')).click()
    page.wait_for_function('!proposal && !engine.playing')
    expect(export).to_be_enabled()
    assert js('mix') == initial
    assert js('[zoom, viewStart]') == view


def mixer(page):
    """Four channels fit beside a pinned master at both compact and desktop sizes."""
    loc = page.locator
    js = page.evaluate
    js(Path(__file__).with_name('gallery_session.js').read_text(encoding='utf-8'))
    target(loc(MIX)).click()
    shell(page)
    bank = loc('.channelBank')
    master = loc('.bus [data-param=master]')
    target(master)
    assert bank.evaluate('e=>e.scrollWidth<=e.clientWidth+1'), 'Four strips should fit beside Master'
    expect(loc('.bankNav')).to_be_hidden()
    for i in range(4):
        target(bank.locator('[data-param=gain]').nth(i))
    expect(bank.locator('.lit .stripSelect b')).to_have_text('Keys')
    toggle = target(loc('.channelToggle'))
    if not loc('.rack').is_visible():
        toggle.click()
        expect(loc('#aside')).to_be_hidden()
    settle(page)
    shell(page)
    expect(loc('.rackTitle h2')).to_have_text('Keys')
    expect(toggle).to_have_attribute('aria-pressed', 'true')
    assert bank.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    assert loc('.rack').evaluate('e=>e.scrollHeight<=e.clientHeight+1')
    assert js("""() => {
        const y=$$('.strip .scale span:nth-child(3)').map(n=>n.getBoundingClientRect().y)
        return y.length===5 && Math.max(...y)-Math.min(...y)<=1 &&
               $('#curve').anchors.length===3 && $('#curve').width>0
    }""")
    for k in ('low','mid','high','compress','space'):
        target(loc(f'.rack [data-param={k}]'))
    original = js('mix')
    for view, field in (('eq', 'highQ'), ('compressor', 'release'), ('limiter', 'limiterRelease')):
        target(loc('.stereoStatus' if view == 'limiter' else f'[data-processor={view}]')).click()
        if view != 'eq':
            target(loc('[data-algorithm=custom]')).click()
            expect(loc('.fxHistory')).to_be_visible()
        target(loc(f'.rack [data-fx={field}]'))
        target(loc(f'.rack [data-param={field}]'))
        assert loc('.rack').evaluate('e=>e.scrollWidth<=e.clientWidth+1 && e.scrollHeight<=e.clientHeight+1'), view
        if view != 'eq':
            undo_edit(page)
        target(loc('.fxBack')).click()
        assert js('mix') == original
    if page.viewport_size['width'] == 1280:
        before = js('mix')
        # Use the real rendered gain node. One complete drag is one undo step.
        x, y = loc('#curve').evaluate("""c => {
            const box=c.getBoundingClientRect(), mid=c.anchors.find(a=>a.key==='mid')
            return [box.x+mid.x,box.y+mid.y]
        }""")
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y-18, steps=3)
        page.mouse.up()
        assert js('mix.tracks[2].mid') > before['tracks'][2]['mid']
        target(loc('header [data-act=undo]')).click()
        assert js('mix') == before
        target(loc('.plotLabel')).click()
        expect(loc('.plotLabel')).to_have_attribute('aria-pressed', 'true')
        assert js('mix') == before
        loc('.rack [data-param=low]').press('ArrowRight')
        assert js('mix.tracks[2].low') == -2.9
        expect(loc('.rack [data-param=low]')).to_be_focused()
        target(loc('.flatEQ')).click()
        assert js('mix.tracks[2]') == dict(before['tracks'][2], low=0, mid=0, high=0)
        target(loc('header [data-act=undo]')).click()
        target(loc('header [data-act=undo]')).click()
        assert js('mix') == before
    toggle.click()
    expect(loc('.rack')).to_be_hidden()
    target(master)
    target(bank.locator('.lit .stripSelect')).click()
    expect(loc('.rack')).to_be_visible()
    if not loc('#aside').is_visible():
        target(loc('#connect')).click()
    target(loc(ARRANGE)).click()


def large_session(page):
    loc = page.locator
    js = page.evaluate
    bank = loc('.channelBank')
    master = loc('.bus [data-param=master]')
    # Reuse short slices of the four synthetic buffers to keep rendering inexpensive.
    js("""() => {
        const tracks = Array.from({length:32},(_,i)=>({
            ...mix.tracks[i%4], id:id(), name:'Channel '+i+' '+('Long recording name ').repeat(6),
            start:0, in:0, out:1, fadeIn:0, fadeOut:0
        }));
        const data=freshSession('Long session','Fixture',tracks);
        validate(data.mix,media);
        install(data,media);
    }""")
    settle(page)
    last = loc('.lane .name').last
    last.scroll_into_view_if_needed()
    target(last).click()
    selected = js('selection')
    offset = loc('.lanes').evaluate('e=>e.scrollTop')
    assert offset > 0
    target(loc(MIX)).click()
    shell(page)
    target(master)
    target(bank.locator('.stripSelect').last)
    expect(bank.locator('.lit')).to_have_attribute('data-track', selected)
    assert bank.evaluate('e=>e.scrollLeft') > 0
    pinned = master.bounding_box()
    expect(loc('.bankNav')).to_be_visible()
    target(loc('.bankNav [data-step="-1"]')).click()
    expect(loc('.bankNav [data-step="1"]')).to_be_enabled()
    bank.evaluate('e=>e.scrollLeft=0')
    settle(page)
    target(bank.locator('.stripSelect').first)
    first_gain = bank.locator('[data-param=gain]').first
    first_gain.press('ArrowUp')
    expect(first_gain).to_be_focused()
    target(first_gain)
    assert master.bounding_box() == pinned
    target(loc(ARRANGE)).click()
    settle(page)
    assert js('selection') == selected
    assert abs(loc('.lanes').evaluate('e=>e.scrollTop')-offset) <= 1
    js("""() => {
        const next=copy(mix);
        next.tracks.forEach(t=>t.gain-=1);
        proposalStart({title:'Balance tracks',mix:next},false);
    }""")
    settle(page)
    edits = loc('#aside [data-edit]')
    expect(edits).to_have_count(32)
    edits.last.scroll_into_view_if_needed()
    target(edits.last)
    assert loc('.reviewList').evaluate('e=>e.scrollTop>0 && e.scrollWidth<=e.clientWidth+1')
    target(loc('#aside [data-act=keep]'))
    target(loc('#aside [data-act=reject]')).click()
    shell(page)


def check(browser, width, height, scale):
    context = browser.new_context(viewport={'width': width, 'height': height}, device_scale_factor=scale,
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
        expect(panel).to_be_visible()
        target(panel.locator('[data-act=automix]'))
        target(panel.locator('[data-act=ai]'))
        if width in (1280, 1440) and scale == 1:
            desktop(page)
        if height == 720 or scale > 1:
            handles(page)
        review(page)
        if width in (860, 1440):
            preview_join(page)
        mixer(page)
        if height == 720:
            large_session(page)
        assert not errors, errors
        print(f'{width}×{height} at {scale:.0%} passed. Waveform boxes {waves}')
    except Exception:
        print(f'Failed at {width}×{height} at {scale:.0%}. Browser errors {errors}')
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
