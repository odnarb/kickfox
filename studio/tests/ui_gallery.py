"""Capture current Studio UI states without a device, live Codex, or personal data.

From the repo root run python studio/tests/ui_gallery.py. Install the Studio
test requirements and Playwright Chromium, or set CHROMIUM_PATH.
"""
import argparse
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
from unittest.mock import patch
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))
import bridge
import codex_chat
from native.pack_editor import pack


class ScriptedEngineer:
    """The chat relay and approval flow run normally. Only the agent is scripted."""

    def __init__(self):
        self.release = threading.Event()

    def close(self):
        self.release.set()

    def turn(self, prompt, revision, call, on_text):
        snapshot = call('get_session', {})
        assert snapshot['revision'] == revision
        first, second = snapshot['tracks']
        region = dict(revision=revision, start=second['start'], end=first['end'])
        if prompt.startswith('Check this section'):
            on_text('Checking the transition…')
            if not self.release.wait(15):
                raise RuntimeError('Test release timed out.')
            raise RuntimeError('Could not finish the measurement. Try again.')
        if prompt.startswith('Should'):
            review = snapshot['reviewAtQuestion']
            assert review['monitor'] == 'B' and review['stage'] == 'audition'
            assert [e['selected'] for e in review['changes']] == [True, True, False]
            assert all('Take ' not in str(c) for c in review['changes'])
            return "Both one-second fades are selected. The master stays at 0 dB. Keep the fades if the join sounds even."
        if prompt.startswith('Where'):
            result = call('measure_region', region)
            assert result['duration'] == 1
            return (f"The two clips overlap from {second['start']} to {first['end']} seconds. "
                    "The active loop includes both sides of the join.")
        if prompt.startswith('Which'):
            call('measure_track', dict(region, track=first['id']))
            call('compare_tracks', dict(region, track=first['id'], other=second['id']))
            return "The outgoing fade and the incoming fade are both at zero. Try a one-second crossfade."
        if prompt.startswith('Stage'):
            call('measure_mix', {'revision': revision})
            edits = [{'track': first['id'], 'fadeOut': 1}, {'track': second['id'], 'fadeIn': 1},
                     {'track': 'master', 'gain': -1.5}]
            call('measure_region', dict(region, edits=edits))
            result = call('measure_preview', {'revision': revision, 'edits': edits})
            offered = call('propose_mix', {'revision': revision, 'requestId': 'gallery',
                                           'edits': result['edits']})
            assert offered['status'] == 'staged'
            if prompt.startswith('Stage two'):
                return 'Both fades span the join. Audition the master cut separately before deciding.'
            return ('Both fades cover the full overlap. I also lowered the proposed master gain '
                    'by 1.5 dB for headroom. Compare the transition at matched volume.')
        assert first['fadeOut'] == second['fadeIn'] == 1
        if prompt.startswith('Confirm partial'):
            assert snapshot['master']['gain'] == 0
            return "Both fades are active. The master is still at 0 dB."
        assert snapshot['master']['gain'] == -1.5
        if prompt.startswith('Did'):
            return "Yes. Both fades and the gain change are in your working mix. The loop still runs from 14 to 21 seconds."
        return "Open Versions and exports, then Review mix decisions. Undo just the master gain to keep both fades."


