// Run with node --test tests/assistant.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('../src/assistant.js');
const {local,parse,prompt} = window.KFGuide;
function clip(n,start,rms) {
  return {id:'private-id'+n,media:'private-media'+n,name:'private-name'+n+'.wav',start,in:0,out:18,
    fadeIn:0,fadeOut:0,gain:0,pan:0,mute:false,solo:false,low:0,mid:0,high:0,stats:{rms,peak:-2}};
}
const original = {tracks:[clip(0,0,-19),clip(1,17,-15)],master:-1};
function ask(text,mix=original,index=0) {
  const before = structuredClone(mix);
  const response = local(text,mix,mix.tracks[index]?.id);
  assert.deepEqual(mix,before);
  assert.notEqual(response.mix,mix);
  assert.ok(response.changes.length);
  assert.ok(response.title);
  return response;
}
test('linear seam at 17 s retains all timing, editable state and level',()=>{
  const {mix,focus} = ask('Smooth the join');
  const expected = structuredClone(original);
  expected.tracks[0].fadeOut=1;
  expected.tracks[1].fadeIn=1;
  assert.deepEqual(mix,expected);
  assert.deepEqual(focus,[14,21]);
  assert.throws(()=>ask('Crossfade',mix),/already/);
  assert.deepEqual(ask('Fade out the ending',mix).focus,[30,35]);
  assert.deepEqual(ask('Fade in 2s',mix).focus,[0,5]);
  const layered = structuredClone(original);
  layered.tracks[1].start=0;
  assert.throws(()=>ask('Smooth the join',layered),/Overlap/);
  layered.tracks.push(clip(2,17,-25),clip(3,34,-23));
  assert.deepEqual(ask('Smooth the join',layered,3).focus,[31,38]);
});
test('RMS matching uses source RMS and current gain, ignores silent and muted clips',()=>{
  const session = structuredClone(original);
  session.tracks[0].gain=-2;
  session.tracks.push(clip(2,0,-Infinity),{...clip(3,0,-60),mute:true});
  const {mix,focus}=ask('Match levels',session);
  assert.deepEqual(mix.tracks.map(t=>t.gain),[-2,-6,0,0]);
  assert.equal(focus,null);
  session.tracks[0].solo=true;
  assert.throws(()=>ask('Match levels',session),/two/);
});
test('local text commands scope gain, EQ, fades and pan',()=>{
  const warm = ask('Warm up the mix').mix;
  assert.deepEqual(warm.tracks.map(t=>[t.low,t.mid,t.high]),[[1.5,0,-1.5],[1.5,0,-1.5]]);
  assert.deepEqual(ask('Lower this track 3 dB',original,1).mix.tracks.map(t=>t.gain),[0,-3]);
  assert.equal(ask('Boost highs by 0.5 dB').mix.tracks[0].high,0.5);
  assert.equal(ask('Lower the master 2 dB').mix.master,-3);
  assert.equal(ask('Lower master 1').mix.master,-2);
  assert.equal(ask('Raise track 2 by 3dB').mix.tracks[1].gain,3);
  assert.deepEqual(ask('Fade out the ending').mix.tracks.map(t=>t.fadeOut),[0,2]);
  assert.equal(ask('Fade out over 3.5 seconds').mix.tracks[1].fadeOut,3.5);
  assert.equal(ask('Fade in 1s').mix.tracks[0].fadeIn,1);
  assert.equal(ask('Pan this track left 20%').mix.tracks[0].pan,-0.2);
  assert.throws(()=>ask('Send it to my phone'),/Try/);
  assert.throws(()=>ask('Lower this track 3 dB', original,7),/Select/);
});
test('prompt leaves filenames, media, internal IDs and unrelated properties private',()=>{
  const withExtra = structuredClone(original);
  withExtra.tracks[0].stats.notes = 'private-spoken-words';
  withExtra.tracks[0].raw = 'private-binary-audio';
  const info=prompt('Lower private-name1.wav',withExtra,'private-id1');
  assert.doesNotMatch(info,/private-/);
  const request=JSON.parse(info.split('\n').at(-1));
  assert.equal(request.selected,'T2');
  assert.equal(request.request,'Lower T2');
  assert.equal(request.tracks[0].sourceRms,-19);
});
test('validated JSON and manual crossfade give the same settings',()=>{
  const raw='{"edits":[{"track":"T1","fadeOut":1},{"track":"T2","fadeIn":1}]}';
  const model=parse('```json\n'+raw+'\n```',original,'private-id0');
  const manual=ask('Smooth the join');
  assert.deepEqual(model.mix,manual.mix);
  assert.deepEqual(model.focus,manual.focus);
  const mix=parse('{"edits":[{"track":"master","gain":-6},{"track":"T2","pan":0.35}]}',original).mix;
  assert.equal(mix.master,-6);
  assert.equal(mix.tracks[1].pan,0.35);
});
test('bad replies do nothing, including mixed valid and invalid edits',()=>{
  const before = structuredClone(original);
  for (const patch of [{gain:"-2"},{gain:true},{gain:13},{gain:-61},{track:"T0",gain:1},{track:"master",pan:0.5},
    {pan:1.1},{fadeOut:-2},{fadeIn:10,fadeOut:9},{low:13},{high:null},{mute:true},{start:1},{media:'url'},{name:'renamed'},
    {action:'export'},{prompt:'fetch()'},{constructor:{}},{toString:'value'},{gain:{}},{track:"T1",high:1}]) {
    const bad = {edits:[{track:'T1',gain:-5},{track:'T2',...patch}]};
    assert.throws(()=>parse(JSON.stringify(bad),original));
  }
  for(const raw of ['not-json','null','1','[]','```'+' '.repeat(31000)+'x','{"edits":[]}','{"edits":[{"track":"T1","gain":1e999}]}',
    '{"edits":[{"track":"T1","__proto__":{},"low":2}]}','{"edits":[{"track":"T1","gain":2}],"export":true}',
    'x'.repeat(33000)]) assert.throws(()=>parse(raw,original));
  assert.deepEqual(original,before);
});

