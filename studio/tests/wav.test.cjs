// Exercise the WebView2 adapter's WAV writer without opening an audio device.
const {test} = require('node:test')
const assert = require('node:assert/strict')
global.window = {}
require('../src/native.js')
require('../src/analysis.js')
const adapter = Object.create(window.KFNativeAudio.prototype)

async function encode(channels, mono) {
  const wav = adapter.wav({
    length: channels[0].length, numberOfChannels: channels.length,
    sampleRate: 48000, getChannelData: i => channels[i]
  }, mono)
  const bytes = Buffer.from(await wav.arrayBuffer())
  const stride = mono ? 3 : 6
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8)
  assert.equal(bytes.readUInt16LE(20), 1)
  assert.equal(bytes.readUInt16LE(22), stride / 3)
  assert.equal(bytes.readUInt32LE(24), 48000)
  assert.equal(bytes.readUInt32LE(28), 48000 * stride)
  assert.equal(bytes.readUInt16LE(32), stride)
  assert.equal(bytes.readUInt16LE(34), 24)
  assert.equal(bytes.readUInt32LE(40), channels[0].length * stride)
  return bytes.subarray(44)
}

test('Capture emits one signed 24-bit channel and pads only odd-sized data', async () => {
  const odd = await encode([[-1, 0, 1]], true)
  assert.deepEqual([...odd], [0, 0, 128, 0, 0, 0, 255, 255, 127, 0])
  const even = await encode([[0.25, -0.25]], true)
  assert.deepEqual([...even], [0, 0, 32, 0, 0, 224])
})

test('The default export remains interleaved stereo, duplicating mono sources', async () => {
  const stereo = await encode([[0.5, 0], [-0.5, 1]])
  assert.deepEqual([...stereo], [0, 0, 64, 0, 0, 192, 0, 0, 0, 255, 255, 127])
  assert.deepEqual([...await encode([[-0.5]])], [0, 0, 192, 0, 0, 192])
})

test('Session PCM reads are exact for mono and stereo, including partial channel copies', async () => {
  for (const width of [2,3]) for (const channels of [1,2]) {
    const scale = 2**(8*width-1), stride = channels*width
    const samples = [-scale,-1,0,1,scale-1]
    const size = samples.length*stride
    const wav = Buffer.alloc(44+size+size%2)
    wav.set(adapter.wavHeader(samples.length,48000,channels===1))
    wav.writeUInt32LE(wav.length-8,4)
    wav.writeUInt32LE(48000*stride,28)
    wav.writeUInt16LE(stride,32)
    wav.writeUInt16LE(width*8,34)
    wav.writeUInt32LE(size,40)
    const planes = []
    for (let ch=0;ch<channels;ch++) {
      const values = ch ? samples.slice().reverse() : samples
      values.forEach((v,i) => wav.writeIntLE(v,44+stride*i+width*ch,width))
      planes.push(Float32Array.from(values,v=>v/scale))
    }
    const before = Buffer.from(wav)
    const source = await adapter.decodeSource(wav.buffer)
    assert.equal(source.length,samples.length)
    assert.equal(source.duration,samples.length/48000)
    assert.equal(source.numberOfChannels,channels)
    for (let ch=0;ch<channels;ch++) {
      assert.deepEqual(source.getChannelData(ch),planes[ch])
      const out = new Float32Array(4).fill(7)
      source.copyFromChannel(out,ch,2)
      assert.deepEqual([...out],[...planes[ch].slice(2),7])
    }
    const regular = {...source,channelReader:undefined,getChannelData:ch=>planes[ch]}
    source.getChannelData = () => assert.fail('Band analysis expanded a packed channel')
    assert.deepEqual(window.KFMeter.bands(source),window.KFMeter.bands(regular))
    assert.deepEqual(wav,before)
  }
})

test('Noncanonical WAVs and other formats stay with the original decoder', async () => {
  const source = Object.create(adapter)
  source.decode = input => input
  const raw = await adapter.wav({length:2,sampleRate:48000,numberOfChannels:1,
    getChannelData:()=>[0,1]},true).arrayBuffer()
  for (const offset of [0,4,8,12,16,20,22,24,28,32,34,36,40]) {
    const bytes = raw.slice(0)
    new Uint8Array(bytes)[offset] ^= 8
    assert.equal(await source.decodeSource(bytes),bytes)
  }
  for (const bytes of [raw.slice(0,9),raw.slice(0,-1),new Uint8Array(raw)]) {
    assert.equal(await source.decodeSource(bytes),bytes)
  }
})

test('Single-pass source statistics retain the previous crossover and sample values', async () => {
  // Values from c4105df. Cross four analysis blocks, silence and a non-zero last frame.
  const length=65713
  const planes=[0,1].map(ch=>Float32Array.from({length},(_,i)=>
    i===length-1?-.875:i>47000?0:((i*(ch+7)%1009)-504)/1024))
  const original={length,duration:length/48000,sampleRate:48000,numberOfChannels:2,getChannelData:ch=>planes[ch]}
  const packed=await adapter.decodeSource(await adapter.wav(original).arrayBuffer())
  for(const source of [original,packed]){
    const check=(a,b,expected)=>{
      const levels=window.KFMeter.sourceLevels(source,a/48000,b/48000)
      for(const [i,key] of ['bass','mid','treble','rms','peak'].entries())
        assert.ok(Math.abs(levels[key]-expected[i])<1e-10,key)
    }
    check(0,length,[-24.731107532116624,-12.915503006227333,-24.66645153555485,.2405875398846618,.875])
    check(1103,50003,[-23.57495798534692,-11.732010002044051,-23.492147840140994,.27563950718739383,.4921875])
  }
})

test('FLAC transfer rejects malformed streams, missing bytes and wrong format', async () => {
  const raw=new Uint8Array(47), h=new DataView(raw.buffer)
  h.setUint32(0,0x664c6143)
  h.setUint32(4,34)
  h.setUint32(18,48000<<12|1<<9|23<<4)
  h.setUint32(22,48000)
  await adapter.verifyFlac(new Blob([raw]),1)
  for(const offset of [0,7,18,20,21,25]){
    const broken=raw.slice()
    broken[offset]^=offset===21?16:2
    await assert.rejects(adapter.verifyFlac(new Blob([broken]),1))
  }
  await assert.rejects(adapter.verifyFlac(new Blob([raw.subarray(0,42)]),1))
  const host=Object.create(adapter)
  host.request=async(op,args,transfer)=>op==='flacFinish'?{bytes:47}:transfer({bytes:46},new Float32Array(12))
  await assert.rejects(host.finishFlac(new AbortController().signal,()=>{}))
})
