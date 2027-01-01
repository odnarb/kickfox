// Synthetic calibration signals only. Run with node --test tests/mastering.test.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('../src/analysis.js');
const {loudness,mastering,masteringAsync,stream} = window.KFMeter;

function audio(...channels) {
  return {numberOfChannels:channels.length, sampleRate:48000,
    length:channels[0].length, duration:channels[0].length/48000,
    getChannelData:ch=>channels[ch]};
}
function tone(hz, amplitude=.5, phase=0, n=48000) {
  return Float32Array.from({length:n},(_,i)=>amplitude*Math.sin(2*Math.PI*hz*i/48000+phase));
}
const near = (a,b,tolerance)=>assert.ok(Math.abs(a-b)<tolerance, a+' != '+b);

async function verifyStream(sizes,...channels) {
  const whole=audio(...channels);
  const meter=stream(whole.length,channels.length);
  for(let first=0,index=0;first<whole.length;index++){
    const end=Math.min(whole.length,first+sizes[index%sizes.length]);
    const chunk=channels.map(data=>data.slice(first,end));
    meter.add(audio(...chunk));
    chunk.forEach(data=>data.fill(0)); // Producer can immediately reuse storage.
    first=end;
  }
  const reading=meter.finish();
  assert.deepEqual(reading,{...loudness(whole),...await masteringAsync(whole,()=>true,false)});
  return reading;
}

test('disk meter preserves complete gates, partial hops, silence and stereo levels', async()=>{
  const sizes=[1,7,31,64,4096,4800,4911,257,96001];
  for(const n of [0,1,4801,19199,19200,19201]){
    const {lufs}=await verifyStream(sizes,tone(1000,.1,0,n));
    assert.equal(lufs===null,n<19200);
  }
  const silence=await verifyStream(sizes,new Float32Array(96000));
  assert.deepEqual(silence,{rms:-120,peak:-120,lufs:null,truePeak:null});
  const left=tone(1000,10**(-23/20),0,144000);
  near((await verifyStream(sizes,left,left)).lufs,-22.99330668,1e-6);
  const right=tone(73,.001,.27,left.length);
  left.fill(0,31000,124037);
  right.fill(0,1500,94541);
  await verifyStream(sizes,left,right);
});

test('disk meter reconstructs peaks at both edges and across chunk boundaries', async()=>{
  const right=new Float32Array(100001);
  for(const pos of [0,4095,4799,95999,right.length-2]){
    right.fill(0);
    right[pos]=right[pos+1]=.9;
    const reading=await verifyStream([pos+1,1,8192],new Float32Array(right.length),right);
    assert.ok(reading.truePeak>0 && reading.peak<0);
  }
  await verifyStream([1],Float32Array.of(-.8));
});

test('disk meter guards format, frame accounting and finalization', ()=>{
  for(const frames of [-1,1.5,NaN]) assert.throws(()=>stream(frames),/frame/);
  assert.throws(()=>stream(1,3),/channel/);
  const x=Float32Array.of(.5);
  const chunk=audio(x,x);
  const meter=stream(1);
  assert.throws(()=>meter.add(audio(x)),/channel/);
  assert.throws(()=>meter.add({...chunk,sampleRate:44100}),/48 kHz/);
  assert.throws(()=>meter.add({...chunk,length:2}),/chunk/);
  assert.throws(()=>meter.finish(),/Incomplete/);
  meter.add(chunk);
  assert.throws(()=>meter.add(chunk),/chunk/);
  meter.finish();
  assert.throws(()=>meter.finish(),/closed/);
  assert.throws(()=>meter.add(chunk),/closed/);
  for(const data of [Float32Array.of(NaN),Float32Array.of(Infinity),new Float32Array(0)]){
    const bad=stream(1);
    assert.throws(()=>bad.add(audio(x,data)),/invalid/i);
    assert.throws(()=>bad.finish(),/closed/);
  }
});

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
