"""Local HDemucs worker. Run --prepare once to download the model.
Normal jobs only read the installed checkpoint and a private Studio WAV.
"""
from pathlib import Path
import os
import sys
import wave

def stem_environment():
    # A development build can reuse the optional model already installed in
    # the same checkout. A standalone kit only looks beside its own EXE.
    root = Path(__file__).resolve().parent
    local = root / ".venv"
    if root.name == "Kickfox-Studio" and root.parent.name == "builds" and not (local / "models").is_dir():
        repo = root.parent.parent
        source = repo / "studio"
        if ((repo / ".git").exists() and (source / "build_windows.py").is_file()
                and (source / ".venv/models").is_dir()):
            return source / ".venv"
    return local


ENV = stem_environment()
HOME = ENV / "models"
CHECKPOINT = HOME / "hub" / "torchaudio" / "models" / "hdemucs_high_trained.pt"
PARTS = ("drums", "bass", "other", "vocals")


def separate(folder, model, torch, torchaudio):
    import numpy as np
    with wave.open(str(folder / "in.wav")) as source:
        frames = source.getnframes()
        if source.getparams()[:3] != (2, 3, 48000) or frames < 4800 or frames > 48000 * 900:
            raise ValueError("Expected 0.1 to 900 seconds of Studio PCM")
        raw = np.frombuffer(source.readframes(frames), dtype=np.uint8).reshape(-1, 3)
    pcm = (raw[:, 0].astype(np.int32) | raw[:, 1].astype(np.int32) << 8 |
           raw[:, 2].astype(np.int8).astype(np.int32) << 16)
    stereo = torch.from_numpy(pcm.reshape(-1, 2).T.copy()).float() / 8388608
    del raw, pcm
    # At 44.1 kHz HDemucs runs on overlapping chunks with a linear crossfade.
    # Write the middle of each window as PCM to keep memory independent of song length.
    rate = 44100
    step, overlap = 7*rate, rate
    audio = torchaudio.functional.resample(stereo, 48000, rate)
    average = audio.mean(0)
    scale = max(average.std().item(), 1e-5)
    mean = average.mean()
    audio = (audio - mean) / scale
    wanted = (folder / "parts.txt").read_text().split(",")
    assert all(n in PARTS for n in wanted)
    with wave.open(str(folder / "out.wav"),"wb") as out:
        out.setparams((2*len(wanted),2,48000,0,"NONE","PCM"))
        fade = torch.linspace(0,1,overlap)
        previous = None
        for i in range(0, audio.shape[1], step):
            segment = audio[:,i:i+step+overlap]
            chunk = torch.nn.functional.pad(segment, (0, step+overlap-segment.shape[1]))
            prediction = model(chunk[None])[0] * scale + mean/len(model.sources)
            if previous is not None:
                prediction[:,:,:overlap] = previous*(1-fade) + prediction[:,:,:overlap]*fade
            previous = prediction[:,:,step:].clone()
            part = prediction[:,:,:step]
            # Keep the four-stem sum consistent with the decoded source.
            part[model.sources.index("other")] += chunk[:,:step]*scale + mean - part.sum(0)
            signals = torch.cat([part[model.sources.index(k)] for k in wanted], dim=0)
            count = min(frames - (i//step)*7*48000,7*48000)
            data = torchaudio.functional.resample(signals,rate,48000)[:,:count]
            out.writeframes((data.T.clamp(-1,1)*32767).round().numpy().astype("<i2").tobytes())


def main():
    import torch
    import torchaudio
    torch.set_num_threads(min(6, os.cpu_count() or 1))
    torch.hub.set_dir(str(HOME/"hub"))
    if sys.argv[1] != "--prepare" and not CHECKPOINT.is_file():
        raise SystemExit("Run stems.py --prepare first.")
    model = torchaudio.pipelines.HDEMUCS_HIGH_MUSDB_PLUS.get_model().eval()
    if sys.argv[1] == "--prepare":
        print("Ready for offline separation:", ", ".join(model.sources))
        return
    with torch.inference_mode():
        separate(Path(sys.argv[1]),model,torch,torchaudio)


if __name__ == "__main__":
    main()