def capture(page, studio, output):
    errors, shots = [], []
    page.set_default_timeout(20000)
    page.on('pageerror', lambda e: errors.append(str(e)))

    def allow_local(route):
        url = urlsplit(route.request.url)
        if url.netloc == studio.local_host and url.scheme == 'http':
            if url.path == '/api/production':
                return route.fulfill(json={'stems': True, 'effects':[{'key':'demo', 'name':'Studio filter'}]})
            if url.path == '/api/inspect':
                params = ['Input', 'Low cut', 'Warmth', 'Drive', 'Release', 'Color', 'Output']
                return route.fulfill(json={'effects':['Studio filter'], 'parameters':[
                    {'id':i,'name':name,'value':v} for i,(name,v) in
                    enumerate(zip(params,[.5,.12,.3,.26,.72,.47,.5]))]})
            return route.continue_()
        errors.append('Unexpected external request')
        route.abort()

    page.route('**/*', allow_local)
    page.add_init_script(path=HERE / 'host_fixture.js')
    page.goto('http://' + studio.local_host + '/#' + studio.token)
    el = page.locator
    expect(el('#timeline .lane')).to_have_count(2)

    def action(name):
        if name == 'close':
            page.evaluate("""() => {
                window.galleryClosed = new Promise(resolve =>
                  dialog.addEventListener('close', () => resolve(true), {once:true}))
            }""")
        el(f'button[data-act="{name}"]:visible').first.click()
        if name == 'close':
            page.evaluate('window.galleryClosed')

    def shot(key, title, detail):
        page.mouse.move(1, 1)
        expect(el('#toast')).to_be_hidden(timeout=8000)
        page.evaluate("""async () => {
          await document.fonts.ready
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
        }""")
        assert not errors, errors
        expect(el('#error')).not_to_be_visible()
        name = f'{len(shots)+1:02d}-{key}.png'
        page.screenshot(path=output / name, animations='disabled', caret='hide')
        shots.append(dict(file=name, title=title, detail=detail, **page.viewport_size))
        print(name, flush=True)

    def message(text):
        el('#request').fill(text)
        action('send')
        if text.startswith('Stage'):
            expect(el('#offerReply')).to_contain_text('Both fades', timeout=20000)
        else:
            expect(el('.chatTurn .yourMessage').last).to_have_text(text)
            expect(el('.chatState')).to_have_count(0, timeout=15000)
            expect(el('.chatError')).to_have_count(0)
        assert page.evaluate('chatTurns.at(-1).prompt') == text

    shot('foxfire', 'Two-section arrangement', 'Bundled demonstration with the editing range selected.')
    action('project')
    shot('project', 'Project and credits', 'File actions and draft ownership.')
    action('close')
    # Import generated mono signals and an intentional decode error.
    page.evaluate("""async () => {
        const files=[220,440].map((hz,i)=>{
            const b=engine.ctx.createBuffer(1,96000,48000)
            const x=b.getChannelData(0)
            for(let k=0;k<x.length;k++)x[k]=.04*Math.sin(k*hz*2*Math.PI/48000)
            return new File([engine.wav(b,true)],['Low tone.wav','High tone.wav'][i])
        })
        await prepareImports([...files,new File(['invalid'],'Unreadable.wav')])
    }""")
    expect(el('.importFiles .skipped')).to_have_count(1)
    shot('import', 'Import audio', 'Two test signals and one unreadable source. No project data is replaced.')
    action('close')
    page.evaluate((HERE / 'gallery_session.js').read_text(encoding='utf-8'))
    expect(el('#timeline .clip canvas')).to_have_count(4)
    shot('arrangement', 'Multitrack arrangement', 'Four synthetic noise tracks, an active loop and the Keys inspector.')
    el('#workspaceModes [data-view=mix]').click()
    expect(el('#aside')).to_be_hidden()
    expect(el('#console .strip')).to_have_count(5)
    shot('mixer', 'Mixer and EQ', 'Four channels and the master bus with the assistant collapsed. Playback is stopped.')
    el('.plotLabel').click()
    el('.rack [data-param=low]').press('ArrowRight')
    assert page.evaluate('mix.tracks[2].low===-2.9')
    shot('eq', 'EQ, compression and space', 'Keys low shelf nudged 0.1 dB. The graph uses the generated source.')
    action('undo')
    page.set_viewport_size(dict(width=1280,height=720))
    shot('mixer-short', 'Four channels plus master', 'Pinned output with the processor open in a short window.')
    page.set_viewport_size(dict(width=1600,height=1000))
    el('#workspaceModes [data-view=arrange]').click()
    action('produce')
    shot('production', 'Production tools', 'Entry points for patterns, recording, arrangement, effects and mastering.')
    el('[data-tool=capture]').click()
    expect(el('#deviceApply')).to_be_enabled()
    el('#audioArmed').fill('1, 2')
    shot('recording', 'Record inputs', 'Mock audio device with two inputs armed. No recording was started.')
    el('#deviceApply').click()
    expect(el('#takeTime')).to_be_visible()
    shot('input', 'Live input meters', 'Simulated capture only. Both test channels are discarded.')
    el('#takeDiscard').click()
    expect(el('dialog')).to_be_hidden()
    action('produce')
    el('[data-tool=parts]').click()
    expect(el('#capacity')).to_be_visible()
    shot('stems', 'Separate stems', 'Model availability is simulated. No separation is run.')
    action('close')
    action('produce')
    el('[data-tool=fx]').click()
    el('#fxChoose').wait_for()
    el('#processGo').click()
    expect(el('#fxParams')).to_be_visible()
    shot('effects','VST3 controls','Simulated effect parameters. No third-party plugin runs.')
    action('close')

    # Confirm replacement of the edited synthetic mix when switching demos.
    page.on('dialog', lambda d: d.accept())
    # Populate the actual editors through their note grid and automation controls.
    for voice, test_notes in [('keys', [(60, 0), (64, 0), (67, 0), (62, 4), (65, 4), (69, 4),
                                      (60, 8), (64, 8), (67, 8), (59, 12), (62, 12), (67, 12)]),
                              ('drums', [(36, 0), (36, 6), (36, 10), (38, 4), (38, 12), (46, 14),
                                         (39, 12)] + [(42, i) for i in range(0, 14, 2)])]:
        action('compose')
        el('#c-voice').select_option(voice)
        for pitch, step in test_notes:
            row = el(f'[data-pitch="{pitch}"]')
            width = row.bounding_box()['width']
            row.click(position={'x': width * (step+.15)/16, 'y': 7})
            if voice == 'keys':
                el('#c-rows').press('Shift+ArrowRight')
                el('#c-rows').press('Shift+ArrowRight')
        expect(el('[data-note]')).to_have_count(len(test_notes))
        if voice == 'keys':
            for tick, value in [(0, 62), (480, 108), (960, 91), (1440, 116), (1920, 75)]:
                el('#c-tick').fill(str(tick))
                el('#c-value').fill(str(value))
                el('[data-compose=set]').click()
            el('[data-pitch="64"]').evaluate('row => row.scrollIntoView({block:"center"})')
            shot('piano-roll', 'Piano roll', 'Note lengths and volume automation in an unapplied editor fixture.')
        else:
            el('[data-compose=rewind]').click()
            shot('drums', 'Drum grid', 'Test hits and step controls in the kit editor. No track was added.')
        action('close')

    action('project')
    action('demo')
    expect(el('#project')).to_contain_text('Foxfire')
    expect(el('dialog')).to_be_hidden()
    el('#inspect [data-tab=clip]').click()
    shot('clip-timing', 'Clip timing', 'The built-in Foxfire project, with its one-second overlap between clips.')
    el('#inspect [data-tab=mixer]').click()
    action('mastering')
    expect(el('#kfBands i')).to_have_count(31, timeout=20000)
    shot('mastering', 'Mastering', 'Calibration signal from the test host. The readings do not describe the demo song.')
    action('close')
    action('connect')
    shot('codex-consent', 'Codex permissions', 'Opt-in disclosure before granting access to this temporary session.')
    action('enableLink')
    expect(el('.chatLog')).to_be_visible()
    shot('codex-start', 'Start a conversation', 'Connected to the scripted engineer with the starter actions visible.')
    message('Where do these clips overlap? Measure that section.')
    log = el('.chatLog')
    evidence = el('details.chatEvidence')
    evidence.locator('summary').click()
    expect(evidence.locator('dd')).to_have_count(5)
    expect(evidence.locator('dd').last).to_be_in_viewport()
    shot('codex-section', 'Inspect a section', 'One expanded section reading from the test signal between 17 and 18 seconds.')
    message('Which controls would you change? Compare both clips.')
    evidence.last.locator('summary').click()
    expect(evidence.last.locator('section')).to_have_count(2)
    log.evaluate('e => e.scrollTop = e.scrollHeight')
    expect(evidence.last.locator('dd').last).to_be_in_viewport()
    shot('codex-tracks', 'Isolate and compare clips', 'Per-track and pair readings from the same calibration signal.')

    message('Stage the crossfade and lower the master by 1.5 dB.')
    expect(el('.chatCompare')).to_be_visible()
    assert page.evaluate('mix.master === 0 && !proposal && !engine.playing')
    shot('codex-offer', 'Codex proposal', 'Pending changes and calibration readings before audition. The working mix is unchanged.')
    action('auditionOffer')
    action('stop')
    el('#match').check()
    expect(el('[data-edit]')).to_have_count(3)
    shot('codex-review', 'Before and after', 'Audition paused with level matching and individual edit controls visible.')
    action('keep')
    expect(el('.chatDecision')).to_contain_text('Kept')
    message('Did you see what I kept?')
    message('How can I undo only the gain?')
    expect(el('.chatTurn')).to_have_count(5)
    # Export only the five scripted messages displayed in this isolated browser.
    # Never include session identifiers, local filenames, raw audio or tokens.
    transcript = el('.chatTurn').evaluate_all("""nodes => nodes.map(node => ({
      prompt:node.querySelector('.yourMessage').textContent,
      response:node.querySelector('.agentMessage').textContent,
      decision:node.querySelector('.chatDecision')?.textContent || null
    }))""")
    assert log.evaluate('e => e.scrollHeight > e.clientHeight')
    log.evaluate('e => e.scrollTop = 0')
    shot('codex-history-top', 'Chat history · earlier messages', 'First turns in a five-turn scripted conversation after accepting the mix.')
    log.evaluate('e => e.scrollTop = e.scrollHeight')
    shot('codex-history-end', 'Chat history · follow-up', 'The latest messages and the decision made during this session.')
    page.set_viewport_size(dict(width=860, height=720))
    if not el('#aside').is_visible():
        action('panel')
    log.evaluate('e => e.scrollTop = e.scrollHeight')
    expect(el('[data-act=send]')).to_be_in_viewport()
    shot('codex-compact', 'Narrow window', 'The assistant shares the workspace at 860 × 720, with the transcript scrolled down.')
    page.set_viewport_size(dict(width=1600, height=1000))
    action('versions')
    shot('versions', 'Versions and exports', 'Compare against an earlier mix or save a new snapshot.')
    action('decisions')
    expect(el('[data-act=toggleOne]')).to_have_count(3)
    shot('decisions', 'Mix decisions', 'Each accepted change can be reversed independently.')
    action('export')
    shot('export', 'Export mix', 'Credits, format and file options. No audio was exported.')
    action('close')
    action('connect')
    action('disableLink')
    expect(el('#linkHealth')).to_have_text('Pairing off')
    assert page.evaluate('!chatTurns.length && !chatPending && !linkEnabled')
    action('close')

    # A second, independent song grant. Its scripted answer must reflect the
    # two edits actually kept and must never claim acceptance of the master.
    action('project')
    action('demo')
    expect(el('dialog')).to_be_hidden()
    page.wait_for_function('ready && !mix.master && !project.passes?.length')
    page.set_viewport_size(dict(width=1440, height=900))
    action('connect')
    action('enableLink')
    expect(el('.chatLog')).to_be_visible()
    message('Which controls would you change? Compare both clips.')
    message('Stage two fades and an optional master cut for comparison.')
    action('export')
    expect(el('.exportScope')).to_contain_text('Pending · excluded')
    shot('pending-export', 'Pending proposal excluded', 'The working mix can be rendered before starting audition.')
    action('close')
    action('auditionOffer')
    action('stop')
    el('#match').check()
    page.keyboard.press('a')
    el('[data-edit="2"]').uncheck()
    page.wait_for_function('proposal.measurement?.b && !proposal.measuring')
    assert page.evaluate('listenA && matchingActive() && !mix.master && !proposal.mix.master')
    shot('original', 'Listen to A', 'Selection changes keep A monitored. Matching resumes after measurement.')
    page.keyboard.press('b')
    expect(el('#compare [data-act=b]')).to_have_attribute('aria-pressed','true')
    el('#inspect [data-tab=clip]').click()
    for w, h in [(1920,1080), (1600,1000), (1440,900), (1366,768), (1280,720), (1024,768), (860,720)]:
        page.set_viewport_size(dict(width=w, height=h))
        expect(el('.adjustRow')).to_have_count(3)
        expect(el('.chatCompare b')).to_have_count(6)
        for selector in ['.adjustRow b', '.adjustRow small', '.chatCompare b', '#match',
                         '#compare span[title]', '[data-act=keep]', '[data-act=reject]']:
            for node in el(selector).all():
                expect(node).to_be_in_viewport(ratio=.99)
        expect(el('[data-act=keep]')).to_contain_text('Keep 2 changes')
        shot(f'partial-{w}', 'Review two changes', 'Gain excluded, preview selected and measured again.')
    el('#aside [data-page=chat]').click()
    expect(el('.chatComposer [data-act=send]')).to_be_enabled()
    message('Should I keep both fades and leave the master alone?')
    expect(el('.agentMessage').last).to_contain_text('Both one-second fades')
    expect(el('[data-act=returnReview]')).to_be_in_viewport()
    shot('question', 'Ask about a preview', 'An active audition accepts questions. A new proposal cannot replace it.')
    action('returnReview')
    page.set_viewport_size(dict(width=1440, height=900))
    action('keep')
    expect(el('.chatDecision')).to_contain_text('Kept 2 of 3 changes')
    expect(el('.chatDecision')).to_contain_text('Both fades · Master unchanged')
    assert page.evaluate('project.passes[0].changes.length === 2 && mix.master === 0')
    message('Confirm partial approval. What changed?')
    expect(el('.agentMessage').last).to_contain_text('master is still at 0 dB')
    el('.chatDecision').evaluate("node => node.scrollIntoView({block:'start'})")
    expect(el('.chatDecision')).to_be_in_viewport(ratio=.99)
    expect(el('.agentMessage').last).to_be_in_viewport(ratio=.99)
    shot('partial-chat', 'Partial approval', 'Two accepted fades and the original master gain.')
    action('viewPass')
    expect(el('.passRow')).to_have_count(3)
    expect(el('[data-act=toggleOne]')).to_have_count(2)
    expect(el('.passRow').last).to_contain_text('Skipped')
    action('toggleOne')
    expect(el('.passCount')).to_contain_text('2 kept / 1 active')
    shot('partial-decisions', 'One fade undone', 'Only accepted changes have an Undo or Restore action.')
    action('viewTurn')
    expect(el('.chatDecision')).to_contain_text('Kept 2 of 3')
    expect(el('.chatDecision')).to_contain_text('1 of 2 kept edits active')
    action('undo')
    expect(el('.chatDecision')).not_to_contain_text('1 of 2 kept edits active')
    action('redo')
    expect(el('.chatDecision')).to_contain_text('1 of 2 kept edits active')
    action('viewPass')
    action('toggleOne')
    expect(el('.passCount')).to_contain_text('2 kept / 2 active')
    shot('restore', 'Fade restored', 'Both accepted changes are active again. Master gain was skipped.')
    action('export')
    expect(el('.exportScope')).to_contain_text('Full song · 00:35.00')
    expect(el('.exportScope')).to_contain_text('Ignored')
    shot('partial-export', 'Check export', 'Both fades restored. The loop and monitor gain are excluded.')
    with page.expect_download() as event:
        action('render')
    assert event.value.suggested_filename.endswith('.wav')
    expect(el('#dialogtitle')).to_have_text('Render verified')
    expect(el('.levelSummary')).to_contain_text('dBTP')
    shot('verified', 'Render verified', 'Calibration WAV decoded and checked inside the disposable profile.')
    action('close')
    el('#aside [data-page=chat]').click()
    el('#request').fill('Check this section once more.')
    el('#request').press('Enter')
    expect(el('.agentMessage').last).to_have_text('Checking the transition…')
    try:
        if el('[data-act=latest]').is_visible():
            action('latest')
        expect(el('.agentMessage').last).to_be_in_viewport(ratio=.99)
        shot('working', 'Reply in progress', 'The editor remains available. Stop cancels the current turn.')
    finally:
        studio.pairing.session.release.set()
    expect(el('.chatError').last).to_contain_text('Try again')
    expect(el('.chatError').last).to_be_in_viewport(ratio=.99)
    shot('error', 'Interrupted measurement', 'Scripted failure with the previous conversation intact.')
    action('connect')
    action('disableLink')
    action('close')
    page.evaluate((HERE / 'gallery_session.js').read_text(encoding='utf-8'))
    page.evaluate("""edit('Solo and mute', m => {
      m.tracks[2].solo=true; m.tracks[1].mute=true
    })""")
    action('export')
    expect(el('.exportScope')).to_contain_text('1 solo · 1 muted')
    expect(el('.exportScope')).to_contain_text('Keys')
    expect(el('.exportScope')).not_to_contain_text('Drums')
    shot('solo-export', 'Solo export', 'Only the soloed Keys channel will be audible.')
    action('close')
    action('project')
    action('new')
    expect(el('dialog')).to_be_hidden()
    expect(el('#timeline .clip')).to_have_count(0)
    shot('empty', 'Start a song', 'Empty arrangement before importing or recording.')
    assert not errors, errors
    return shots, transcript


