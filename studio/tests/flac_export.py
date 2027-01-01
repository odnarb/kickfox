"""Compare two actual desktop downloads, including tags and the last PCM frame."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import wave

def export(source, folder, fmt, frames):
    folder.mkdir()
    exe = folder / source.name
    shutil.copy2(source, exe)
    page = source.with_suffix(".html").read_text(encoding="utf-8")
    test = Path(__file__).with_suffix(".js").read_text(encoding="utf-8")
    test = test.replace("TEST_FORMAT", repr(fmt)).replace("TEST_LENGTH", str(frames))
    exe.with_suffix(".html").write_text(
        page.replace("</body>", "<script>" + test + "</script></body>"), encoding="utf-8")
    env = dict(os.environ, USERPROFILE=str(folder), HOME=str(folder), TEMP=str(folder),
               TMP=str(folder), LOCALAPPDATA=str(folder), APPDATA=str(folder),
               CODEX_HOME=str(folder / ".codex"), WEBVIEW2_USER_DATA_FOLDER=str(folder / "WebView2"),
               WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--disable-gpu")
    result = subprocess.run([exe, "--window-test"], cwd=folder, env=env, timeout=75,
                            creationflags=subprocess.CREATE_NO_WINDOW)
    if result.returncode:
        report = folder / "native-test.txt"
        raise RuntimeError(report.read_text(encoding="utf-8") if report.exists() else result.returncode)
    if any(folder.glob("Kickfox-flac-*.tmp")):
        raise RuntimeError("FLAC scratch file leaked")
    # The test host redirects all downloads here regardless of extension.
    return (folder / "native-test.wav").rename(folder / ("export." + fmt))


def check(source, folder, output, frames):
    flac = export(source, folder / "flac", "flac", frames)
    wav = export(source, folder / "wav", "wav", frames)
    with wave.open(str(wav)) as audio:
        assert audio.getparams()[:4] == (2, 3, 48000, frames)
        pcm = audio.readframes(frames)
    assert pcm[-6:] == bytes.fromhex("0000500000d0")
    data = flac.read_bytes()
    assert data.startswith(b"fLaC") and len(data) > 1024**2
    assert "TITLE=Café (v1)".encode() in data and "ARTIST=東京".encode() in data
    if shutil.which("ffmpeg") and shutil.which("ffprobe"):
        probe = json.loads(subprocess.check_output([
            "ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", flac], timeout=20))
        stream = probe["streams"][0]
        assert (stream["codec_name"], stream["sample_rate"], stream["channels"],
                stream["bits_per_raw_sample"], stream["duration_ts"]) == ("flac", "48000", 2, "24", frames)
        tags = {key.lower(): value for key, value in probe["format"]["tags"].items()}
        assert tags["title"] == "Café (v1)" and tags["artist"] == "東京"
        decoded = subprocess.check_output([
            "ffmpeg", "-v", "error", "-xerror", "-i", flac, "-f", "s24le", "pipe:1"], timeout=20)
        assert decoded == pcm, "FLAC differs from the 24-bit WAV master"
        print(f"FFmpeg matched all {frames} stereo frames. FFprobe verified Unicode credits.")
    else:
        print("External decoder unavailable. Checked native verification and embedded tags only.")
    if output:
        with output.open("xb") as destination:
            destination.write(data)
    print("Offline Studio FLAC cancellation, retry and export passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exe", type=Path)
    parser.add_argument("--long", action="store_true", help="Use the 118-second Android tail regression fixture")
    parser.add_argument("--output", type=Path, help="Keep a copy of the synthetic FLAC for device tests")
    args = parser.parse_args()
    temp = tempfile.TemporaryDirectory(prefix="Kickfox-FLAC-")
    try:
        check(args.exe.resolve(strict=True), Path(temp.name), args.output, 118*48000 if args.long else 12*48000+13)
    finally:
        for attempt in range(20):
            try:
                temp.cleanup()
                break
            except OSError:
                if attempt == 19:
                    raise
                time.sleep(.25)
