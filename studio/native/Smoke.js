(async () => {
    const send = test => window.chrome.webview.postMessage({test})
    const check = (ok, reason) => { if (!ok) throw Error(reason) }
    const until = async (predicate, reason) => {
        for (let i = 0; i < 140; ++i) {
            if (predicate()) return
            await new Promise(resolve => setTimeout(resolve, 50))
        }
        throw Error(reason+' · '+document.querySelector('#dialog')?.innerText?.slice(0,400))
    }
    try {
        await until(() => ready && !document.querySelector('#app').inert, 'Demo failed to open')
        check(engine.native && !engine.playing && engine.position === 14, 'Wrong audio backend or initial transport')
        const click = selector => document.querySelector(selector).click()
        const closePanel=async()=>{const closed=new Promise(done=>dialog.addEventListener('close',done,{once:true}));dialog.close();await closed}
        click('#productionActions [data-act=record]')
        await until(() => document.querySelector('#audioDriver')?.disabled===false, 'Recording panel did not initialize')
        check(document.querySelector('#deviceApply').disabled, 'Recording must require explicit input')
        await closePanel()
        await openAudioSettings()
        check(document.querySelector('#audioBuffer').options.length>=8, 'Missing audio buffer selection')
        await closePanel()
        click('#productionActions [data-act=compose]')
        check(document.querySelector('#c-voice') && !engine.playing, 'Could not open composer')
        await closePanel()
        await new Promise(resolve => setTimeout(resolve, 160))
        click('#productionActions [data-act=produce]')
        click('[data-tool=finish]')
        click('#processGo')
        await until(() => proposal?.measurement, 'Native mastering did not finish')
        check(!engine.playing && proposal.mix.limit && proposal.measurement.b.peak<=-0.99, 'Unsafe master or automatic playback')
        proposalFinish(false)
        const full = await engine.render({...mix, monitor:-12})
        check(full.length === 1680000 && full.numberOfChannels === 2 && full.sampleRate === 48000, 'Wrong render size')
        const rough = KFMeter.loudness(full)
        check(Math.abs(rough.lufs + 16.46) < .1, 'Demo loudness or monitoring gain mismatch')
        const firstFrame = 17 * 48000 + 13, frameCount = 48579
        const section = await engine.render(mix, {firstFrame, frameCount})
        check(section.length === frameCount && section.numberOfChannels === 2, 'Wrong analysis range size')
        for (const ch of [0, 1]) {
            const reference = full.getChannelData(ch)
            check(section.getChannelData(ch).every((v, i) => v === reference[firstFrame + i]),
                  'Analysis range differs from full render')
        }
        document.querySelector('[data-q="Smooth the join"]').click()
        await until(() => engine.position > 14.2 && engine.peaks().left > 0, 'Native transport did not advance')
        const before = engine.position
        compare(true)
        await until(() => engine.position > before, 'A stalled')
        compare(false)
        check(engine.position < before + 1, 'B restart')
        const smooth = await engine.render(proposal.mix)
        const peak = buffer => {
            let v = 0
            for (const x of buffer.getChannelData(0).subarray(17*48000,18*48000)) v = Math.max(v,Math.abs(x))
            return v
        }
        check(Math.abs(peak(full)/peak(smooth)-2) < .0001, 'Join did not remove doubled samples')
        check(engine.wav(smooth).size === 10080044, 'Wrong 24-bit WAV length')
        proposalFinish(false)
        await play()
        seek(20.92)
        await until(() => engine.position < 15 && engine.playing, 'Loop did not wrap')
        setWorkspace('mix')
        document.querySelectorAll('.stripSelect')[1].click()
        const fader = document.querySelectorAll('.strip [data-param=gain]')[1]
        fader.value = -3
        fader.dispatchEvent(new Event('change',{bubbles:true}))
        check(mix.tracks[1].gain === -3 && mix.tracks[0].gain === -1, 'Channel edit failed')
        await until(() => engine.peaks().revision === engine.session?.revision, 'Channel change did not reach JUCE')
        historyMove(true)
        agentMode = 'ai'
        foxfirePass()
        await measureAB()
        check(Math.abs(proposal.measurement.b.lufs + 15.51) < .2,'Prepared mix mismatch')
        check(document.querySelector('header [data-act=export]').disabled, 'Export during preview')
        await document.fonts.ready
        if (location.protocol === 'http:') {
            check(!!token && !linkEnabled, 'Expected a private helper with no active grant')
            document.querySelector('#match').click()
            check(audible().monitor < 0, 'Missing monitor compensation')
            document.querySelector('[data-act=keep]').click()
            setWorkspace('arrange')
            document.querySelector('header [data-act=export]').click()
            document.querySelector('dialog [data-act=render]').click()
            await until(() => project.exports.length === 1, 'Native render failed')
            check(!project.exports[0].checked, 'Phone review auto-confirmed')
            document.querySelector('dialog [data-act=close]').click()
            seek(17.5)
            agentMode = 'quick'
            redraw()
            await until(() => document.querySelector('#toast').hidden, 'Mix confirmation did not clear')
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        } else {
            await until(() => engine.position > 17.25, 'Review stalled')
        }
        send('ok')
    } catch (e) { send(String(e) + '\n' + e.stack) }
})()
