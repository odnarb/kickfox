"""Exercise editor controls with a test host. Run build_windows.py for native DSP tests."""
import argparse
import os
from pathlib import Path
import subprocess
import sys

import tempfile
from native.pack_editor import pack, ROOT


SUITES = (
    "analysis", "launcher_test", "setup_codex_test", "bridge_test", "codex_chat_test", "compose", "production_test",
    "workflow", "desktop", "decisions", "design", "host_required", "mcp_test", "mcp_browser", "mastering", "chat_browser",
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
    with tempfile.TemporaryDirectory(prefix="studio-fixture-") as folder:
        page = Path(folder) / "Kickfox-Studio.html"
        pack(page)
        os.environ["KF_TEST_PAGE"] = str(page)
        tests = sorted(Path("tests") / p.name for p in (ROOT / "tests").glob("*.test.cjs"))
        run("node", "--test", *tests)
        for suite in SUITES:
            run(sys.executable, Path("tests") / (suite + ".py"))
    print("\nEditor contracts passed with a simulated WebView2 host. Run build_windows.py for native audio tests.")
