/* Synchronous local measurements. Use the 48 kHz mono or stereo buffers from
   KFNativeAudio. Keep loudness().peak (sample maximum) separate from dBTP. */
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
    const levels = levelMeter(buffer.length, buffer.numberOfChannels);
    for (let ch = 0; ch < buffer.numberOfChannels; ch++)
      levels.add(buffer.getChannelData(ch), ch, 0);
    return levels.finish();
  }

  function levelMeter(length, numberOfChannels) {
    const hops = new Float64Array(Math.floor(length / hop));
    // Preserve channel-major RMS summation, including the final partial hop.
    const stride = Math.ceil(length / hop);
    const squares = new Float64Array(stride * numberOfChannels);
    const states = Array.from({length:numberOfChannels}, () =>
      ({a1:0, a2:0, b1:0, b2:0, weighted:0}));
    let maximum = 0;
    function add(samples, ch, offset) {
      // Keep hot loop indices signed 32-bit in V8. Only the current chunk
      // has this limit, the accumulated frame offset can be larger.
      if (samples.length > 0x7fffffff) throw Error('Meter chunk is too large.');
      let {a1,a2,b1,b2,weighted} = states[ch];
      let max = maximum;
      for (let i = 0, h = Math.floor(offset / hop); i < samples.length; h++) {
        const boundary = (h+1)*hop - offset;
        const end = Math.min(boundary, samples.length) | 0;
        const index = ch*stride + h;
        let plain = squares[index];
        for (; i < end; i++) {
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
        squares[index] = plain;
        if (end < boundary) break;
        hops[h] += weighted;
        weighted = 0;
        // Prevent subnormal arithmetic in long stretches of silence.
        if (Math.abs(a1) + Math.abs(a2) + Math.abs(b1) + Math.abs(b2) < 1e-30)
          a1 = a2 = b1 = b2 = 0;
      }
      if (!Number.isFinite(max)) throw Error('Cannot measure invalid audio samples.');
      maximum = max;
      states[ch] = {a1,a2,b1,b2,weighted};
    }
    function finish() {
      let energy = 0;
      for (const value of squares) energy += value;
      return gatedLevels(hops, maximum, energy, numberOfChannels * length);
    }
    return {add, finish};
  }

  function gatedLevels(hops, max, energy, samples) {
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
      rms: toDb(energy / Math.max(1, samples))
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

  // Use the same 200 Hz split for band measurements and phase comparisons.
  // Each call creates an independent, zero-initialized channel filter.
  function bassFilter() {
    let p1 = 0, p2 = 0;
    return {
      rest: 0,
      next(x) {
        if (x === 0 && Math.abs(p1) + Math.abs(p2) < 1e-30) {
          p1 = p2 = this.rest = 0;
          return 0;
        }
        const p = x - low.a1 * p1 - low.a2 * p2;
        const l = low.lp * (p + 2*p1 + p2);
        this.rest = low.hp * (p - 2*p1 + p2);
        p2 = p1; p1 = p;
        return l;
      }
    };
  }

  // Packed PCM supports direct sample access. Resolve the format once per
  // channel so sparse waveform reads never have to expand an entire song.
  function channelReader(buffer, ch) {
    if (buffer.channelReader) return buffer.channelReader(ch);
    const samples = buffer.getChannelData(ch);
    return i => samples[i];
  }

  function bands(buffer, fromSeconds = 0, toSeconds = buffer.duration) {
    const {bass,mid,treble} = sourceLevels(buffer,fromSeconds,toSeconds);
    return {bass,mid,treble};
  }

  // Decode each packed sample once. Reuse a small plane for both channels,
  // preserving the filter history and accumulation order across blocks.
  function sourceLevels(buffer, fromSeconds = 0, toSeconds = buffer.duration) {
    check(buffer);
    const clamp = n => Math.max(0, Math.min(buffer.length, Math.round(n * sampleRate)));
    const from = clamp(fromSeconds), to = clamp(toSeconds);
    if (!(to > from)) return {bass:-120, mid:-120, treble:-120, rms:0, peak:0};
    let bass = 0, mid = 0, treble = 0, energy = 0, peak = 0;
    const plane = new Float32Array(16384);
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const direct = buffer.channelReader ? null : buffer.getChannelData(ch);
      // Keep both crossover states local in this hot loop. The low split
      // follows bassFilter() exactly, including the silence threshold.
      let p1 = 0, p2 = 0, q1 = 0, q2 = 0;
      // Drain both filters into zeros, without reading beyond the selected region.
      for (let pos = from; pos < to + 1440; pos += plane.length) {
        const count = Math.min(plane.length, to + 1440 - pos);
        const real = Math.max(0, Math.min(count, to - pos));
        if (real) {
          if (direct) plane.set(direct.subarray(pos,pos+real));
          else buffer.copyFromChannel(plane.subarray(0,real),ch,pos);
        }
        if (real < count) plane.fill(0,real,count);
        for (let i = 0; i < count; i++) {
          const x = plane[i];
          energy += x*x;
          peak = Math.max(peak,Math.abs(x));
          let l, rest;
          if (x === 0 && Math.abs(p1) + Math.abs(p2) < 1e-30) {
            p1 = p2 = l = rest = 0;
          } else {
            const p = x - low.a1 * p1 - low.a2 * p2;
            l = low.lp * (p + 2*p1 + p2);
            rest = low.hp * (p - 2*p1 + p2);
            p2 = p1; p1 = p;
          }
          bass += l * l;
          if (rest === 0 && Math.abs(q1) + Math.abs(q2) < 1e-30) {
            q1 = q2 = 0;
            continue;
          }
          const q = rest - high.a1 * q1 - high.a2 * q2;
          const m = high.lp * (q + 2*q1 + q2);
          const h = high.hp * (q - 2*q1 + q2);
          q2 = q1; q1 = q;
          mid += m * m;
          treble += h * h;
        }
      }
    }
    const n = buffer.numberOfChannels * (to - from);
    return {bass:toDb(bass / n), mid:toDb(mid / n), treble:toDb(treble / n),
      rms:Math.sqrt(energy/n), peak};
  }

  // Estimate peaks at 4× the sample rate, including the original samples.
  // A 32-tap Blackman-windowed sinc interpolates each fractional phase. The
  // 3/4 phase reverses the 1/4 phase. Normalize each phase to unity DC gain.
  function phase(fraction) {
    const taps = Float64Array.from({length:32}, (_, i) => {
      const x = i - 15 - fraction;
      const a = Math.PI*x/16;
      const window = .42 + .5*Math.cos(a) + .08*Math.cos(2*a);
      return window * Math.sin(Math.PI*x) / (Math.PI*x);
    });
    const sum = taps.reduce((s,x) => s+x, 0);
    return taps.map(x => x/sum);
  }
  const quarter = phase(.25), half = phase(.5);
  const norm = coefficients => coefficients.reduce((s,x) => s+Math.abs(x), 0);
  const maxGain = Math.max(norm(quarter), norm(half));

  function peakBlock(data, length, peak) {
    // Include all 32 taps in the local bound. Skip interpolation only where
    // even the triangle inequality cannot exceed a known peak.
    for (let first = 0; first < length; first += 64) {
      const end = Math.min(first+64, length);
      let local = 0;
      for (let i = first; i < end+31; i++) local = Math.max(local, Math.abs(data[i]));
      if (local*maxGain <= peak) continue;
      for (let i = first; i < end; i++) {
        let a = 0, b = 0, c = 0;
        for (let j = 0; j < 16; j++) {
          const x = data[i+j], y = data[i+31-j];
          a += x*quarter[j] + y*quarter[31-j];
          b += (x+y)*half[j];
          c += y*quarter[j] + x*quarter[31-j];
        }
        // Context taps outside a selection inform interpolation, but only
        // sample centers in the requested interval count as direct peaks.
        peak = Math.max(peak, Math.abs(data[i+15]), Math.abs(a), Math.abs(b), Math.abs(c));
      }
    }
    if (!Number.isFinite(peak)) throw Error('Cannot measure invalid audio samples.');
    return peak;
  }

  const peakDb = peak => peak ? 20*Math.log10(peak) : null;

  // Sequential disk renders. Keep only filter state, hop energies and the
  // previous 31 taps per channel. Chunk boundaries are never signal edges.
  function stream(totalFrames, channels = 2) {
    if (!Number.isSafeInteger(totalFrames) || totalFrames < 0 || ![1,2].includes(channels))
      throw Error('Invalid meter frame or channel count.');
    const levels = levelMeter(totalFrames, channels);
    const block = 4096;
    const scratch = Array.from({length:channels}, () => new Float32Array(block+31));
    let offset = 0, peak = 0, closed = false;
    function add(buffer) {
      if (closed) throw Error('Meter stream is closed.');
      check(buffer);
      const {length} = buffer;
      if (buffer.numberOfChannels !== channels || !Number.isSafeInteger(length) ||
          length < 0 || length > totalFrames - offset)
        throw Error('Invalid meter chunk size or channel count.');
      // A partial update (e.g. bad PCM in the second channel) is unrecoverable.
      closed = true;
      for (let ch = 0; ch < channels; ch++) {
        const samples = buffer.getChannelData(ch);
        if (!(samples instanceof Float32Array) || samples.length !== length)
          throw Error('Invalid meter channel data.');
        levels.add(samples, ch, offset);
        const work = scratch[ch];
        for (let i = 0; i < length; i += block) {
          const n = Math.min(block, length-i);
          work.set(samples.subarray(i,i+n), 31);
          peak = peakBlock(work, n, peak);
          work.copyWithin(0,n,n+31);
        }
      }
      offset += length;
      closed = false;
    }
    function finish() {
      if (closed) throw Error('Meter stream is closed.');
      if (offset !== totalFrames) throw Error('Incomplete meter stream.');
      closed = true;
      // As in scan(), centers run from -16 through totalFrames+14. Drain
      // the final interpolation windows without padding the loudness input.
      for (const work of scratch) {
        work.fill(0,31,62);
        peak = peakBlock(work,31,peak);
      }
      return {...levels.finish(), truePeak:peakDb(peak)};
    }
    return {add, finish};
  }

  const centers = [20,25,31.5,40,50,63,80,100,125,160,200,250,315,400,500,630,
    800,1000,1250,1600,2000,2500,3150,4000,5000,6300,8000,10000,12500,16000,20000];

  // Take evenly distributed Hann windows across the render. Cap the FFT
  // budget per song. This is a spectral overview, not a peak detector.
  function* spectrum(buffer, first, length) {
    const n = 16384, size = Math.min(n, length);
    const count = Math.min(64, 1 + Math.ceil((length-size)/(n/2)));
    const energy = new Float64Array(centers.length);
    const real = new Float64Array(n), imag = new Float64Array(n);
    const sine = new Float64Array(n/2), cosine = new Float64Array(n/2);
    const reverse = new Uint16Array(n), band = new Int8Array(n/2);
    const win = new Float64Array(size);
    let scale = 0;
    for (let i = 0; i < size; i++) {
      win[i] = .5 - .5*Math.cos(2*Math.PI*(i+.5)/size);
      scale += win[i]**2;
    }
    for (let i = 0; i < n; i++) reverse[i] = (reverse[i >> 1] >> 1) | ((i & 1)*n/2);
    for (let k = 1; k < n/2; k++) {
      sine[k] = Math.sin(-2*Math.PI*k/n);
      cosine[k] = Math.cos(2*Math.PI*k/n);
      band[k] = 17 + Math.round(3*Math.log2(k*sampleRate/n/1000));
    }
    cosine[0] = 1;
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const data = buffer.getChannelData(ch);
      for (let frame = 0; frame < count; frame++) {
        const start = first + (count === 1 ? 0 : Math.round(frame*(length-size)/(count-1)));
        if (size < n) real.fill(0);
        imag.fill(0);
        for (let i = 0; i < size; i++) real[reverse[i]] = data[start+i]*win[i];
        // In-place, radix-2 FFT.
        for (let width = 2; width <= n; width *= 2) {
          const step = n/width;
          for (let base = 0; base < n; base += width) {
            for (let k = 0; k < width/2; k++) {
              const left = base+k, right = left+width/2;
              const c = cosine[k*step], s = sine[k*step];
              const x = c*real[right]-s*imag[right], y = s*real[right]+c*imag[right];
              real[right] = real[left]-x; imag[right] = imag[left]-y;
              real[left] += x; imag[left] += y;
            }
          }
        }
        // Sum power before converting to dB. The negative half mirrors the
        // positive frequencies. DC and the Nyquist bin are outside our bands.
        for (let k = 1; k < n/2; k++) {
          const index = band[k];
          if (index >= 0 && index < centers.length) energy[index] += real[k]**2 + imag[k]**2;
        }
        yield;
      }
    }
    const denominator = n*scale*count*buffer.numberOfChannels;
    return centers.map((hz,i) => ({hz,db:energy[i] ? toDb(2*energy[i]/denominator) : null}));
  }

  function* scan(buffer, includeSpectrum, startFrame = 0, endFrame = buffer.length) {
    check(buffer);
    if (!Number.isInteger(startFrame) || !Number.isInteger(endFrame) ||
        startFrame < 0 || endFrame < startFrame || endFrame > buffer.length)
      throw Error('Invalid mastering frame range.');
    const block = 96000, scratch = new Float32Array(block+31);
    // Include interpolation tails at physical boundaries only. Selection
    // boundaries use up to 16 neighboring frames of the continuous render.
    const start = startFrame === 0 ? -16 : startFrame;
    const stop = endFrame === buffer.length ? endFrame+15 : endFrame;
    let peak = 0;
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const data = buffer.getChannelData(ch);
      for (let first = start; first < stop; first += block) {
        const end = Math.min(stop, first+block);
        const from = Math.max(first-15,0), to = Math.min(end+16,buffer.length);
        if (from > first-15 || to < end+16) scratch.fill(0);
        scratch.set(data.subarray(from,to), from-first+15);
        peak = peakBlock(scratch, end-first, peak);
        yield;
      }
    }
    const truePeak = peakDb(peak);
    return includeSpectrum
      ? {truePeak,spectrum:yield* spectrum(buffer,startFrame,endFrame-startFrame)}
      : {truePeak};
  }

  function mastering(buffer) {
    const scanMix = scan(buffer,true);
    let result;
    do { result = scanMix.next(); } while (!result.done);
    return result.value;
  }

  // Long renders can yield to the editor without copying an entire song
  // into a second execution context. A closed panel can abandon its scan.
  async function masteringAsync(buffer, live = () => true, includeSpectrum = true, startFrame, endFrame) {
    const scanMix = scan(buffer,includeSpectrum,startFrame,endFrame);
    let last = performance.now();
    while (live()) {
      const result = scanMix.next();
      if (result.done) return result.value;
      if (performance.now()-last >= 18) {
        await new Promise(resolve => setTimeout(resolve,0));
        last = performance.now();
      }
    }
    return null;
  }

  window.KFMeter = Object.freeze({channelReader, sourceLevels, loudness, stream, bands, bassFilter, mastering, masteringAsync});
})();
