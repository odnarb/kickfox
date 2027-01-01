// Both handwritten commands and model replies end in the same bounded edit language.
// The caller owns playback, preview, undo, and the decision to keep a proposal.
(() => {
  'use strict';
  const limits = new Map([
    ['gain', [-60, 12]], ['low', [-12, 12]], ['mid', [-12, 12]], ['high', [-12, 12]],
    ['pan', [-1, 1]], ['fadeIn', [0, Infinity]], ['fadeOut', [0, Infinity]],
    ['compress',[0,100]], ['space',[0,100]]
  ]);
  const processing = new Map([
    ['lowHz',[30,500]], ['midHz',[100,12000]], ['highHz',[2000,20000]],
    ['lowQ',[.3,4]], ['midQ',[.3,4]], ['highQ',[.3,4]],
    ['threshold',[-60,0]], ['ratio',[1,20]], ['attack',[.1,100]], ['release',[10,1000]]
  ]);
  const trackLimits = new Map([...limits,...processing]);
  const masterLimits = new Map([['gain',limits.get('gain')],['ceiling',[-12,0]],['limiterRelease',[10,1000]]]);
  const labels = {gain:'gain', low:'low EQ', mid:'mid EQ', high:'high EQ', pan:'pan', fadeIn:'fade in', fadeOut:'fade out', compress:'compression', space:'room', limit:'peak protection'};
  const round = n => Math.round(n * 1000) / 1000;
  const id = i => 'T' + (i + 1);
  const length = t => t.out - t.in;
  const end = t => t.start + length(t);
  const fail = msg => { throw new Error(msg); };
  const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
  function source(mix, selected) {
    if (!mix?.tracks?.length) fail('Import audio first.');
    const i = mix.tracks.findIndex(t => t.id === selected);
    return i < 0 && mix.tracks.length === 1 ? 0 : i;
  }
  function format(key, n) {
    if (n === undefined) return 'default';
    if (key.endsWith('Hz')) return n+' Hz';
    if (key.endsWith('Q')) return String(n);
    if (key === 'ratio') return n+':1';
    if (['attack','release','limiterRelease'].includes(key)) return n+' ms';
    if (key === 'ceiling') return n+' dBTP';
    if (key === 'limit') return n ? 'on' : 'off';
    if (key === 'space' || key === 'compress') return round(n)+'%';
    if (key === 'pan') return n === 0 ? 'center' : round(Math.abs(n) * 100) + '% ' + (n < 0 ? 'L' : 'R');
    if (key === 'fadeIn' || key === 'fadeOut') return round(n) + ' s';
    return (n > 0 ? '+' : '') + round(n) + ' dB';
  }

  // A seam is a partial intersection. Stacked stems and contained clips are not seams.
  function joins(tracks, selected) {
    const pairs = [];
    tracks.forEach((a,i) => tracks.forEach((b,j) => {
      const overlap = end(a) - b.start;
      if (a.start < b.start && overlap >= 0.001 && end(a) < end(b))
        pairs.push({i, j, overlap, priority: +(i !== selected && j !== selected)});
    }));
    return pairs.sort((a,b) => a.priority - b.priority || a.overlap - b.overlap);
  }

  function propose(data, mix, selected, title = 'AI mix proposal') {
    const {tracks} = mix;
    if (!object(data) || Object.keys(data).length !== 1 || !Array.isArray(data.edits) ||
        !data.edits.length || data.edits.length > tracks.length + 1)
      fail('Expected one JSON object containing a nonempty edits list.');
    const next = structuredClone(mix);
    const seen = new Set(), changes = [];
    const duration = Math.max(...tracks.map(end));
    let focus = null;
    for (const edit of data.edits) {
      if (!object(edit) || typeof edit.track !== 'string' || Object.keys(edit).length < 2)
        fail('Each edit needs a track and at least one change.');
      if (seen.has(edit.track)) fail('Combine each track’s changes into a single edit.');
      seen.add(edit.track);
      const master = edit.track === 'master';
      const i = tracks.findIndex((_,j) => id(j) === edit.track);
      if (!master && i < 0) fail('Unknown track. Copy the current mix and try again.');
      const t = master ? next : next.tracks[i];
      if (master && 'limiterRelease' in edit && !('ceiling' in edit) && t.ceiling === undefined)
        fail('Set a true peak ceiling before changing limiter release.');
      const parts = [];
      for (const [key, value] of Object.entries(edit)) {
        if (key === 'track') continue;
        if (master && key === 'limit') {
          if (typeof value !== 'boolean') fail('Master peak protection must be true or false.');
          if (value !== !!t.limit) parts.push(labels[key]+' '+format(key,t.limit)+' → '+format(key,value));
          t.limit = value;
          continue;
        }
        const ranges = master ? masterLimits : trackLimits;
        if (!ranges.has(key))
          fail('Use track gain, pan, EQ, fades, room and compression or master gain and peak protection.');
        const [min, max] = ranges.get(key);
        const label = labels[key] || key;
        if (!Number.isFinite(value) || value < min || value > max)
          fail('Invalid ' + label + '. ' + (max === Infinity ? 'Use a positive duration in seconds.' : 'Use a number from ' + min + ' to ' + max + '.'));
        const n = round(value);
        const field = master && key === 'gain' ? 'master' : key;
        const prev = t[field] ?? (limits.has(key) ? 0 : undefined);
        if (prev !== undefined && Math.abs(n-prev) < 0.0005) continue;
        t[field] = n;
        parts.push(label + ' ' + format(key,prev) + ' → ' + format(key,n));
      }
      if (!master && (t.fadeIn !== tracks[i].fadeIn || t.fadeOut !== tracks[i].fadeOut)) {
        // Allow at most half a millisecond of rounding at a source boundary.
        const excess = (t.fadeIn || 0) + (t.fadeOut || 0) - length(t);
        if (excess > 0.0005001) fail('The fades overlap on track ' + (i+1) + '. Shorten one fade.');
        if (excess > 0) {
          const key = t.fadeOut !== tracks[i].fadeOut && t.fadeOut >= excess ? 'fadeOut' : 'fadeIn';
          t[key] -= excess;
        }
        if (t.fadeOut !== tracks[i].fadeOut && t.fadeOut > 0) focus = [Math.max(0,end(t)-t.fadeOut-3),Math.min(duration,end(t)+1)];
        if (t.fadeIn !== tracks[i].fadeIn && t.fadeIn > 0) focus = [Math.max(0,t.start-1),Math.min(duration,t.start+t.fadeIn+3)];
      }
      if (parts.length) changes.push((master ? 'Master' : 'Track ' + (i+1)) + ' · ' + parts.join(', '));
    }
    if (!changes.length) fail('Those settings already match the current mix.');
    if (focus) {
      const pair = joins(next.tracks,selected).find(({i,j,overlap}) =>
        (tracks[i].fadeOut !== next.tracks[i].fadeOut || tracks[j].fadeIn !== next.tracks[j].fadeIn) &&
        Math.abs(next.tracks[i].fadeOut - overlap) < 0.00051 &&
        Math.abs(next.tracks[j].fadeIn - overlap) < 0.00051);
      if (pair) focus = [Math.max(0,tracks[pair.j].start-3), Math.min(duration,end(tracks[pair.i])+3)];
    }
    return {mix:next, title, changes, focus};
  }

  const clamp = (x,min,max) => Math.max(min,Math.min(max,x));
  const roles = [
    ['piano',/piano/], ['bass',/\b(?:bass|subbass|808)\b/], ['kick',/\bkicks?\b/],
    ['vocal',/\b(?:vocals?|vox|voice|voces)\b/], ['drums',/\b(?:drums?|drumkit)\b/],
    ['percussion',/\b(?:percussion|perc|snare|hats?|hihats?)\b/], ['guitar',/\b(?:guitars?|gtr)\b/],
    ['keys',/\b(?:keys|organ|keyboard|rhodes)\b/], ['strings',/\b(?:strings?|violins?|cello)\b/],
    ['pad',/\bpads?\b/], ['synth',/\bsynths?\b/]
  ];
  function role(name) {
    const s = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g,' ');
    const hits = roles.filter(([,re])=>re.test(s));
    if (hits.length === 2 && hits[0][0] === 'bass' && hits[1][0] === 'guitar') return 'bass';
    return hits.length === 1 ? hits[0][0] : null;
  }
  function active(tracks) {
    const solo = tracks.some(t=>t.solo);
    const indices = tracks.map((_,i)=>i).filter(i=>!tracks[i].mute && (!solo || tracks[i].solo));
    if (!indices.length) fail('Unmute a track to hear the proposed mix.');
    return indices;
  }

  // Estimate simultaneous levels at each envelope breakpoint. Related clips add
  // coherently, distinct sources by power. The actual rendered peak can differ.
  function masterPlan(tracks,currentGain) {
    const points = new Set(tracks.flatMap(t=>[t.start,t.start+t.fadeIn,end(t)-t.fadeOut,end(t)]));
    let peak = -Infinity, rms = -Infinity;
    for (const point of points) {
      // Test either side so adjacent cuts do not count as concurrent audio.
      for (const time of [point-1e-7,point+1e-7]) {
        const sums = new Map();
        for (const t of tracks) {
          if (time < t.start || time >= end(t)) continue;
          const env = Math.min(1,t.fadeIn ? (time-t.start)/t.fadeIn : 1,t.fadeOut ? (end(t)-time)/t.fadeOut : 1);
          const key = t.media || t.id;
          const v = sums.get(key) || {peak:0,rms:0};
          const eq = Math.max(0,t.low || 0,t.mid || 0,t.high || 0);
          v.peak += env * 10 ** ((t.stats.peak+t.gain+eq)/20);
          v.rms += env * 10 ** ((t.stats.rms+t.gain)/20);
          sums.set(key,v);
        }
        const total = k=>10*Math.log10([...sums.values()].reduce((s,v)=>s+v[k]**2,0));
        peak = Math.max(peak,total('peak'));
        rms = Math.max(rms,total('rms'));
      }
    }
    // Leave some margin for EQ, summing, and room reflections. No normalization
    // guarantee or true-peak claim. Never bring up a very quiet file by >3 dB.
    return {track:'master',gain:round(clamp(Math.min(-2.5-peak,-17-rms),-60,Math.min(3,currentGain+3))),limit:true};
  }

  function sessionPlan(mix,masterOnly) {
    const ts = mix.tracks;
    if (ts.some(t=>t.solo)) fail('Clear solo to review the full mix. Muted tracks stay muted.');
    const indices = active(ts).filter(i=>Number.isFinite(ts[i].stats?.rms) && ts[i].stats.rms > -100 && Number.isFinite(ts[i].stats?.peak));
    if (!indices.length) fail('The session needs an audible source with RMS and peak measurements.');
    if (masterOnly) return [masterPlan(indices.map(i=>ts[i]),mix.master)];
    const edits = new Map(), sorted = indices.map(i=>ts[i].stats.rms).sort((a,b)=>a-b);
    const center = clamp((sorted[Math.floor((sorted.length-1)/2)]+sorted[Math.floor(sorted.length/2)])/2,-22,-17);
    const kinds = indices.map(i=>role(ts[i].name));
    const layered = indices.some(i=>indices.some(j=> i !== j &&
      Math.min(end(ts[i]),end(ts[j]))-Math.max(ts[i].start,ts[j].start) > 0.25*Math.min(length(ts[i]),length(ts[j]))));
    for (const [k,i] of indices.entries()) {
      const t = ts[i], {rms,peak,bass,mid,treble} = t.stats, kind = kinds[k];
      const e = {track:id(i)};
      const offset = layered ? ({vocal:1.5,bass:-1,percussion:-3,pad:-4,strings:-2,piano:-1,guitar:-1,synth:-2}[kind] || 0) : 0;
      // Gentle relative balancing, with a cap on how far any one fader moves.
      const desired = clamp(center+offset-rms,-12,3);
      e.gain = round(clamp(Math.min(desired,-2-peak),Math.max(-60,t.gain-6),Math.min(12,t.gain+3)));
      const broad = !kind || ['piano','keys','synth','guitar','strings','vocal'].includes(kind);
      if (broad && Number.isFinite(mid) && mid > -80) {
        if (!t.low && Number.isFinite(bass) && bass > mid+5) e.low = -1;
        if (!t.high && Number.isFinite(treble)) {
          if (treble > mid-3) e.high = -1.25;
          else if (treble < mid-15 && treble > -75) e.high = 0.75;
        }
      }
      if (kind === 'vocal' && !t.mid) e.mid = 0.75;
      if (kind === 'piano' && !t.low && kinds.includes('bass')) e.low = -1.5;
      if (!t.compress && (peak-rms > 11 || ['vocal','bass'].includes(kind)))
        e.compress = kind === 'vocal' ? 24 : kind === 'bass' ? 20 : peak-rms > 16 ? 18 : 10;
      if (layered) {
        const room = {vocal:9,piano:14,keys:12,guitar:10,strings:10,synth:6,pad:8,percussion:5}[kind];
        const pan = {piano:-0.13,keys:-0.12,guitar:0.15,strings:0.12,synth:0.1,percussion:0.08}[kind];
        if (room && !t.space) e.space = room;
        if (pan && !t.pan) e.pan = pan;
      }
      edits.set(i,e);
    }
    // Blend short adjoining sections. Do not turn overlapping instruments into takes.
    for (const {i,j,overlap} of joins(ts,-1)) {
      if (!edits.has(i) || !edits.has(j)) continue;
      const a = ts[i], b = ts[j], left = edits.get(i), right = edits.get(j);
      if (role(a.name) !== role(b.name) || overlap > Math.min(length(a),length(b))*0.25 ||
          left.fadeOut || right.fadeIn || overlap+(left.fadeIn || a.fadeIn) > length(a) ||
          overlap+(right.fadeOut || b.fadeOut) > length(b)) continue;
      if (layered && a.media !== b.media) continue;
      left.fadeOut = right.fadeIn = overlap;
    }
    const planned = indices.map(i=>({...ts[i],...edits.get(i)}));
    return [...edits.values(),masterPlan(planned,mix.master)];
  }

  function local(text, mix, selectedTrackId) {
    const selected = source(mix,selectedTrackId), ts = mix.tracks;
    const q = String(text).trim().toLowerCase().replace(/^please\s+/, '').replace(/[.!?]+$/, '').replace(/\s+/g,' ');
    const send = (title,edits) => propose({edits},mix,selected,title);
    const pick = num => {
      const i = num ? Number(num)-1 : selected;
      if (!ts[i]) fail('Select a track first.');
      return i;
    };
    if (/^(?:mix(?: and master)?|auto[ -]?mix|finish)(?: (?:the |my |this |whole |entire )*(?:session|song|mix|tracks|project|it))?$/.test(q))
      return send('Session mix',sessionPlan(mix,false));
    if (/^master(?: (?:the |my |this )?(?:mix|session|song|track|project|it))?$/.test(q))
      return send('Master level and protection',sessionPlan(mix,true));
    const raise = (indices,key,amount) => indices.map(i => {
      const [min,max] = limits.get(key);
      return {track:id(i),[key]:clamp((ts[i][key] || 0)+amount,min,max)};
    });
    if (/^(?:make (?:the |my )?bass (?:heavier|bigger|stronger|deeper|punchier)|more bass|heavier bass|beef up (?:the )?bass)$/.test(q)) {
      const all = active(ts), bass = all.filter(i=>role(ts[i].name)==='bass');
      return send(bass.length ? 'Heavier bass track' : 'Heavier low end',raise(bass.length ? bass : all,'low',2));
    }
    if (/^(?:soften|tame|smooth|reduce|roll off) (?:the )?(?:high frequencies|highs|top end|harshness|treble)$/.test(q))
      return send('Softer highs',raise(active(ts),'high',-2));
    const target = q.match(/^give (?:the |my )?(.+?) (?:some |more )?(?:room|space|reverb)$/) ||
                   q.match(/^add (?:some |more )?(?:room|space|reverb) to (?:the |my )?(.+)$/);
    if (target) {
      const kind = role(target[1]);
      const indices = /^(this track|track|it)$/.test(target[1]) ? [pick()] :
        /^(mix|song|session)$/.test(target[1]) ? active(ts) :
        kind ? active(ts).filter(i=>role(ts[i].name)===kind) : [];
      if (!indices.length) fail('No audible '+(kind || 'matching')+' stem. Import or name a separate track for that instrument, or add space to the whole mix.');
      return send('More room',raise(indices,'space',15));
    }
    const fx = q.match(/^(compress|add compression|add space|add room|add reverb)(?: (?:to )?(?:this |the )?(?:track|clip|it))?(?: (?:by |at )?(\d+)%)?$/);
    if (fx) {
      const dynamics = fx[1].includes('compress');
      return send(dynamics ? 'Gentle compression' : 'More room',raise([pick()],dynamics ? 'compress' : 'space',Number(fx[2] || (dynamics ? 20 : 15))));
    }
    if (/^(?:smooth|smooth out|fix|blend|repair|cross[ -]?fade)(?: (?:the |this |my )?(?:join|seam|overlap|transition|clips|cut|takes))?$/.test(q)) {
      const pair = joins(ts,selected)[0];
      if (!pair) fail('Overlap the tail of one clip with the start of another first. Aligned tracks play together.');
      const {i,j,overlap} = pair;
      return send(round(overlap) + ' s crossfade', [{track:id(i),fadeOut:overlap},{track:id(j),fadeIn:overlap}]);
    }
    if (/^(?:match|balance|even out|level)(?: (?:the |my |track )?(?:levels|volume|loudness|mix|tracks|clips|takes))?$/.test(q)) {
      const soloed = ts.some(t => t.solo);
      const measured = ts.map((t,i) => ({i,t,rms:t.stats?.rms})).filter(({t,rms}) =>
        !t.mute && (!soloed || t.solo) && Number.isFinite(rms) && rms > -100);
      if (measured.length < 2) fail('Matching needs two audible sources. Check solo, mute and silent files.');
      // Match to the quietest full-source RMS after its fader. Never boost a quiet recording.
      const target = Math.min(...measured.map(({t,rms}) => rms+t.gain));
      return send('Match source RMS', measured.map(({i,rms}) => ({track:id(i),gain:round(target-rms)})));
    }
    let match = q.match(/^(warm(?: up)?|brighten)(?: (?:the |my |this )?(mix|track|song|it))?(?: up)?$/);
    if (match) {
      const direction = match[1] === 'brighten' ? -1 : 1;
      const targets = match[2] === 'track' ? [pick()] : ts.map((_,i)=>i);
      return send(direction > 0 ? 'Warmer EQ' : 'Brighter EQ', targets.map(i => ({
        track:id(i), low:(ts[i].low || 0) + direction * 1.5, high:(ts[i].high || 0) - direction * 1.5
      })));
    }
    match = q.match(/^fade[ -]?(in|out)(?: (?:the |this |my )?(ending|end|intro|start|song|mix|track))?(?: (?:over |for )?(\d+(?:\.\d+)?) ?(?:s|sec|seconds?))?$/);
    if (match) {
      const intro = match[1] === 'in', edge = intro ? t => t.start : end;
      const boundary = (intro ? Math.min : Math.max)(...ts.map(edge));
      const indices = match[2] === 'track' ? [pick()] : ts.map((_,i)=>i).filter(i => Math.abs(edge(ts[i])-boundary) < 0.001);
      const room = Math.min(...indices.map(i => length(ts[i]) - (ts[i][intro ? 'fadeOut':'fadeIn'] || 0)));
      const amount = match[3] ? Number(match[3]) : Math.min(room,2);
      if (amount < 0.001) fail('Choose a positive fade with room on the clip.');
      return send(round(amount)+' s fade-'+match[1], indices.map(i => ({track:id(i),[intro?'fadeIn':'fadeOut']:amount})));
    }
    match = q.match(/^(lower|raise|reduce|boost|cut|turn down|turn up)(?: (?:this |the |my )?(track(?: (\d+))?|master|mix|bass|lows?|mids?|highs?|treble|volume))?(?: (?:by )?(\d+(?:\.\d+)?) ?(?:db)?)?$/);
    if (match) {
      const field = match[2] || 'track';
      const master = field === 'master' || field === 'mix';
      const key = /bass|low/.test(field) ? 'low' : /mid/.test(field) ? 'mid' : /high|treble/.test(field) ? 'high' : 'gain';
      const i = master ? -1 : pick(match[3]);
      const delta = (/^(raise|boost|turn up)$/.test(match[1]) ? 1 : -1) * Number(match[4] || 3);
      const value = (master ? mix.master : ts[i][key] || 0) + delta;
      return send('Adjust ' + labels[key], [{track:master ? 'master' : id(i),[key]:value}]);
    }
    match = q.match(/^pan(?: (?:this |the )?track(?: (\d+))?)? (left|right|center)(?: (\d+(?:\.\d+)?)%?)?$/);
    if (match) {
      const pan = (match[2] === 'center' ? 0 : match[2] === 'left' ? -1 : 1) * Number(match[3] || 25)/100;
      return send('Adjust pan', [{track:id(pick(match[1])),pan}]);
    }
    fail('Try “Mix the session”, “Make the bass heavier”, “Soften the high frequencies”, “Add space” or “Master the mix”.');
  }

  function prompt(requestText, mix, selectedTrackId) {
    const selected = source(mix,selectedTrackId);
    let request = String(requestText || '').trim();
    if (!request || request.length > 1500) fail('Describe a mix change in 1 to 1,500 characters.');
    // Only the typed request and explicit numeric/boolean fields leave this function.
    const tracks = mix.tracks.map((t,i) => {
      if (typeof t.name === 'string' && t.name.length > 1) request = request.replaceAll(t.name,id(i));
      const numeric = v => Number.isFinite(v) ? round(v) : null;
      return {
        track:id(i), role:role(t.name), start:numeric(t.start), end:numeric(end(t)), mute:!!t.mute, solo:!!t.solo,
        ...Object.fromEntries([...limits.keys()].map(k=>[k,numeric(t[k] ?? 0)])),
        ...Object.fromEntries([...processing.keys()].filter(k=>Number.isFinite(t[k])).map(k=>[k,numeric(t[k])])),
        sourceRms:numeric(t.stats?.rms), sourcePeak:numeric(t.stats?.peak),
        bass:numeric(t.stats?.bass), midBand:numeric(t.stats?.mid), treble:numeric(t.stats?.treble)
      };
    });
    return [
      'Propose conservative mix changes. You have settings and whole-source dBFS measurements only. You cannot hear the audio.',
      'Return ONLY JSON using this schema example: {"edits":[{"track":"T1","gain":-2},{"track":"master","gain":-1}]}',
      'One edit per affected track. Absolute values only. Use just the keys to change. No other fields or commentary.',
      'Allowed: gain (-60 to 12 dB), low, mid, high (each -12 to 12 dB), pan (-1 left to 1 right), fadeIn, fadeOut (linear, seconds, nonnegative, sum <= end minus start). Track compress (compression blend) and space (room reverb) use 0 to 100 percent.',
      'Optional track EQ: lowHz 30-500, midHz 100-12000, highHz 2000-20000, lowQ, midQ, highQ 0.3-4. Any threshold (-60 to 0 dB), ratio (1-20), attack (0.1-100 ms) or release (10-1000 ms) switches from legacy to stereo linked compression.',
      'Master accepts gain, limit (boolean enable), ceiling (-12 to 0 dBTP, switches legacy clipping to true peak limiting), limiterRelease (10-1000 ms, requires ceiling). Preserve legacy modes unless asked to change them.',
      'Roles are hints from labels. Use only identified tracks for instrument-specific effects. If the requested instrument is missing, return an empty edits array. Bass, midBand and treble are whole-source band RMS in dBFS.',
      'For a full mix review all audible tracks, balance relative levels, adjust EQ, compression, pan and room where useful, preserve active effects, and set headroom with master limit true. For mastering alone modify only master.',
      'For a crossfade use the actual partial overlap duration as outgoing fadeOut and incoming fadeIn. Do not fade stacked stems. Prefer cuts for headroom. If impossible, return {"edits":[]}.',
      JSON.stringify({request,selected:selected < 0 ? null : id(selected),master:{gain:round(mix.master),limit:!!mix.limit,
        ...Object.fromEntries(['ceiling','limiterRelease'].filter(k=>Number.isFinite(mix[k])).map(k=>[k,round(mix[k])]))},tracks})
    ].join('\n');
  }

  function parse(rawModelText, mix, selectedTrackId) {
    const selected = source(mix,selectedTrackId);
    if (typeof rawModelText !== 'string' || rawModelText.length > 32768) fail('Paste a JSON mix proposal under 32 KB.');
    let text = rawModelText.trim();
    if (text.startsWith('```') && text.endsWith('```')) text = text.slice(3,-3).replace(/^json/i,'').trim();
    let data;
    try { data = JSON.parse(text); }
    catch { fail('Paste only the JSON proposal. The reply could not be read.'); }
    if (Array.isArray(data?.edits) && !data.edits.length) fail('No changes were proposed. Try a more specific request.');
    return propose(data,mix,selected);
  }
  window.KFGuide = Object.freeze({local,prompt,parse});
})();
