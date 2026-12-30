"""Set up the Windows user's optional Codex connection, leaving song access off."""
import json
from pathlib import Path
import shutil
import subprocess
import sys


ROOT = Path(__file__).resolve().parent
# Share the native host lookup and local environment with the production tools.
sys.path.insert(0, str(ROOT))
import production

NATIVE = production.BIN / "Kickfox-Studio.exe"
ENV = ROOT / ".venv"
PYTHON = ENV / "Scripts" / "python.exe"
SERVER = ROOT / "kickfox_mcp.py"
NAME = "kickfox-studio"
VERSION = "1.29.0"


def registered(cli):
    # A failed lookup must never be treated as permission to overwrite a server.
    rows = json.loads(subprocess.check_output([cli, "mcp", "list", "--json"]))
    if not isinstance(rows, list) or any(not isinstance(r, dict) or not r.get("name") for r in rows):
        raise ValueError("Unexpected response from codex mcp list.")
    matches = [r for r in rows if r["name"] == NAME]
    if not matches:
        return False
    entry = matches[0]
    t = entry.get("transport") or {}
    if (len(matches) != 1 or not entry.get("enabled") or t.get("type") != "stdio"
            or Path(t.get("command") or "") != PYTHON
            or t.get("args") not in ([str(SERVER)], ["-I", "-B", str(SERVER)])):
        raise ValueError("Existing kickfox-studio configuration differs or is disabled. "
                         "Inspect it with 'codex mcp get kickfox-studio'. No replacement made.")
    return True


def installed():
    if not PYTHON.is_file():
        if ENV.exists():
            raise ValueError(f"Check the incomplete environment in {ENV} before retrying.")
        return False
    if not (ENV / "pyvenv.cfg").is_file():
        raise ValueError(f"Missing pyvenv.cfg in {ENV}.")
    check = ("import sys, mcp, httpx; from importlib.metadata import version; "
             f"sys.exit(sys.version_info < (3, 10) or version('mcp') != '{VERSION}')")
    return subprocess.run([str(PYTHON), "-I", "-B", "-c", check],
                          stderr=subprocess.DEVNULL).returncode == 0


def setup():
    if sys.version_info < (3, 10):
        raise ValueError("Use Python 3.10 or newer.")
    if not NATIVE.is_file() or not NATIVE.with_suffix(".html").is_file():
        raise ValueError("Keep Kickfox-Studio.exe and its adjacent Kickfox-Studio.html together. From source, run python studio/build_windows.py.")
    if not SERVER.is_file():
        raise ValueError(f"Missing {SERVER}")
    cli = shutil.which("codex.exe") or shutil.which("codex.cmd")
    if not cli:
        raise ValueError("Install the Windows Codex CLI and check 'codex --version'.")
    if cli.lower().endswith(".cmd") and any(c in cli + str(ROOT) for c in "&|<>^%!"):
        raise ValueError("Use codex.exe or a path without shell metacharacters for the .cmd launcher.")
    add = not registered(cli)
    install = not installed()
    if install or add:
        if install:
            print(f"Install mcp=={VERSION} and dependencies in {ENV}")
        if add:
            print(f"Register {NAME} for your Windows Codex account using {SERVER}")
        print("Song access stays off until you enable it in Studio.")
        if input("Continue? [y/N] ").strip().lower() not in ("y", "yes"):
            raise SystemExit("Cancelled. No changes made.")
        if install:
            if not ENV.exists():
                subprocess.run([sys.executable, "-I", "-m", "venv", str(ENV)], check=True)
            subprocess.run([str(PYTHON), "-I", "-m", "pip", "install", f"mcp=={VERSION}"], check=True)
            if not installed():
                raise ValueError(f"Check Python 3.10+ and the MCP package in {ENV}.")
        if add and not registered(cli):
            subprocess.run([cli, "mcp", "add", NAME, "--", str(PYTHON), "-I", "-B", str(SERVER)], check=True)
        if not registered(cli):
            raise ValueError("Registration could not be verified. Check 'codex mcp get kickfox-studio'.")
    print("Codex registration verified. In Studio choose Connect Codex > Enable for this song.")
    print("Start a fresh local Codex chat. Paste the prompt from Studio and review the proposal there.")


if __name__ == "__main__":
    try:
        if sys.platform != "win32":
            raise ValueError("Run setup on the Windows computer running Studio.")
        setup()
    except (OSError, ValueError, subprocess.CalledProcessError, EOFError) as error:
        raise SystemExit(f"Could not finish setup. {error}") from None
