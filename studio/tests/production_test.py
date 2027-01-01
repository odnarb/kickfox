"""Production tools, isolated VST3 and optional local model integration."""
import argparse
import contextlib
import json
import os
from pathlib import Path
import sys
import threading
import tempfile
from unittest.mock import patch
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import bridge
import production
from native.pack_editor import pack


def exercise(page, args):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(15000)
    state = page.evaluate
    def until(condition):
        for _ in range(160):
            if state(condition):
                return
            page.wait_for_timeout(100)
        raise AssertionError(condition)
    def tool(name):
        page.click('#productionActions [data-act=produce]')
        page.click('[data-tool='+name+']')
    def shot(name):
        if args.shots:
            page.screenshot(path=str(args.shots/(name+".png")))
    until("ready && mix.tracks.length===2")
    original = state("mix")
    try:
        for w,h in ((1440,900),(1280,720),(1100,740),(960,760),(860,760),(760,680)):
            page.set_viewport_size({"width":w,"height":h})
            for space in ["mix","arrange"]:
                state("setWorkspace('"+space+"')")
                assert state("$('#bar').scrollWidth <= $('#bar').clientWidth + 1"), (w,space)
        page.set_viewport_size({"width":1440,"height":900})
        page.click('#productionActions [data-act=produce]')
        shot("Production")
        page.click('[data-tool=sequence]')
        page.select_option('#sectionOrder','tracks')
        page.fill('#f-cross','0.25')
        page.click('#processGo')
        until("proposal?.title==='Arrange sections'")
        assert state("!engine.playing && proposal.mix.tracks[1].start===17.75")
        page.click('[data-act=keep]')
        assert state("mix.tracks[1].start===17.75")
        state("historyMove(true)")
        assert state("mix") == original
        tool('finish')
        page.click('#processGo')
        until("proposal?.measurement")
        assert state("!engine.playing && proposal.mix.limit && proposal.measurement.b.peak < -.99")
        print("Master target -14, simulated host measurement",state("proposal.measurement.b.lufs"))
        assert abs(state("proposal.measurement.b.lufs")+14)<.5
        shot("Master")
        page.click('[data-act=reject]')
        assert state("mix") == original
        # Simulate only the local model endpoint. Do not send prompts outside
        # the process, and never allow an invalid reply to change the session.
        state("api.models=['fixture']")
        with patch.object(bridge,'ask',return_value={'text':'{"order":[1,1]}'}):
            tool('sequence')
            page.select_option('#productionModel','fixture')
            page.click('#processGo')
            until("$('#dialogtitle').textContent==='Processing paused'")
            assert state("!proposal && !engine.playing") and state("mix")==original
            page.click('dialog [data-act=close]')
        with patch.object(bridge,'ask',return_value={'text':'{"order":[2,1]}'}) as asked:
            tool('sequence')
            page.select_option('#productionModel','fixture')
            page.click('#processGo')
            until("proposal?.title==='Arrange sections'")
            prompt=json.loads(asked.call_args.args[0])['prompt']
            assert 'Take A' not in prompt and 'Foxfire' not in prompt
            assert state("proposal.mix.tracks[0].start===17 && proposal.mix.tracks[1].start===0")
            page.click('[data-act=reject]')
        with patch.object(bridge,'ask',return_value={'text':'{"edits":[{"track":"T1","low":-2}]}'}):
            tool('finish')
            page.select_option('#productionModel','fixture')
            page.click('#processGo')
            until("proposal?.measurement")
            assert state("proposal.mix.tracks[0].low===-2 && !engine.playing")
            page.click('[data-act=reject]')
        state("api.models=[]")
        print("Validated local model arrangement, malformed reply and mastering preview.")
        for key in ['armed','capacity']:
            assert state("recordingPlan('1, 3', 0)")[key]
        assert state("(()=>{try{recordingPlan('1,1',0)}catch{return true}})()")
        page.click('#productionActions [data-act=compose]')
        page.locator('[data-pitch="60"]').click(position={'x':15,'y':7})
        shot("Compose")
        page.click('dialog [data-act=close]')
        page.wait_for_timeout(100)
        # Exercise the production UI with a synthetic two-channel capture.
        state("window.kickfoxRecovery=true")
        page.click('#productionActions [data-act=record]')
        expect(page.locator('#deviceApply')).to_be_enabled()
        page.fill('#audioArmed','1,1')
        expect(page.locator('#deviceApply')).to_be_disabled()
        expect(page.locator('#takeLimit')).to_contain_text('different input numbers')
        page.click('[data-arm="1, 2"]')
        expect(page.locator('#audioArmed')).to_have_value('1, 2')
        expect(page.locator('#takeLimit')).to_contain_text('2 armed')
        assert state("!window.lastCapture")
        start_frame = state('Math.round(engine.position*48000)')
        page.click('#deviceApply')
        expect(page.locator('#liveInput kbd').first).to_have_text('-12.0')
        expect(page.locator('#liveInput kbd').last).to_have_text('-6.0')
        assert state('window.kickfoxCloseState()') == 2
        assert state("window.lastCapture.startFrame") == start_frame
        assert state("draft('get').then(o=>o.recordingDraft===window.lastCapture.draftId && !!o.recordingDraft)")
        page.click('#takeStop')
        until("!dialog.open && mix.tracks.length===4")
        until('saveTimer==null')
        assert state('window.kickfoxCloseState()') == 1  # Warn, without blocking after capture
        assert state("mix.tracks[2].start===mix.tracks[3].start && mix.tracks[3].out===.1")
        assert state("engine.buffers.get(mix.tracks[2].media).numberOfChannels===1")
        assert state("engine.buffers.get(mix.tracks[3].media).getChannelData(0)[200]===-.5")
        assert state("window.lastCapture.armed") == [1,2]
        assert state("window.releasedCapture && window.captureDisposition==='takeErase'")
        assert state("draft('get').then(o=>o.mix.tracks.length===4 && o.files.length===3)")
        assert state("mix.tracks.slice(2).every(t => new DataView(media.get(t.media).raw).getUint16(22,true) === 1)")
        state("historyMove(true)")
        assert state("mix")==original and state("activeMedia().size===1")
        state("window.inputWarning='Disk full. Recording stopped.'")
        for keep in (False, True):
            page.click('#productionActions [data-act=record]')
            page.click('#deviceApply')
            expect(page.locator('#takeStop')).to_have_text('Keep partial take')
            expect(page.locator('#takeStatus')).to_have_text('Disk full. Recording stopped.')
            assert state("!window.releasedCapture && takeActive")
            page.click('#takeStop' if keep else '#takeDiscard')
            until("!dialog.open && !takeActive && window.releasedCapture")
            assert state("window.captureDisposition") == ('takeErase' if keep else 'recordCancel')
            if keep:
                assert state("mix.tracks.length===3 && mix.tracks[2].out===.1")
                state("historyMove(true)")
            assert state("mix")==original
        state("window.inputWarning=''")
        # A removed endpoint must be selected explicitly after reconnection.
        state("window.inputMissing=true")
        page.set_viewport_size({"width":860,"height":720})
        page.click('#productionActions [data-act=record]')
        expect(page.locator('#deviceApply')).to_be_disabled()
        state("window.inputMissing=false")
        page.click('#refreshAudio')
        expect(page.locator('#deviceApply')).to_be_disabled()
        page.select_option('#audioIn', 'Test')
        page.click('[data-arm="1, 2"]')
        shot("RecordingInputs")
        state("window.slowWriter=true")
        page.click('#deviceApply')
        expect(page.locator('#takeStatus')).to_contain_text('Slow disk')
        state("window.inputWarning='Audio device interrupted.'")
        expect(page.locator('#takeStatus')).to_contain_text('Waiting for disk')
        expect(page.locator('#dialogtitle')).to_have_text('Saving recording')
        expect(page.locator('#liveInput .listrow').first).to_be_hidden()
        expect(page.locator('#takeStop')).to_be_disabled()
        assert state("takeActive && !window.releasedCapture && window.kickfoxCloseState()===2")
        shot("RecordingDrain")
        state("window.slowWriter=false")
        expect(page.locator('#takeStop')).to_have_text('Keep partial take')
        expect(page.locator('#dialogtitle')).to_have_text('Recording interrupted')
        expect(page.locator('#takeStatus')).to_contain_text('Audio device interrupted')
        assert state("!window.releasedCapture && takeActive") and state('mix') == original
        shot("RecordingInterrupted")
        page.click('#takeStop')
        until("!dialog.open && !takeActive && window.releasedCapture")
        assert state("mix.tracks.length===4 && mix.tracks[2].out===mix.tracks[3].out && mix.tracks[3].out===1.6")
        state("historyMove(true);window.inputWarning=''")
        assert state("mix")==original
        print("Two-channel capture, interrupted take decisions and undo passed using simulated inputs.")
        # Exercise the chooser without a plug-in install or a local stem model.
        page.set_viewport_size({"width":860,"height":720})
        state("stemDialog({stems:true})")
        for option in page.locator('input[name=stem]').all():
            option.uncheck()
        expect(page.locator('#capacity')).to_contain_text('Choose at least one part')
        expect(page.locator('#processGo')).to_be_disabled()
        page.locator('input[name=stem]').first.check()
        expect(page.locator('#processGo')).to_be_enabled()
        page.keyboard.press('Escape')
        state("""() => {
            window.originalAudioJob=audioJob
            audioJob=async()=>({json:async()=>({
                effects:['Fixture'],parameters:Array.from({length:12},(_,id)=>({
                  id,name:id===0?'Gain':'Frequency '+id,value:0.25
                }))
            })})
            effectsDialog({effects:[{name:'Fixture',key:'demo'}]})
        }""")
        page.click('#processGo')
        page.fill('#fxSearch','gain')
        expect(page.locator('#fxParams input:visible')).to_have_count(1)
        page.locator('#fxParams input:visible').fill('0.324')
        expect(page.locator('#fxParams output:visible')).to_have_text('32.4%')
        page.fill('#fxSearch','unavailable')
        expect(page.locator('#fxEmpty')).to_be_visible()
        page.fill('#fxSearch','')
        expect(page.locator('#fxParams input').first).to_have_value('0.324')
        assert state("dialog.scrollHeight<=dialog.clientHeight+1 && dialog.scrollWidth<=dialog.clientWidth+1")
        page.keyboard.press('Escape')
        state("() => {audioJob=originalAudioJob;delete window.originalAudioJob}")
        assert state("mix")==original
        page.set_viewport_size({"width":1440,"height":900})
        if args.fixture:
            tool('fx')
            page.click('#processGo')
            slider=page.locator('#fxParams input').first
            expect(slider).to_be_visible()
            slider.fill("0.25")
            shot("Effect")
            page.click('#processGo')
            page.click('#keepLayers')
            assert state("channel().media!=='fox' && channel().start===0 && channel().out===18")
            assert state("Math.abs(channel().stats.peak-measure(selectedPCM({...channel(),media:'fox',in:9,out:27})).peak+12.041)<.2")
            state("historyMove(true)")
            assert state("mix") == original
            print("Isolated VST3 effect processed the source at 25% and undo restored it.")
        if args.stems:
            tool('parts')
            shot("Separate")
            page.click('#processGo')
            page.locator('#keepLayers').wait_for(timeout=180000)
            shot("Stems")
            assert state("!engine.playing") and state("mix")==original
            page.click('#keepLayers')
            assert state("mix.tracks.length===6 && mix.tracks[0].mute && mix.tracks.slice(1,5).every(t=>t.start===0 && t.out===18 && t.stats.peak>-110)")
            state("historyMove(true)")
            assert state("mix")==original
            state("historyMove(false)")
            state("openSnapshot(JSON.parse(JSON.stringify(serial(true))))")
            assert state("mix.tracks.length===6 && engine.buffers.size===5")
            print("Demucs stem review, silent staging, timing, undo, redo and portable recovery passed.")
        assert not errors,errors
        print("Toolbar, controlled arrangement, mastering, recording plan and composition passed.")
    except Exception:
        print(errors, page.locator('#dialogtitle,#error,#toast,#dialog p').all_text_contents()[:8])
        print(state("({width:$('#bar').clientWidth,scroll:$('#bar').scrollWidth})"))
        shot("Failure")
        raise


