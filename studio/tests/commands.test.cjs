// Run with node --test tests/commands.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('../src/analysis.js');
require('../src/diagnostics.js');
require('../src/assistant.js');
require('../src/commands.js');
const {create,tools}=window.KFCommands;

const first='b346ac78-1564-4505-9b15-0a657216018a';
const second='1f01ffcf-ec63-4006-a3a8-4b6ec866644f';
const secret='private-marker';
function channel(id,start) {
  return {
    id,start,in:1,out:19,media:secret+'-raw-data',name:secret+' Piano.wav',path:'/home/'+secret,
    gain:-3,pan:0,low:0,mid:0,high:0,compress:0,space:0,fadeIn:0,fadeOut:0,mute:false,solo:false,
    stats:{bass:-22,mid:-24,treble:-27,peak:-1.2,rms:-19.1,comments:secret}
  };
}
function audio(silent=false) {
  // Simple meter fixture. No source recordings required.
  const data=new Float32Array(48000);
  if (!silent) for(let i=0;i<data.length;i++) data[i]=0.25*Math.sin(2*Math.PI*i/48);
  return {numberOfChannels:2,length:data.length,duration:1,sampleRate:48000,
    getChannelData(){return data;},comments:secret};
}
function fixture() {
  const s={
    revision:'session_12:3',selection:second,range:[14,21],loop:true,notes:secret,
    mix:{master:-1,limit:false,title:secret,tracks:[channel(first,0),channel(second,17)]}
  };
  const offered=[],renders=[];
  const adapter={snapshot:()=>s,render:async mix=>{renders.push(mix);return audio();},
    offer:p=>offered.push(p),
    apply:()=>assert.fail(),play:()=>assert.fail(),export:()=>assert.fail()};
  const c=create(adapter);
  return {s,adapter,offered,renders,...c};
}
const proposal = (edits,requestId='request-7',revision='session_12:3') => ({
  revision,requestId,edits:edits || [{track:first,fadeOut:1},{track:second,fadeIn:1},{track:'master',limit:true}]
});
async function rejected(promise,code) {
  await assert.rejects(promise,e=>{
    assert.ok(e instanceof Error);
    assert.equal(e.code,code);
    assert.ok(!e.message.includes(secret));
    return true;
  });
}
test('tool definitions have exactly the advertised permissions',()=>{
  const c=fixture();
  assert.deepEqual(c.tools.map(t=>t.name),['get_session','measure_mix','measure_preview','measure_region','measure_track','compare_tracks','propose_mix']);
  assert.deepEqual(c.tools,tools);
  assert.deepEqual(c.tools.map(t=>t.inputSchema.required),[[],['revision'],['revision','edits'],
    ['revision','start','end'],['revision','start','end','track'],['revision','start','end','track','other'],
    ['revision','requestId','edits']]);
  assert.ok(c.tools.every(t=>t.description && t.inputSchema.additionalProperties===false));
  assert.deepEqual(JSON.parse(JSON.stringify(c.tools)),c.tools);
  c.tools.length=0;
  assert.equal(fixture().tools.length,7);
});
test('session reports stable IDs and only public, copied data',async()=>{
  const {invoke,s,renders,offered}=fixture();
  const r=await invoke('get_session',{});
  assert.equal(r.revision,s.revision);
  assert.equal(r.duration,35);
  assert.equal(r.tracks[0].id,first);
  assert.equal(r.tracks[0].role,'piano');
  assert.equal(r.tracks[1].end,35);
  assert.equal(r.tracks[1].gain,-3);
  assert.equal(r.tracks[1].stats.rms,-19.1);
  assert.equal(r.selection,second);
  assert.deepEqual(r.range,[14,21]);
  assert.equal(r.loop,true);
  assert.deepEqual(r.master,{gain:-1,limit:false});
  assert.ok(!JSON.stringify(r).includes(secret));
  r.tracks[0].stats.peak=8;
  r.range[0]=0;
  assert.equal(s.mix.tracks[0].stats.peak,-1.2);
  assert.deepEqual(s.range,[14,21]);
  s.mix.tracks[0].stats.peak=secret;
  s.selection=secret;
  s.range=[secret,4];
  assert.ok(!JSON.stringify(await invoke('get_session',{})).includes(secret));
  assert.equal(renders.length+offered.length,0);
});
test('advanced settings survive measure, proposal and readback without activating absent controls',async()=>{
  const {invoke,s,renders,offered}=fixture();
  const edits=[{track:first,lowHz:30,midHz:12000,highHz:8000,lowQ:.3,midQ:4,highQ:.9,
    threshold:0,ratio:4,attack:.1,release:1000,compress:20},{track:'master',limit:true,ceiling:0,limiterRelease:10}];
  const before=structuredClone(s);
  const preview=await invoke('measure_preview',{revision:s.revision,edits});
  assert.deepEqual(preview.edits,edits);
  await invoke('propose_mix',proposal(preview.edits));
  assert.deepEqual(s,before);
  assert.deepEqual(offered[0].mix,renders[0]);
  s.mix=offered[0].mix;
  const snapshot=await invoke('get_session',{});
  for(const {track,...fields} of edits){
    const item=track==='master'?snapshot.master:snapshot.tracks[0];
    for(const [k,v] of Object.entries(fields))assert.equal(item[k],v);
  }
  assert.ok(!('threshold' in snapshot.tracks[1]));
  assert.ok(!('ceiling' in snapshot.tracks[0]));
  assert.ok(!JSON.stringify(snapshot).includes(secret));
});
test('advanced candidates reject wrong channels and unsafe ranges before rendering',async()=>{
  const {invoke,s,renders}=fixture();
  for(const edit of [{threshold:1},{ratio:0},{lowQ:.29},{highHz:20001},{attack:0},{release:1001},
    {ceiling:-2},{track:'master',attack:1},{track:'master',ceiling:-13},{track:'master',limiterRelease:50}]){
    await rejected(invoke('measure_preview',{revision:s.revision,edits:[{track:first,...edit}]}),'INVALID_EDIT');
  }
  assert.equal(renders.length,0);
});
test('mix analysis uses a copy and returns only serialized measurements',async()=>{
  const {invoke,s,renders,offered,adapter}=fixture();
  const m=await invoke('measure_mix',{revision:s.revision});
  assert.equal(m.revision,s.revision);
  assert.equal(m.channels,2);
  assert.equal(m.sampleRate,48000);
  assert.equal(m.duration,1);
  assert.ok(Math.abs(m.peak+12.041)<.01 && Math.abs(m.rms+15.051)<.01);
  assert.ok([m.lufs,m.bass,m.mid,m.treble].every(Number.isFinite));
  assert.ok(Number.isFinite(m.truePeak) && m.truePeak >= m.peak-1e-4);
  assert.ok(m.spectrum.length && m.spectrum.length<=64);
  assert.ok(m.spectrum.every(({hz,db})=>hz>0 && (db===null || Number.isFinite(db))));
  assert.ok(m.spectrum.some(({hz,db})=>hz===1000 && Number.isFinite(db)));
  assert.ok(!JSON.stringify(m).includes(secret));
  assert.deepEqual(JSON.parse(JSON.stringify(m)),m);
  assert.notEqual(renders[0].tracks,s.mix.tracks);
  assert.deepEqual(renders[0],s.mix);
  assert.equal(offered.length,0);
  adapter.render=async()=>audio(true);
  const silent=await invoke('measure_mix',{revision:s.revision});
  assert.equal(silent.lufs,null);
  assert.equal(silent.truePeak,null);
  assert.ok(silent.spectrum.every(({db})=>db===null));
});
test('preview measures the validated candidate, never stages it, and matches a later proposal',async()=>{
  const {invoke,s,renders,offered}=fixture();
  const {revision,edits}=proposal([{track:first,fadeOut:1.0002},{track:second,fadeIn:1},{track:'master',gain:-3}]);
  const before=structuredClone(s);
  const result=await invoke('measure_preview',{revision,edits});
  assert.equal(result.revision,revision);
  assert.equal(result.requestId,undefined);
  assert.ok([result.lufs,result.peak,result.truePeak,result.rms].every(Number.isFinite));
  assert.ok(result.spectrum.length>0);
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.equal(renders.length,1);
  assert.equal(renders[0].master,-3);
  assert.equal(renders[0].tracks[0].fadeOut,1);
  assert.equal(renders[0].tracks[1].fadeIn,1);
  assert.deepEqual(s,before);
  assert.equal(offered.length,0);
  const staged=await invoke('propose_mix',proposal(result.edits));
  assert.equal(staged.duplicate,false);
  assert.deepEqual(staged.edits,result.edits);
  assert.equal(offered.length,1);
  assert.deepEqual(offered[0].mix,renders[0]);
  const earlier=structuredClone(offered);
  await invoke('measure_preview',{revision,edits:[{track:'master',gain:-6}]});
  assert.equal(renders[1].master,-6);
  assert.equal(renders[1].tracks[0].fadeOut,0);
  assert.deepEqual(s,before);
  assert.deepEqual(offered,earlier);
  assert.ok((await invoke('propose_mix',proposal(result.edits))).duplicate);
});
test('proposals map stable IDs to current track order and stage once without playing or applying',async()=>{
  const {invoke,s,renders,offered}=fixture();
  s.mix.tracks.reverse();
  const before=structuredClone(s);
  const reply=await invoke('propose_mix',proposal());
  assert.equal(offered.length,1);
  assert.deepEqual(s,before);
  assert.equal(renders.length,0);
  const p=offered[0];
  assert.equal(p.source,'MCP');
  assert.equal(p.revision,s.revision);
  assert.equal(p.requestId,'request-7');
  assert.equal(p.mix.tracks[0].fadeIn,1);
  assert.equal(p.mix.tracks[1].fadeOut,1);
  assert.equal(p.mix.limit,true);
  assert.deepEqual(p.focus,[14,21]);
  assert.equal(reply.status,'staged');
  assert.equal(reply.duplicate,false);
  assert.ok(reply.edits.some(e=>e.track===first && e.fadeOut===1));
  assert.deepEqual(reply.focus,p.focus);
  assert.ok(!JSON.stringify(reply).includes(secret));
  assert.deepEqual(JSON.parse(JSON.stringify(reply)),reply);
});
test('idempotent concurrent retries tolerate reordered edits and keys, reject ID reuse',async()=>{
  const {invoke,s,offered}=fixture();
  const a=proposal([{track:first,pan:0.1,high:-2},{track:second,space:12}]);
  const b=proposal([{space:12,track:second},{high:-2,pan:0.1,track:first}]);
  const [x,y]=await Promise.all([invoke('propose_mix',a),invoke('propose_mix',b)]);
  assert.equal(x.duplicate,false);
  assert.equal(y.duplicate,true);
  x.edits.length=0;
  assert.equal((await invoke('propose_mix',b)).edits.length,2);
  await rejected(invoke('propose_mix',proposal()),'REQUEST_ID_CONFLICT');
  s.revision='session_12:4';
  await rejected(invoke('propose_mix',b),'STALE_REVISION');
  await rejected(invoke('propose_mix',{...b,revision:s.revision}),'REQUEST_ID_CONFLICT');
  assert.equal(offered.length,1);
});
test('strict method names, parameters, request IDs and edit shapes',async()=>{
  const {invoke,s,offered,renders}=fixture();
  for (const method of ['play','apply','render','export','constructor','__proto__',null])
    await rejected(invoke(method,{}),'UNKNOWN_METHOD');
  for (const args of [{apply:true},null,[],new Date(),Object.create({command:true}),{[Symbol()]:1}])
    await rejected(invoke('get_session',args),'INVALID_ARGUMENTS');
  for (const args of [{},{revision:4},{revision:s.revision,notes:secret}])
    await rejected(invoke('measure_mix',args),'INVALID_ARGUMENTS');
  for (const args of [proposal(),{revision:s.revision},{revision:s.revision,edits:[]}])
    await rejected(invoke('measure_preview',args),'INVALID_ARGUMENTS');
  for (const args of [proposal([],''),proposal(null,'a/b'),proposal(null,'x'.repeat(129)),proposal([]),
    proposal(new Array(66).fill({track:first,pan:-1})),{...proposal(),commit:true}])
    await rejected(invoke('propose_mix',args),'INVALID_ARGUMENTS');
  const unsafeGetter={track:first};
  Object.defineProperty(unsafeGetter,'pan',{enumerable:true,get:()=>assert.fail()});
  for (const edit of [{track:'T1',gain:3},{track:'master',space:1},{track:'master',limit:1},
    {track:first,pan:'0.2'},{track:first,high:12.1},{track:first,compress:101},{track:first,gain:NaN},
    {track:first,space:Infinity},{track:first,gain:undefined},{track:first,fadeIn:10,fadeOut:10},
    {track:first,fadeOut:-1},{track:first,gain:-3},{track:first,mute:true},{track:first,start:5},
    {track:first,apply:true},{track:first},{track:first,notes:secret},null,unsafeGetter,
    JSON.parse('{"track":"master","gain":1,"__proto__":{}}')]) {
    await rejected(invoke('propose_mix',proposal([edit])),'INVALID_EDIT');
    await rejected(invoke('measure_preview',{revision:s.revision,edits:[edit]}),'INVALID_EDIT');
  }
  await rejected(invoke('propose_mix',proposal([{track:first,pan:0.5},{track:first,gain:1}])),'INVALID_EDIT');
  assert.equal(offered.length+renders.length,0);
});
test('revision checked before work, after await and immediately before offering',async()=>{
  const {s,adapter,invoke,renders,offered}=fixture();
  const {edits}=proposal();
  await rejected(invoke('measure_mix',{revision:'old'}),'STALE_REVISION');
  await rejected(invoke('measure_preview',{revision:'old',edits}),'STALE_REVISION');
  await rejected(invoke('propose_mix',{...proposal(),revision:'old'}),'STALE_REVISION');
  assert.equal(renders.length,0);
  const action=invoke('measure_mix',{revision:s.revision});
  const candidate=invoke('measure_preview',{revision:s.revision,edits});
  s.revision='changed';
  await rejected(action,'STALE_REVISION');
  await rejected(candidate,'STALE_REVISION');
  let calls=0;
  adapter.snapshot=()=>({...s,revision:++calls<=2 ? 'changed' : 'newer'});
  await rejected(invoke('measure_preview',{revision:s.revision,edits}),'STALE_REVISION');
  calls=0;
  adapter.snapshot=()=>({...s,revision:++calls===1 ? 'changed' : 'newer'});
  await rejected(invoke('propose_mix',{...proposal(),revision:s.revision}),'STALE_REVISION');
  assert.equal(offered.length,0);
});
test('failures are sanitized and a rejected offer does not reserve its ID',async()=>{
  const {s,adapter,invoke,offered}=fixture();
  const fail=()=>{throw Error(secret);};
  const stage=adapter.offer;
  adapter.offer=fail;
  await rejected(invoke('propose_mix',proposal()),'PREVIEW_UNAVAILABLE');
  adapter.offer=stage;
  await invoke('propose_mix',proposal());
  assert.equal(offered.length,1);
  adapter.render=fail;
  await rejected(invoke('measure_mix',{revision:s.revision}),'RENDER_FAILED');
  await rejected(invoke('measure_preview',{revision:s.revision,edits:proposal().edits}),'RENDER_FAILED');
  s.mix.tracks.length=0;
  assert.equal((await invoke('get_session',{})).duration,0);
  await rejected(invoke('measure_mix',{revision:s.revision}),'NO_AUDIO');
  await rejected(invoke('measure_preview',{revision:s.revision,edits:proposal().edits}),'NO_AUDIO');
  await rejected(invoke('propose_mix',proposal()),'NO_AUDIO');
  adapter.snapshot=fail;
  await rejected(invoke('get_session',{}),'SESSION_UNAVAILABLE');
});

