"""Exercise the built Studio, its actual stdio MCP server and the official client SDK.

Run python tests/mcp_browser.py with Python 3.10+, mcp 1.29.0 and Playwright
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
    await page.goto("http://" + server.local_host + "/#" + server.token)
    await expect(el('#timeline .lane')).to_have_count(2, timeout=15000)
    original = await state("mix")
    assert not bridge.PAIR_FILE.exists()
    assert (await sdk.call_tool("get_session", {})).isError
    await enable()

    snapshot = await call("get_session")
    revision = snapshot["revision"]
    assert all(s not in str(snapshot) for s in ["Foxfire", "Arc Relay", "Take A", "Take B", ".mp3"])
    assert snapshot["duration"] == 35 and snapshot["range"] == [14, 21]
    ids = [track["id"] for track in snapshot["tracks"]]
    assert len(set(ids)) == 2
    measured = await call("measure_mix", revision=revision)
    assert measured["duration"] == 35 and measured["channels"] == 2 and measured["sampleRate"] == 48000
    assert measured["revision"] == revision and isinstance(measured["lufs"], (int, float))
    assert not await state("engine.playing")
    print("Read anonymous session and measured 35 s stereo mix at", round(measured["lufs"], 2), "LUFS")

    edits = [{"track": ids[0], "fadeOut": 1}, {"track": ids[1], "fadeIn": 1},
             {"track": "master", "gain": -3}]
    offer = await proposal("demo-1")
    assert offer["status"] == "staged" and not offer["duplicate"]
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
    assert not await state("engine.playing") and await state("mix") == changed
    print("Staged proposals stayed silent. Duplicate, discard, audition, reject, keep and stale revision passed.")

    await action("connect", "header").click()
    await action("disableLink", "dialog").click()
    await expect(action("enableLink", "dialog")).to_be_visible()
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
                patch.object(bridge, "models", return_value=[]), bridge.StudioServer(0) as studio:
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
