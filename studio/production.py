"""Local-only processing jobs. The editor can pick installed effects by ID,
never specify a program, a path, or a command line. MCP has no access.
"""
import hashlib
import json
import math
import os
from pathlib import Path
import struct
import subprocess
import tempfile

from stems import CHECKPOINT, ENV as STEM_ENV, PARTS

ROOT = Path(__file__).resolve().parent
BIN = ROOT if (ROOT / "Kickfox-Studio.exe").is_file() else ROOT.parent / "builds" / "Kickfox-Studio"
EFFECT_HOST = BIN / "Kickfox-Effects.exe"
PYTHON = STEM_ENV / "Scripts" / "python.exe"
BANK = Path(os.environ.get("CommonProgramFiles", "C:/Program Files/Common Files")) / "VST3"


def installed():
    if not EFFECT_HOST.exists() or not BANK.is_dir():
        return {}
    plugins = {}
    root = BANK.resolve()
    for candidate in BANK.rglob("*.vst3"):
        path = candidate.resolve()
        if root not in path.parents or any(p.suffix.lower() == ".vst3" for p in path.parents):
            continue
        key = hashlib.sha256(str(path).encode()).hexdigest()[:24]
        plugins[key] = path
    return plugins


def availability():
    return {"stems": PYTHON.is_file() and CHECKPOINT.is_file(),
            "effects": [{"key":key, "name":path.stem} for key,path in installed().items()]}


def run(kind, options, body, client, watch):
    if kind not in ("effect", "inspect", "stems"):
        raise ValueError()
    if kind != "inspect":
        size = len(body) - 44
        if size < 28800 or size % 6 or size > 900 * 288000 or body[:44] != struct.pack(
                "<4sI4s4sIHHIIHH4sI", b"RIFF",size+36,b"WAVE",b"fmt ",16,1,2,48000,288000,6,24,b"data",size):
            raise ValueError("Expected stereo WAV.")
    with tempfile.TemporaryDirectory(prefix="Studio-") as temp:
        folder = Path(temp)
        if kind == "stems":
            names = options.get("parts","").split(",")
            if not names or len(names)>4 or len(set(names)) != len(names) or any(n not in PARTS for n in names):
                raise ValueError()
            if not PYTHON.is_file() or not CHECKPOINT.is_file():
                raise RuntimeError("Install the offline stem model first.")
            if (size//6 * 4 + 44) * len(names) > 320 * 1024**2:
                raise RuntimeError("Choose fewer stems or a shorter clip.")
            (folder / "parts.txt").write_text(",".join(names))
            args = [PYTHON,"-I",ROOT/"stems.py",folder]
        else:
            path = installed().get(options.get("key"))
            if not path:
                raise RuntimeError("Select an installed VST3 effect.")
            index = options.get("index",0)
            values = options.get("values",{})
            if (type(index) is not int or not 0 <= index < 512 or not isinstance(values,dict) or len(values)>256
                    or any(not k.isdecimal() or len(k)>6 or type(v) not in (int,float) or
                           not 0 <= v <= 1 or not math.isfinite(v) for k,v in values.items())):
                raise ValueError()
            (folder / "job.json").write_text(json.dumps(dict(values=values,index=index,process=kind=="effect")))
            args = [EFFECT_HOST,path,folder]
        if kind != "inspect":
            (folder / "in.wav").write_bytes(body)
        with subprocess.Popen(args, cwd=folder, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0)) as proc:
            with watch(client,proc.kill):
                try:
                    proc.wait(timeout=1800 if kind=="stems" else 180)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    raise RuntimeError("Processing timed out. Try a shorter selection.")
            if proc.returncode:
                if (folder/"error.txt").is_file():
                    raise RuntimeError((folder/"error.txt").read_text(encoding="utf-8")[:300])
                raise RuntimeError("Processing stopped. Check the installed model or effect and try again.")
        if kind == "inspect":
            return json.loads((folder / "result.json").read_text(encoding="utf-8"))
        return (folder / "out.wav").read_bytes()
