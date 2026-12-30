// Synthetic calibration signals. Run node --test tests/diagnostics.test.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('../src/analysis.js');
require('../src/diagnostics.js');
const {measure, overlap} = window.KFDiagnostics;
const rate = 48000;
const audio = (...channels) => ({
  sampleRate:rate, numberOfChannels:channels.length, length:channels[0].length,
  duration:channels[0].length/rate, getChannelData:ch=>channels[ch]
});
const tone = (hz, amplitude=.5) => Float32Array.from({length:rate},
  (_,i)=>amplitude*Math.sin(2*Math.PI*hz*i/rate));
const near = (a,b,tolerance=1e-5) => assert.ok(Number.isFinite(a) && Math.abs(a-b)<tolerance, a+' != '+b);

test('selection is frame-aligned, in context, bounded and non-destructive', async()=>{
  const x = new Float32Array(rate).fill(.5);
  const before = x.slice();
  const m = await measure(audio(x),.1+.3/rate,.9-.3/rate,undefined,10);
  assert.equal(m.start,10.1);
  assert.equal(m.end,10.9);
  assert.equal(m.duration,.8);
  assert.equal(m.peakTime,10.1);
  near(m.truePeak,20*Math.log10(.5)); // No artificial step at the cuts.
  near(m.peak,m.truePeak);
  near(m.crestDb,0);
  near(m.monoDeltaDb,0);
  assert.equal(m.correlation,null);
  assert.deepEqual(x,before);
  assert.deepEqual(JSON.parse(JSON.stringify(m)),m);
  // Very loud neighbors are taps for interpolation only, never direct peaks.
  x[4800-15] = 1;
  x[43200+15] = -1;
  const edge = await measure(audio(x),.1,.9);
  near(edge.truePeak,m.truePeak,.01);
  near(edge.rms,m.rms);
  assert.deepEqual(edge.spectrum,m.spectrum);
});

test('only selected samples drive gated LUFS, bands and 31 spectrum bins', async()=>{
  const x = tone(50), high = tone(10000,.125);
  x.set(high.subarray(rate/2),rate/2);
  const m = await measure(audio(x,x),.5,1);
  const slice = audio(x.subarray(rate/2),x.subarray(rate/2));
  const meter = window.KFMeter;
  for (const [key,value] of Object.entries({...meter.loudness(slice),...meter.bands(slice)}))
    near(m[key],value);
  assert.ok(m.treble > m.mid && m.mid > m.bass);
  assert.equal(m.spectrum.length,31);
  assert.equal(m.spectrum.reduce((a,b)=>a.db>b.db ? a : b).hz,10000);
  near(m.crestDb,10*Math.log10(2),.01);
  near(m.correlation,1);
  near(m.monoRms,m.rms);
  const full = await measure(audio(x,x),0,1);
  near(full.truePeak,meter.mastering(audio(x,x)).truePeak);
});

test('hotspots include trailing audio with equal window lengths and no double counting', async()=>{
  // First 100 ms silent, next 100 ms quiet, final 50 ms loud.
  const x = new Float32Array(12000+32);
  x.fill(.125,4816,9616);
  x.fill(.5,9616,12016);
  x[12015] = -1;
  const m = await measure(audio(x,x),16/rate,12016/rate,undefined,17-16/rate);
  assert.equal(m.lufs,null);
  assert.equal(m.peakTime,17+11999/rate);
  assert.deepEqual(m.quietestWindow,{start:17,end:17.1,rms:-120,peak:-120});
  assert.equal(m.loudestWindow.start,17.15);
  assert.equal(m.loudestWindow.end,17.25);
  assert.equal(m.loudestWindow.peak,0);
  near(m.monoRms,m.rms);
  near(m.monoDeltaDb,0);
  near(m.crestDb,-m.rms);
  const tiny = await measure(audio(x),10000/rate,10001/rate);
  assert.deepEqual(tiny.quietestWindow,tiny.loudestWindow);
  assert.equal(tiny.duration,1/rate);
  near(tiny.truePeak,20*Math.log10(.5));
});

