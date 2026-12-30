"""Check the master meter against FFmpeg and exercise gain review with the test host."""
import os
from pathlib import Path
import re
import subprocess

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
media = ROOT.parent / "assets" / "foxfire.mp3"
log = subprocess.run(
    ["ffmpeg", "-nostats", "-hide_banner", "-i", str(media), "-af", "ebur128=peak=true",
     "-f", "null", "-"], capture_output=True, text=True, check=True,
).stderr
reference = float(re.findall(r"True peak:\s*Peak:\s*(-?[\d.]+)", log)[-1])

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.set_default_timeout(15000)
    page.add_init_script(path=Path(__file__).with_name("host_fixture.js"))
    page.goto(Path(os.environ["KF_TEST_PAGE"]).as_uri())
    page.wait_for_function("ready")
    js = page.evaluate
    el = page.locator

    def action(name):
        return el(f'button[data-act="{name}"]:visible').first

    # The full local file is decoded once on startup. The test host renders
    # calibration signals for gain controls independently of the native mixer.
    measured = js("KFMeter.mastering(media.get('fox').buffer).truePeak")
    print("Foxfire dBTP", measured, "FFmpeg", reference)
    assert abs(reference-measured) < .15
    original = js("mix")
    action("mastering").click()
    expect(el("#kfBands i")).to_have_count(31)
    expect(el("#bandLevel")).to_contain_text("1 kHz")
    expect(el(".kfSource")).to_contain_text("Working mix · 00:35.00")
    expect(el(".kfSource")).to_contain_text("2 audible · 0 solo · 0 muted")
    expect(el("#gainReason")).to_contain_text("Target −14.0 LUFS")
    expect(el("#gainReason")).to_contain_text("Estimate")
    assert js("dialog.scrollHeight<=dialog.clientHeight+1")
    el("#kfBands").press("End")
    expect(el("#bandLevel")).to_contain_text("20 kHz")
    el("#kfBands").press("Home")
    expect(el("#bandLevel")).to_contain_text("20 Hz")
    assert js("dialog.scrollWidth<=dialog.clientWidth")
    el("#targetLUFS").fill("-3")
    expect(el("#masterPreview")).to_be_disabled()
    el("#targetLUFS").fill("-14")
    el("#masterPreview").click()
    page.wait_for_function("proposal!==null")
    assert js("mix") == original
    assert js("proposal.note.includes('Target −14.0 LUFS') && proposal.note.includes('Ceiling −1.0 dBTP')")
    assert js("""!engine.playing && proposal.edits.length===1 && proposal.edits[0].key==='master' &&
        Math.abs(proposal.measurement.b.lufs+14)<.1 && proposal.measurement.b.truePeak<=-1""")
    action("reject").click()
    assert js("mix") == original
    # The full-gain choice would violate the ceiling. Preserve Peak guard,
    # reduce the gain change, and show the actual achievable loudness.
    js("edit('Enable guard',m=>m.limit=true)")
    action("mastering").click()
    el("#targetLUFS").fill("-5")
    el("#targetTP").fill("-12")
    expect(el("#gainReason")).to_contain_text("ceiling")
    el("#masterPreview").click()
    page.wait_for_function("proposal!==null")
    assert js("""proposal.mix.limit && proposal.measurement.b.truePeak<=-12 &&
        proposal.measurement.b.lufs<-5.1 && proposal.note.includes('limited')""")
    action("keep").click()
    assert js("mix.limit && mix.master>0")
    action("undo").click()
    assert js("mix.limit && mix.master===0")

    # Changing revision or closing while a render is pending abandons it.
    action("mastering").click()
    expect(el("#masterPreview")).to_be_enabled()
    js("() => { window.testRender=engine.render.bind(engine); engine.render=()=>new Promise(r=>window.releaseTest=r) }")
    el("#masterPreview").click()
    js("advanceRevision(); releaseTest(null)")
    expect(el("#kfMaster")).to_contain_text("mix changed")
    assert js("!proposal && mix.master===0")
    action("close").click()
    action("mastering").click()
    action("close").click()
    js("() => { releaseTest(null);engine.render=testRender }")
    assert js("!dialog.open&&!proposal&&mix.master===0")
    js("() => { engine.render=async()=>new AudioBuffer({sampleRate:48000,length:48000}) }")
    action("mastering").click()
    expect(el("#masterPreview")).to_be_disabled()
    expect(el("#gainReason")).to_contain_text("audible")
    expect(el("#masterSample")).to_have_text("—")
    expect(el("#masterTrue")).to_have_text("—")
    assert not errors, errors
    print("Mastering spectrum, target, ceiling, guard, review, undo, staleness and silence passed.")
    browser.close()
