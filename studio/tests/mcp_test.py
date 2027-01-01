"""Use the official MCP SDK over a real stdio subprocess and a temporary local bridge.
Run python tests/mcp_test.py. No user pairing file, recording or model is used.
"""
import asyncio
from datetime import timedelta
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from unittest.mock import patch

import httpx
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import bridge

PAGE = "test-tab"
TOOLS = json.loads((ROOT / "src" / "tools.json").read_text(encoding="utf-8"))


def descriptor_check():
    if not shutil.which("node"):
        return
    script = 'global.window={};require("./src/commands.js");process.stdout.write(JSON.stringify(window.KFCommands.tools))'
    current = json.loads(subprocess.check_output(["node", "-e", script], cwd=ROOT))
    assert current == TOOLS, "Regenerate src/tools.json from KFCommands.tools"


def parameters(home):
    return StdioServerParameters(
        command=sys.executable, args=["-B", str(ROOT / "kickfox_mcp.py")],
        env={"HOME": str(home), "USERPROFILE": str(home), "PYTHONDONTWRITEBYTECODE": "1"}
    )


async def exercise(home, studio, client, sdk):
    headers = {"Origin": "http://" + studio.local_host, "X-Kickfox-Token": studio.token}

    async def browser(action, page=PAGE, code=200, **kwargs):
        response = await client.post("/api/mcp/session", json={"action":action, "pageId":page, **kwargs}, headers=headers)
        assert response.status_code == code, (action, response.status_code)
        return response.json()

    async def next_command():
        for _ in range(200):
            status = await browser("poll")
            if status["command"]:
                assert 0 <= time.time()*1000 - status["lastSeen"] < 15000
                assert (await browser("poll"))["command"] is None  # delivered only once
                return status["command"]
            await asyncio.sleep(.015)
        raise AssertionError("No pending command")

    async def call(tool, args, expected=None, error=None):
        task = asyncio.create_task(sdk.call_tool(tool, args))
        cmd = await next_command()
        assert cmd["tool"] == tool and cmd["args"] == args
        body = {"result": expected} if error is None else {"error": error}
        await browser("result", page="other-tab", code=409, id=cmd["id"], **body)
        await browser("result", id=cmd["id"], **body)
        await browser("result", code=409, id=cmd["id"], **body)
        reply = await task
        if error is None:
            assert not reply.isError and reply.structuredContent == expected
        else:
            assert reply.isError and reply.content[0].text == error

    await sdk.initialize()
    listed = (await sdk.list_tools()).tools
    assert [t.name for t in listed] == ["get_session", "measure_mix", "measure_preview", "measure_region", "measure_track", "compare_tracks", "propose_mix"]
    assert [t.annotations.readOnlyHint for t in listed] == [True] * 6 + [False]
    assert [t.inputSchema for t in listed] == [t["inputSchema"] for t in TOOLS]
    assert not (await browser("status"))["enabled"]
    assert not bridge.PAIR_FILE.exists()
    assert (await sdk.call_tool("get_session", {})).isError
    assert not bridge.PAIR_FILE.exists()
    status = await browser("enable")
    assert set(status) == {"enabled","lastSeen","expiresAt","command","grantId","chat"}
    assert status["grantId"] and status["chat"] is None
    assert status["enabled"] and status["lastSeen"] is None and status["command"] is None
    assert 3500 < status["expiresAt"]/1000 - time.time() <= 3600
    assert bridge.PAIR_FILE.parent.parent == home and bridge.PAIR_FILE.exists()
    if os.name != "nt":
        assert not bridge.PAIR_FILE.stat().st_mode & 0o077
        assert not bridge.PAIR_FILE.parent.stat().st_mode & 0o077
    secret = bridge.user_secret(bridge.read_pairing()["secret"], opening=True)
    assert studio.token != secret and secret not in json.dumps(status)
    other = await browser("poll", page="other-tab")
    assert not other["enabled"] and other["chat"] is None and other["grantId"] is None
    assert (await client.get("/api/status", headers={"X-Kickfox-Token":secret})).status_code == 403

    async def send(tool, args, pair=secret, **extra):
        response = await client.post("/api/mcp/call", json={"tool":tool,"args":args},
                                     headers={"X-Kickfox-Pair":pair, **extra})
        return response.status_code

    assert await send("get_session", {}, studio.token) == 403
    assert await send("get_session", {}, Origin=headers["Origin"]) == 403
    assert await send("get_session", {}, Host="wrong.invalid") == 403
    assert await send("play", {}) == 400
    assert await send("get_session", {"audio":True}) == 400
    assert await send("propose_mix", {"revision":"r1","requestId":"bad","edits":[{"track":"t1","gain":50}]}) == 400
    assert await send("measure_preview", {"revision":"r1","requestId":"bad","edits":[{"track":"t1","gain":-2}]}) == 400
    assert await send("measure_preview", {"revision":"r1","edits":[{"track":"t1","gain":50}]}) == 400
    for edit in [{"track":"t1","ceiling":-1},{"track":"master","ratio":2},{"track":"t1","lowQ":True},
                 {"track":"t1","attack":0},{"track":"master","limiterRelease":1001}]:
        assert await send("measure_preview", {"revision":"r1","edits":[edit]}) == 400
    region = {"revision":"r1","start":17,"end":18}
    for change in [{"start":True},{"start":-1},{"end":17},{"end":17.01},{"end":78},{"end":1201},
                   {"track":"t1"},{"edits":[]},{"edits":[{"track":"t1","gain":55}]}]:
        assert await send("measure_region", {**region,**change}) == 400
    for track in ("master", "/tmp/path", 12):
        assert await send("measure_track", {**region, "track":track}) == 400
    assert await send("compare_tracks", {**region, "track":"t1","other":"t1"}) == 400
    assert (await sdk.call_tool("measure_mix", {})).isError
    assert (await sdk.call_tool("measure_preview", {"revision":"r1","edits":[]})).isError
    assert (await browser("status"))["lastSeen"] is None

    await call("get_session", {}, {"revision":"r1","tracks":[{"id":"t1"}]})
    await call("measure_mix", {"revision":"r1"}, {"revision":"r1","sampleRate":48000,"lufs":-17.4})
    edit = {"revision":"r1","requestId":"test1","edits":[
        {"track":"t1","gain":-2,"midHz":1200,"midQ":1.3,"threshold":-16,"ratio":3,"attack":.1,"release":100},
        {"track":"master","limit":True,"ceiling":-2,"limiterRelease":150}]}
    preview = {"revision":"r1", "edits":edit["edits"]}
    await call("measure_region", region, {**region,"rms":-14.5})
    await call("measure_track", {**region,"track":"t1","edits":edit["edits"]}, {**region,"rms":-15})
    await call("compare_tracks", {**region,"track":"t1","other":"t2"}, {**region,"correlation":0})
    await call("measure_preview", preview, {**preview, "lufs":-18.1, "truePeak":-2.8, "spectrum":[{"hz":1000,"db":-23.45}]})
    await call("measure_preview", {**preview,"revision":"r0"}, error="STALE_REVISION")
    await call("propose_mix", edit, {"revision":"r1","requestId":"test1","status":"staged"})
    await call("measure_mix", {"revision":"r0"}, error="STALE_REVISION")
    assert (await browser("status"))["lastSeen"] is not None

    # Disable while waiting. A new page must not resume an existing grant.
    pending = asyncio.create_task(sdk.call_tool("get_session", {}))
    await next_command()
    assert await send("get_session", {}) == 409
    assert not (await browser("disable", page="new-tab"))["enabled"]
    assert (await pending).isError and not bridge.PAIR_FILE.exists()
    assert (await sdk.call_tool("get_session", {})).isError
    await browser("enable")
    assert await send("get_session", {}) == 403
    await call("get_session", {}, {"revision":"r2","tracks":[]})
    with studio.pairing.lock:
        studio.pairing.heartbeat -= bridge.POLL_TTL + 1
    assert not (await browser("poll"))["enabled"] and not bridge.PAIR_FILE.exists()
    await browser("enable")
    with studio.pairing.lock:
        studio.pairing.deadline = time.monotonic() - 1
    studio.pairing.expire()
    assert not (await browser("status"))["enabled"] and not bridge.PAIR_FILE.exists()
    await browser("enable")  # server_close must revoke this pairing


async def run():
    descriptor_check()
    with tempfile.TemporaryDirectory() as directory:
        home = Path(directory)
        scoped = home / ".kickfox" / "session.json"
        with patch.object(bridge, "PAIR_FILE", scoped), bridge.StudioServer(0) as studio:
            threading.Thread(target=studio.serve_forever, daemon=True).start()
            try:
                async with stdio_client(parameters(home)) as (read, write):
                    async with ClientSession(read,write,read_timeout_seconds=timedelta(seconds=15)) as sdk:
                        async with httpx.AsyncClient(base_url="http://" + studio.local_host, trust_env=False) as client:
                            await exercise(home, studio, client, sdk)
            finally:
                studio.shutdown()
        assert not scoped.exists()
    print("MCP stdio discovery, pairing, seven tools, stale rejection, revocation and expiry passed.")


if __name__ == "__main__":
    asyncio.run(run())