def run(args):
    if args.shots:
        args.shots.mkdir(parents=True,exist_ok=True)
    with contextlib.ExitStack() as stack:
        if args.fixture:
            stack.enter_context(patch.object(production,'BANK',args.fixture.resolve(strict=True).parent))
            stack.enter_context(patch.object(production,'EFFECT_HOST',args.host.resolve(strict=True)))
        stack.enter_context(patch.object(bridge, "models", return_value=[]))
        home = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        stack.enter_context(patch.object(bridge, "PAIR_FILE", home / ".kickfox" / "session.json"))
        if os.getenv("KF_TEST_PAGE"):
            editor = Path(os.environ["KF_TEST_PAGE"])
        else:
            editor = home / "Kickfox-Studio.html"
            pack(editor)
        server=stack.enter_context(bridge.StudioServer(0, page=editor))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        stack.callback(server.shutdown)
        pw=stack.enter_context(sync_playwright())
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        stack.callback(browser.close)
        page=browser.new_page()
        page.add_init_script(path=Path(__file__).with_name("host_fixture.js"))
        page.goto('http://'+server.local_host+'/#'+server.token)
        exercise(page,args)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--shots',type=Path)
    parser.add_argument('--fixture',type=Path)
    parser.add_argument('--host',type=Path,default=production.EFFECT_HOST)
    parser.add_argument('--stems',action='store_true')
    run(parser.parse_args())
