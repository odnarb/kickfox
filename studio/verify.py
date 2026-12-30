"""Rebuild Studio and run all Milestone 1 tests without registering any tools."""
import argparse
import os
from pathlib import Path
import subprocess
import sys

from build import build, ROOT


SUITES = (
    "analysis", "engine", "bridge_test", "workflow", "desktop", "decisions",
    "design", "frames", "mcp_test", "mcp_browser",
)


def run(*args):
    print("\n>", *args, flush=True)
    subprocess.run(args, cwd=ROOT, check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--player", action="store_true", help="Play the Studio WAV in dist/Kickfox.html")
    args = parser.parse_args()
    if args.player:
        player = ROOT.parent / "dist" / "Kickfox.html"
        if not player.is_file():
            parser.error("Run npm run preview:build from the repository root first.")
        os.environ["KICKFOX_PLAYER_PATH"] = str(player)
    os.environ["PYTHONUTF8"] = "1"
    os.environ["PYTHONDONTWRITEBYTECODE"] = "1"
    if os.name == "nt" and not os.getenv("CHROMIUM_PATH"):
        chrome = Path(os.environ["ProgramFiles"]) / "Google/Chrome/Application/chrome.exe"
        if chrome.is_file():
            os.environ["CHROMIUM_PATH"] = str(chrome)
    build()
    tests = sorted(Path("tests") / p.name for p in (ROOT / "tests").glob("*.test.cjs"))
    run("node", "--test", *tests)
    for suite in SUITES:
        run(sys.executable, Path("tests") / (suite + ".py"))
    print("\nStudio acceptance passed. Physical listening and Android review are still pending.")
