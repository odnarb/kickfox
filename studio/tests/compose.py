"""Offline composition workflow. Uses a single test note and isolated drum hits."""
import os
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright, expect


APP = Path(os.environ['KF_TEST_PAGE'])


def exercise(page, folder):
    get = page.evaluate
    field = lambda key: page.locator('#c-' + key)
    button = lambda key: page.locator('[data-compose="' + key + '"]')
    page.add_init_script(path=Path(__file__).with_name("host_fixture.js"))
    page.goto(APP.as_uri())
    page.locator('#project').click()
    page.locator('dialog [data-act="new"]').click()
    page.wait_for_function('ready && !mix.tracks.length')
    page.locator('[data-act="compose"]').click()
    expect(button('apply')).to_be_disabled()
    field('tone').fill('57')
    expect(field('toneValue')).to_have_text('57%')
    expect(field('tone')).to_have_attribute('aria-valuetext','57%')
    button('undo').click()
    expect(field('toneValue')).to_have_text('72%')
    page.locator('[data-hear="60"]').press('ArrowUp')
    expect(field('key')).to_have_value('61')
    page.locator('[data-pitch="60"]').click(position={'x': 15, 'y': 7})
    expect(field('selected')).to_have_text('C4')
    expect(page.locator('[data-note]')).to_have_attribute('aria-pressed','true')
    expect(field('counts')).to_contain_text('1 note · 00:02.00')
    field('rows').press('Shift+ArrowRight')
    expect(field('len')).to_have_value('240')
    field('at').fill('39')
    field('at').press('Enter')
    button('quantize').click()
    expect(page.locator('[data-note]')).to_have_count(1)
    button('undo').click()
    expect(page.locator('[data-note]')).to_have_attribute('aria-label', 'C4 at tick 39 velocity 96')
    button('redo').click()
    expect(page.locator('[data-note]')).to_have_attribute('aria-label', 'C4 at tick 0 velocity 96')
    field('lane').select_option('pan')
    curve = field('curve').bounding_box()
    x, y = curve['x'] + curve['width'] / 2, curve['y'] + curve['height'] / 2
    page.mouse.click(x, y)
    expect(field('tick')).to_have_value('960')
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + curve['width'] / 4, y - 8, steps=4)
    page.mouse.up()
    expect(field('tick')).to_have_value('1440')
    expect(field('curve').locator('ellipse')).to_have_count(1)
    button('drop').click()
    field('tick').fill('0')
    field('tick').press('Enter')
    field('value').fill('0')
    button('set').click()
    expect(field('curve').locator('ellipse')).to_have_count(1)
    field('count').check()
    field('click').check()
    button('play').click()
    page.wait_for_function('engine.playing && engine.position > 0.05')
    page.locator('[data-seek="480"]').click()
    page.wait_for_function('engine.position >= 2.49')
    button('play').click()
    assert not get('engine.playing')
    button('rewind').click()
    with page.expect_download() as download:
        button('export').click()
    path = Path(folder) / 'probe.mid'
    download.value.save_as(path)
    assert path.read_bytes().startswith(b'MThd')
    button('apply').click()
    page.wait_for_function('mix.tracks.length===1 && !dialog.open')
    assert get('media.get(channel().media).pattern.notes[0].len') == 240
    assert get('engine.buffers.size') == 1
    # Inspect the actual planar PCM handed to JUCE. The host double returns a
    # calibration signal, so test the render metadata separately from synthesis.
    assert get('''async () => {
        const b=await engine.render(mix)
        const {key,frames,channels,data}=window.lastUpload
        const t=window.lastRender.tracks[0]
        return b.length===96000 && b.sampleRate===48000 && b.numberOfChannels===2
          && t.media===key && t.start===0 && t.in===0 && t.out===2
          && frames===96000 && channels===2 && data.length===192000
          && data.subarray(0,48000).some(v=>Math.abs(v)>.01)
          && !data.subarray(48000).some(v=>Math.abs(v)>.001)
    }''')
    page.locator('[data-act="compose"]').click()
    expect(field('curve')).to_be_visible()
    field('voice').select_option('bass')
    button('apply').click()
    page.wait_for_function('!dialog.open')
    assert get('media.get(channel().media).pattern.voice') == 'bass'
    get('historyMove(true)')
    assert get('media.get(channel().media).pattern.voice') == 'keys'
    get('historyMove(false)')
    get('openSnapshot(JSON.parse(JSON.stringify(serial(true))))')
    assert get('media.get(channel().media).pattern.voice') == 'bass'
    assert get('media.get(channel().media).pattern.pan[0].value') == 0
    page.locator('[data-act=compose]').click()
    button('blank').click()
    field('file').set_input_files(path)
    expect(page.locator('[data-note]')).to_have_count(1)
    expect(field('voice')).to_have_value('keys')
    field('lane').select_option('pan')
    expect(field('value')).to_have_value('0')
    button('clear').click()
    field('voice').select_option('drums')
    expect(field('depthValue')).to_have_text('Off')
    expect(field('depth')).to_be_disabled()
    page.set_viewport_size(dict(width=860,height=720))
    assert get("dialog.scrollHeight<=dialog.clientHeight+1 && dialog.scrollWidth<=dialog.clientWidth+1")
    page.locator('[data-pitch="36"]').click(position={'x': 15, 'y': 7}, modifiers=['Shift'])
    expect(field('vel')).to_have_value('127')
    button('duplicate').click()
    expect(field('bars')).to_have_value('2')
    page.locator('[data-note]').click()
    expect(page.locator('[data-note]')).to_have_count(0)
    button('prev').click()
    expect(page.locator('[data-note]')).to_have_count(1)
    button('apply').click()
    page.wait_for_function('mix.tracks.length===2 && !dialog.open')
    assert get('media.get(channel().media).pattern.voice') == 'drums'
    assert get('media.get(channel().media).pattern.notes.length') == 1
    assert get('engine.buffers.size') == 2


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),
                                     args=['--autoplay-policy=no-user-gesture-required', '--disable-gpu'])
        page = browser.new_page(viewport={'width': 1366, 'height': 768})
        page.set_default_timeout(15000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        try:
            exercise(page, folder)
            assert not errors, errors
            print('Composition, MIDI, automation, preview, history, saved pattern, source PCM and render contract passed')
        except Exception:
            print('Errors', errors, page.locator('#error, #toast').all_inner_texts())
            raise
        finally:
            browser.close()
