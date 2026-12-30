"""Build, verify and stage the Windows x64 editor. No tool registration."""
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile
import time


ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / ".work" / "native"
DEST = ROOT / "builds" / "Kickfox-Studio"


def find_cmake():
    program = shutil.which("cmake")
    if program:
        return Path(program)
    sdk = Path(os.environ.get("ANDROID_HOME", Path.home() / "AppData/Local/Android/Sdk"))
    for exe in sorted((sdk / "cmake").glob("*/bin/cmake.exe"), reverse=True):
        if exe.with_name("ctest.exe").exists():
            return exe
    raise SystemExit("Install CMake 3.22+ and add it to PATH.")


def main():
    if os.name != "nt":
        sys.exit("Build the Windows editor on Windows with Visual Studio C++ tools.")
    cmake = find_cmake()
    ctest = cmake.with_name("ctest.exe")
    subprocess.run([cmake, "-S", ROOT / "studio/native", "-B", BUILD, "-A", "x64", "-DKICKFOX_BUILD_DESKTOP=ON",
                    "-DPython3_EXECUTABLE=" + sys.executable], check=True)
    subprocess.run([cmake, "--build", BUILD, "--config", "Release", "--parallel", "1"], check=True)
    # A build should not leave behind a new pair of WebView2 profiles each time.
    profiles = tempfile.TemporaryDirectory(prefix="Kickfox-ctest-")
    try:
        subprocess.run([ctest, "--test-dir", BUILD, "-C", "Release", "--output-on-failure"],
                       env={**os.environ, "TEMP": profiles.name, "TMP": profiles.name}, check=True)
    finally:
        # Chromium may briefly hold its profile database after the window exits.
        for attempt in range(20):
            try:
                profiles.cleanup()
                break
            except OSError:
                if attempt == 19:
                    raise
                time.sleep(.25)
    subprocess.run([cmake, "--install", BUILD, "--config", "Release", "--component", "Studio",
                    "--prefix", DEST], check=True)
    print(f"Ready to open {DEST / 'Kickfox-Studio.exe'}")


if __name__ == "__main__":
    main()
