"""Set up the Windows user's optional Codex connection, leaving song access off."""
import json
import os
from pathlib import Path
import re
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


def fallback_bins():
    # Explorer doesn't run the Git Bash startup script that activates nvm.
    for variable, suffix in (("NVM_BIN", ""), ("NPM_CONFIG_PREFIX", ""),
                             ("APPDATA", "npm"), ("LOCALAPPDATA", "Programs/OpenAI/Codex/bin")):
        value = os.environ.get(variable)
        if value and Path(value).is_absolute():
            yield Path(value) / suffix

    home = Path.home() / ".nvm"
    configured = Path(os.environ.get("NVM_DIR", ""))
    roots = [configured, home] if configured.is_absolute() and configured != home else [home]
    for root in roots:
        versions = {}
        for folder in (root / "versions" / "node").glob("v*"):
            match = re.fullmatch(r"v(\d+)\.(\d+)\.(\d+)", folder.name)
            if match:
                versions[tuple(map(int, match.groups()))] = folder / "bin"
        for version in sorted(versions, reverse=True):
            yield versions[version]


def find_codex():
    cli = shutil.which("codex.exe") or shutil.which("codex.cmd")
    if not cli:
        cli = next((str(folder / name) for folder in fallback_bins()
                    for name in ("codex.exe", "codex.cmd") if (folder / name).is_file()), None)
    if not cli:
        raise ValueError("Cannot find codex.exe or codex.cmd on PATH or in the Windows npm or NVM "
                         "folders. Run 'where.exe codex' in Git Bash and start Connect-Codex.cmd "
                         "from the shell where 'codex --version' works.")
    if cli.lower().endswith(".cmd") and any(c in cli + str(ROOT) for c in "&|<>^%!"):
        raise ValueError("Use codex.exe or a path without shell metacharacters for the .cmd launcher.")
    return cli


def codex_environment(cli):
    # npm shims can invoke node by name. Only Codex needs this PATH change.
    env = os.environ.copy()
    folder = Path(cli).parent
    if folder.is_absolute() and cli.lower().endswith(".cmd"):
        env["PATH"] = str(folder) + os.pathsep + env.get("PATH", "")
    return env


def registered(cli):
    # A failed lookup must never be treated as permission to overwrite a server.
    rows = json.loads(subprocess.check_output([cli, "mcp", "list", "--json"], env=codex_environment(cli)))
    if not isinstance(rows, list) or any(not isinstance(r, dict) or not r.get("name") for r in rows):
        raise ValueError("Unexpected response from codex mcp list.")
    matches = [r for r in rows if r["name"] == NAME]
    if not matches:
        return False
    entry = matches[0]
    transport = entry.get("transport")
    if len(matches) != 1:
        reason = "Multiple kickfox-studio registrations found."
    elif entry.get("enabled") is not True:
        reason = "The existing kickfox-studio registration is disabled or missing its enabled flag."
    elif not isinstance(transport, dict) or transport.get("type") != "stdio":
        reason = "The existing kickfox-studio registration does not use stdio."
    else:
        command, args = transport.get("command"), transport.get("args")
        if not isinstance(command, str) or Path(command) != PYTHON:
            reason = f"The existing registration uses a different Python. Expected {PYTHON}."
        # Earlier launchers used either a bare script or -B alone. Keep the
        # permitted flags narrow and check the script as a Windows path.
        elif (not isinstance(args, list) or not args or not isinstance(args[-1], str)
              or args[:-1] not in ([], ["-B"], ["-I", "-B"])):
            reason = "Unexpected Python arguments for kickfox-studio."
        elif Path(args[-1]) != SERVER:
            reason = f"The existing registration points to another script. Expected {SERVER}."
        else:
            return True
    raise ValueError(reason + " Inspect 'codex mcp get kickfox-studio'. No replacement made.")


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
    cli = find_codex()
    print(f"Using Codex CLI at {cli}", flush=True)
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
            subprocess.run([cli, "mcp", "add", NAME, "--", str(PYTHON), "-I", "-B", str(SERVER)],
                           env=codex_environment(cli), check=True)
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
