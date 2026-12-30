"""Exercise the packaged web editor in the native host with private test grants."""
from pathlib import Path
import os
import shutil
import sys
import tempfile
import wave
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bridge

if __name__ == "__main__":
    exe = Path(sys.argv[1]).resolve(strict=True)
    folder = Path.cwd()
    with tempfile.TemporaryDirectory() as temp:
        grant = Path(temp) / "session.json"
        with patch.object(bridge, "PAIR_FILE", grant), patch.object(bridge, "models", return_value=[]), \
                bridge.StudioServer(0, page=exe.with_suffix(".html")) as server:
            try:
                os.chdir(temp)
                result = bridge.native_window(server, exe, test=True)
            finally:
                os.chdir(folder)
            assert not grant.exists(), "Native startup enabled a connection without user approval"
            if result:
                report = Path(temp, "native-test.txt")
                if report.is_file():
                    print(report.read_text(encoding="utf-8"))
                sys.exit(result)
            with wave.open(str(Path(temp, "native-test.wav"))) as audio:
                assert audio.getparams()[:4] == (2, 3, 48000, 1680000)
                assert any(audio.readframes(48000))
                audio.setpos(34 * 48000)
                assert any(audio.readframes(48000))
            shutil.copyfile(Path(temp, "native-test.png"), folder / "native-test.png")
    print("Private native launch, full stereo 24-bit WAV download and shutdown passed without a grant.")
