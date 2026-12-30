/* Offline and live Web Audio share a 48 kHz mix graph. Public positions in seconds,
   internal bounds in sample frames. Each [start, end) interval excludes its end. */
(() => {
  'use strict';
  const RATE = 48000;
  const RAMP = 0.005;
  const frames = seconds => Math.round((Number(seconds) || 0) * RATE);
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const level = db => 10 ** ((Number(db) || 0) / 20);

  function plan(mix, buffers, loop) {
    const solo = mix.tracks.some(t => t.solo);
    let end = 0;
    const tracks = mix.tracks.map(t => {
      const buffer = buffers.get(t.media);
      if (!buffer) throw new Error('Missing audio for ' + t.name + '. Reopen the source first.');
      if (buffer.sampleRate !== RATE) throw new Error('Decode the source at 48 kHz before mixing.');
      const start = Math.max(0, frames(t.start));
      const offset = clamp(frames(t.in), 0, buffer.length);
      const length = clamp(frames(t.out ?? buffer.duration), offset, buffer.length) - offset;
      if (!length) throw new Error('Choose a longer clip for ' + t.name + '.');
      let fi = Math.max(0, frames(t.fadeIn)), fo = Math.max(0, frames(t.fadeOut));
      if (fi + fo > length) {
        fi = Math.round(length * fi / (fi + fo));
        fo = length - fi;
      }
      end = Math.max(end, start + length);
      return {
        id: t.id, buffer, start, offset, length, fi, fo,
        level: t.mute || (solo && !t.solo) ? 0 : level(t.gain),
        pan: clamp(+t.pan || 0, -1, 1), low: +t.low || 0, mid: +t.mid || 0, high: +t.high || 0,
        compress: clamp(+t.compress || 0, 0, 100) / 100, space: clamp(+t.space || 0, 0, 100) / 100
      };
    });
    const a = loop ? clamp(frames(loop[0]), 0, end) : 0;
    const b = loop ? clamp(frames(loop[1]), 0, end) : 0;
    return {tracks, end, a, b, loop: b > a, monitor: level(mix.monitor), master: level(mix.master), limit: !!mix.limit};
  }

  const sameClip = (l, r) => l.id === r.id && l.buffer === r.buffer && l.start === r.start &&
    l.offset === r.offset && l.length === r.length && l.fi === r.fi && l.fo === r.fo;

  function envelope(t, i) {
    if (i < t.fi) return i / t.fi;
    if (i > t.length - t.fo) return (t.length - i) / t.fo;
    return 1;
  }

  // Native looping stays sample-accurate even when the main thread is busy.
  // If a clip only covers part of the range, include silence for the rest.
  function loopWindow(t, a, b) {
    const first = a - t.start, last = b - t.start;
    if (last <= 0 || first >= t.length) return null;
    if (first >= t.fi && last <= t.length - t.fo) {
      return {buffer: t.buffer, offset: t.offset + first};
    }
    const buffer = new AudioBuffer({numberOfChannels: t.buffer.numberOfChannels, length: b-a, sampleRate: RATE});
    const begin = Math.max(first, 0), end = Math.min(last, t.length);
    for (let c = 0; c < buffer.numberOfChannels; ++c) {
      const samples = buffer.getChannelData(c);
      samples.set(t.buffer.getChannelData(c).subarray(t.offset + begin, t.offset + end), begin - first);
      for (let i = begin; i < Math.min(t.fi, end); i++) samples[i - first] *= envelope(t, i);
      for (let i = Math.max(t.length - t.fo, begin); i < end; i++) samples[i - first] *= envelope(t, i);
    }
    return {buffer, offset: 0};
  }

  function meter(ctx, node) {
    const split = ctx.createChannelSplitter(2);
    node.connect(split);
    return [0, 1].map(channel => {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      split.connect(analyser, channel);
      const samples = new Float32Array(analyser.fftSize);
      return () => {
        analyser.getFloatTimeDomainData(samples);
        let peak = 0;
        for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
        return peak;
      };
    });
  }

  // Audio-rate control signals. The detector alone is smoothed, so a bypassed
  // track and a compressed track keep exactly the same source timing.
  const curve = f => Float32Array.from({length: 32769}, (_, i) => f(i / 16384 - 1));
  const squared = curve(x => x * x);
  const reduction = curve(energy => {
    // Undo the detector's 1/4 input scale. Soft knee spans -21 to -15 dBFS.
    const above = 10 * Math.log10(Math.max(1e-12, energy * 16)) + 18;
    const excess = above < -3 ? 0 : above < 3 ? (above + 3) ** 2 / 12 : above;
    return level(-0.75 * excess) - 1;
  });
  function compressor(ctx, lane) {
    const scale = new GainNode(ctx, {gain: 0.25});
    const power = new WaveShaperNode(ctx, {curve: squared});
    const average = new GainNode(ctx, {channelCount: 1, channelCountMode: 'explicit'});
    // Average squared channels, then cascade two 9 ms envelope smoothers.
    // Measuring before downmix avoids cancellation of out-of-phase channels.
    const pole = Math.exp(-1 / (RATE * 0.009));
    const smoother = () => ctx.createIIRFilter([1 - pole], [1, -pole]);
    const shape = new WaveShaperNode(ctx, {curve: reduction});
    const amount = new GainNode(ctx, {gain: 0});
    lane.high.connect(scale).connect(power).connect(average).connect(smoother())
      .connect(smoother()).connect(shape).connect(amount).connect(lane.cell.gain);
    return amount;
  }

  // A fixed true-stereo room impulse. Four reflection paths have distinct
  // arrival times. Decaying echoes and all-pass diffusion use no noise source.
  let roomIR;
  function room(ctx) {
    if (!roomIR) {
      roomIR = new AudioBuffer({numberOfChannels: 4, length: Math.round(RATE * 0.52), sampleRate: RATE});
      for (let c = 0; c < 4; c++) {
        const samples = roomIR.getChannelData(c), cross = c === 1 || c === 2;
        const predelay = (cross ? 793 : 443) + c * 53;
        [1223, 1481, 1777, 1951, 2161].forEach((delay, i) => {
          const period = delay + 22 * c;
          const decay = 0.001 ** (period / (RATE * 0.425));
          let amplitude = i % 2 ? -1 : 1;
          for (let j = predelay + i * (311 + 14 * c); j < samples.length; j += period) {
            samples[j] += amplitude;
            amplitude *= decay;
          }
        });
        for (const n of [241, 167, 113, 67]) {
          const delay = n + 4 * c;
          const line = new Float32Array(delay);
          for (let i = 0; i < samples.length; i++) {
            const k = i % delay, x = samples[i], y = line[k] - 0.62 * x;
            line[k] = x + 0.62 * y;
            samples[i] = y;
          }
        }
        let energy = 0, damped = 0;
        for (let i = 0; i < samples.length; i++) {
          damped += 0.52 * (samples[i] - damped);
          samples[i] = damped * Math.min(1, (samples.length - i) / 960);
          energy += samples[i] ** 2;
        }
        const scale = (cross ? 0.4 : 0.8) / Math.sqrt(energy);
        for (let i = 0; i < samples.length; i++) samples[i] *= scale;
      }
    }
    const effect = ctx.createConvolver();
    effect.normalize = false;
    effect.buffer = roomIR;
    return effect;
  }

  // Memoryless soft clipper. Keep the dry transfer below -3 dBFS and bend
  // toward -1 dBFS. This bounds digital samples, not reconstructed true peaks.
  const knee = level(-3), span = level(-1) - knee;
  const ceiling = curve(x => {
    const a = Math.abs(x * 4);
    return Math.sign(x) * (a <= knee ? a : knee + span * Math.tanh((a - knee) / span));
  });

  function setLevels(graph, p, time) {
    const set = (param, target) => {
      if (time === undefined) param.value = target;
      else param.setTargetAtTime(target, time, 0.003);
    };
    const ctx = graph.master.context;
    set(graph.monitor.gain, p.monitor);
    set(graph.master.gain, p.master);
    if (p.limit && !graph.wet) {
      graph.wet = new GainNode(ctx, {gain: 0});
      graph.master.connect(new GainNode(ctx, {gain: 0.25}))
        .connect(new WaveShaperNode(ctx, {curve: ceiling})).connect(graph.wet).connect(graph.gate);
    }
    if (graph.wet) {
      set(graph.dry.gain, p.limit ? 0 : 1);
      set(graph.wet.gain, p.limit ? 1 : 0);
    }
    graph.lanes.forEach((lane, i) => {
      const t = p.tracks[i];
      set(lane.volume.gain, t.level);
      set(lane.pan.pan, t.pan);
      set(lane.low.gain, t.low);
      set(lane.mid.gain, t.mid);
      set(lane.high.gain, t.high);
      if (t.compress && !lane.detector) lane.detector = compressor(ctx, lane);
      if (lane.detector) set(lane.detector.gain, t.compress);
      if (t.space && !lane.send) {
        if (!graph.room) {
          graph.room = room(ctx);
          graph.room.connect(graph.master);
        }
        lane.send = new GainNode(ctx, {gain: 0});
        lane.volume.connect(lane.send).connect(graph.room);
      }
      if (lane.send) set(lane.send.gain, 0.5 * t.space);
    });
  }

  function build(ctx, p, live) {
    const master = ctx.createGain(), gate = ctx.createGain(), dry = ctx.createGain();
    const monitor = ctx.createGain();
    master.connect(dry).connect(gate).connect(monitor).connect(ctx.destination);
    const lanes = p.tracks.map(t => {
      const src = ctx.createBufferSource(), fade = ctx.createGain();
      const low = new BiquadFilterNode(ctx, {type: 'lowshelf', frequency: 150});
      const mid = new BiquadFilterNode(ctx, {type: 'peaking', frequency: 1000, Q: 1});
      const high = new BiquadFilterNode(ctx, {type: 'highshelf', frequency: 6000});
      const cell = ctx.createGain(), pan = ctx.createStereoPanner(), volume = ctx.createGain();
      src.connect(fade).connect(low).connect(mid).connect(high).connect(cell).connect(pan).connect(volume).connect(master);
      return {src, fade, low, mid, high, cell, pan, volume, peak: live && meter(ctx, volume)};
    });
    const graph = {lanes, master, dry, gate, monitor, peak: live && meter(ctx, gate)};
    setLevels(graph, p);
    return graph;
  }

  function schedule(g, p, position, at) {
    g.position = position;
    g.at = at;
    g.lanes.forEach((lane, index) => {
      const t = p.tracks[index], src = lane.src;
      if (p.loop) {
        if (!t.window) return;
        src.buffer = t.window.buffer;
        src.loop = true;
        src.loopStart = t.window.offset / RATE;
        src.loopEnd = (t.window.offset + p.b - p.a) / RATE;
        src.start(at, (t.window.offset + position - p.a) / RATE);
      } else {
        const skip = Math.max(0, position - t.start);
        if (skip >= t.length) return;
        const origin = at + (t.start - position) / RATE;
        const begin = at + Math.max(0, t.start - position) / RATE;
        const gain = lane.fade.gain;
        gain.setValueAtTime(envelope(t, skip), begin);
        if (t.fi > skip) gain.linearRampToValueAtTime(1, origin + t.fi / RATE);
        if (t.fo > 0) {
          if (t.length - t.fo > Math.max(skip, t.fi)) gain.setValueAtTime(1, origin + (t.length - t.fo) / RATE);
          gain.linearRampToValueAtTime(0, origin + t.length / RATE);
        }
        src.buffer = t.buffer;
        src.start(begin, (t.offset + skip) / RATE, (t.length - skip) / RATE);
      }
      lane.started = true;
    });
  }

  function retire(g, when) {
    if (!g) return;
    const gain = g.gate.gain;
    if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(when);
    else gain.cancelScheduledValues(when).setValueAtTime(gain.value, when);
    gain.linearRampToValueAtTime(0, when + RAMP);
    for (const lane of g.lanes) if (lane.started) lane.src.stop(when + RAMP);
    g.clock.stop(when + RAMP);
  }

  class KFAudio {
    constructor() {
      this.ctx = new AudioContext({sampleRate: RATE, latencyHint: 'interactive'});
      this.buffers = new Map();
      this._pos = 0;
      this._plan = null;
      this._graph = null;
    }

    decode(bytes) {
      const input = ArrayBuffer.isView(bytes)
        ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        : bytes.slice(0);
      return this.ctx.decodeAudioData(input);
    }

    duration(mix) {
      return mix.tracks.reduce((end, t) => {
        const out = t.out ?? this.buffers.get(t.media)?.duration ?? 0;
        return Math.max(end, frames(t.start) + frames(out) - frames(t.in));
      }, 0) / RATE;
    }

    _frame(time) {
      const p = this._plan, g = this._graph;
      if (!g) return this._pos;
      const f = g.position + Math.max(0, frames(time - g.at));
      return p.loop ? p.a + (f - p.a) % (p.b - p.a) : Math.min(f, p.end);
    }

    get playing() { return !!this._graph && this._frame(this.ctx.currentTime) < this._plan.end; }
    get position() { return this._frame(this.ctx.currentTime) / RATE; }

    _start(p, frame) {
      const prev = this._plan, ctx = this.ctx;
      if (!p.end) {
        this.pause();
        this._pos = 0;
        this._plan = p;
        return;
      }
      if (p.loop) p.tracks.forEach((t, i) => {
        const old = prev?.tracks[i];
        if (old && prev.a === p.a && prev.b === p.b && sameClip(t, old) && old.window !== undefined)
          t.window = old.window;
        else t.window = loopWindow(t, p.a, p.b);
      });
      const g = build(ctx, p, true);
      // Arm the new graph at one audio timestamp, after all expensive preparation.
      const at = (frames(ctx.currentTime) + 256) / RATE;
      const f = clamp(frame ?? this._frame(at), 0, p.end);
      if (p.loop) g.position = f < p.a || f >= p.b ? p.a : f;
      else g.position = f;
      retire(this._graph, at);
      this._plan = p;
      this._pos = g.position;
      this._graph = null;
      if (g.position >= p.end) { g.gate.disconnect(); return; }
      schedule(g, p, g.position, at);
      g.gate.gain.setValueAtTime(0, at).linearRampToValueAtTime(1, at + RAMP);
      this._graph = g;
      // A silent clock covers leading/trailing gaps and retires the correct graph
      // even when the user rapidly seeks or alternates revisions.
      g.clock = new ConstantSourceNode(ctx, {offset: 0});
      g.clock.connect(g.gate);
      g.clock.onended = () => {
        g.gate.disconnect();
        if (this._graph === g) {
          this._graph = null;
          this._pos = p.end;
        }
      };
      g.clock.start(at);
      if (!p.loop) g.clock.stop(at + (p.end - g.position) / RATE);
    }

    async play(mix, position = this.position, loop = null) {
      const p = plan(mix, this.buffers, loop);
      if (!p.end) throw new Error('Add an audio clip before pressing play.');
      const ready = this.ctx.resume();
      const f = frames(position);
      this._start(p, f >= p.end ? 0 : f);
      await ready;
    }

    pause() {
      this._pos = this._frame(this.ctx.currentTime);
      retire(this._graph, this.ctx.currentTime);
      this._graph = null;
    }

    seek(seconds) {
      const frame = clamp(frames(seconds), 0, this._plan?.end ?? Infinity);
      if (this.playing) this._start(this._plan, frame);
      else { this.pause(); this._pos = frame; }
    }

    update(mix, loop = null) {
      const p = plan(mix, this.buffers, loop), old = this._plan;
      if (!this.playing) {
        this.pause();
        this._plan = p;
        this._pos = Math.min(this._pos, p.end);
      } else if (p.a === old.a && p.b === old.b && p.tracks.length === old.tracks.length &&
                 p.tracks.every((t, i) => sameClip(t, old.tracks[i]))) {
        // Continuous controls do not restart sources or disturb filter state.
        p.tracks.forEach((t, i) => { t.window = old.tracks[i].window; });
        setLevels(this._graph, p, this.ctx.currentTime);
        this._plan = p;
      } else this._start(p);
    }

    peaks() {
      const g = this.playing && this._graph;
      const tracks = Object.create(null);
      this._plan?.tracks.forEach((t, i) => {
        const peak = g && g.lanes[i].peak;
        tracks[t.id] = peak ? Math.max(peak[0](), peak[1]()) : 0;
      });
      return {left: g ? g.peak[0]() : 0, right: g ? g.peak[1]() : 0, tracks};
    }

    async render(mix) {
      // Loudness matching belongs exclusively to the live audition graph.
      const p = plan({...mix, monitor: 0}, this.buffers, null);
      if (!p.end) throw new Error('Add audio before rendering a mix.');
      const ctx = new OfflineAudioContext(2, p.end, RATE);
      schedule(build(ctx, p, false), p, 0, 0);
      return ctx.startRendering();
    }

    wav(buffer) {
      const size = buffer.length * 6;
      if (size > 0xffffffff - 36) throw new Error('This export is too long for a standard WAV file.');
      const bytes = new Uint8Array(44 + size), header = new DataView(bytes.buffer);
      const tag = (offset, s) => { for (let i = 0; i < s.length; i++) bytes[offset+i] = s.charCodeAt(i); };
      const u16 = (i, n) => header.setUint16(i, n, true);
      const u32 = (i, n) => header.setUint32(i, n, true);
      tag(0, 'RIFF'); u32(4, size + 36); tag(8, 'WAVEfmt '); u32(16, 16);
      u16(20, 1); u16(22, 2); u32(24, buffer.sampleRate); u32(28, buffer.sampleRate * 6);
      u16(32, 6); u16(34, 24); tag(36, 'data'); u32(40, size);
      const l = buffer.getChannelData(0), r = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l;
      let o = 44;
      for (let i = 0; i < buffer.length; i++) {
        const a = clamp(Math.round(l[i] * 8388608), -8388608, 8388607);
        const b = clamp(Math.round(r[i] * 8388608), -8388608, 8388607);
        bytes[o++] = a; bytes[o++] = a >> 8; bytes[o++] = a >> 16;
        bytes[o++] = b; bytes[o++] = b >> 8; bytes[o++] = b >> 16;
      }
      return new Blob([bytes], {type: 'audio/wav'});
    }
  }

  window.KFAudio = KFAudio;
})();
