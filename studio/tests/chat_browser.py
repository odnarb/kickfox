"""Exercise the opt-in chat from Send to Keep against an isolated assistant."""
import os
from pathlib import Path
import sys
import tempfile
import threading
from unittest.mock import patch

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bridge
import codex_chat


class Engineer:
    """A deterministic stand-in for a model. Use the actual window for all tools."""

    def __init__(self):
        self.closed = threading.Event()
        self.messages = []
        self.resume = threading.Event()
        self.review_closed = threading.Event()

    def close(self):
        self.closed.set()

    def turn(self, prompt, revision, call, on_text):
        self.messages.append(prompt)
        if prompt == "Stop this":
            on_text("Waiting to cancel")
            self.closed.wait(8)
            return "Late response"
        if prompt == "Fail this":
            raise RuntimeError("Sign in to Codex and try again.")
        if prompt.startswith("Focus"):
            if prompt == "Focus slowly":
                on_text("Still checking")
                assert self.resume.wait(10)
            return "Follow-up received."
        snapshot = call("get_session", {})
        assert snapshot["revision"] == revision
        assert "Foxfire" not in str(snapshot)
        current = call("measure_mix", {"revision": revision})
        if prompt in ("Why lower it?", "What am I hearing?"):
            context = snapshot["reviewAtQuestion"]
            assert "Take A" not in str(context) and ".mp3" not in str(context)
            assert context["changes"] == [dict(track="master", parameter="gain",
                                               before=0, after=-2, selected=True)]
            assert context["fullSong"]["preview"]["lufs"] < current["lufs"]
            if prompt == "What am I hearing?":
                assert context["stage"] == "audition" and context["monitor"] == "B"
                return "B is 2 dB quieter before matching."
            assert context["stage"] == "offered" and context["monitor"] == "working"
            on_text("Checking the proposed gain")
            assert self.review_closed.wait(10)
            # Even if dismissed before the answer arrives, a question can
            # never replace a proposal, including with a validated new one.
            edits = [{"track": "master", "gain": -3}]
            call("measure_preview", dict(revision=revision, edits=edits))
            try:
                call("propose_mix", dict(revision=revision, requestId="extra", edits=edits))
            except RuntimeError as exc:
                assert "read-only" in str(exc)
                return "It leaves more headroom."
            raise AssertionError("A review question staged an edit")
        if prompt == "Do you see that now?":
            assert snapshot["master"]["gain"] == -2
            return "Your accepted gain is still in the mix."
        span = dict(revision=revision, start=17, end=18)
        section = call("measure_region", span)
        assert section["start"] == 17 and section["end"] == 18
        on_text("Checking headroom…")
        edits = [{"track": "master", "gain": -2}]
        call("measure_region", dict(span, edits=edits))
        after = call("measure_preview", {"revision": revision, "edits": edits})
        assert abs(current["lufs"] - after["lufs"] - 2) < .01
        result = call("propose_mix", {"revision": revision, "requestId": "chat-1", "edits": after["edits"]})
        assert result["status"] == "staged" and result["requestId"] == "chat-1" and not result["duplicate"]
        return "Lowered the proposed gain for headroom. <em>Review</em> it here."


