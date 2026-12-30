// Exercise the WebView2 adapter's WAV writer without opening an audio device.
const {test} = require('node:test')
const assert = require('node:assert/strict')
global.window = {}
require('../src/native.js')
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
