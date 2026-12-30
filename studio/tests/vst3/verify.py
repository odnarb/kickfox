"""Offline VST3 verification. Arguments are the effects executable and test bundle."""
import json
import struct
import subprocess
import sys
import tempfile
import wave
from pathlib import Path


def verify(host, plugin):
    with tempfile.TemporaryDirectory(dir=plugin.parents[3]) as tmp:
        folder = Path(tmp)

        def run(**job):
            (folder / 'job.json').write_text(json.dumps(dict(index=0, **job)))
            proc = subprocess.run([host, plugin, folder], timeout=30)
            if proc.returncode:
                error = folder / 'error.txt'
                raise RuntimeError(error.read_text() if error.exists() else proc.returncode)
            return json.loads((folder / 'result.json').read_text(encoding='utf-8-sig'))

        info = run(process=False)
        assert info['effects'] == ['FixtureGain'], info
        gain = next(p for p in info['parameters'] if p['name'] == 'Gain')
        assert gain['value'] == 1, gain

        # Non-periodic markers at both ends and around callback boundaries.
        samples = [(0, 0)] * 1517
        for frame in (0, 36, 37, 511, 512, 1023, 1516):
            samples[frame] = (10000 + frame, -12000 + frame)
        with wave.open(str(folder / 'in.wav'), 'wb') as audio:
            audio.setparams((2, 2, 48000, 0, 'NONE', 'uncompressed'))
            audio.writeframes(b''.join(struct.pack('<hh', *pair) for pair in samples))
        result = run(process=True, values={str(gain['id']): 0.25})
        assert next(p for p in result['parameters'] if p['name'] == 'Gain')['value'] == 0.25
        with wave.open(str(folder / 'out.wav'), 'rb') as audio:
            assert audio.getparams()[:4] == (2, 3, 48000, len(samples)), audio.getparams()
            rendered = audio.readframes(len(samples))
        for i, pair in enumerate(samples):
            for ch, value in enumerate(pair):
                offset = 6 * i + 3 * ch
                actual = int.from_bytes(rendered[offset:offset+3], 'little', signed=True)
                expected = value * 64  # 16-bit to 24-bit at quarter gain
                assert abs(actual - expected) <= 1, (i, ch, actual, expected)
        print('VST3 scan, parameter edit, stereo gain, 37-sample latency and final frame passed.')


if __name__ == '__main__':
    verify(*(Path(p).resolve() for p in sys.argv[1:]))