def exercise(page, studio):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(15000)
    page.add_init_script(path=Path(__file__).with_name("host_fixture.js"))
    page.goto("http://" + studio.local_host + "/#" + studio.token)
    js = page.evaluate
    el = page.locator
    js("() => {navigator.clipboard.writeText=async()=>{window.unwantedCopy=true}}")
    expect(el("#timeline .lane")).to_have_count(2, timeout=15000)
    original = js("mix")

    def action(key):
        return el(f'[data-act="{key}"]:visible').first

    action("connect").click()
    action("enableLink").click()
    expect(action("send")).to_be_visible()
    assert studio.pairing.session is None
    for w, h in [(860, 720), (1440, 900), (1280, 720)]:
        page.set_viewport_size(dict(width=w, height=h))
        if not action("send").is_visible():
            action("panel").click()
        expect(action("send")).to_be_in_viewport()
        assert js("document.querySelector('.chatComposer').scrollWidth<=document.querySelector('.chatComposer').clientWidth")
    action("fillRegion").click()
    assert "14 to 21 seconds" in el("#request").input_value()
    action("fillMeasure").click()
    assert "Leave the mix unchanged" in el("#request").input_value()
    el("#request").fill("Lower the master by 2 dB")
    el("#request").press("Enter")
    expect(el("#offerReply")).to_contain_text("headroom", timeout=15000)
    assert not el("#offerReply em").count()
    el(".chatEvidence summary").click()
    expect(el(".chatEvidence dt").last).to_have_text("Mono change · dB")
    expect(el(".chatEvidence small").first).to_contain_text("At request · 00:17.00")
    expect(el(".chatEvidence small").last).to_contain_text("Trial 1 · Offered")
    el(".chatEvidence summary").click()
    expect(el(".chatCompare")).to_contain_text("dBTP")
    assert js("!engine.playing && !window.unwantedCopy && !proposal") and js("mix") == original
    el('#aside [data-page="chat"]').click()
    expect(action("send")).to_be_enabled()
    expect(action("returnReview")).to_be_in_viewport()
    el("#request").fill("Why lower it?")
    el("#request").press("Enter")
    expect(el(".agentMessage").last).to_have_text("Checking the proposed gain")
    assert js("!!incoming && !proposal && !engine.playing")
    action("returnReview").click()
    action("dismissOffer").click()
    studio.pairing.session.review_closed.set()
    expect(el(".agentMessage").last).to_have_text("It leaves more headroom.", timeout=15000)
    expect(el(".chatState")).to_have_count(0)
    assert js("!incoming && !proposal && !engine.playing") and js("mix")==original
    # A second request may use the same model-generated ID after dismissal.
    el("#request").fill("Offer the same settings again")
    action("send").click()
    expect(el("#offerReply")).to_contain_text("headroom", timeout=15000)
    action("auditionOffer").click()
    expect(el("#match")).to_be_visible()
    assert js("proposal.measurement.b.truePeak < proposal.measurement.a.truePeak")
    el('#match').check()
    preview = js("({range, loop, listenA, edits:proposal.edits, matched:matchingActive()})")
    action("askReview").click()
    expect(el("#request")).to_be_focused()
    expect(el(".chatPolicy")).to_contain_text("Questions only during review")
    expect(action("returnReview")).to_contain_text("Preview · 1 of 1")
    el("#request").fill("Unsent question")
    action("returnReview").click()
    el('#aside [data-page="decisions"]').click()
    expect(el('.decisions')).to_contain_text('working mix is unchanged')
    action('returnReview').click()
    action("askReview").click()
    expect(el("#request")).to_have_value("Unsent question")
    expect(el("#request")).to_be_focused()
    el("#request").fill("What am I hearing?")
    action("send").click()
    expect(el(".agentMessage").last).to_contain_text("B is 2 dB quieter")
    expect(el(".chatState")).to_have_count(0)
    expect(el("#request")).to_be_focused()
    assert js("!!proposal && engine.playing && !listenA && mix.master===0 && proposal.mix.master===-2")
    action("returnReview").click()
    assert js("({range, loop, listenA, edits:proposal.edits, matched:matchingActive()})") == preview
    action("keep").click()
    action("stop").click()
    assert js("mix.master===-2")
    expect(el(".chatDecision").last).to_contain_text("Kept")
    el("#request").fill("Do you see that now?")
    action("send").click()
    expect(el(".agentMessage").last).to_contain_text("still in the mix", timeout=10000)
    assert len(studio.pairing.session.messages) == 5
    composer = el("#request")
    revision = js("mixRevision")

    def type_next():
        expect(composer).to_be_focused()
        page.keyboard.type("let me")
        page.keyboard.press("Backspace")
        expect(composer).to_have_value("let m")
        assert js("mixRevision") == revision
        assert js("mix.tracks.length===2 && loop && !engine.playing")
        composer.fill("")

    composer.fill("Focus after reply")
    composer.press("Enter")
    expect(el(".agentMessage").last).to_have_text("Follow-up received.")
    expect(el(".chatState")).to_have_count(0)
    type_next()
    composer.fill("Focus slowly")
    composer.press("Enter")
    expect(el(".agentMessage").last).to_have_text("Still checking")
    type_next()
    fader = el("#inspect input[type=range]").first
    fader.focus()
    studio.pairing.session.resume.set()
    expect(el(".chatState")).to_have_count(0)
    expect(fader).to_be_focused()
    fader.press("Backspace")
    assert js("mixRevision") == revision

    # Stay on the first expanded reading while additional turns arrive.
    log = el(".chatLog")
    reading = el(".chatEvidence").first
    reading.locator("summary").click()
    log.evaluate("e => e.scrollTop=0")
    top = reading.bounding_box()["y"]
    composer.fill("Focus while reading")
    composer.press("Enter")
    expect(el(".chatState")).to_have_count(0)
    composer.press("Shift+Enter")
    composer.press("1")
    composer.evaluate("""e => e.dispatchEvent(new KeyboardEvent("keydown", {
        key:"Enter", bubbles:true, isComposing:true
    }))""")
    js("selectTrack(mix.tracks[1].id)")
    expect(composer).to_have_value("\n1")
    assert js("workspace==='arrange' && !chatPending && loop && !engine.playing")
    assert reading.evaluate("e => e.open") and abs(reading.bounding_box()["y"]-top) <= 1
    composer.press("Escape")
    expect(el("#connect")).to_be_focused()
    el("#connect").click()
    expect(composer).to_have_value("\n1")
    assert reading.evaluate("e => e.open") and abs(reading.bounding_box()["y"]-top) <= 1
    action("latest").click()
    expect(composer).to_be_focused()
    assert log.evaluate("e => e.scrollHeight-e.scrollTop-e.clientHeight < 2")
    el("#request").fill("Fail this")
    action("send").click()
    expect(el(".chatError")).to_contain_text("Sign in")
    expect(action("send")).to_be_visible()
    type_next()
    el("#request").fill("Stop this")
    action("send").click()
    expect(el(".agentMessage").last).to_have_text("Waiting to cancel")
    session = studio.pairing.session
    action("stopChat").click()
    assert session.closed.wait(4)
    expect(action("send")).to_be_visible()
    type_next()
    # Cancel while a native measurement is still in flight. Its late answer
    # must never be sent to the next chat or surface a connection warning.
    js("() => {window.savedRender=engine.render; engine.render=()=>new Promise(r=>window.finishRender=r)}")
    el("#request").fill("Measure this")
    action("send").click()
    expect(el(".chatState span")).to_have_text("Measuring mix")
    for _ in range(80):
        if js("typeof window.finishRender==='function'"):
            break
        page.wait_for_timeout(50)
    assert js("typeof window.finishRender==='function'")
    action("stopChat").click()
    expect(action("send")).to_be_visible()
    js("() => {engine.render=savedRender;finishRender(null)}")
    page.wait_for_timeout(300)
    assert js("!incoming && !proposal && linkEnabled && !document.querySelector('#toast').textContent.includes('missed')")
    assert not js("JSON.stringify(serial(false)).includes('Do you see that now?')")
    # An old receipt must not silently jump to the newest accepted pass.
    js("""() => {
        for(let i=1;i<=20;i++){
            const next=copy(mix)
            next.master=-2-i/10
            const edits=diffEdits(next)
            commit('Later pass',next)
            rememberPass({title:'Later pass',edits})
        }
        drawAside()
    }""")
    expect(el(".chatDecision").last).to_contain_text("No longer in recent decisions")
    expect(el('[data-act="viewPass"]')).to_have_count(0)
    assert js("project.passes.length===20 && project.passes.every(p=>!p.skipped)")
    composer.fill("Private unsent draft")
    action("connect").click()
    action("disableLink").click()
    assert js("!chatDraft && !chatView && !request && !chatSelection")
    assert js("!chatGrant && !chatPending && !chatTurns.length && mix.master===-4")
    assert not bridge.PAIR_FILE.exists()
    assert not errors, errors
    print("Chat passed. Measurements, review, follow-up, errors, stop and revocation verified.")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as home, \
            patch.object(bridge, "PAIR_FILE", Path(home) / ".kickfox" / "session.json"), \
            patch.object(bridge, "models", return_value=[]), patch.object(codex_chat, "ChatSession", Engineer), \
            bridge.StudioServer(0, page=Path(os.environ["KF_TEST_PAGE"])) as studio:
        threading.Thread(target=studio.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as runner:
                browser = runner.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
                exercise(browser.new_page(viewport={"width": 1440, "height": 900}), studio)
                browser.close()
        finally:
            studio.shutdown()
