// Run with node --test studio/tests/meter_reference.test.cjs.
// LUFS and sample dBFS are the libebur128 v1.2.6 columns of lab/loudness/results.json
// at 6ce79f5. Recreate the exact float32 signals from that commit's run.cjs.
// True peaks use known tone amplitudes or FFmpeg, since libebur128 missed the
// 20 kHz overload. No native library, audio device or project files required.
const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
global.window = {};
require('../src/analysis.js');
const meter = window.KFMeter;
const rate = 48000;
const gain = db => 10 ** (db/20);
const sine = (i, hz=1000, phase=0) => Math.sin(i*(2*Math.PI*hz/rate)+phase);
const tone = i => gain(-23)*sine(i);

function audio(...planes) {
  return {sampleRate:rate, length:planes[0].length, numberOfChannels:planes.length,
    getChannelData:ch => planes[ch]};
}

function near(actual, expected, tolerance, field) {
  assert.ok(actual === expected || (Number.isFinite(actual) && Number.isFinite(expected)
    && Math.abs(actual-expected) <= tolerance), field+' '+actual+' vs '+expected);
}

// Optional live cross-check on the same PCM. FFmpeg's resampler needs
// explicit trailing zeros at EOF. Use that padded input only for dBTP.
function ffmpegPeak(planes, t) {
  const channels = planes.length;
  const pcm = new Float32Array((planes[0].length+32)*channels);
  planes.forEach((plane,ch) => plane.forEach((x,i) => { pcm[i*channels+ch] = x; }));
  const result = spawnSync('ffmpeg', ['-nostats','-hide_banner','-f','f32le','-ar',String(rate),
    '-ac',String(channels),'-i','pipe:0','-af','ebur128=peak=true:framelog=verbose','-f','null','-'],
    {input:Buffer.from(pcm.buffer), encoding:'utf8', timeout:15000});
  if (result.error?.code === 'ENOENT') {
    t.diagnostic('FFmpeg unavailable. Checked fixed references only.');
    return null;
  }
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  const match = result.stderr.match(/True peak:\s*Peak:\s*([-\d.]+)\s+dBFS/);
  assert.ok(match, result.stderr);
  return Number(match[1]);
}

function calibration(name, channels, frames, sample, lufs, peak, truePeak=peak) {
  test('meter reference: '+name, async t => {
    const planes = Array.from({length:channels}, (_,ch) =>
      Float32Array.from({length:frames}, (_,i) => sample(i,ch)));
    const buffer = audio(...planes);
    const levels = meter.loudness(buffer);
    const measured = {...levels, ...await meter.masteringAsync(buffer, ()=>true, false)};
    near(measured.lufs, lufs, 1e-6, 'LUFS');
    near(measured.peak, peak, 1e-6, 'dBFS');
    // FFmpeg summaries have one decimal place. Allow for rounding and filter differences.
    near(measured.truePeak, truePeak, .06, 'dBTP');
    if (truePeak > 0) {
      assert.ok(measured.peak < 0 && measured.truePeak > 0);
      const reference = ffmpegPeak(planes, t);
      if (reference !== null) near(measured.truePeak, reference, .06, 'FFmpeg dBTP');
    }

    // Split the scan-boundary pair between calls, then exercise sub-tap chunks
    // and unaligned hops. Disk reads must not introduce artificial signal edges.
    const stream = meter.stream(frames, channels);
    const sizes = [4096, 4801, 257, 95984-4096-4801-257, 1, 15];
    for (let first=0, n=0; first<frames; n++) {
      const end = Math.min(frames, first+sizes[n%sizes.length]);
      stream.add(audio(...planes.map(p => p.subarray(first,end))));
      first = end;
    }
    assert.deepEqual(stream.finish(), measured);
  });
}

calibration('silence', 2, rate, ()=>0, null, -120, null);
calibration('mono', 1, 3*rate, tone, -26.0036066, -23.0000004);
calibration('stereo', 2, 3*rate, tone, -22.9933067, -23.0000004);
calibration('opposite phase', 2, rate, (i,ch)=>ch ? -tone(i) : tone(i), -22.9933384, -23.0000004);
calibration('55 Hz', 2, 2*rate, i=>gain(-18)*sine(i,55), -22.0558539, -18.0000004);
calibration('one frame short', 1, 19199, tone, null, -23.0000004);
calibration('400 ms', 1, 19200, tone, -26.0038952, -23.0000004);
calibration('below gate', 2, rate, i=>gain(-76)*sine(i), null, -76.0000001);
calibration('above gate', 2, rate, i=>gain(-69)*sine(i), -68.9933384, -69.0000002);
calibration('relative gate', 2, 8*rate, i=>gain(i<2*rate || i>=6*rate ? -20 : -45)*sine(i),
  -20.3307857, -19.9999999);
calibration('trailing silence', 2, 5*rate, i=>i<rate ? tone(i) : 0, -23.6990592, -23.0000004);
calibration('scan boundary', 2, 3*rate, (i,ch)=>ch && (i===95983 || i===95984) ? .9 : 0,
  -37.8244851, -.91515, 1.1);
const lastPair = i => i>=rate-2 ? .9 : 0;
calibration('final pair', 1, rate, lastPair, -38.0214207, -.91515, 1.1);

// Taper file edges. The 4x grid lands on a crest in each constant-amplitude section.
for (const [hz,phase,amplitude,lufs,peak] of [
  [12000, Math.PI/4, 1.05, .6604623, -2.5865142],
  [16000, 0, 1.05, .6608539, -.8256014],
  [20000, Math.PI/12, 1.015, .3664474, -.1718038],
]) {
  const sample = (i,ch) => ch*amplitude*sine(i,hz,phase)*Math.min(1,i/2400,(rate-1-i)/2400);
  calibration(hz+' Hz overload', 2, rate, sample, lufs, peak, 20*Math.log10(amplitude));
}
