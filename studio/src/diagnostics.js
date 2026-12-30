// Read-only measurements over a bounded portion of a native 48 kHz render.
;(() => {
  'use strict';
  const rate = 48000, block = 4800;
  const db = power => 10 * Math.log10(Math.max(1e-12, power));
  const round = n => n === null ? null : Math.round(n * 100) / 100;
  const seconds = frame => frame / rate;
  const corr = (xy, xx, yy) => Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy)));

  // Half-open [start,end) in seconds, rounded to nearest frame. Use zero-copy
  // views so the meters don't need a copy of the song or its context frames.
  function region(buffer, start, end) {
    const {length, sampleRate, numberOfChannels} = buffer;
    if (sampleRate !== rate || ![1,2].includes(numberOfChannels) || !Number.isInteger(length))
      throw Error('Expected a mono or stereo 48 kHz render.');
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start)
      throw Error('Invalid analysis interval.');
    const first = Math.round(start * rate), last = Math.round(end * rate);
    if (last > length || last <= first || last - first > 60 * rate)
      throw Error('Select one frame to 60 seconds within the render.');
    const channels = Array.from({length:numberOfChannels}, (_,ch) => {
      const data = buffer.getChannelData(ch);
      if (data.length !== length) throw Error('Incomplete audio channel.');
      return data.subarray(first, last);
    });
    return {first, last, numberOfChannels, sampleRate, length:last-first,
      duration:seconds(last-first), getChannelData:ch=>channels[ch]};
  }

  // Stereo power is the mean of both channels. Mono folds down as (L+R)/2.
  // Report zero-lag normalized cross-power, not a delayed alignment search.
  // Null ratios avoid inferring phase from silence or an absent channel.
  function dynamics(b, origin) {
    const stereo = b.numberOfChannels === 2;
    const left = b.getChannelData(0), right = stereo ? b.getChannelData(1) : left;
    let ll = 0, rr = 0, lr = 0, mono = 0, maximum = 0, peakTime = null;
    let loudest, quietest, counted = 0;
    const width = Math.min(block, b.length);
    // Compare 100 ms RMS windows. Anchor the final window at the end if
    // needed, avoiding a tiny partial block. Use one window for shorter audio.
    for (let first = 0; ; first = Math.min(first+width, b.length-width)) {
      const end = first + width;
      let energy = 0, peak = 0;
      for (let i = first; i < end; i++) {
        const l = left[i], r = right[i];
        const p = Math.max(Math.abs(l), Math.abs(r));
        energy += l*l + r*r;
        peak = Math.max(peak, p);
        if (p > maximum) {
          maximum = p;
          peakTime = seconds(origin+i);
        }
        // The final anchored block can overlap its predecessor.
        if (i < counted) continue;
        ll += l*l; rr += r*r; lr += l*r;
        mono += (l+r)*(l+r)*.25;
      }
      const w = {start:seconds(origin+first), end:seconds(origin+end),
        rms:db(energy/(2*width)), peak:db(peak*peak)};
      if (!loudest || w.rms > loudest.rms) loudest = w;
      if (!quietest || w.rms < quietest.rms) quietest = w;
      counted = end;
      if (end === b.length) break;
    }
    const power = (ll+rr)/2;
    const floor = 1e-10 * b.length; // -100 dBFS RMS
    return {
      crestDb:power > floor ? db(maximum*maximum*b.length/power) : null,
      correlation:stereo && ll > floor && rr > floor ? corr(lr,ll,rr) : null,
      monoRms:db(mono/b.length),
      monoDeltaDb:power > floor ? db(mono/power) : null,
      peakTime, loudestWindow:loudest, quietestWindow:quietest
    };
  }

  // Offset is the absolute timeline time of buffer frame 0 (including any
  // context). All returned times are absolute seconds except duration.
  // Levels in dBFS with a -120 floor, estimated 4x truePeak in dBTP, gated
  // lufs for complete 400 ms blocks. crestDb uses the sample peak.
  async function measure(buffer, start, end, live = () => true, offset = 0) {
    const b = region(buffer,start,end);
    if (!Number.isFinite(offset) || offset < 0 ||
        !Number.isSafeInteger(Math.round(offset*rate)+b.last)) throw Error('Invalid time offset.');
    const origin = Math.round(offset*rate) + b.first;
    const meter = window.KFMeter;
    const scan = await meter.masteringAsync(buffer,live,true,b.first,b.last);
    if (!scan || !live()) return null;
    const loud = meter.loudness(b);
    if (b.duration > 2) await new Promise(resolve=>setTimeout(resolve,0));
    if (!live()) return null;
    const bands = meter.bands(b);
    if (b.duration > 2) await new Promise(resolve=>setTimeout(resolve,0));
    if (!live()) return null;
    return {
      start:seconds(origin), end:seconds(origin+b.length), duration:b.duration,
      ...loud, ...bands, ...dynamics(b,origin), truePeak:scan.truePeak,
      spectrum:scan.spectrum.map(({hz,db})=>({hz,db:round(db)}))
    };
  }

  // Compare aligned renders across matching channels, never cross L and R.
  // The power ratio of (A+B)² to A²+B² is 0 dB for uncorrelated signals,
  // +3.01 dB for identical ones and floored at -120 dB for cancellation.
  async function overlap(bufferA, bufferB, start, end, live = () => true) {
    const a = region(bufferA,start,end), b = region(bufferB,start,end);
    if (a.numberOfChannels !== b.numberOfChannels) throw Error('Match channel counts.');
    let aa = 0, bb = 0, ab = 0, sum = 0, lowA = 0, lowB = 0, lowSum = 0;
    let last = performance.now();
    for (let ch = 0; ch < a.numberOfChannels; ch++) {
      const x = a.getChannelData(ch), y = b.getChannelData(ch);
      const filterA = window.KFMeter.bassFilter(), filterB = window.KFMeter.bassFilter();
      // As in KFMeter.bands, drain the 200 Hz filters into 30 ms of zeros.
      const stop = a.length + 1440;
      for (let first = 0; first < stop; first += 96000) {
        if (!live()) return null;
        const to = Math.min(stop, first+96000);
        for (let i = first; i < to; i++) {
          const u = i < a.length ? x[i] : 0, v = i < a.length ? y[i] : 0;
          aa += u*u; bb += v*v; ab += u*v; sum += (u+v)*(u+v);
          const p = filterA.next(u), q = filterB.next(v);
          lowA += p*p; lowB += q*q; lowSum += (p+q)*(p+q);
        }
        if (performance.now()-last >= 18) {
          await new Promise(resolve=>setTimeout(resolve,0));
          last = performance.now();
        }
      }
    }
    if (!live()) return null;
    if (![aa,bb,ab,sum,lowA,lowB,lowSum].every(Number.isFinite))
      throw Error('Cannot measure invalid audio samples.');
    const floor = 1e-10 * a.length * a.numberOfChannels;
    const audible = aa > floor && bb > floor;
    return {
      correlation:audible ? corr(ab,aa,bb) : null,
      sumVsPowerDb:audible ? db(sum/(aa+bb)) : null,
      bassSumVsPowerDb:lowA > floor && lowB > floor ? db(lowSum/(lowA+lowB)) : null
    };
  }

  window.KFDiagnostics = Object.freeze({measure, overlap});
})();
