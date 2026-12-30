"""Optional Kickfox Studio stdio MCP server. Requires Python 3.10+ and mcp 1.29.0."""

import asyncio
import json
from pathlib import Path
import re
import sys
import time

import httpx
from mcp import types
from mcp.server.lowlevel import Server
from mcp.server.stdio import stdio_server

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bridge import CALL_TIMEOUT, HOST, read_pairing, user_secret


# This is the same descriptor list exposed by KFCommands.tools. Discovery is
# available before pairing, but never starts the desktop app or grants access.
TOOLS = json.loads((Path(__file__).resolve().parent / "src" / "tools.json").read_text(encoding="utf-8"))
NAMES = {"get_session", "measure_mix", "measure_preview", "measure_region", "measure_track", "compare_tracks", "propose_mix"}
if len(TOOLS) != len(NAMES) or {tool["name"] for tool in TOOLS} != NAMES:
    raise RuntimeError("Unexpected tool list. Reinstall the Studio kit.")
SERVER = Server("kickfox-studio", version="0.3.0", instructions=(
    "Use get_session first, then measure_mix for that revision. "
    "Use measure_region for passages, measure_track for isolated channels and "
    "compare_tracks for overlap and cancellation. Before proposing "
    "changes, call measure_preview with the same revision and candidate edits. "
    "Compare measurements. Only propose_mix stages edits for review. "
    "Use a unique requestId for each new proposal. A staged proposal requires "
    "human review in Studio. No tool can play, commit, export or access source files."
))


@SERVER.list_tools()
async def list_tools():
    return [
        types.Tool(**tool, annotations=types.ToolAnnotations(
            readOnlyHint=tool["name"] != "propose_mix", destructiveHint=False,
            idempotentHint=True, openWorldHint=False))
        for tool in TOOLS
    ]


def failure(message):
    return types.CallToolResult(isError=True, content=[types.TextContent(type="text", text=message)])


@SERVER.call_tool()
async def call_tool(name, arguments):
    if name not in NAMES:
        return failure("Unknown Studio tool.")
    # Read anew for each call. A long-lived Codex process must not retain grants.
    try:
        grant = read_pairing()
        port = grant["port"]
        if (type(port) is not int or not 1 <= port <= 65535
                or type(grant["expiresAt"]) is not int or grant["expiresAt"] <= time.time() * 1000):
            raise ValueError
        secret = user_secret(grant["secret"], opening=True)
        if not re.fullmatch(r"[A-Za-z0-9_-]{43}", secret):
            raise ValueError
    except (OSError, ValueError, TypeError, KeyError):
        return failure("Studio is disconnected. Open the desktop launcher and enable Codex in Studio.")
    try:
        # Use only the fixed loopback endpoint. Never send the private grant
        # through environment proxies, redirects, query strings or MCP output.
        async with httpx.AsyncClient(trust_env=False, follow_redirects=False,
                                    timeout=CALL_TIMEOUT+5) as client:
            reply = await client.post(f"http://{HOST}:{port}/api/mcp/call",
                                      headers={"X-Kickfox-Pair": secret},
                                      json={"tool": name, "args": arguments})
        if reply.is_redirect or len(reply.content) > 1024 * 1024:
            raise ValueError
        data = reply.json()
        if isinstance(data, dict):
            if isinstance(data.get("error"), str):
                return failure(data["error"][:500])
            if reply.is_success and isinstance(data.get("result"), dict):
                return data["result"]
    except (httpx.HTTPError, ValueError, TypeError):
        pass
    return failure("Studio did not respond. Check the paired desktop window.")


async def main():
    async with stdio_server() as (reader, writer):
        await SERVER.run(reader, writer, SERVER.create_initialization_options())


if __name__ == "__main__":
    asyncio.run(main())
