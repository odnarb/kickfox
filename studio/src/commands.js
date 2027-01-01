// Editor command boundary shared by the embedded assistant and external MCP.
// Only the host's offer callback receives the proposed, still uncommitted mix.
;(() => {
  'use strict';
  const token = /^[A-Za-z0-9_:-]{1,128}$/;
  const trackID = /^[A-Za-z0-9_-]{1,80}$/;
  const bounds = {
    gain:[-60,12], pan:[-1,1], low:[-12,12], mid:[-12,12], high:[-12,12],
    compress:[0,100], space:[0,100], fadeIn:[0,1200], fadeOut:[0,1200]
  };
  const optional = {
    lowHz:[30,500], midHz:[100,12000], highHz:[2000,20000], lowQ:[.3,4], midQ:[.3,4], highQ:[.3,4],
    threshold:[-60,0], ratio:[1,20], attack:[.1,100], release:[10,1000]
  };
  const limiter = {ceiling:[-12,0], limiterRelease:[10,1000]};
  const controls = [...Object.keys(bounds),...Object.keys(optional)];
  const masterControls = ['gain','limit',...Object.keys(limiter)];
  const ranges = {...bounds,...optional,...limiter};
  const numbers = fields => Object.fromEntries(Object.entries(fields).map(([k,[minimum,maximum]]) =>
    [k,{type:'number',minimum,maximum}]));
  const settings = (item,fields) => Object.fromEntries(Object.keys(fields)
    .filter(k=>Number.isFinite(item[k])).map(k=>[k,num(item[k])]));
  const object = (properties,required=Object.keys(properties)) =>
    ({type:'object',additionalProperties:false,properties,required});
  const revision = {type:'string',pattern:token.source};
  const masterEdit = {...object({track:{const:'master'},...numbers({gain:bounds.gain,...limiter}),limit:{type:'boolean'}},['track']),minProperties:2};
  const trackEdit = {...object({track:{type:'string',pattern:trackID.source,not:{const:'master'}},...numbers({...bounds,...optional})},['track']),minProperties:2};
  const edits = {type:'array',minItems:1,maxItems:65,items:{oneOf:[trackEdit,masterEdit]}};
  const metrics = 'Reports integrated LUFS, estimated truePeak in dBTP, sample peak, RMS and band levels in dBFS, and a sampled third-octave spectrum (hz, db in dBFS). Null means unavailable. No audio leaves Studio.';
  const editUnits = 'Use one absolute edit per stable track ID. Gain and EQ use dB, optional band Hz and Q set frequency and shape, pan is -1 to +1, compress and space use percent, fades use seconds. Any threshold (dB), ratio, attack or release (ms) selects stereo linked compression with compress as blend. Master accepts gain, boolean limit, ceiling (dBTP, selects true peak limiting) and limiterRelease (ms, requires ceiling). Preserve legacy modes unless requested.';
  const channel={type:'string',pattern:trackID.source};
  const time={type:'number',minimum:0,maximum:1200.001};
  const interval={revision,start:time,end:time};
  const regionSchema=(fields={})=>object({...interval,...fields,edits},[...Object.keys(interval),...Object.keys(fields)]);
  const scope='Use absolute timeline seconds [start,end), 0.1 to 60 s within the song. Omit edits to read the working mix, or supply proposed edits to test locally. Read-only. ';
  const details='Also reports peakTime and 100 ms RMS extrema in timeline seconds, crestDb, L/R correlation and monoDeltaDb (mono RMS minus stereo RMS). ';
  const isolated='Isolates after track processing including space, overriding mute/solo and bypassing master gain and limiter. ';
  const tools = [
    {
      name:'get_session',
      description:'Read the working mix revision, stable track IDs, selection, loop, timeline in seconds, settings and whole-source measurements in dBFS. Roles are hints inferred from labels.',
      inputSchema:object({})
    },
    {
      name:'measure_mix',
      description:'Measure the full working mix locally at a specific revision. '+metrics,
      inputSchema:object({revision})
    },
    {
      name:'measure_preview',
      description:'Measure a candidate against the working revision without staging, playback or changes. Compare with measure_mix, then pass the returned edits to propose_mix for human review if appropriate. '+editUnits+' '+metrics,
      inputSchema:object({revision,edits})
    },
    {
      name:'measure_region',
      description:'Measure a section of the master with the current mute and solo switches. '+scope+details+metrics,
      inputSchema:regionSchema()
    },
    {
      name:'measure_track',
      description:'Measure one stable track ID over a section. '+isolated+scope+details+metrics,
      inputSchema:regionSchema({track:channel})
    },
    {
      name:'compare_tracks',
      description:'Compare two distinct stable track IDs over the same section. '+isolated+scope+
        'Reports individual levels, cross-track correlation, sumVsPowerDb and bassSumVsPowerDb (negative indicates cancellation vs summed powers), and up to five sharedBands in Hz with both dBFS levels. Shared frequencies suggest where to listen, never prove masking.',
      inputSchema:regionSchema({track:channel,other:channel})
    },
    {
      name:'propose_mix',
      description:'Stage a reversible preview for human review. '+editUnits+' Supply a fresh requestId. Retry an identical request with the same ID. No playback or commit.',
      inputSchema:object({revision,requestId:{type:'string',pattern:token.source},edits})
    }
  ];

  const messages = {
    UNKNOWN_METHOD:'Use a listed Studio measurement, get_session or propose_mix.',
    INVALID_REGION:'Use timeline seconds within the song, for a section of 0.1 to 60 seconds.',
    INVALID_TRACK:'Read get_session and use distinct, current track IDs.',
    INVALID_ARGUMENTS:'Use only the arguments in this tool’s input schema.',
    INVALID_EDIT:'Check the current track IDs, bounds and fades. Include at least one actual change.',
    STALE_REVISION:'The working mix changed. Read get_session and prepare a new request.',
    REQUEST_ID_CONFLICT:'This request ID already identifies a different proposal.',
    NO_AUDIO:'The working mix has no audio.',
    SESSION_UNAVAILABLE:'The working session is unavailable.',
    RENDER_FAILED:'Studio could not measure this mix.',
    PREVIEW_UNAVAILABLE:'Studio cannot stage a preview right now.'
  };
  class CommandError extends Error {
    constructor(code) { super(messages[code]); this.code = code; }
  }
  function check(condition,code='INVALID_ARGUMENTS') {
    if (!condition) throw new CommandError(code);
  }
  function record(v) {
    if (!v || typeof v !== 'object' || ![null,Object.prototype].includes(Object.getPrototypeOf(v))) return false;
    return Reflect.ownKeys(v).every(k => {
      const d=Object.getOwnPropertyDescriptor(v,k);
      return typeof k === 'string' && d.enumerable && Object.hasOwn(d,'value');
    });
  }
  const matches = (v,pattern) => typeof v === 'string' && pattern.test(v);
  const num = n => Number.isFinite(n) ? n : null;
  const end = t => t.start + (t.out-t.in);
  const duration = mix => Math.max(0,...mix.tracks.map(end));
  const frames = s => Math.round(s*48000);

  // A shared band is a listening cue. Two non-simultaneous notes can have
  // the same frequency, so this list deliberately makes no masking claim.
  function sharedBands(a,b) {
    const levels=new Map(b.spectrum.map(p=>[p.hz,p.db]));
    return a.spectrum.map(p=>({hz:p.hz,trackDb:p.db,otherDb:levels.get(p.hz)}))
      .filter(p=>Number.isFinite(p.trackDb)&&Number.isFinite(p.otherDb)&&
        p.trackDb>=Math.max(-80,a.rms-15)&&p.otherDb>=Math.max(-80,b.rms-15))
      .sort((x,y)=>Math.min(y.trackDb,y.otherDb)-Math.min(x.trackDb,x.otherDb)).slice(0,5);
  }

  // Return closed-vocabulary role hints. Never forward an arbitrary name or path.
  function role(s) {
    if (typeof s !== 'string') return null;
    const words=s.toLowerCase().replace(/[^a-z]+/g,' ').trim().split(' ');
    const roles=['piano','guitar','bass','vocal','vocals','drums','synth','strings','percussion','keys','kick','pad'];
    const seen=roles.filter(x=>words.includes(x));
    return seen.length===1 ? seen[0] : null;
  }
  function sourceStats(stats) {
    return Object.fromEntries(['rms','peak','bass','mid','treble'].map(k=>[k,num(stats?.[k])]));
  }
  function publicSession({mix,revision,selection,range,loop}) {
    const tracks=mix.tracks.map(t=>({
      id:t.id, role:role(t.name), start:t.start, in:t.in, out:t.out, end:end(t),
      ...Object.fromEntries(Object.keys(bounds).map(k=>[k,num(t[k]) ?? 0])),...settings(t,optional),
      mute:!!t.mute, solo:!!t.solo, stats:sourceStats(t.stats)
    }));
    const d=duration(mix);
    const validRange=Array.isArray(range) && range.length===2 && range.every(Number.isFinite)
      && range[0]>=0 && range[1]>=range[0] && range[1]<=d+2/48000;
    return {revision,selection:tracks.some(t=>t.id===selection) ? selection : null,
      range:validRange ? [range[0],range[1]] : [0,d],loop:!!loop&&validRange,
      duration:d,master:{gain:num(mix.master) ?? 0,limit:!!mix.limit,...settings(mix,limiter)},tracks};
  }

  // Normalize both object key order and the order of independent channel edits
  // before comparing retries. Validate before JSON encoding can erase bad inputs.
  function canonical(edits) {
    check(Array.isArray(edits) && edits.length>=1 && edits.length<=65 &&
      Reflect.ownKeys(edits).length===edits.length+1);
    const seen=new Set(), out=[];
    for (let i=0;i<edits.length;i++) {
      const item=Object.getOwnPropertyDescriptor(edits,String(i))?.value;
      check(record(item) && Object.hasOwn(item,'track') && matches(item.track,trackID),'INVALID_EDIT');
      const key=item.track;
      check(!seen.has(key) && Object.keys(item).length>=2,'INVALID_EDIT');
      seen.add(key);
      const fields=key==='master' ? masterControls : controls;
      check(Object.keys(item).every(k=>k==='track' || fields.includes(k)),'INVALID_EDIT');
      const e={track:key};
      for (const k of fields) {
        if (!Object.hasOwn(item,k)) continue;
        const v=item[k];
        check(k==='limit' ? typeof v==='boolean' : Number.isFinite(v) && v>=ranges[k][0] && v<=ranges[k][1],'INVALID_EDIT');
        e[k]=v;
      }
      out.push(e);
    }
    return out.sort((a,b)=>a.track<b.track ? -1 : +(a.track>b.track));
  }
  function validated(edits,{mix,selection}) {
    const ids=new Map(mix.tracks.map((t,i)=>[t.id,i]));
    const translated=edits.map(e=>{
      if (e.track==='master') return e;
      check(ids.has(e.track),'INVALID_EDIT');
      const i=ids.get(e.track),t=mix.tracks[i];
      check((e.fadeIn ?? t.fadeIn ?? 0)+(e.fadeOut ?? t.fadeOut ?? 0)<=t.out-t.in+1e-6,'INVALID_EDIT');
      return {...e,track:'T'+(i+1)};
    });
    let p;
    try { p=window.KFGuide.parse(JSON.stringify({edits:translated}),mix,selection); }
    catch { throw new CommandError('INVALID_EDIT'); }
    // Report the actual rounded values after validation. The private proposal
    // contains track names and media references and stays inside the adapter.
    const changes=[];
    for (const e of edits) {
      const master=e.track==='master', i=ids.get(e.track);
      const read=m=>master ? {gain:m.master,limit:!!m.limit,ceiling:m.ceiling,limiterRelease:m.limiterRelease} : m.tracks[i];
      const before=read(mix), after=read(p.mix), diff={track:e.track};
      for(const k of master ? masterControls : controls)
        if (after[k] !== before[k]) diff[k]=after[k];
      if (Object.keys(diff).length>1) changes.push(diff);
    }
    return {p,changes};
  }

  function create(adapter) {
    check(adapter && ['snapshot','render','offer'].every(k=>typeof adapter[k]==='function'),'SESSION_UNAVAILABLE');
    const receipts=new Map();
    function current(expected) {
      let s;
      try { s=adapter.snapshot(); } catch { throw new CommandError('SESSION_UNAVAILABLE'); }
      check(s && matches(s.revision,token) && Array.isArray(s.mix?.tracks) && s.mix.tracks.length<=64,'SESSION_UNAVAILABLE');
      check(expected===undefined || s.revision===expected,'STALE_REVISION');
      const ids=new Set();
      for (const t of s.mix.tracks) {
        check(t && matches(t.id,trackID) && t.id!=='master' && !ids.has(t.id) &&
          [t.in,t.out,t.start].every(Number.isFinite) && t.out>t.in && t.in>=0 && t.start>=0 &&
          end(t)<=1200.001,'SESSION_UNAVAILABLE');
        ids.add(t.id);
      }
      return s;
    }
    async function measure({mix,revision}) {
      let b, stats;
      try { b=await adapter.render(structuredClone(mix)); }
      catch { throw new CommandError('RENDER_FAILED'); }
      current(revision);
      try {
        const m=window.KFMeter;
        // Yield during long true-peak scans. Abort between blocks if the
        // session closes or the working revision changes.
        const {truePeak,spectrum}=await m.masteringAsync(b,()=>current(revision));
        const loud=m.loudness(b);
        stats={...sourceStats({...loud,...m.bands(b)}),lufs:num(loud.lufs),truePeak:num(truePeak),
          spectrum:spectrum.map(({hz,db})=>({hz:num(hz),db:Number.isFinite(db)?Math.round(db*100)/100:null}))};
      } catch (e) {
        if(e instanceof CommandError) throw e;
        throw new CommandError('RENDER_FAILED');
      }
      check(b.length>0 && Number.isFinite(b.duration) && [1,2].includes(b.numberOfChannels) &&
        b.sampleRate===48000 && [stats.peak,stats.rms,stats.bass,stats.mid,stats.treble].every(Number.isFinite),'RENDER_FAILED');
      current(revision);
      return {revision,duration:b.duration,sampleRate:b.sampleRate,channels:b.numberOfChannels,...stats};
    }
    async function diagnose(s,args) {
      const {start,end,track,other,revision}=args;
      const total=Math.max(...s.mix.tracks.map(t=>frames(t.start)+frames(t.out)-frames(t.in)));
      check([start,end].every(v=>Number.isFinite(v)&&v>=0&&v<=1200.001)&&
        end<=Math.max(duration(s.mix),total/48000)+1e-9&&end-start>=.1-1e-9&&end-start<=60+1e-9,'INVALID_REGION');
      const first=frames(start), last=Math.min(total,frames(end));
      check(last-first>=4800&&last-first<=60*48000,'INVALID_REGION');
      for(const k of ['track','other'])if(Object.hasOwn(args,k))
        check(matches(args[k],trackID)&&s.mix.tracks.some(t=>t.id===args[k]),'INVALID_TRACK');
      check(!other||other!==track,'INVALID_TRACK');
      const preview=Object.hasOwn(args,'edits')?validated(canonical(args.edits),s):null;
      const mix=preview?preview.p.mix:s.mix;
      // Keep the true-peak interpolation context, including samples outside
      // the selection, while bounding the shared buffer. Warm-up stays native.
      const firstFrame=Math.max(0,first-16), frameCount=Math.min(total,last+16)-firstFrame;
      const from=(first-firstFrame)/48000, to=(last-firstFrame)/48000;
      const live=()=>{current(revision);return true;};
      const target={revision,sampleRate:48000,channels:2,stage:track?'isolated':'master',
        ...(preview?{edits:preview.changes}:{})};
      async function read(id){
        const copy=structuredClone(mix);
        if(id){
          // Keep all clips for render length, including any room tail after
          // this clip ends. Nothing is written to the live solo or mute state.
          copy.master=0;copy.limit=false;
          for(const t of copy.tracks){t.solo=false;t.mute=t.id!==id;}
        }
        const buffer=await adapter.render(copy,{firstFrame,frameCount});
        live();
        check(buffer.length===frameCount&&buffer.numberOfChannels===2&&buffer.sampleRate===48000,'RENDER_FAILED');
        const result=await window.KFDiagnostics.measure(buffer,from,to,live,firstFrame/48000);
        live();
        check(result&&Number.isFinite(result.rms),'RENDER_FAILED');
        return {buffer,result};
      }
      try {
        const a=await read(track);
        if(!other)return {...target,...(track?{track}:{}),...a.result};
        // The desktop renderer admits only one offline render at a time.
        const b=await read(other);
        const comparison=await window.KFDiagnostics.overlap(a.buffer,b.buffer,from,to,live);
        live();
        check(comparison,'RENDER_FAILED');
        const levels=({rms,peak,bass,mid,treble,lufs})=>({rms,peak,bass,mid,treble,lufs});
        return {...target,start:a.result.start,end:a.result.end,duration:a.result.duration,
          track,other,trackLevels:levels(a.result),otherLevels:levels(b.result),
          ...comparison,sharedBands:sharedBands(a.result,b.result)};
      } catch(e) {
        if(e instanceof CommandError)throw e;
        throw new CommandError('RENDER_FAILED');
      }
    }
    function stage(s,requestId,edits) {
      const revision=s.revision;
      const signature=JSON.stringify([revision,edits]);
      const prior=receipts.get(requestId);
      if (prior) {
        check(prior.signature===signature,'REQUEST_ID_CONFLICT');
        return {...structuredClone(prior.result),duplicate:true};
      }
      const {p,changes}=validated(edits,s);
      current(revision);
      const result={revision,requestId,status:'staged',duplicate:false,edits:changes,focus:p.focus?.slice() ?? null};
      try { adapter.offer({...p,source:'MCP',revision,requestId}); }
      catch { throw new CommandError('PREVIEW_UNAVAILABLE'); }
      receipts.set(requestId,{signature,result});
      return structuredClone(result);
    }
    async function invoke(name,args={}) {
      try {
        const tool=tools.find(t=>t.name===name);
        check(tool,'UNKNOWN_METHOD');
        check(record(args) && Object.keys(args).every(k=>Object.hasOwn(tool.inputSchema.properties,k)) &&
          tool.inputSchema.required.every(k=>Object.hasOwn(args,k)));
        if(name==='get_session') return publicSession(current());
        check(matches(args.revision,token));
        const s=current(args.revision);
        check(s.mix.tracks.length>0,'NO_AUDIO');
        if(name==='measure_mix') return await measure(s);
        if(['measure_region','measure_track','compare_tracks'].includes(name))return await diagnose(s,args);
        if(name==='measure_preview') {
          // Use the exact proposal validation and rounding without consuming a
          // request ID, touching a staged offer or changing the working mix.
          const {p,changes}=validated(canonical(args.edits),s);
          const stats=await measure({mix:p.mix,revision:s.revision});
          return {...stats,edits:changes};
        }
        check(matches(args.requestId,token));
        return stage(s,args.requestId,canonical(args.edits));
      } catch (e) {
        if (e instanceof CommandError) throw e;
        throw new CommandError('INVALID_ARGUMENTS');
      }
    }
    return Object.freeze({invoke,tools:structuredClone(tools)});
  }
  window.KFCommands=Object.freeze({create,tools:structuredClone(tools)});
})();
