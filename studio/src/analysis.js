/* Synchronous local measurements. Use the 48 kHz mono or stereo buffers from
   KFNativeAudio. Sample peak is a sample maximum, not an oversampled true peak. */
(() => {
  'use strict';
  const sampleRate = 48000;
  const hop = 4800;
  const toDb = energy => 10 * Math.log10(Math.max(1e-12, energy));

  function check(buffer) {
    if (buffer.sampleRate !== sampleRate || ![1, 2].includes(buffer.numberOfChannels))
      throw new Error('Analysis requires a 48 kHz mono or stereo buffer.');
  }

  // Coefficients and block timing from ITU-R BS.1770-5, Annex 1, tables 1 and 2.
  // Sum channel energies for LUFS. RMS averages over channels separately.
  function loudness(buffer) {
    check(buffer);
    const {length, numberOfChannels} = buffer;
    const hops = new Float64Array(Math.floor(length / hop));
    let max = 0, energy = 0;
    for (let ch = 0; ch < numberOfChannels; ch++) {
      const samples = buffer.getChannelData(ch);
      let a1 = 0, a2 = 0, b1 = 0, b2 = 0;
      for (let first = 0, h = 0; first < length; first += hop, h++) {
        let weighted = 0, plain = 0;
        const end = Math.min(first + hop, length);
        for (let i = first; i < end; i++) {
          const x = samples[i];
          max = Math.max(max, Math.abs(x));
          plain += x * x;
          // K-weighting shelf followed by high pass, transposed direct form II.
          const y = 1.53512485958697 * x + a1;
          a1 = -2.69169618940638 * x + 1.69065929318241 * y + a2;
          a2 = 1.19839281085285 * x - 0.73248077421585 * y;
          const z = y + b1;
          b1 = -2 * y + 1.99004745483398 * z + b2;
          b2 = y - 0.99007225036621 * z;
          weighted += z * z;
        }
        energy += plain;
        if (h < hops.length) hops[h] += weighted;
        // Prevent subnormal arithmetic in long stretches of silence.
        if (Math.abs(a1) + Math.abs(a2) + Math.abs(b1) + Math.abs(b2) < 1e-30)
          a1 = a2 = b1 = b2 = 0;
      }
    }
    // Four adjacent 100 ms hops make a 400 ms block with 75% overlap.
    // Work in power until after applying both gates to all complete blocks.
    const absolute = 10 ** ((-70 + 0.691) / 10);
    let sum = 0, count = 0;
    for (let i = 3; i < hops.length; i++) {
      const power = (hops[i-3] + hops[i-2] + hops[i-1] + hops[i]) / (4 * hop);
      if (power > absolute) {
        hops[count++] = power; // Only overwrites values no longer needed.
        sum += power;
      }
    }
    const threshold = Math.max(absolute, sum / Math.max(count, 1) / 10);
    let gated = 0, kept = 0;
    for (let i = 0; i < count; i++) {
      if (hops[i] > threshold) {
        gated += hops[i];
        kept++;
      }
    }
    return {
      lufs: kept ? -0.691 + toDb(gated / kept) : null,
      peak: toDb(max * max),
      rms: toDb(energy / Math.max(1, numberOfChannels * length))
    };
  }

  // Each second-order Butterworth split has power-complementary outputs.
  function crossover(hz) {
    const k = Math.tan(Math.PI * hz / sampleRate);
    const scale = 1 / (1 + Math.SQRT2 * k + k * k);
    return {
      lp: k * k * scale, hp: scale,
      a1: 2 * (k * k - 1) * scale, a2: (1 - Math.SQRT2 * k + k * k) * scale
    };
  }
  const low = crossover(200), high = crossover(4000);

  function bands(buffer, fromSeconds = 0, toSeconds = buffer.duration) {
    check(buffer);
    const clamp = n => Math.max(0, Math.min(buffer.length, Math.round(n * sampleRate)));
    const from = clamp(fromSeconds), to = clamp(toSeconds);
    if (!(to > from)) return {bass:-120, mid:-120, treble:-120};
    let bass = 0, mid = 0, treble = 0;
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const samples = buffer.getChannelData(ch);
      let p1 = 0, p2 = 0, q1 = 0, q2 = 0;
      // Drain both filters into zeros, without reading beyond the selected region.
      for (let i = from; i < to + 1440; i++) {
        const x = i < to ? samples[i] : 0;
        if (x === 0 && Math.abs(p1) + Math.abs(p2) + Math.abs(q1) + Math.abs(q2) < 1e-30) {
          p1 = p2 = q1 = q2 = 0;
          continue;
        }
        const p = x - low.a1 * p1 - low.a2 * p2;
        const l = low.lp * (p + 2*p1 + p2);
        const rest = low.hp * (p - 2*p1 + p2);
        p2 = p1; p1 = p;
        const q = rest - high.a1 * q1 - high.a2 * q2;
        const m = high.lp * (q + 2*q1 + q2);
        const h = high.hp * (q - 2*q1 + q2);
        q2 = q1; q1 = q;
        bass += l * l;
        mid += m * m;
        treble += h * h;
      }
    }
    const n = buffer.numberOfChannels * (to - from);
    return {bass:toDb(bass / n), mid:toDb(mid / n), treble:toDb(treble / n)};
  }

  window.KFMeter = Object.freeze({loudness, bands});
})();
