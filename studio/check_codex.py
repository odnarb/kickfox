"""Read-only diagnostic for the currently enabled song. No model or CLI required."""
import asyncio
from datetime import timedelta
from pathlib import Path
import sys

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def inspect_mix(client):
    tools = {tool.name for tool in (await client.list_tools()).tools}
    if tools != {"get_session", "measure_mix", "measure_preview", "measure_region", "measure_track", "compare_tracks", "propose_mix"}:
        raise RuntimeError("Unexpected Studio tool list. Check the installed server.")

    async def read(method, args):
        result = await client.call_tool(method, args)
        if result.isError:
            raise RuntimeError(result.content[0].text)
        return result.structuredContent

    session = await read("get_session", {})
    measured = await read("measure_mix", {"revision": session["revision"]})
    if session["revision"] != measured["revision"]:
        raise RuntimeError("The song changed. Run the check again.")
    return len(session["tracks"]), measured


async def main():
    server = Path(__file__).resolve().with_name("kickfox_mcp.py")
    params = StdioServerParameters(command=sys.executable, args=["-I", "-B", str(server)])
    async with stdio_client(params) as (reader, writer):
        async with ClientSession(reader, writer, read_timeout_seconds=timedelta(seconds=55)) as client:
            await client.initialize()
            try:
                count, data = await inspect_mix(client)
            except RuntimeError as error:
                print(str(error), file=sys.stderr)
                return 1

    def level(name):
        return "n/a" if data[name] is None else f"{data[name]:.2f}"

    print(f"Studio MCP OK | {count} tracks | {data['duration']:.2f} s | "
          f"{level('lufs')} LUFS | sample peak {level('peak')} dBFS | true peak estimate {level('truePeak')} dBTP")
    print("The local server measured the working mix. No proposal was sent.")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
