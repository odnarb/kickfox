"""Run with Python + Playwright and Chromium. Synthetic test signals and bundled demo, no network."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]

with sync_playwright() as runner:
    browser = runner.chromium.launch(
        executable_path=os.getenv("CHROMIUM_PATH"),
        args=["--autoplay-policy=no-user-gesture-required"],
    )
    tab = browser.new_page()
    tab.on("console", lambda msg: print(msg.text))
    tab.set_content('<input type="file">')
    tab.set_input_files("input", ROOT.parent / "assets" / "foxfire.mp3")
    tab.add_script_tag(path=str(ROOT / "src" / "engine.js"))
    tab.evaluate("""async () => {
        function check(ok, label) { if (!ok) throw new Error(label) }
        function near(x, y, label, d = 1e-5) { check(Math.abs(x-y) <= d, label + ' ' + x + ' vs ' + y) }
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
        const e = new KFAudio()
        const a = {id:'A', media:'a', start:0, in:0, out:18, fadeOut:1}
        const b = {id:'B', media:'b', start:17, in:0, out:18, fadeIn:1}
        const mix = {tracks:[a,b], master:0}
        function fill(id, l, r) {
          const buf = e.ctx.createBuffer(2, 48000 * 18, 48000)
          buf.getChannelData(0).fill(l)
          buf.getChannelData(1).fill(r)
          e.buffers.set(id, buf)
        }
        fill('a', .2, -.3)
        fill('b', .4, .3)
        check(e.duration(mix) === 35, 'duration')
        const rendered = await e.render(mix)
        const monitored = await e.render({...mix, monitor:-12})
        near(monitored.getChannelData(0)[48000], .2, 'render ignores monitor gain')
        const L = rendered.getChannelData(0), R = rendered.getChannelData(1)
        check(rendered.duration === 35 && rendered.numberOfChannels === 2, 'render shape')
        for (const i of [0, 1, 17, 17.125, 17.5, 17.875, 18, 34.9]) {
          const weight = Math.max(0, Math.min(1, i-17))
          near(L[i * 48000], .2 + .2 * weight, 'fade left ' + i)
          near(R[i * 48000], -.3 + .6 * weight, 'fade right ' + i)
        }
        const blob = e.wav(rendered)
        check(blob.size === 44 + 35 * 6 * 48000 && blob.type === 'audio/wav', 'wav size')
        const bytes = await blob.arrayBuffer(), header = new DataView(bytes)
        check(header.getUint16(34, true) === 24 && header.getUint16(20, true) === 1, 'wav format')
        check(header.getUint32(24, true) === 48000 && header.getUint32(40, true) === blob.size - 44, 'wav length')
        const copy = await e.decode(bytes)
        check(bytes.byteLength === blob.size && copy.length === rendered.length, 'no detach')
        near(copy.getChannelData(1)[12345], -.3, 'wav signed')
        near(copy.getChannelData(0)[12345], .2, 'wav unsigned')
        const quiet = await e.render({tracks:[{...a,solo:true,mute:true},b]})
        near(quiet.getChannelData(0)[20*48000],0,'solo/mute')
        const offset = await e.render({tracks:[{...a,start:.2,in:.1,out:.5,fadeOut:0,pan:1,gain:6}],master:-6})
        near(offset.duration,.6,'trimmed duration')
        near(offset.getChannelData(1)[.19*48000],0,'leading gap')
        near(offset.getChannelData(0)[.25*48000],0,'hard pan')
        near(offset.getChannelData(1)[.25*48000],-.1,'pan and gain')
        const ref = e.buffers.get('a').getChannelData(0)
        ref.fill(.45, 200, 300)
        const trimmed = await e.render({tracks:[{...a,in:200/48000,out:250/48000,fadeOut:0}]})
        near(trimmed.getChannelData(0)[0],.45,'source in')
        near(trimmed.length,50,'source out')
        ref.fill(.2)
        console.log('Crossfade, trim, gain, solo, mute, pan, PCM roundtrip passed')
        // Mid EQ at its center frequency. Measure a steady-state peak after settling.
        const test = e.ctx.createBuffer(2, 48000, 48000)
        for (let i=0; i<48000; i++) test.getChannelData(0)[i] = .2*Math.sin(Math.PI*i/24)
        e.buffers.set('tone',test)
        const equalized = await e.render({tracks:[{...a,media:'tone',out:1,fadeOut:0,mid:6}]})
        near(Math.max(...equalized.getChannelData(0).subarray(24000)),.2*10**(.3),'mid gain',.0005)
        const loop = [17.45,17.55]
        e.update(mix,loop)
        await e.play(mix,0,loop)
        await wait(350)
        check(e.playing && e.position >= 17.45 && e.position < 17.55,'loop position')
        near(e.peaks().left,.3,'loop meter',.015)
        near(e.peaks().tracks.A,.15,'loop track meter',.016)
        a.gain = -24
        b.mute = true
        e.update(mix,loop)
        await wait(120)
        near(e.peaks().left,.0063,'level meter',.002)
        near(e.peaks().tracks.B,0,'mute meter',.0001)
        e.seek(17.5)
        e.pause()
        const stopped = e.position
        await wait(55)
        near(e.position,stopped,'paused')
        const mixB = {tracks:[{...a,gain:0}]}
        await e.play(mixB, 16.7)
        await wait(100)
        const before = e.position
        e.update({tracks:[{...a,fadeOut:0,gain:0,in:.3}]})
        await wait(110)
        near(e.position, before+.11,'A/B time',.06)
        e.seek(17.65)
        await wait(180)
        check(!e.playing,'natural end')
        near(e.position,17.7,'natural end position')
        for (let i=0; i<10; i++) {
          await e.play(mix,16.5,[16,20])
          e.seek(17.6)
          e.pause()
        }
        await wait(100)
        check(!e.playing && !e.peaks().left,'stale graphs')
        console.log('Loop, meters, live updates, A/B, transport passed')
        const fx = {id:'fx',media:'probe',start:0,in:0,out:1}
        const probe = e.ctx.createBuffer(2,48000,48000)
        e.buffers.set('probe',probe)
        probe.getChannelData(0)[0]=1
        const roomA=await e.render({tracks:[{...fx,space:100}]})
        const roomB=await e.render({tracks:[{...fx,space:100}]})
        near(roomA.getChannelData(0)[0],1,'unshifted direct signal')
        near(roomA.getChannelData(1)[0],0,'unshifted opposite side')
        for(let c=0;c<2;c++){
            const x=roomA.getChannelData(c),y=roomB.getChannelData(c)
            const onset=x.subarray(1).findIndex(v=>Math.abs(v)>1e-5)+1
            check(onset>=440 && onset<1000,'early reflection')
            check(Math.max(...x.subarray(1000,4000))>.001,'room diffusion')
            check(Math.max(...x.subarray(26000).map(Math.abs))<1e-5,'room decay')
            check(x.every((v,i)=>Math.abs(v-y[i])<1e-6),'repeatable room')
        }
        // Opposite channel polarity must not cancel the compressor detector.
        probe.getChannelData(0).fill(.8)
        probe.getChannelData(1).fill(-.8)
        const expected=.8 * 10**(-.75*(20*Math.log10(.8)+18)/20)
        const compressed=await e.render({tracks:[{...fx,compress:100}]})
        near(compressed.getChannelData(0)[0],.8,'zero lookahead')
        near(compressed.getChannelData(0)[12000],expected,'compressor ratio',.0001)
        near(compressed.getChannelData(1)[12000],-expected,'linked opposite side',.0001)
        const limited=await e.render({tracks:[fx],master:18,limit:true})
        near(limited.getChannelData(0)[0],10**(-1/20),'positive ceiling')
        near(limited.getChannelData(1)[0],-(10**(-1/20)),'negative ceiling')
        const under=await e.render({tracks:[fx],master:-6,limit:true})
        near(under.getChannelData(0)[0],.8*10**(-6/20),'below the limiter knee')
        const fxLoop=[0,.1]
        await e.play({tracks:[fx]},0,fxLoop)
        e.update({tracks:[{...fx,compress:100}]},fxLoop)
        await wait(240)
        near(e.peaks().left,expected,'live compressor over loop boundary',.0005)
        e.update({tracks:[{...fx,space:100}]},fxLoop)
        await wait(250)
        check(Math.abs(e.peaks().left-.8)>.02,'live room')
        e.update({tracks:[fx],limit:true,master:18},fxLoop)
        await wait(200)
        near(e.peaks().right,10**(-1/20),'live ceiling')
        e.update({tracks:[fx]},fxLoop)
        await wait(500)
        near(e.peaks().left,.8,'live reset')
        near(e.peaks().right,.8,'live reset stereo')
        e.pause()
        console.log('Linked RMS dynamics, stereo room, soft ceiling and bypass passed')
        // The bundled demo deliberately overlaps an identical second of the two
        // excerpts. Its unity-sum blend should recover the undoubled samples.
        const source = await e.decode(await document.querySelector('input').files[0].arrayBuffer())
        e.buffers.set('fox',source)
        const demo = {tracks:[
            {id:'a',media:'fox',start:0,in:9,out:27,gain:-1,fadeIn:.18},
            {id:'b',media:'fox',start:17,in:26,out:44,gain:-1,fadeOut:1.25}
        ]}
        const rough = await e.render(demo)
        demo.tracks[0].fadeOut = demo.tracks[1].fadeIn = 1
        const blended = await e.render(demo)
        let peakA=0, peakB=0, maximumError=0
        for(let c=0; c<2; c++) {
            const src=source.getChannelData(c), x=rough.getChannelData(c), y=blended.getChannelData(c)
            for(let j=17*48000; j<18*48000; j++) {
                maximumError=Math.max(maximumError,Math.abs(y[j]-src[j+9*48000]*10**(-1/20)))
                peakA=Math.max(peakA,Math.abs(x[j]))
                peakB=Math.max(peakB,Math.abs(y[j]))
            }
        }
        near(blended.duration,35,'demo length')
        near(maximumError,0,'demo sample error')
        near(peakA/peakB,2,'demo sample peak ratio')
        console.log('Foxfire 35-second demo passed. Seam peak delta (dB)',20*Math.log10(peakB/peakA))
        await e.ctx.close()
    }""")
    browser.close()
