// Exercise real WAV encoding and recording transfer without opening a device.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
global.window={}
require('../src/native.js')
const source=fs.readFileSync(require.resolve('../src/recording.js'),'utf8')

function fixture(){
  const engine=Object.create(window.KFNativeAudio.prototype)
  engine.ctx={createBuffer(numberOfChannels,length,sampleRate){
    const data=new Float32Array(length)
    return {length,numberOfChannels,sampleRate,getChannelData:()=>data}
  }}
  const active=new Map()
  const context={engine,mix:{tracks:[]},activeMedia:()=>active,MEDIA_BUDGET:320*1024**2,measure:()=>({})}
  vm.runInNewContext(source,context)
  return {...context,active}
}

test('Recording is limited by remaining time and project bytes across all inputs',()=>{
  const {recordingPlan,active,MEDIA_BUDGET}=fixture()
  assert.equal(recordingPlan('1',0).capacity,1200*48000)
  assert.equal(recordingPlan('1',1199).capacity,48000)
  assert.throws(()=>recordingPlan('1',1199.01))
  const count=8
  active.set('file',{raw:{byteLength:MEDIA_BUDGET-(48001*3+45)*count}})
  assert.equal(recordingPlan('1,2,3,4,5,6,7,8',0).capacity,48001)
})

test('Bounded recording reads preserve offsets, odd tails and 24-bit WAV encoding',async()=>{
  const {engine,readRecording}=fixture()
  const calls=[],progress=[]
  engine.request=async(op,{channel,offset,frames},transfer)=>{
    assert.equal(op,'recordRead')
    assert.equal(channel,2)
    calls.push([offset,frames])
    const data=Float32Array.from({length:frames},(_,i)=>Math.sin((offset+i)/1000))
    transfer({frames,channels:1},data)
    data.fill(NaN) // Shared memory is released as soon as the callback returns.
  }
  const {buffer,raw}=await readRecording(2,96001,n=>progress.push(n))
  assert.deepEqual(calls,[[0,48000],[48000,48000],[96000,1]])
  assert.equal(progress.at(-1),1)
  assert.equal(buffer.getChannelData(0)[96000],Math.fround(Math.sin(96)))
  assert.deepEqual(Buffer.from(raw),Buffer.from(await engine.wav(buffer,true).arrayBuffer()))
  engine.request=async(op,args,transfer)=>transfer({frames:args.frames,channels:1},new Float32Array(3))
  await assert.rejects(readRecording(2,481,()=>{}),/Unexpected recording block/)
})