test('intersample overs stay visible with only the native 16 frames of context', async()=>{
  const x = Float32Array.from({length:rate},(_,i)=>1.1*Math.sin(Math.PI*i/2+Math.PI/4));
  const first = 7200, end = 28800;
  const full = await measure(audio(x),first/rate,end/rate);
  const local = x.slice(first-16,end+16);
  const bounded = await measure(audio(local),16/rate,(local.length-16)/rate,
    undefined,(first-16)/rate);
  assert.deepEqual(bounded,full);
  assert.ok(bounded.peak < 0 && bounded.truePeak > 0);
  near(bounded.truePeak,20*Math.log10(1.1),.01);
});

test('fold-down separates inverted polarity, one-sided audio and silence', async()=>{
  const x = tone(80), silent = new Float32Array(rate);
  const inverted = await measure(audio(x,x.map(n=>-n)),0,1);
  near(inverted.correlation,-1);
  assert.equal(inverted.monoRms,-120);
  assert.equal(inverted.monoDeltaDb,-120);
  assert.ok(inverted.bass>-10);
  const one = await measure(audio(x,silent),0,.25);
  near(one.monoDeltaDb,-10*Math.log10(2));
  assert.equal(one.correlation,null);
  const empty = await measure(audio(silent,silent),0,.5);
  for (const field of ['peakTime','crestDb','correlation','monoDeltaDb','truePeak','lufs'])
    assert.equal(empty[field],null);
  assert.equal(empty.rms,-120);
  assert.ok(empty.spectrum.every(b=>b.db===null));
});

test('overlap sums matching channels and handles reinforcement, cancellation and silence', async()=>{
  const x = tone(50), silent = new Float32Array(rate), a = audio(x,silent);
  const flip = x.map((v,i)=>i<rate/2 ? v : -v);
  const b = audio(flip,silent);
  const same = await overlap(a,b,0,.5);
  near(same.correlation,1);
  near(same.sumVsPowerDb,10*Math.log10(2));
  near(same.bassSumVsPowerDb,same.sumVsPowerDb);
  const inverted = await overlap(a,b,.5,1);
  near(inverted.correlation,-1);
  assert.equal(inverted.sumVsPowerDb,-120);
  assert.equal(inverted.bassSumVsPowerDb,-120);
  const disjoint = await overlap(a,audio(silent,x),0,1);
  near(disjoint.correlation,0);
  near(disjoint.sumVsPowerDb,0);
  near(disjoint.bassSumVsPowerDb,0);
  for (const amp of [0,1e-6]) {
    const quiet = audio(tone(50,amp),silent);
    assert.deepEqual(await overlap(a,quiet,0,1),{
      correlation:null,sumVsPowerDb:null,bassSumVsPowerDb:null
    });
  }
});

test('overlap distinguishes low-frequency cancellation from broadband power', async()=>{
  const low = tone(60,.2), high = tone(7000,.2);
  const a = audio(low.map((v,i)=>high[i]+v)), b = audio(low.map((v,i)=>high[i]-v));
  const result = await overlap(a,b,0,1);
  near(result.correlation,0);
  near(result.sumVsPowerDb,0);
  assert.ok(result.bassSumVsPowerDb < -30);
});

test('bad formats, ranges, samples and stale scans never produce a report', async()=>{
  const x = new Float32Array(128), b = audio(x);
  for (const [start,end] of [[0,0],[0,.3/rate],[-1,.001],[0,1],[.001,0],[NaN,.001],[0,Infinity],['0',.001]]) {
    await assert.rejects(measure(b,start,end));
    await assert.rejects(overlap(b,b,start,end));
  }
  const long = {...b,length:61*rate,getChannelData:()=>assert.fail('Oversize audio read')};
  await assert.rejects(measure(long,0,60+1/rate),/60 seconds/);
  await assert.rejects(measure({...b,sampleRate:44100},0,.001),/48 kHz/);
  await assert.rejects(overlap(b,audio(x,x),0,.001),/channel/);
  await assert.rejects(measure({...b,length:129},0,.001),/Incomplete/);
  let calls = 0;
  assert.equal(await measure(b,0,.001,()=>++calls===1),null);
  assert.equal(await overlap(b,b,0,.001,()=>false),null);
  await assert.rejects(measure(b,0,.001,()=>{throw Error('stale');}),/stale/);
  x[0] = NaN;
  await assert.rejects(measure(b,0,.001),/invalid audio/);
  await assert.rejects(overlap(b,b,0,.001),/invalid audio/);
});