def main(output):
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        editor = Path(tmp) / 'Kickfox-Studio.html'
        pack(editor)
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'), args=['--disable-gpu'])
        with patch.object(bridge, 'PAIR_FILE', Path(tmp) / '.kickfox' / 'session.json'), \
                patch.object(bridge, 'models', return_value=[]), \
                patch.object(codex_chat, 'ChatSession', ScriptedEngineer), \
                bridge.StudioServer(0, page=editor) as studio:
            threading.Thread(target=studio.serve_forever, daemon=True).start()
            try:
                page = browser.new_page(viewport=dict(width=1600, height=1000), device_scale_factor=1,
                                        reduced_motion='reduce', locale='en-US')
                shots, transcript = capture(page, studio, output)
                manifest = dict(
                    source='Studio editor packed from this source tree and rendered inside Chromium ' + browser.version,
                    fixture='Simulated WebView2 host. No native window, hardware, live Codex or user project.',
                    data='Synthetic multitrack session and bundled demo. Meter values use the host calibration signal.',
                    history='Scripted in-memory messages through the Studio chat relay. Disconnect clears the conversation.',
                    scriptedTurns=transcript, screens=shots,
                )
                (output / 'manifest.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False)+'\n', encoding='utf-8')
            finally:
                browser.close()
                studio.shutdown()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT.parent / '.work' / 'ui-gallery')
    main(parser.parse_args().output)
