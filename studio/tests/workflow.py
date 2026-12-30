"""Offline end-to-end smoke test. Build the HTML first, then run with Playwright.

Set CHROMIUM_PATH if using a system Chromium. The temporary browser profile,
recordings, draft store, and downloaded exports are discarded on exit.
"""
import base64
import io
import json
import math
import os
import struct
import tempfile
import wave
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / 'Kickfox-Studio.html'


def signal(name, hz):
    """Two seconds of a single calibration frequency, stereo PCM, for import."""
    data = io.BytesIO()
    with wave.open(data, 'wb') as sample:
        sample.setparams((2, 2, 48000, 0, 'NONE', 'not compressed'))
        sample.writeframes(b''.join(
            struct.pack('<hh', v, v // 2)
            for v in (int(5000 * math.sin(2 * math.pi * hz * n / 48000)) for n in range(96000))
        ))
    return {'name': name, 'mimeType': 'audio/wav', 'buffer': data.getvalue()}


def run(page, tmp):
    """Interact through real controls and inspect public artifacts and editor state."""
    el = page.locator
    get = page.evaluate
    wait = page.wait_for_function

    def action(name, scope=''):
        return el(f'{scope} [data-act="{name}"]'.strip())

    def dismiss():
        if el('dialog').is_visible():
            action('close', '.dlgHead').click()
            expect(el('dialog')).not_to_be_visible()

    def download(button):
        with page.expect_download(timeout=30000) as pending:
            button.click()
        item = pending.value
        assert item.failure() is None
        dest = tmp / Path(item.suggested_filename).name
        item.save_as(dest)
        return dest

    def drag(locator, dx, dy):
        locator.scroll_into_view_if_needed()
        r = locator.bounding_box()
        x, y = r['x'] + r['width'] / 2, r['y'] + r['height'] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + dx, y + dy, steps=6)
        page.mouse.up()

    page.goto(APP.as_uri(), wait_until='load')
    expect(el('#timeline .lane')).to_have_count(2)
    wait("ready && !engine.playing && dur() === 35")
    assert get("Array.from(document.querySelectorAll('.clip canvas')).every(c=>c.width && c.height)")
    original = get('mix')
    assert [t['start'] for t in original['tracks']] == [0, 17]
    assert get('range') == [14, 21]

    # Keyboard shortcuts leave editable fields alone and support rollback.
    action('time').click()
    el('#f-time').fill('0:17')
    el('#f-time').press('Enter')
    expect(el('dialog')).not_to_be_visible()
    assert get('engine.position') == 17
    page.keyboard.press('s')
    assert get('mix.tracks.length') == 3 and get('dur()') == 35
    page.keyboard.press('Control+z')
    assert get('mix') == original

    # A proposal is an audition, not an edit. The user can remove just one change.
    action('automix', '#aside').click()
    wait('proposal && engine.playing')
    expect(action('export', 'header')).to_be_disabled()
    assert get('mix') == original
    planned = get('proposal.mix')
    assert planned['limit'] and planned['tracks'][0]['fadeOut'] == planned['tracks'][1]['fadeIn'] == 1
    assert get('audible()') == planned
    action('a', '#compare').click()
    assert get('audible()') == original
    assert get('engine.playing && engine.position >= 14 && engine.position < 21')
    action('b', '#compare').click()
    assert get('audible()') == planned
    changes = get('proposal.edits')
    index = next(i for i, row in enumerate(changes) if row['key'] == 'compress')
    toggle = el(f'#aside [data-edit="{index}"]')
    toggle.click()
    expect(toggle).not_to_be_checked()
    edited = get('proposal.mix')
    row = changes[index]
    assert edited['tracks'][row['i']][row['key']] == row['before']
    assert get('mix') == original and edited != planned
    action('measureAB').click()
    expect(el('#match')).to_be_enabled(timeout=20000)
    el('#match').click()
    assert get('proposal.match && engine.playing')
    assert get('mix') == original and get('proposal.mix') == edited
    action('keep').click()
    action('stop').click()
    assert get('mix') == edited and get('historyBack.length') == 1
    action('undo').click()
    assert get('mix') == original
    action('redo').click()
    assert get('mix') == edited
    print('Full mix, A/B, partial acceptance, matched monitoring and undo passed')

    # Numeric edits and real drags must not mutate the undo snapshot.
    el('[data-tab="clip"]').click()
    el('#f-fadeIn').fill('0.375')
    action('clipSave').click()
    assert get('mix.tracks[0].fadeIn') == 0.375
    action('undo').click()
    assert get('mix') == edited
    el('[data-tab="mixer"]').click()
    drag(el('[data-param="pan"]'), 0, -33)
    assert get('mix.tracks[0].pan') > edited['tracks'][0]['pan']
    action('undo').click()
    drag(el('.clip').nth(1), -el('.ruler').bounding_box()['width'] / 35, 0)
    moved = get('mix.tracks[1]')
    assert abs(moved['start'] - 16) < 0.11
    assert moved['in'] == edited['tracks'][1]['in'] and moved['out'] == edited['tracks'][1]['out']
    action('undo').click()
    assert get('mix') == edited
    print('Keyboard split, numeric fade, rotary drag and timeline drag passed')

    action('versions', '#compare').click()
    el('#f-ver').fill('Review print')
    action('versionSave', '#dialog').click()
    expect(el('#dialog')).to_contain_text('Review print')
    dismiss()
    action('project').click()
    saved = download(action('save', '#dialog'))
    dismiss()
    data = json.loads(saved.read_bytes())
    assert saved.suffix == '.kickfox' and data['mix'] == edited
    assert [v['name'] for v in data['versions']] == ['Original', 'Review print']
    assert data['versions'][0]['mix'] == original
    assert base64.b64decode(data['files'][0]['bytes']) == (ROOT.parent / 'assets/foxfire.mp3').read_bytes()

    # Mixed valid and invalid imports. The duplicate should be recognized by bytes.
    bass = signal('Private Bass.wav', 110)
    piano = signal('Private Piano.wav', 1000)
    with page.expect_file_chooser() as choose:
        action('import', 'header').click()
    choose.value.set_files([bass, piano, {**bass, 'name': 'renamed.wav'},
                            {'name': 'bad.wav', 'mimeType': 'audio/wav', 'buffer': b'invalid'}])
    expect(el('#dialog')).to_contain_text('Identical audio')
    bad = el('#dialog .listrow').filter(has_text='bad.wav')
    expect(bad.locator('p')).not_to_be_empty()
    expect(bad.locator('[data-act=auditionFile]')).to_have_count(0)
    expect(action('auditionFile')).to_have_count(2)
    el('#mode').select_option('aligned')
    el('#fresh').check()
    action('place').click()
    wait('!dialog.open && dur() === 2')
    stems = get('mix')
    assert [t['start'] for t in stems['tracks']] == [0, 0]
    assert get('media.size') == 2
    print('Portable save and partial-success stem import passed')

    # Measure the two imported calibration frequencies on each output channel.
    # This checks the UI's routing, including the master, on real decoded files.
    def levels():
        return get("""async () => {
            const buffer = await engine.render(mix)
            return [0,1].map(channel => [110,1000].map(hz => {
                const signal = buffer.getChannelData(channel)
                let sum = 0
                for (let n=0; n<48000; n++)
                    sum += signal[n] * Math.sin(2*Math.PI*hz*n/48000)
                return Math.abs(sum/24000)
            }))
        }""")

    page.keyboard.press('2')
    strips = el('#console .channelBank .strip')
    original_levels = levels()
    assert all(amp > .07 for side in original_levels for amp in side)
    strips.nth(0).locator('[data-act=solo]').click()
    solo = levels()
    assert all(abs(side[0]-expected[0]) < 1e-5 and side[1] < 1e-5
               for side,expected in zip(solo,original_levels))
    action('soloClear').click()
    strips.nth(1).locator('[data-act=mute]').click()
    assert levels() == solo
    action('allUnmute').click()
    strips.nth(1).locator('[data-param=pan]').press('End')
    panned = levels()
    assert panned[0][1] < 1e-5 and panned[1][1] > original_levels[1][1]
    assert abs(panned[0][0]-original_levels[0][0]) < 1e-5
    el('.bus [data-param=master]').press('PageDown')
    gain = get('mix.master')
    assert gain < 0
    for side,previous in zip(levels(),panned):
        for amp,prior in zip(side,previous):
            assert abs(amp-prior*10**(gain/20)) < 1e-5
    action('undo').click()
    action('undo').click()
    assert get('mix') == stems
    page.keyboard.press('1')
    print('Solo, mute, pan and master routed both imported stems correctly')

    # Exercise the file:// AI handoff, including an invalid edit following a valid one.
    action('ai').click()
    el('#request').fill('Lower bass and add a little room to the piano')
    action('send').click()
    prompt = el('#copied').input_value()
    assert 'Private' not in prompt and '.wav' not in prompt and len(prompt) < 10000
    assert len(json.loads(prompt.splitlines()[-1])['tracks']) == 2
    el('#reply').fill('{"edits":[{"track":"T1","gain":-4},{"track":"T2","space":101}]}')
    action('parse').click()
    expect(el('#aside [role=alert]:visible, #toast:visible').first).to_contain_text('0 to 100')
    assert get('mix') == stems and get('proposal') is None
    reply = json.dumps({'edits': [{'track': 'T1', 'gain': -4}, {'track': 'T2', 'space': 18},
                                  {'track': 'master', 'limit': True}]})
    el('#reply').fill(reply)
    action('parse').click()
    wait('proposal && engine.playing')
    assert get('mix') == stems and get('proposal.mix.tracks[1].space') == 18
    action('reject').click()
    assert get('mix') == stems and get('!engine.playing')
    action('send').click()
    el('#reply').fill(reply)
    action('parse').click()
    action('keep').click()
    action('stop').click()
    changed = get('mix')
    assert changed['tracks'][0]['gain'] == -4 and changed['tracks'][1]['space'] == 18 and changed['limit']
    print('Pasted AI plan, bad reply, discard and explicit keep passed')

    expect(el('#status')).to_have_text('Draft saved')
    page.reload(wait_until='load')
    # Recovery is intentionally exercised in the existing, isolated browser context.
    wait('ready && !dialog.open && dur() === 2')
    assert get('mix') == changed and get('!engine.playing')
    action('project').click()
    with page.expect_file_chooser() as choose:
        action('open', '#dialog').click()
    choose.value.set_files(saved)
    wait("ready && !dialog.open && project.name === 'Foxfire' && dur() === 35")
    assert get('!engine.playing') and get('mix') == edited
    assert get('project.versions[1].name') == 'Review print'
    print('Draft recovery and project reopen with embedded audio passed')

    # A 7 s audition range must not trim the 35 s WAV master.
    assert get('loop && range[1]-range[0]===7')
    action('export', 'header').click()
    el('#format').select_option('wav')
    master = download(action('render', '#dialog'))
    expect(el('#dialogtitle')).to_have_text('Render verified')
    with wave.open(str(master), 'rb') as audio:
        assert (audio.getnchannels(), audio.getsampwidth(), audio.getframerate()) == (2, 3, 48000)
        assert audio.getnframes() == 35 * 48000
        assert any(audio.readframes(48000))
        audio.setpos(34 * 48000)
        assert any(audio.readframes(48000))
    action('phone', '#dialog').click()
    playlist = json.loads(download(action('playlist')).read_bytes())
    assert playlist['format'] == 'personal-music-library' and playlist['version'] == 1
    assert playlist['playlists'][0]['ids'] == [playlist['tracks'][0]['id']]
    assert get('project.exports[0].checked') is False
    print('35-second 24-bit WAV, playlist and unconfirmed phone review passed')


if __name__ == '__main__':
    if not APP.exists():
        raise SystemExit('Build Kickfox-Studio.html with python build.py before this test.')
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as runner:
        browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),
                                         args=['--autoplay-policy=no-user-gesture-required', '--disable-gpu'])
        context = browser.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
        page = context.new_page()
        errors, connections = [], []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('dialog', lambda dialog: dialog.accept())
        page.on('request', lambda req: connections.append(req.url) if req.url.startswith(('http:', 'https:')) else None)
        page.set_default_timeout(10000)
        try:
            run(page, Path(folder))
            assert not errors, errors
            assert not connections, connections
        except Exception:
            print('Browser errors', errors)
            print('Status', page.locator('#status, #dialog[open], #toast:not([hidden])').all_inner_texts())
            raise
        finally:
            context.close()
            browser.close()
