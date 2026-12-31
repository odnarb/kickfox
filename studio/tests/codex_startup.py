"""Optional Windows check for an installed, signed-in Codex CLI.

Run with the bundled interpreter and --kit builds/Kickfox-Studio. Add
--minimal-path to exercise discovery without a developer shell. This starts
an ephemeral isolated thread and sends no model turn or song information.
"""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import threading


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kit", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--minimal-path", action="store_true")
    args = parser.parse_args()
    if sys.platform != "win32":
        parser.error("Run on Windows with Codex installed.")
    sys.path.insert(0, str(args.kit.resolve(strict=True)))
    import codex_chat
    import setup_codex

    if args.minimal_path:
        system = Path(os.environ["SystemRoot"])
        os.environ["PATH"] = os.pathsep.join(map(str, (system / "System32", system)))
        for name in ("NVM_BIN", "NVM_DIR", "NPM_CONFIG_PREFIX"):
            os.environ.pop(name, None)

    try:
        cli = setup_codex.find_codex()
        # Login output may identify the account. Only inspect the exit code.
        result = subprocess.run(
            [cli, "login", "status"], env=setup_codex.codex_environment(cli),
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW, timeout=15)
        if result.returncode:
            raise SystemExit("Codex found but sign-in could not be confirmed.")
        print("Local Codex sign-in confirmed.", flush=True)
        server = codex_chat._Server()
        timeout = threading.Timer(30, server.stop)
        timeout.start()
        try:
            server.initialize()
        finally:
            timeout.cancel()
            server.stop()
        if server.process.poll() is None:
            raise SystemExit("Codex child process did not exit.")
    except codex_chat._ChatError as error:
        raise SystemExit(str(error)) from None
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        raise SystemExit(f"Local Codex startup check failed ({type(error).__name__}).") from None
    print("Isolated Codex startup with seven Studio tools and shutdown passed. No turn sent.")


if __name__ == "__main__":
    main()
