(async () => {
    const send = test => window.chrome.webview.postMessage({test})
    const check = (ok, reason) => { if (!ok) throw Error(reason) }
    const until = async (predicate, reason) => {
        for (let i = 0; i < 140; ++i) {
            if (predicate()) return
            await new Promise(resolve => setTimeout(resolve, 50))
        }
        throw Error(reason+' · '+$('#dialog')?.innerText?.slice(0,400))
    }
    try {
        await until(() => ready && !$('#app').inert, 'Demo failed to open')
        check(engine.native && !engine.playing && engine.position === 14, 'Wrong audio backend or initial transport')
        const click = selector => $(selector).click()
        const closePanel=async()=>{const closed=new Promise(done=>dialog.addEventListener('close',done,{once:true}));dialog.close();await closed}
        click('#productionActions [data-act=record]')
        await until(() => $('#audioDriver')?.disabled===false, 'Recording panel did not initialize')
        check($('#deviceApply').disabled, 'Recording must require explicit input')
        await closePanel()
        await openAudioSettings()
        check($('#audioBuffer').options.length>=8, 'Missing audio buffer selection')
        await closePanel()
        click('#productionActions [data-act=compose]')
        check($('#c-voice') && !engine.playing, 'Could not open composer')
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
        check(window.kickfoxDiskRender, 'Disk export missing')
        const stop = new AbortController()
        let cancelled = false
        try {
            await engine.renderExport(mix, stop.signal, stage => {
                if (stage.startsWith('Mixing')) stop.abort()
            })
        } catch (e) { cancelled = e.name === 'AbortError' }
        check(cancelled, 'Disk export failed to stop between blocks')
        const invalid = engine.ctx.createBuffer(1, 48000, 48000)
        invalid.getChannelData(0)[0] = NaN
        engine.buffers.set('invalid', invalid)
        let refused = false
        try {
            const t = {...mix.tracks[0], media:'invalid', in:0, out:1, fadeIn:0, fadeOut:0}
            await engine.renderExport({...mix,tracks:[t]}, new AbortController().signal, () => {})
        } catch (e) { refused = e.message.includes('Invalid source audio') }
        finally { engine.buffers.delete('invalid') }
        check(refused, 'Disk export accepted invalid source PCM')
        const signal = new AbortController().signal
        const disk = await engine.renderExport({...mix,monitor:-12}, signal, () => {})
        check(sameBytes(await disk.blob.arrayBuffer(), await engine.wav(full).arrayBuffer()),
              'Disk WAV differs from reference')
        const peakReference = await KFMeter.masteringAsync(full, () => true, false)
        check(rough.lufs === disk.stats.lufs && rough.peak === disk.stats.peak &&
              peakReference.truePeak === disk.stats.truePeak, 'Disk export meter mismatch')
        await engine.verifyWav(disk.blob, 35, signal, () => {})
        const firstFrame = 17 * 48000 + 13, frameCount = 48579
        const section = await engine.render(mix, {firstFrame, frameCount})
        check(section.length === frameCount && section.numberOfChannels === 2, 'Wrong analysis range size')
        for (const ch of [0, 1]) {
            const reference = full.getChannelData(ch)
            check(section.getChannelData(ch).every((v, i) => v === reference[firstFrame + i]),
                  'Analysis range differs from full render')
        }
        $('[data-q="Smooth the join"]').click()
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
        $$('.stripSelect')[1].click()
        const fader = $$('.strip [data-param=gain]')[1]
        fader.value = -3
        fader.dispatchEvent(new Event('change',{bubbles:true}))
        check(mix.tracks[1].gain === -3 && mix.tracks[0].gain === -1, 'Channel edit failed')
        await until(() => engine.peaks().revision === engine.session?.revision, 'Channel change did not reach JUCE')
        historyMove(true)
        agentMode = 'ai'
        foxfirePass()
        await measureAB()
        check(Math.abs(proposal.measurement.b.lufs + 15.51) < .2,'Prepared mix mismatch')
        check($('header [data-act=export]').disabled, 'Export during preview')
        await document.fonts.ready
        if (location.protocol === 'http:') {
            check(!!token && !linkEnabled, 'Expected a private helper with no active grant')
            $('#match').click()
            check(audible().monitor < 0, 'Missing monitor compensation')
            $('[data-act=keep]').click()
            setWorkspace('arrange')
            $('header [data-act=export]').click()
            $('dialog [data-act=render]').click()
            await until(() => project.exports.length === 1, 'Native render failed')
            check(!project.exports[0].checked, 'Phone review auto-confirmed')
            $('dialog [data-act=close]').click()
            seek(17.5)
            agentMode = 'quick'
            redraw()
            await until(() => $('#toast').hidden, 'Mix confirmation did not clear')
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        } else {
            await until(() => engine.position > 17.25, 'Review stalled')
            proposalFinish(false)
            engine.pause()
            setWorkspace('arrange')
            selectTrack(mix.tracks[0].id)
            // Validate the two subsets against native renders.
            const preview = () => {
                const pass = KFGuide.parse(JSON.stringify({edits:[
                    {track:'T1',fadeOut:1}, {track:'T2',fadeIn:1}, {track:'master',gain:-1.5}
                ]}), mix, selection)
                proposalStart({...pass,source:'Prepared demo',title:'Foxfire crossfade',focus:[14,21]},false)
            }
            preview()
            await reviewQueue
            const near = (level, expected) => Math.abs(level - expected) < .05
            check(near(proposal.measurement.a.lufs,-16.46) && near(proposal.measurement.b.lufs,-18.37),
                  'Full proposal levels differ from demo')
            click('#match')
            compare(true)
            click('#aside [data-edit="2"]')
            check(listenA && !matchingActive() && !proposal.measurement, 'Stale monitor adjustment')
            await reviewQueue
            check(listenA && near(proposal.measurement.b.lufs,-16.87) && near(audible().monitor,-.41),
                  'Subset level or matched A gain differs from demo')
            compare(false)
            check(audible().monitor===0 && reviewCount()===2, 'Wrong subset on B')
            proposalFinish(true)
            await openSnapshot(copy(serial(false)))
            const kept = project.passes[0]
            check(kept.changes.length===2 && activeCount(kept)===2 && mix.master===0, 'Reopened decisions differ')
            revisit()
            toggleOne(0)
            check(activeCount(kept)===1 && mix.tracks[1].fadeIn===1, 'Independent Undo failed')
            toggleOne(0)
            check(activeCount(kept)===2 && !mix.monitor, 'Restore failed')
            // Capture the subset in the native window.
            await demo()
            preview()
            click('#aside [data-edit="2"]')
            await reviewQueue
            click('#match')
            click('#inspect [data-tab=transition]')
            seek(16.6)
            focusJoin();redraw()
            await until(() => $('#toast').hidden, 'Review confirmation did not clear')
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        }
        send('ok')
    } catch (e) { send(String(e) + '\n' + e.stack) }
})()