function windowFixture(){
  const f=fixture();
  f.s.mix.tracks[0].mute=true;
  f.s.mix.tracks[1].solo=true;
  f.s.mix.limit=true;
  f.adapter.render=async (mix,{firstFrame,frameCount})=>{
    f.renders.push({mix,firstFrame,frameCount});
    const data=new Float32Array(frameCount);
    const gain=10**(mix.master/20);
    const sign=!mix.tracks[0].mute?1:-1;
    for(let i=0;i<frameCount;i++)data[i]=sign*gain*.25*Math.sin(2*Math.PI*(firstFrame+i)/48);
    return {numberOfChannels:2,length:frameCount,duration:frameCount/48000,sampleRate:48000,
      getChannelData:()=>data,private:secret};
  };
  return {...f,span:{revision:f.s.revision,start:17,end:18}};
}
test('regional candidate and track isolation honor time, context, privacy and session state',async()=>{
  const {s,invoke,span,renders,offered}=windowFixture(), original=structuredClone(s);
  const a=await invoke('measure_region',span);
  assert.deepEqual(renders[0],{mix:original.mix,firstFrame:17*48000-16,frameCount:48032});
  assert.ok(a.peakTime>=17&&a.peakTime<18);
  assert.equal(a.start,17);assert.equal(a.end,18);
  assert.equal(a.stage,'master');assert.equal(a.edits,undefined);
  const b=await invoke('measure_region',{...span,edits:[{track:'master',gain:-4.0001}]});
  assert.ok(Math.abs(a.rms-b.rms-3)<1e-4);
  assert.deepEqual(b.edits,[{track:'master',gain:-4}]);
  const isolated=await invoke('measure_track',{...span,track:first,edits:[{track:first,low:4}]});
  const copy=renders[2].mix;
  assert.equal(isolated.stage,'isolated');assert.equal(isolated.track,first);
  assert.ok(!copy.limit&&copy.master===0&&copy.tracks.every(t=>!t.solo));
  assert.ok(!copy.tracks[0].mute&&copy.tracks[1].mute);
  assert.equal(copy.tracks[0].low,4);
  const pair=await invoke('compare_tracks',{...span,track:first,other:second});
  assert.equal(pair.correlation,-1);
  assert.equal(pair.sumVsPowerDb,-120);
  assert.equal(pair.sharedBands[0].hz,1000);
  assert.ok(pair.sharedBands.length<=5);
  assert.ok(!JSON.stringify([a,b,isolated,pair]).includes(secret));
  assert.deepEqual(s,original);assert.equal(offered.length,0);
  await invoke('measure_region',{...span,start:0,end:.1});
  assert.equal(renders.at(-1).firstFrame,0);
  await invoke('measure_region',{...span,start:34.9,end:35});
  assert.equal(renders.at(-1).frameCount,4816);
});
test('invalid windows, track IDs, unsafe edits, stale revisions and interrupted comparisons fail closed',async()=>{
  const {invoke,span,renders,offered,s,adapter}=windowFixture();
  for(const patch of [{start:NaN},{start:true},{start:-1},{start:18},{end:36},{end:17.000001}])
    await rejected(invoke('measure_region',{...span,...patch}),'INVALID_REGION');
  await rejected(invoke('measure_region',{...span,requestId:'x'}),'INVALID_ARGUMENTS');
  await rejected(invoke('measure_track',{...span,track:'nope'}),'INVALID_TRACK');
  await rejected(invoke('measure_track',{...span,track:undefined}),'INVALID_TRACK');
  await rejected(invoke('compare_tracks',{...span,track:first,other:first}),'INVALID_TRACK');
  await rejected(invoke('measure_region',{...span,edits:[{track:first,pan:7}]}),'INVALID_EDIT');
  await rejected(invoke('measure_region',{...span,revision:'old'}),'STALE_REVISION');
  assert.equal(renders.length,0);
  const job=invoke('compare_tracks',{...span,track:first,other:second});
  s.revision='next';await rejected(job,'STALE_REVISION');
  assert.equal(renders.length,1);assert.equal(offered.length,0);
  adapter.render=async()=>{throw Error(secret);};
  await rejected(invoke('measure_region',{...span,revision:'next'}),'RENDER_FAILED');
});

test('the frame-aligned end returned by the editor is accepted at subframe clip boundaries',async()=>{
  const {invoke,s,span}=windowFixture();
  s.mix.tracks[1].start+=.000017;
  s.range=[34,35+1/48000];
  const info=await invoke('get_session');
  assert.deepEqual(info.range,s.range);
  const result=await invoke('measure_region',{...span,start:info.range[0],end:info.range[1]});
  assert.equal(result.end,s.range[1]);
});