test('session mix handles adjoining excerpts of the same stereo recording',()=>{
  const session = structuredClone(original);
  session.master=0;
  session.limit=false;
  session.tracks.forEach((t,i)=>Object.assign(t,{
    media:'fox',in:i?26:9,out:i?44:27,gain:-1,compress:0,space:0,
    stats:{rms:-17.6,peak:-3.9,bass:-18.68,mid:-25.38,treble:-29.81}
  }));
  const {mix,focus}=ask('Mix the session',session);
  assert.deepEqual(focus,[14,21]);
  assert.equal(mix.tracks[0].fadeOut,1);
  assert.equal(mix.tracks[1].fadeIn,1);
  assert.equal(mix.limit,true);
  assert.ok(mix.master > 0 && mix.master <= 3);
  assert.ok(mix.tracks.every(t=>t.gain===0 && t.low===-1 && t.compress===10 && t.space===0));
  assert.throws(()=>ask('Mix the session',mix),/already/);
});
test('whole-session plan balances stems and protects master without crossfading layers',()=>{
  const stems={tracks:['Piano','Bass','Lead Vocal','Guitar'].map((name,i)=>({
    ...clip(i,0,i ? -14 : -20),name,space:0,compress:0
  })),master:0,limit:false};
  const {mix,focus}=ask('Mix and master my song',stems);
  assert.ok(mix.limit && mix.master < 0);
  assert.equal(focus,null);
  assert.ok(mix.tracks[0].space>0 && mix.tracks[0].pan<0 && mix.tracks[0].low<0);
  assert.ok(mix.tracks[1].compress>0 && mix.tracks[1].space===0);
  assert.ok(mix.tracks[0].gain>mix.tracks[1].gain);
  assert.ok(mix.tracks[2].gain>mix.tracks[1].gain);
  assert.ok(mix.tracks[3].pan>0);
  const master=ask('Master the mix',stems).mix;
  assert.deepEqual(master.tracks,stems.tracks);
  assert.ok(master.limit && master.master<0);
  assert.equal(ask('Master the mix',{...stems,master:-40}).mix.master,-37);
  stems.tracks[0].mute=true;
  assert.deepEqual(ask('Mix the session',stems).mix.tracks[0],stems.tracks[0]);
  stems.tracks[1].solo=true;
  assert.throws(()=>ask('Mix the session',stems),/solo/);
});
test('natural language bass, treble, instrument and spatial commands respect scope',()=>{
  const stems=structuredClone(original);
  stems.tracks[0].name='01_GrandPiano.wav';
  stems.tracks[1].name='02-Bass guitar';
  assert.deepEqual(ask('make the bass heavier',stems).mix.tracks.map(t=>t.low),[0,2]);
  assert.deepEqual(ask('make the bass heavier').mix.tracks.map(t=>t.low),[2,2]);
  assert.deepEqual(ask('soften the high frequencies',stems).mix.tracks.map(t=>t.high),[-2,-2]);
  assert.deepEqual(ask('give the piano more space',stems,1).mix.tracks.map(t=>t.space||0),[15,0]);
  assert.throws(()=>ask('give the piano more space'),/piano stem/);
  assert.equal(ask('add space').mix.tracks[0].space,15);
  assert.equal(ask('compress this track',stems,1).mix.tracks[1].compress,20);
});
test('quick mix, mastering and private prompts preserve existing processing modes',()=>{
  const session=structuredClone(original);
  const track={lowHz:140,midHz:800,highHz:7000,lowQ:.8,midQ:1.8,highQ:.5,
    threshold:-22,ratio:3,attack:7,release:110,compress:35};
  Object.assign(session.tracks[0],track);
  Object.assign(session,{ceiling:-1.5,limiterRelease:250,limit:true});
  const snapshot=JSON.parse(prompt('Balance tracks',session).split('\n').at(-1));
  assert.ok(!('threshold' in snapshot.tracks[1]));
  for(const state of [snapshot,ask('Mix the session',session).mix,ask('Master the mix',session).mix]){
    for(const [key,value] of Object.entries(track))assert.equal(state.tracks[0][key],value);
    const master=state===snapshot?state.master:state;
    assert.equal(master.ceiling,-1.5);
    assert.equal(master.limiterRelease,250);
  }
});
test('role and band context, JSON dynamics controls and master protection stay bounded',()=>{
  const stems=structuredClone(original);
  Object.assign(stems.tracks[0],{name:'my_private-piano.wav',compress:5,space:7});
  Object.assign(stems.tracks[0].stats,{bass:-24,mid:-30,treble:-43});
  const info=prompt('Mix the session',stems);
  assert.doesNotMatch(info,/private/);
  const settings=JSON.parse(info.split('\n').at(-1));
  const t=settings.tracks[0];
  assert.deepEqual([t.role,t.compress,t.space,t.bass,t.midBand,t.treble],['piano',5,7,-24,-30,-43]);
  const {mix}=parse('{"edits":[{"track":"T1","space":25,"compress":12.5},{"track":"master","limit":true}]}',stems);
  assert.equal(mix.limit,true);
  assert.equal(mix.master,stems.master);
  assert.equal(mix.tracks[0].space,25);
  assert.equal(mix.tracks[0].compress,12.5);
  for (const patch of [{space:101},{compress:-1},{compress:'30'},{limit:true},{track:'master',compress:1},{track:'master',limit:1},{track:'master',limit:'true'}])
    assert.throws(()=>parse(JSON.stringify({edits:[{track:'T1',...patch}]}),stems));
});
