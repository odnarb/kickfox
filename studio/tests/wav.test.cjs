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
