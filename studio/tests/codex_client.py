"""Run MCP acceptance through an installed Windows Codex app-server.
The ephemeral thread sends no prompt to a model and never touches a real grant.
"""
import asyncio
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
from types import SimpleNamespace
from unittest.mock import patch

from playwright.async_api import async_playwright
from mcp_browser import bridge, exercise
from native.pack_editor import pack
from setup_codex import codex_environment, find_codex


class Codex:
    def __init__(self, process):
        self.process = process
        self.serial = 0

    async def send(self, obj):
        self.process.stdin.write((json.dumps(obj) + "\n").encode())
        await self.process.stdin.drain()

    async def request(self, method, **params):
        self.serial += 1
        await self.send(dict(id=self.serial, method=method, params=params))
        while True:
            line = await asyncio.wait_for(self.process.stdout.readline(), 45)
            if not line:
                raise RuntimeError("Codex stopped before replying")
            reply = json.loads(line)
            if "method" in reply:
                if "id" in reply:
                    raise RuntimeError("Unexpected client request " + reply["method"])
                continue
            if reply["id"] == self.serial:
                if "error" in reply:
                    raise RuntimeError(method + ": " + reply["error"]["message"])
                return reply["result"]

    async def initialize(self):
        await self.request("initialize", clientInfo={"name":"kickfox_test","version":"1"},
                           capabilities={"experimentalApi": True})
        await self.send(dict(method="initialized"))
        result = await self.request("thread/start", ephemeral=True, environments=[],
                                    sandbox="read-only")
        self.thread = result["thread"]["id"]
        for _ in range(15):
            available = await self.list_tools()
            if {t.name for t in available.tools} == {"get_session","measure_mix","measure_preview","measure_region","measure_track","compare_tracks","propose_mix"}:
                print("Windows Codex found the seven Studio tools.")
                return
            await asyncio.sleep(0.5)
        raise RuntimeError("MCP startup failed. Check the Studio SDK and Codex app-server version.")

    async def list_tools(self):
        status = await self.request("mcpServerStatus/list", threadId=self.thread,
                                    serverName="kickfox-studio")
        tools = next((s.get("tools", {}) for s in status["data"] if s["name"] == "kickfox-studio"), {})
        return SimpleNamespace(tools=[SimpleNamespace(name=name) for name in tools])

    async def call_tool(self, tool, args):
        result = await self.request("mcpServer/tool/call", threadId=self.thread,
                                    server="kickfox-studio", tool=tool, arguments=args)
        data = result.get("structuredContent")
        if data is None and not result.get("isError"):
            data = json.loads(result["content"][0]["text"])
        return SimpleNamespace(isError=result.get("isError"), structuredContent=data,
                               content=[SimpleNamespace(**c) for c in result["content"]])


async def run():
    if sys.platform != "win32":
        raise SystemExit("This optional check needs the Windows Codex CLI.")
    cli = find_codex()
    with tempfile.TemporaryDirectory() as path:
        home = Path(path)
        editor = home / "Kickfox-Studio.html"
        pack(editor)
        adapter = Path(bridge.__file__).with_name("kickfox_mcp.py")
        config = ("[mcp_servers.kickfox-studio]\ncommand = " + json.dumps(sys.executable) +
                  "\nargs = " + json.dumps(["-I", "-B", str(adapter)]) +
                  "\n[mcp_servers.kickfox-studio.env]\nUSERPROFILE = " + json.dumps(path) +
                  "\nHOME = " + json.dumps(path) + "\n")
        (home / "config.toml").write_text(config, encoding="utf8")
        with patch.object(bridge, "PAIR_FILE", home / ".kickfox" / "session.json"), \
                patch.object(bridge, "models", return_value=[]), bridge.StudioServer(0, page=editor) as studio:
            process = await asyncio.create_subprocess_exec(
                cli, "app-server", "--listen", "stdio://", cwd=path,
                env={**codex_environment(cli), "CODEX_HOME":path}, limit=4*1024*1024,
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL)
            threading.Thread(target=studio.serve_forever, daemon=True).start()
            try:
                async with async_playwright() as runner:
                    browser = await runner.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
                    try:
                        page = await browser.new_page(viewport={"width":1440,"height":900})
                        await exercise(page, studio, Codex(process))
                    finally:
                        await browser.close()
            finally:
                studio.shutdown()
                process.stdin.close()
                try:
                    await asyncio.wait_for(process.wait(), 6)
                except asyncio.TimeoutError:
                    process.kill()
                    await process.wait()


if __name__ == "__main__":
    asyncio.run(run())
