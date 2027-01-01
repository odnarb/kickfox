"""Verify an interrupted native recording across isolated Studio launches."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import uuid


def exercise(source, seed, folder):
    exe = folder / source.name
    shutil.copy2(source, exe)
    page = source.with_suffix(".html").read_text(encoding="utf-8")
    check = Path(__file__).with_suffix(".js").read_text(encoding="utf-8")
    profile = folder / "WebView2"
    recovery = folder / "Kickfox-test-recovery"
    env = dict(os.environ, USERPROFILE=str(folder), HOME=str(folder), TEMP=str(folder),
               TMP=str(folder), LOCALAPPDATA=str(folder), APPDATA=str(folder),
               CODEX_HOME=str(folder / ".codex"), WEBVIEW2_USER_DATA_FOLDER=str(profile),
               WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--disable-gpu")
    draft = str(uuid.uuid4())
    failure = folder / "native-test.txt"
    for phase in ("save", "checkpoint_failure", "restore", "persisted", "duplicate", "discard"):
        if phase == "restore":
            shutil.copytree(recovery, folder / "before-cleanup")
        if phase == "duplicate":
            # Recreate a crash between draft commit and file deletion.
            shutil.copytree(folder / "before-cleanup", recovery, dirs_exist_ok=True)
        if phase in ("checkpoint_failure", "discard"):
            # Terminate the synthetic capture process while its writer is open.
            owner = draft if phase == "checkpoint_failure" else str(uuid.uuid4())
            subprocess.run([seed, "--seed", recovery, owner], cwd=folder, env=env, timeout=15,
                           creationflags=subprocess.CREATE_NO_WINDOW, check=True)
        script = check.replace("TEST_PHASE", repr(phase)).replace("TEST_DRAFT", repr(draft))
        exe.with_suffix(".html").write_text(
            page.replace("</body>", "<script>" + script + "</script></body>"), encoding="utf-8")
        result = subprocess.run([exe, "--window-test"], cwd=folder, env=env, timeout=30,
                                creationflags=subprocess.CREATE_NO_WINDOW)
        if result.returncode:
            reason = failure.read_text(encoding="utf-8") if failure.exists() else result.returncode
            raise RuntimeError(f"{phase} failed: {reason}")
        if not profile.is_dir():
            raise RuntimeError("Missing isolated WebView2 profile")
        files = sorted(f.suffix for f in recovery.glob("*"))
        expected = [".f32", ".f32", ".kft"] if phase == "checkpoint_failure" else []
        if files != expected:
            raise RuntimeError(f"{phase} left unexpected recording files: {files}")
        print(f"Recording {phase.replace('_', ' ')} test passed", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exe", type=Path)
    parser.add_argument("seed", type=Path)
    args = parser.parse_args()
    root = tempfile.TemporaryDirectory(prefix="Kickfox-recovery-")
    try:
        exercise(args.exe.resolve(strict=True), args.seed.resolve(strict=True), Path(root.name))
    finally:
        # Chromium can keep files open for a moment after its host exits.
        for attempt in range(20):
            try:
                root.cleanup()
                break
            except OSError:
                if attempt == 19:
                    raise
                time.sleep(.25)
