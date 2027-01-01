"""Opt-in Windows test: python studio/tests/disk_project.py path/to/Kickfox-Studio.exe

Uses a disposable offline kit and WebView2 profile. Requires several GiB free.
Terminates only the test EXE at a checkpoint, then launches it again.
"""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time


def exercise(source, folder, measure, playback, interrupt=False, processors=False):
    if measure:
        import psutil  # Optional for measuring the entire WebView2 process tree.
    exe = folder / source.name
    shutil.copy2(source, exe)
    page = source.with_suffix(".html").read_text(encoding="utf-8")
    check = Path(__file__).with_name("draft_recovery.js" if interrupt else "disk_project.js").read_text(encoding="utf-8")
    profile = folder / "WebView2"
    env = dict(os.environ, USERPROFILE=str(folder), HOME=str(folder), TEMP=str(folder),
               TMP=str(folder), LOCALAPPDATA=str(folder), APPDATA=str(folder),
               CODEX_HOME=str(folder / ".codex"), WEBVIEW2_USER_DATA_FOLDER=str(profile),
               WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--disable-gpu")
    marker = folder / "native-test.wav"  # Main.cpp redirects test downloads here.
    failure = folder / "native-test.txt"
    phases = ("partial", "flushed", "recover", "damaged") if interrupt else ("save", "recover")
    for phase in phases:
        terminate = phase in ("save", "partial", "flushed")
        script = check.replace("TEST_PHASE", repr(phase)).replace("TEST_PLAYBACK", str(playback).lower())
        script = script.replace("TEST_PROCESSORS", str(processors).lower())
        exe.with_suffix(".html").write_text(
            page.replace("</body>", "<script>" + script + "</script></body>"), encoding="utf-8")
        start = time.monotonic()
        with subprocess.Popen([exe, "--window-test"], cwd=folder, env=env,
                              creationflags=subprocess.CREATE_NO_WINDOW) as child:
            if measure:
                root_process = psutil.Process(child.pid)
                native_peak = tree_peak = 0
            try:
                while child.poll() is None:
                    if measure:
                        try:
                            native = root_process.memory_info().private
                            native_peak = max(native_peak, native)
                            total = native + sum(p.memory_info().private
                                                 for p in root_process.children(recursive=True))
                            tree_peak = max(tree_peak, total)
                        except psutil.NoSuchProcess:
                            pass  # A renderer may exit between enumeration and sampling.
                    if time.monotonic() - start > (125 if processors else 65):
                        raise TimeoutError(phase)
                    if terminate and marker.exists() and marker.stat().st_size == 5:
                        if marker.read_bytes() != b"saved" or not profile.is_dir():
                            raise RuntimeError("Missing draft checkpoint or isolated profile")
                        child.kill()
                        child.wait(timeout=5)
                        break
                    time.sleep(.1)
                else:
                    if child.returncode or terminate:
                        reason = failure.read_text(encoding="utf-8") if failure.exists() else child.returncode
                        raise RuntimeError(f"{phase} failed: {reason}")
            finally:
                if child.poll() is None:
                    child.kill()
        print(f"Disk project {phase} passed in {time.monotonic()-start:.1f}s", flush=True)
        if measure:
            print(f"Peak sampled private memory: Studio {native_peak/2**20:.1f} MiB, "
                  f"including WebView2 {tree_peak/2**20:.1f} MiB", flush=True)
        if any(folder.glob("Kickfox-render-*.tmp")):
            raise RuntimeError("Temporary audio remained after process exit")
        if terminate:
            time.sleep(1)  # Let WebView2 release the profile after forced termination.
            marker.unlink(missing_ok=True)  # WebView2 may already have removed the download.
        if interrupt:
            folder_audio = profile / "Kickfox-Draft-Offline"
            expected = {"partial": 2, "flushed": 3, "recover": 1, "damaged": 0}[phase]
            assets = list(folder_audio.glob("*.kfd"))
            if len(assets) != expected:
                raise RuntimeError(f"Unexpected draft files after {phase}")
            if phase == "recover":
                # Same name, same length, one bit of damaged PCM or compressed audio.
                with assets[0].open("r+b") as audio:
                    audio.seek(93)
                    bit = audio.read(1)[0] ^ 1
                    audio.seek(93)
                    audio.write(bytes([bit]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exe", type=Path)
    parser.add_argument("--measure", action="store_true", help="Sample private memory with psutil")
    parser.add_argument("--playback", action="store_true", help="Exercise disk transport on the simulated device")
    parser.add_argument("--interrupt", action="store_true", help="Kill Studio during two draft replacements")
    parser.add_argument("--processors", action="store_true", help="Exercise all processors on the five-source project")
    args = parser.parse_args()
    if args.interrupt and args.processors:
        parser.error("--processors applies to the full project test only")
    root = tempfile.TemporaryDirectory(prefix="Kickfox-disk-")
    try:
        exercise(args.exe.resolve(strict=True), Path(root.name), args.measure, args.playback, args.interrupt, args.processors)
    finally:
        for attempt in range(20):
            try:
                root.cleanup()
                break
            except OSError:
                if attempt == 19:
                    raise
                time.sleep(.25)
