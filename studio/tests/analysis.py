"""Run with Python + Playwright, Chromium and ffmpeg. Uses local media only."""
import os
from pathlib import Path
import re
import subprocess

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FOXFIRE = ROOT.parent / "assets" / "foxfire.mp3"


def reference(source):
    log = subprocess.run(
        ["ffmpeg", "-nostats", "-hide_banner", *source,
         "-af", "ebur128=peak=sample,astats", "-f", "null", "-"],
        check=True, capture_output=True, text=True,
    ).stderr
    lufs = re.findall(r"\bI:\s*(-?[\d.]+) LUFS", log)[-1]
    peak = re.findall(r"Peak level dB: (\S+)", log)[-1]
    rms = re.findall(r"RMS level dB: (\S+)", log)[-1]
    return {"lufs": float(lufs), "peak": float(peak), "rms": float(rms)}


with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    page = browser.new_page()
    page.set_content('<input type="file">')
    page.set_input_files("input", FOXFIRE)
    page.add_script_tag(path=str(ROOT / "src" / "analysis.js"))
    results = page.evaluate("""async () => {
        const {bands, loudness} = window.KFMeter;
        const ctx = new OfflineAudioContext(2,1,48000);
        const audio = await ctx.decodeAudioData(await document.querySelector('input').files[0].arrayBuffer());
        const silent = ctx.createBuffer(2,48000,48000);
        const short = ctx.createBuffer(1,19199,48000);
        short.getChannelData(0).fill(.1);
        const start = performance.now();
        const full = loudness(audio);
        const spectrum = bands(audio);
        const elapsed = performance.now() - start;
        // Three isolated calibration tones occupying adjacent selection ranges.
        const sweep = ctx.createBuffer(1,3*48000,48000);
        const samples = sweep.getChannelData(0);
        for (let n = 0; n < samples.length; n++) {
            const hz = [50,1000,12000][Math.floor(n/48000)];
            samples[n] = .5 * Math.sin(2*Math.PI*hz*n/48000);
        }
        const tones = [0,1,2].map(k => bands(sweep, k, k+1));
        // One second of calibration signal, then quiet signal 30 dB down.
        // The latter clears the absolute gate but fails the relative gate.
        const gated = ctx.createBuffer(1,4*48000,48000);
        const data = gated.getChannelData(0);
        for (let n = 0; n < data.length; n++)
            data[n] = .1 * Math.sin(2*Math.PI*1000*n/48000) * (n < 48000 ? 1 : 10**(-30/20));
        return {full,spectrum,elapsed,tones,short:loudness(short),gated:loudness(gated),
                silence:loudness(silent),empty:bands(audio,3,3)};
    }""")
    browser.close()

expected = reference(["-i", str(FOXFIRE)])
print("Foxfire", results["full"], "FFmpeg", expected)
print("Spectrum", results["spectrum"], "Both passes (ms)", round(results["elapsed"]))
for key in expected:
    assert abs(expected[key] - results["full"][key]) < .10, key
total = sum(10**(x/10) for x in results["spectrum"].values())
assert abs(total - 10**(results["full"]["rms"]/10)) < 1e-8
silence = reference(["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1"])
print("Silence", results["silence"], "FFmpeg", silence)
# FFmpeg displays its lower limit when no complete block passes the gate.
assert silence["lufs"] <= -70 and silence["rms"] == silence["peak"] == float("-inf")
assert results["silence"] == {"lufs": None, "rms": -120, "peak": -120}
assert results["short"]["lufs"] is None
gated = reference(["-f", "lavfi", "-i", "aevalsrc=0.1*sin(2*PI*1000*t)*if(lt(n\\,48000)\\,1\\,0.0316227766):s=48000:d=4"])
print("Relative gate",results["gated"],"FFmpeg",gated)
assert abs(gated["lufs"] - results["gated"]["lufs"]) < 0.1
assert results["gated"]["lufs"] > results["gated"]["rms"] + 4
assert set(results["empty"].values()) == {-120}
for strongest, response in zip(["bass", "mid", "treble"], results["tones"]):
    assert max(response, key=response.get) == strongest
    assert abs(response[strongest] - (-9.0309)) < .1
print("Analysis checks passed")
