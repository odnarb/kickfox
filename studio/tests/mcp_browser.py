"""Exercise the editor with a test host, actual stdio MCP server and the official client SDK.

Run via studio/verify.py with Python 3.10+, mcp 1.29.0 and Playwright
Chromium. Set CHROMIUM_PATH for a system Chromium. No real user grant or model.
"""
import asyncio
from datetime import timedelta
import os
from pathlib import Path
import tempfile
import threading
from unittest.mock import patch

from mcp import ClientSession
from mcp.client.stdio import stdio_client
from playwright.async_api import async_playwright, expect

from mcp_test import bridge, parameters
from check_codex import inspect_mix


async def exercise(page, server, sdk):
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    el = page.locator
    state = page.evaluate

    def action(name, scope=""):
        return el(f'{scope} [data-act="{name}"]'.strip())

    async def enable():
        if not await el("dialog").is_visible():
            await action("connect", "header").click()
        await action("enableLink", "dialog").click()
        await expect(el("dialog")).not_to_be_visible()
        assert bridge.PAIR_FILE.exists()

    async def call(tool, **args):
        result = await sdk.call_tool(tool, args)
        assert not result.isError, result.content[0].text
        return result.structuredContent

    async def proposal(tag):
        return await call("propose_mix", revision=revision, requestId=tag, edits=edits)

    await sdk.initialize()
    await page.add_init_script(path=Path(__file__).with_name("host_fixture.js"))
    await page.goto("http://" + server.local_host + "/#" + server.token)
    await expect(el('#timeline .lane')).to_have_count(2, timeout=15000)
    original = await state("mix")
    assert not bridge.PAIR_FILE.exists()
    assert (await sdk.call_tool("get_session", {})).isError
    await enable()

    # Keep the test away from the operating system clipboard and exercise both paths.
    await state("""() => {
        Object.defineProperty(navigator, 'clipboard', {value:{writeText:async text=>window.promptCopy=text}})
        api.models=['stub']
        drawAside()
    }""")
    await expect(el('#codexStatus')).to_have_text('Waiting for a request')
    await expect(el('#aiModel, #reply, #copied')).to_have_count(0)
    await action('fillJoin').click()
    await action('copyCodex').click()
    prompt = await state('window.promptCopy')
    assert all(s in prompt for s in ['kickfox-studio', 'get_session', 'measure_mix', 'measure_preview', 'propose_mix',
                                     'requestId', 'fadeOut', 'fadeIn', await state('mixRevision')])
    assert all(s not in prompt for s in ['Foxfire', 'Arc Relay', 'Take A', 'Take B', '.mp3', server.token])
    assert await state('!incoming && !proposal && !engine.playing') and await state('mix') == original
    await state("() => { navigator.clipboard.writeText=async()=>{throw Error('denied')} }")
    await el('#request').fill('Soften the highs <gently>')
    await action('copyCodex').click()
    await expect(el('#codexPrompt')).to_be_visible()
    assert (await el('#codexPrompt').input_value()).endswith('Soften the highs <gently>')
    assert await el('#codexPrompt').evaluate('t=>t.selectionStart===0 && t.selectionEnd===t.value.length')
    await action('close', 'dialog').click()

    snapshot = await call("get_session")
    await expect(el('#codexStatus')).to_contain_text('Last request at')
    revision = snapshot["revision"]
    assert all(s not in str(snapshot) for s in ["Foxfire", "Arc Relay", "Take A", "Take B", ".mp3"])
    assert snapshot["duration"] == 35 and snapshot["range"] == [14, 21]
    ids = [track["id"] for track in snapshot["tracks"]]
    assert len(set(ids)) == 2
    count, measured = await inspect_mix(sdk)
    assert count == 2
    assert measured["duration"] == 35 and measured["channels"] == 2 and measured["sampleRate"] == 48000
    assert measured["revision"] == revision and isinstance(measured["lufs"], (int, float))
    assert not await state("engine.playing")
    print("Read anonymous session and measured 35 s test fixture at", round(measured["lufs"], 2), "LUFS")

    edits = [{"track": ids[0], "fadeOut": 1}, {"track": ids[1], "fadeIn": 1},
             {"track": "master", "gain": -3}]
    candidate = await call("measure_preview", revision=revision, edits=edits)
    assert candidate["revision"] == revision
    assert {e["track"] for e in candidate["edits"]} == {*ids, "master"}
    assert candidate["spectrum"] and "requestId" not in candidate
    # The simulated host applies master gain to a calibration signal. Fades
    # should reach the native render, while playback and the session stay idle.
    for key in ("lufs", "peak", "truePeak", "rms"):
        assert abs(measured[key] - candidate[key] - 3) < 0.01, key
    assert await state("lastRender.tracks[0].fadeOut===1 && lastRender.tracks[1].fadeIn===1")
    assert await state("!incoming && !proposal && !engine.playing") and await state("mix") == original
    assert (await call("get_session")) == snapshot
    span = dict(revision=revision, start=17, end=18)
    before = await call("measure_region", **span)
    assert await state("lastWindow.firstFrame===17*48000-16 && lastWindow.frameCount===48032")
    assert before["start"] == 17 and before["end"] == 18 and before["correlation"] == 1
    after_edits = await call("measure_region", **span, edits=edits)
    assert abs(before["rms"] - after_edits["rms"] - 3) < .01
    assert after_edits["edits"] == candidate["edits"]
    isolated = await call("measure_track", **span, track=ids[0], edits=edits)
    assert await state("lastRender.master===0 && !lastRender.limit && !lastRender.tracks[0].mute && lastRender.tracks[1].mute")
    assert isolated["stage"] == "isolated" and isolated["track"] == ids[0]
    pair = await call("compare_tracks", **span, track=ids[0], other=ids[1])
    assert pair["correlation"] == 1 and abs(pair["sumVsPowerDb"] - 3.01) < .01
    assert all(s not in str([before, isolated, pair]) for s in ["Foxfire", "Arc Relay", ".mp3", server.token])
    invalid = await sdk.call_tool("measure_region", dict(span, end=36))
    assert invalid.isError and "INVALID_REGION" in invalid.content[0].text
    assert await state("!incoming && !proposal && !engine.playing") and await state("mix") == original
    print("Region, isolated track and pair analysis passed on bounded calibration buffers.")
    print("Preview measured the candidate privately, without playback or staging.")
    offer = await proposal("demo-1")
    assert offer["status"] == "staged" and not offer["duplicate"]
    assert offer["edits"] == candidate["edits"]
    assert (await proposal("demo-1"))["duplicate"]
    audition = action("auditionOffer", "#aside")
    await expect(audition).to_have_count(1)
    assert not await state("engine.playing") and await state("mix") == original
    await action("dismissOffer", "#aside").click()
    await expect(audition).to_have_count(0)
    assert not await state("engine.playing") and await state("mix") == original

    assert (await proposal("demo-2"))["status"] == "staged"
    await audition.click()
    await expect(action("play")).to_have_attribute("aria-label", "Pause")
    assert await state("mix") == original and await state("audible().master") == -3
    await action("reject", "#aside").press("Enter")
    assert await state("mix") == original

    assert (await proposal("demo-3"))["status"] == "staged"
    # Verify keyboard access to audition, commit and transport.
    await audition.press("Enter")
    await action("keep", "#aside").press("Enter")
    await action("stop").press("Enter")
    changed = await state("mix")
    assert changed["tracks"][0]["fadeOut"] == changed["tracks"][1]["fadeIn"] == 1
    assert changed["master"] == -3
    after = await call("get_session")
    assert after["revision"] != revision and [track["id"] for track in after["tracks"]] == ids
    stale = await sdk.call_tool("measure_mix", {"revision":revision})
    assert stale.isError and "revision" in stale.content[0].text.lower()
    stale = await sdk.call_tool("measure_region", span)
    assert stale.isError and "STALE_REVISION" in stale.content[0].text
    stale = await sdk.call_tool("measure_preview", {"revision":revision, "edits":edits})
    assert stale.isError and "revision" in stale.content[0].text.lower()
    committed = await call("measure_mix", revision=after["revision"])
    for key in ("lufs", "peak", "truePeak", "rms", "spectrum"):
        assert committed[key] == candidate[key], key
    assert not await state("engine.playing") and await state("mix") == changed
    print("Staged proposals stayed silent. Duplicate, discard, audition, reject, keep and stale revision passed.")

    await action("connect", "header").click()
    await action("disableLink", "dialog").click()
    await expect(action("enableLink", "dialog")).to_be_visible()
    await expect(el('#aiModel')).to_have_count(1)
    assert not bridge.PAIR_FILE.exists()
    assert (await sdk.call_tool("get_session", {})).isError
    await enable()
    assert (await call("get_session"))["revision"] == after["revision"]
    await page.reload()
    for _ in range(100):
        if not bridge.PAIR_FILE.exists():
            break
        await asyncio.sleep(.05)
    assert not bridge.PAIR_FILE.exists()
    assert (await sdk.call_tool("get_session", {})).isError
    assert not errors, errors
    print("Disconnect, re-pair and refresh revocation passed.")


async def run():
    with tempfile.TemporaryDirectory() as path:
        home = Path(path)
        with patch.object(bridge, "PAIR_FILE", home / ".kickfox" / "session.json"), \
                patch.object(bridge, "models", return_value=[]), bridge.StudioServer(0, page=Path(os.environ["KF_TEST_PAGE"])) as studio:
            threading.Thread(target=studio.serve_forever, daemon=True).start()
            try:
                async with async_playwright() as runner, stdio_client(parameters(home)) as (reader, writer):
                    async with ClientSession(reader,writer,read_timeout_seconds=timedelta(seconds=25)) as sdk:
                        browser = await runner.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),
                                                             args=["--disable-gpu"])
                        try:
                            page = await browser.new_page(viewport={"width":1440, "height":900})
                            await exercise(page, studio, sdk)
                        finally:
                            await browser.close()
            finally:
                studio.shutdown()


if __name__ == "__main__":
    asyncio.run(run())
