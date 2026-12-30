// Synthetic calibration signals only. Run with node --test tests/mastering.test.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('../src/analysis.js');
const {loudness,mastering,masteringAsync} = window.KFMeter;

function audio(...channels) {
  return {numberOfChannels:channels.length, sampleRate:48000,
    length:channels[0].length, duration:channels[0].length/48000,
    getChannelData:ch=>channels[ch]};
}
function tone(hz, amplitude=.5, phase=0, n=48000) {
  return Float32Array.from({length:n},(_,i)=>amplitude*Math.sin(2*Math.PI*hz*i/48000+phase));
}
const near = (a,b,tolerance)=>assert.ok(Math.abs(a-b)<tolerance, a+' != '+b);

test('4× peak reconstruction sees an intersample overload in either channel', async()=>{
  const right=tone(12000,1.1,Math.PI/4);
  const silent=new Float32Array(right.length);
  for(let i=0;i<right.length;i++) right[i]*=Math.min(1,i/480,(right.length-1-i)/480);
  const stereo=audio(silent,right);
  const reading=mastering(stereo);
  near(loudness(stereo).peak,20*Math.log10(1.1/Math.SQRT2),.001);
  near(reading.truePeak,20*Math.log10(1.1),.01);
  assert.ok(reading.truePeak>0);
  assert.deepEqual(await masteringAsync(stereo),reading);
  assert.deepEqual(await masteringAsync(stereo,()=>true,false),{truePeak:reading.truePeak});
  assert.equal(await masteringAsync(stereo,()=>false),null);
});

test('peak scan includes signal edges and interpolates across internal block boundaries', ()=>{
  const x=new Float32Array(100000);
  for(const pos of [0,x.length-1]){
    x.fill(0);x[pos]=-.5;
    near(mastering(audio(x)).truePeak,20*Math.log10(.5),.001);
  }
  const pair=pos=>{
    x.fill(0);x[pos]=x[pos+1]=.9;
    return mastering(audio(x)).truePeak;
  };
  const value=pair(300);
  assert.ok(value>0);
  near(pair(96000-17),value,1e-6);
});

test('spectrum labels isolated tones and averages channel power without phase cancellation', ()=>{
  for(const hz of [63,1000,10000]){
    const mono=tone(hz);
    const {spectrum}=mastering(audio(mono,mono.map(x=>-x)));
    assert.equal(spectrum.length,31);
    assert.ok(spectrum.every((b,i)=>!i||b.hz>spectrum[i-1].hz));
    const top=spectrum.reduce((a,b)=>b.db>a.db?b:a);
    assert.equal(top.hz,hz);
    near(top.db,-9.0309,.08);
    const power=spectrum.reduce((s,b)=>s+(b.db==null?0:10**(b.db/10)),0);
    near(power,.125,1e-5);
  }
});

test('short clips, silence, invalid samples and incompatible rates', ()=>{
  for(const size of [0,1,128,48000]){
    const result=mastering(audio(new Float32Array(size)));
    assert.equal(result.truePeak,null);
    assert.ok(result.spectrum.every(b=>b.db===null));
  }
  const clip=audio(tone(1000,.1,0,2048));
  assert.ok(Number.isFinite(mastering(clip).truePeak));
  assert.throws(()=>mastering({...clip,sampleRate:44100}),/48 kHz/);
  assert.throws(()=>mastering(audio(Float32Array.of(NaN))),/invalid audio/);
});
