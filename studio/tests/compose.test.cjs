const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const instrument=fs.readFileSync(path.join(__dirname,'../src/instruments.js'),'utf8')
const I=new Function(instrument+';return KFInstrument')()
const ctx={
  createBuffer(numberOfChannels,length,sampleRate){
    const planes=Array.from({length:numberOfChannels},()=>new Float32Array(length))
    return {length,sampleRate,numberOfChannels,getChannelData:i=>planes[i]}
  }
}
function probe(voice='keys'){
  return {...I.blank(120),voice,notes:[{at:240,key:voice==='drums'?36:60,len:480,vel:94}]}
}
test('SMF preserves pitch, velocities, tick locations, kit channel and automation',()=>{
  for(const voice of Object.keys(I.voices)){
    const p=probe(voice)
    p.bars=4;p.bpm=123.45;p.volume=[{at:111,value:0},{at:287,value:99}];p.pan=[{at:0,value:127}]
    const encoded=I.midi(p),decoded=I.parseMidi(encoded)
    assert.equal(decoded.parts.length,1)
    assert.deepEqual(decoded.parts[0].pattern,p)
    assert.equal(decoded.changes,false)
    if(voice==='drums')assert.match(decoded.parts[0].label,/Ch 10 /)
  }
})
test('SMF type 1 reads conductor tempo, running status and zero-velocity release',()=>{
  const prefix=[77,84,104,100,0,0,0,6,0,1,0,2,0,96]
  const track=data=>[77,84,114,107,0,0,0,data.length,...data]
  const tempo=track([0,255,81,3,9,39,192,0,255,47,0])
  const note=track([0,144,60,90,96,60,0,0,255,47,0])
  const {parts}=I.parseMidi(Uint8Array.from([...prefix,...tempo,...note]))
  assert.equal(parts[0].pattern.bpm,100)
  assert.deepEqual(parts[0].pattern.notes,[{at:0,key:60,vel:90,len:480}])
})
test('MIDI chunk bounds and pattern validation reject malformed input before synthesis',()=>{
  const bytes=I.midi(probe())
  for(let i=0;i<bytes.length;i++)assert.throws(()=>I.parseMidi(bytes.slice(0,i)))
  for(const patch of [{voice:'constructor'},{bpm:0},{bars:1.5},{depth:101},{volume:[null]},
      {pan:[{at:3,value:2},{at:3,value:9}]},{notes:[{at:0,key:128,vel:0,len:0}]}])
    assert.throws(()=>I.validate({...probe(),...patch}))
})
test('Each instrument produces deterministic bounded stereo PCM with silent lead and tail',()=>{
  const samples=new Set()
  for(const voice of Object.keys(I.voices)){
    const p=probe(voice),b=I.synth(p,ctx)
    assert.equal(b.length,96000)
    assert.equal(b.sampleRate,48000)
    const a=b.getChannelData(0)
    assert.deepEqual(a,I.synth(p,ctx).getChannelData(0))
    assert.deepEqual(a,b.getChannelData(1))
    assert(a.every(v=>Number.isFinite(v)&&Math.abs(v)<=1))
    assert(!a.subarray(0,12000).some(Boolean))
    assert(a.subarray(12000).some(v=>Math.abs(v)>.01))
    assert(!a.subarray(80000).some(Boolean))
    samples.add(a[12345])
  }
  assert.equal(samples.size,4)
})
test('Controller interpolation, pan isolation, click and count-in remain separate from the saved pattern',()=>{
  const p=probe()
  p.pan=[{at:0,value:127}]
  p.volume=[{at:0,value:0},{at:480,value:120}]
  assert.equal(I.valueAt(p,'volume',240),60)
  assert.equal(I.valueAt(p,'volume',960),120)
  const preview=I.synth(p,ctx,{count:true,click:true})
  assert.equal(preview.length,192000)
  assert(preview.getChannelData(0).subarray(0,48000).some(Boolean))
  const output=I.synth(p,ctx)
  assert.equal(output.length,96000)
  assert(!output.getChannelData(0).some(Boolean))
  assert(output.getChannelData(1).some(Boolean))
})
