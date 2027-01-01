// Real editor controls through to the unmodified Kickfox player import contract.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {readFile} = require('node:fs/promises')
const {join} = require('node:path')
const {pathToFileURL} = require('node:url')
const {chromium} = require('playwright')
const {describeFile} = require('../../src/filenames.ts')
const {mergeLibrary} = require('../../src/backup.ts')

async function open(browser) {
  const page = await browser.newPage({viewport: {width: 1440, height: 900}, offline: true})
  page.setDefaultTimeout(10000)
  page.on('dialog', d => d.accept())
  await page.addInitScript({path:join(__dirname, 'host_fixture.js')})
  await page.goto(pathToFileURL(process.env.KF_TEST_PAGE).href)
  await page.waitForFunction(() => ready && !document.querySelector('#app').inert)
  return page
}

async function download(page, selector) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.click(selector)])
  assert.equal(await file.failure(), null)
  return file
}

// Run when the existing Expo offline preview has been built. A fresh profile
// isolates the test library from both Studio and the listener's own library.
async function playInKickfox(browser, wav, bytes, json) {
  const player = await browser.newPage({viewport: {width: 390, height: 844}, offline: true})
  player.setDefaultTimeout(10000)
  const click = name => player.getByRole('button', {name, exact: true}).first().click()
  const choose = async (button, name, mimeType, buffer) => {
    const [picker] = await Promise.all([player.waitForEvent('filechooser'), click(button)])
    await picker.setFiles({name, mimeType, buffer})
  }
  const backup = JSON.parse(json)
  await player.goto(pathToFileURL(process.env.KICKFOX_PLAYER_PATH).href)
  await click('Open library')
  await choose('Add audio files', wav.suggestedFilename(), 'audio/wav', bytes)
  const play = 'Play ' + backup.tracks[0].title
  await player.getByRole('button', {name: play, exact: true}).first().waitFor()
  await click('Settings')
  await choose('Restore backup', 'playlist.json', 'application/json', Buffer.from(json))
  await player.getByText(/Added 1 playlist|Restored 1 playlist/).first().waitFor()
  await player.reload()
  await click('Open library')
  await click('Playlist ' + backup.playlists[0].name)
  await click(play)
  await player.waitForFunction(() => {
    const time = document.querySelector('[data-testid="seek"]')?.innerText || ''
    return /^0:0[1-9]/.test(time) && time.includes('0:35')
  }, null, {timeout: 10000})
  await click('Pause')
  console.log('Kickfox imported the render, restored the playlist and played the 35-second WAV offline')
}

async function checkPosition(page, perform) {
  // Compare against the test clock, so this works even if the loop wraps.
  const clock = () => page.evaluate(() => {
    // Sample the simulated device and wall clock together even on a busy test host.
    window.sampleMeter()
    return [engine.position, performance.now()/1000]
  })
  const [start, t] = await clock()
  await perform()
  const [end, u] = await clock()
  const drift = end - start - (u - t)
  assert.ok(Math.abs(drift - Math.round(drift / 7) * 7) < .08, 'Playback jumped')
  assert.deepEqual(await page.evaluate(() => [engine.playing, live()]), [true, [14, 21]])
}

test('Draft upgrade, incremental edits, rollback and replacement preserve the correct media', async t => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH})
  t.after(() => browser.close())
  const page = await open(browser)
  const results = await page.evaluate(async () => {
    const db = await storage()
    const original = serial(false)
    await new Promise((resolve, reject) => {
      const tx = db.transaction('drafts','readwrite')
      tx.objectStore('drafts').put(original, 'last')
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
    })
    const restored = await draft('get')
    if (!sameBytes(original.files[0].bytes, restored.files[0].bytes)) throw Error('Old draft lost audio')
    const put = IDBObjectStore.prototype.put
    let writes = 0, abort = false
    IDBObjectStore.prototype.put = function(data,key) {
      if (key !== 'last') {
        writes++
        if (abort) throw Error('Simulated disk failure')
      }
      return put.call(this,data,key)
    }
    await draft('put', restored)
    const first = writes
    const edited = await draft('get')
    edited.mix.master = -4
    await draft('put', edited)
    const second = writes
    const replacement = new Uint8Array(5*1024**2+1)
    replacement[replacement.length-1] = 123
    edited.mix.master = -6
    edited.files[0].bytes = replacement.buffer
    abort = true
    let failed = false
    try { await draft('put', edited) } catch { failed = true }
    const previous = await draft('get')
    abort = false
    await draft('put', edited)
    const saved = await draft('get')
    const count = await new Promise(resolve => {
      const request = db.transaction('drafts').objectStore('drafts').count()
      request.onsuccess = () => resolve(request.result)
    })
    await draft('delete')
    return [first>0, second===first, failed, previous.mix.master,
      sameBytes(previous.files[0].bytes,original.files[0].bytes), saved.mix.master,
      sameBytes(saved.files[0].bytes,replacement.buffer), count===1+Math.ceil(replacement.length/assetChunk),
      (await draft('get')) === undefined]
  })
  assert.deepEqual(results, [true,true,true,-4,true,-6,true,true,true])
})

test('A cancelled portable save leaves the draft dirty and the next save can finish', async t => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH})
  t.after(() => browser.close())
  const page = await open(browser)
  await page.evaluate(async () => {
    const original = media.get('fox')
    const bytes = new Uint8Array(9*1024**2 + 1)
    bytes[bytes.length-1]=177
    media.set('fox',{...original,raw:bytes.buffer})
    let output
    download=blob=>{output=blob;return 'blob:retry'}
    dirty=true
    const job=saveFile()
    if(!dialog.open || !$('#savingProject') || window.kickfoxCloseState()!==2)throw Error('No save progress')
    dialog.close()
    await job
    if(output || !dirty || savingProject)throw Error('Cancelled save was published')
    await saveFile()
    if(!output || !dirty || dialog.open || savingProject)throw Error('Could not retry save')
    window.downloadResult('blob:retry',true)
    if(dirty)throw Error('Completed save still marked dirty')
    const file=(await readProject(output)).files[0]
    if(!sameBytes(await readAudio(file.bytes,null,MEDIA_BUDGET),bytes.buffer))throw Error('Saved audio changed')
  })
})

test('Slow project downloads, failed writes and disconnected reads protect current edits', async t => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH})
  t.after(() => browser.close())
  const page = await open(browser)
  await page.evaluate(async () => {
    const owner=project,original=media.get('fox')
    dirty=true
    let attempt=0,portable
    download=blob=>{portable=blob;return 'blob:save-'+(++attempt)}
    await saveFile()
    window.downloadResult('blob:unrelated',true)
    if(!dirty||!window.kickfoxCloseState())throw Error('Unconfirmed save cleared the warning')
    window.downloadResult('blob:save-1',false)
    if(!dirty||!$('#toast').textContent.includes('interrupted'))throw Error('Silent failed save')
    await saveFile()
    saveGen++ // Edit while the file is still being written.
    window.downloadResult('blob:save-2',true)
    if(!dirty)throw Error('Slow save cleared newer edits')
    await saveFile()
    await saveFile()
    window.downloadResult('blob:save-3',true)
    if(!dirty)throw Error('Old save completed the wrong request')
    window.downloadResult('blob:save-4',true)
    if(dirty)throw Error('Successful retry was ignored')

    // Hold a real Blob slice until the user cancels or the device goes away.
    for(const cancel of [true,false]){
      const blocked=Promise.withResolvers(),gate=Promise.withResolvers()
      const file=new File([portable],'external.kickfox')
      const slice=file.slice.bind(file)
      file.slice=(...args)=>{
        const part=slice(...args)
        const read=part.arrayBuffer.bind(part)
        part.arrayBuffer=async()=>{
          blocked.resolve()
          await gate.promise
          return read()
        }
        return part
      }
      const opening=$('#openFile').onchange({target:{files:[file]}})
      await blocked.promise
      if(!$('#opening')||project!==owner)throw Error('Missing progress during stalled read')
      if(cancel){dialog.close();gate.resolve()}
      else gate.reject(new DOMException('Drive disconnected','NotReadableError'))
      await opening
      if(project!==owner||media.get('fox')!==original||saveTimer!=null)throw Error('Stalled open replaced the song')
      if(cancel?dialog.open:!dialog.textContent.includes('Check the drive'))throw Error('Incorrect read failure notice')
      dialog.close()
    }
    await $('#openFile').onchange({target:{files:[portable]}})
    if(project===owner||dialog.open||media.get('fox').raw!==original.raw)throw Error('Could not reopen after reconnect')
  })
})

test('Portable slices reuse exact audio, preserve changed bytes and reject damaged projects', async t => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH})
  t.after(() => browser.close())
  const page = await open(browser)
  await page.evaluate(async () => {
    const original = media.get('fox')
    const data = serial(true)
    data.name = '東京 🎧 "bytes" \\'
    const load = () => readProject(new Blob([JSON.stringify(data, null, 2)]))
    const first = await load()
    if (!(first.files[0].bytes instanceof Blob)) throw Error('Expected a source slice')
    await openSnapshot(first)
    const restored = media.get('fox')
    if (project.name !== data.name || original.raw !== restored.raw || original.buffer !== restored.buffer)
      throw Error('Reopen lost the title or duplicated audio')

    // Alter one byte in the final block without invalidating the MP3 header.
    const replacement = new Uint8Array(original.raw.slice(0))
    replacement[replacement.length-1] ^= 1
    data.files[0].bytes = base64(replacement)
    await openSnapshot(await load())
    const next = media.get('fox')
    if (!sameBytes(next.raw, replacement.buffer) || next.buffer === original.buffer || sameBytes(original.raw,next.raw))
      throw Error('Source ID was trusted over changed audio')

    const before = project
    const invalid = await load()
    const blob = invalid.files[0].bytes
    invalid.files[0].bytes = new Blob([blob.slice(0,-4), '!!!!'])
    let failed = false
    try { await openSnapshot(invalid) } catch { failed = true }
    if (!failed || project !== before || media.get('fox') !== next) throw Error('Corrupt file replaced the session')
    const portable = await projectBlob()
    const encoded = JSON.parse(await portable.text())
    if (encoded.name!==data.name || encoded.files[0].bytes!==data.files[0].bytes)
      throw Error('Streamed save changed metadata or audio')
    const opening = $('#openFile').onchange({target:{files:[portable]}})
    if (!dialog.open || !$('#opening')) throw Error('Missing cancel control')
    dialog.close()
    await opening
    if (project !== before || saveTimer != null) throw Error('Canceled reopen replaced the draft')

    // A matching cached ID must never hide a different block in storage.
    await draft('put',serial(false))
    if ((await draft('get')).files[0].bytes !== next.raw) throw Error('Unchanged draft duplicated media')
    const db = await storage()
    const key = partKey(draftKeys.get(next.raw), Math.floor((next.raw.byteLength-1)/assetChunk))
    await new Promise((resolve,reject) => {
      const tx = db.transaction('drafts','readwrite')
      const store = tx.objectStore('drafts'), read = store.get(key)
      read.onsuccess = () => {
        const block = new Uint8Array(read.result)
        block[block.length-1] ^= 1
        store.put(block.buffer,key)
      }
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
    })
    if (!sameBytes((await draft('get')).files[0].bytes,original.raw)) throw Error('Stale draft cache')
    await draft('put',serial(false))
    if ((await draft('get')).files[0].bytes !== next.raw) throw Error('Draft did not repair changed block')
    for (const length of [65536,65537,65538,786432,786433]) {
      const bytes = replacement.subarray(0,length)
      const audio = new Blob([base64(bytes)])
      const decoded = await readAudio(audio, null, length)
      if (!sameBytes(decoded,bytes.slice().buffer)) throw Error('Padding error at '+length)
    }
  })
})

test('Packed session audio matches the browser decoder, trimmed production clips and JUCE uploads', async t => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH})
  t.after(() => browser.close())
  const page = await open(browser)
  await page.evaluate(async () => {
    const source = engine.ctx.createBuffer(2,48001,48000)
    for (let ch=0;ch<2;ch++) {
      const samples = source.getChannelData(ch)
      for (let i=0;i<samples.length;i++) samples[i]=Math.sin(i/(7+ch))
    }
    for (const mono of [true,false]) {
      const raw = await engine.wav(source,mono).arrayBuffer()
      const decoded = await engine.decode(raw)
      const packed = await engine.decodeSource(raw)
      if (!packed.channelReader || packed.length!==decoded.length ||
          JSON.stringify(measure(packed))!==JSON.stringify(measure(decoded)))
        throw Error('Source analysis changed')
      packed.getChannelData=()=>{throw Error('Expanded a full source channel')}
      media.set('packed',{buffer:packed,raw})
      const trimmed = selectedPCM({media:'packed',in:55/48000,out:220/48000})
      await engine.upload(packed)
      for (let ch=0;ch<2;ch++) {
        const input = ch%decoded.numberOfChannels
        const samples = decoded.getChannelData(input)
        const clip = trimmed.getChannelData(ch)
        if (clip.length!==165 || clip.some((v,i)=>v!==samples[i+55])) throw Error('Incorrect production clip')
        if (samples.some((v,i)=>v!==window.lastUpload.data[input*samples.length+i]))
          throw Error('Incorrect playback samples')
      }
    }
  })
})

test('Processor edits reach playback, render, recall and project validation without upgrading old mixes', async t => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH})
  t.after(() => browser.close())
  const page = await open(browser)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const read = () => page.evaluate(() => mix)
  const set = async (key,value) => {
    const field = page.locator('[data-fx='+key+']')
    await field.fill(String(value))
    await field.press('Enter')
  }
  const initial = await read()
  await page.keyboard.press('2')
  await page.click('#play')
  await page.waitForFunction(() => window.lastPlayback)
  await page.click('[data-processor=eq]')
  const {x,y} = await page.locator('#curve').evaluate(c => {
    const box = c.getBoundingClientRect(), a = c.anchors[1]
    return {x:box.x+a.x, y:box.y+a.y}
  })
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+40,y-12,{steps:5})
  await page.mouse.up()
  const drawn = (await read()).tracks[0]
  assert.ok(drawn.midHz>1000 && drawn.mid>0)
  await page.keyboard.press('Control+z')
  assert.deepEqual(await read(),initial)
  await set('midHz',2400)
  await set('midQ',1.8)
  await set('mid',3)
  await page.click('.fxBack')
  await page.click('[data-processor=compressor]')
  await page.click('[data-algorithm=custom]')
  for(const [k,v] of Object.entries({threshold:-26,ratio:3.5,attack:1.2,release:250,compress:72}))await set(k,v)
  await page.click('.stereoStatus')
  await page.click('[data-algorithm=custom]')
  await set('ceiling',-2.5)
  await set('limiterRelease',180)
  await page.check('#fxEnabled')
  await page.waitForFunction(() => lastPlayback.limit && lastPlayback.ceiling===-2.5)
  const processed = await read()
  assert.deepEqual(processed.tracks[1],initial.tracks[1])
  assert.deepEqual(processed.tracks[0],{...initial.tracks[0],midHz:2400,midQ:1.8,mid:3,threshold:-26,ratio:3.5,attack:1.2,release:250,compress:72})
  assert.equal(processed.limiterRelease,180)
  assert.equal(await page.evaluate(async()=>{
    await engine.render(mix)
    return engine.playing && lastRender.ceiling===-2.5 && lastRender.limiterRelease===180 &&
      JSON.stringify(lastRender.tracks)===JSON.stringify(lastPlayback.tracks) &&
      lastRender.tracks[0].midQ===1.8 && lastRender.tracks[0].attack===1.2 &&
      !('threshold' in lastRender.tracks[1])
  }),true)
  await page.click('#play')
  await page.click('[data-act=versions]')
  await page.click('[data-act=versionSave]')
  await page.click('[data-act=resume][data-index="0"]')
  assert.deepEqual(await read(),initial)
  await page.click('[data-act=versions]')
  await page.click('[data-act=resume][data-index="1"]')
  assert.deepEqual(await read(),processed)
  assert.equal(await page.evaluate(async()=>{
    const bytes=await projectBlob()
    for(const [key,value] of [['attack',0],['highHz',21000],['midQ',null],['ceiling',1],['limiterRelease','20']]){
      const data=await readProject(bytes)
      const m=data.versions[1].mix
      const target=limitParams.includes(key)?m:m.tracks[0]
      target[key]=value
      try{await openSnapshot(data);return false}catch(e){if(!/Invalid/.test(e.message))throw e}
    }
    await openSnapshot(await readProject(bytes))
    return mix.ceiling===-2.5 && mix.tracks[0].threshold===-26 &&
      project.versions[1].mix.tracks[0].midHz===2400 && !('ceiling' in project.versions[0].mix)
  }),true)
  await page.click('[data-processor=compressor]')
  await page.click('[data-algorithm=classic]')
  assert.equal((await read()).tracks[0].threshold,undefined)
  await page.click('header [data-act=undo]')
  assert.equal((await read()).tracks[0].threshold,-26)
  assert.deepEqual(errors,[])
})

test('Loop, A/B, fader and EQ stay on one transport and selected channel', async t => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH})
  t.after(() => browser.close())
  const page = await open(browser)
  const initial = await page.evaluate(() => mix)
  assert.deepEqual(await page.evaluate(() => [engine.playing, engine.position, live()]), [false, 14, [14, 21]])
  assert.deepEqual(await page.evaluate(() => mix.tracks.map(t => [t.start, end(t)])), [[0,18],[17,35]])
  await page.getByText('Smooth the join', {exact: true}).click()
  const blend = structuredClone(initial)
  blend.tracks[0].fadeOut = blend.tracks[1].fadeIn = 1
  assert.deepEqual(await page.evaluate(() => audible()), blend)
  await page.waitForFunction(() => engine.position > 14.4)
  for (const side of ['a','b','a','b']) {
    await checkPosition(page, () => page.click('#compare [data-act=' + side + ']'))
    assert.deepEqual(await page.evaluate(() => audible()), side === 'a' ? initial : blend)
    assert.deepEqual(await page.evaluate(() => mix), initial)
  }
  await page.click('[data-act=keep]')
  await page.keyboard.press('2')
  await page.locator('.stripSelect').nth(1).click()
  await page.locator('.strip [data-param=gain]').nth(1).press('ArrowDown')
  const fader = await page.evaluate(() => mix)
  assert.deepEqual(fader.tracks[0], blend.tracks[0])
  assert.equal(fader.tracks[1].gain, -1.1)
  const {x,y} = await page.locator('#curve').evaluate(c => {
    const box = c.getBoundingClientRect(), mid = c.anchors[1]
    return {x: box.x + mid.x, y: box.y + mid.y}
  })
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x,y - 30, {steps: 5})
  await page.mouse.up()
  assert.ok(await page.evaluate(() => mix.tracks[1].mid > 0 && mix.tracks[0].mid === 0))
  await page.keyboard.press('Control+z')
  assert.deepEqual(await page.evaluate(() => mix), fader)
  await checkPosition(page, () => page.keyboard.press('1'))
  assert.equal(await page.locator('.lane.selected .name').innerText(), 'Take B')
  await page.click('#compare [data-act=a]')
  assert.deepEqual(await page.evaluate(() => audible()), initial)
  await page.click('#compare [data-act=versions]')
  await page.click('[data-act=versionSave]')
  await page.keyboard.press('Escape')
  assert.ok(await page.evaluate(() => listenA && reference === 1))
  assert.ok(await page.evaluate(() => window.lastPlayback.tracks[1].fadeIn === 1))
  assert.deepEqual(await page.evaluate(() => audible()), fader)
})

test('Portable approved mix exports the fixture PCM, resolves in Kickfox and awaits human review', async t => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH})
  t.after(() => browser.close())
  const page = await open(browser)
  const initial = await page.evaluate(() => mix)
  await page.click('[data-act=ai]')
  await page.click('[data-act=demoPass]')
  assert.ok(await page.isDisabled('header [data-act=export]'))
  await page.click('[data-act=measureAB]')
  await page.check('#match')
  assert.ok(await page.evaluate(() => audible().monitor < 0))
  const row = key => page.evaluate(key => proposal.edits.findIndex(e => e.key === key), key)
  await page.uncheck('[data-edit="' + await row('low') + '"]')
  await page.click('[data-act=fineTune][data-index="' + await row('high') + '"]')
  await page.fill('#f-adjust', '-2.4')
  await page.click('[data-act=tuneValue]')
  // Matching is suspended while B changes, then reapplied to the new subset.
  assert.ok(await page.evaluate(() => proposal.match &&
    (!proposal.measuring || (!proposal.measurement && !audible().monitor))))
  await page.waitForFunction(() => matchingActive() && audible().monitor < 0)
  assert.ok(await page.isChecked('#match'))
  const preview = await page.evaluate(() => proposal.mix)
  assert.equal(preview.tracks[0].low, initial.tracks[0].low)
  assert.equal(preview.tracks[0].high, -2.4)
  assert.deepEqual(await page.evaluate(() => mix), initial)
  await page.click('[data-act=keep]')
  await page.click('[data-act=stop]')
  await page.click('[data-act=undo]')
  assert.deepEqual(await page.evaluate(() => mix), initial)
  await page.click('[data-act=redo]')
  assert.deepEqual(await page.evaluate(() => mix), preview)

  await page.locator('#inspect [data-param=high]').press('ArrowUp')
  const approved = await page.evaluate(() => mix)
  assert.equal(approved.tracks[0].high, -2.3)
  await page.click('[data-act=quick]')
  await page.click('[data-act=decisions]')
  const changed = page.locator('.passRow').filter({hasText: 'Take A · High'})
  assert.match(await changed.innerText(), /Manual edit protected/)
  assert.ok(await changed.locator('button').isDisabled())
  await page.keyboard.press('Escape')
  await page.click('#compare [data-act=versions]')
  await page.fill('#f-ver','Approved edit')
  await page.click('[data-act=versionSave]')
  await page.keyboard.press('Escape')
  const file = await download(page, 'header [data-act=save]')

  // A different browser context has no previous draft or file handles.
  const restored = await open(browser)
  await restored.click('#project')
  await restored.setInputFiles('#openFile', await file.path())
  await restored.waitForFunction(() => project.versions[1]?.name === 'Approved edit')
  assert.deepEqual(await restored.evaluate(() => mix), approved)
  assert.deepEqual(await restored.evaluate(() => live()), [14,21])
  await restored.click('#compare [data-act=a]')
  assert.ok(await restored.isDisabled('header [data-act=export]'))
  await restored.click('#compare [data-act=b]')
  await restored.click('header [data-act=export]')
  await restored.fill('#f-artist', 'Arc Relay - Studio')
  const wav = await download(restored, '[data-act=render]')
  const bytes = await readFile(await wav.path())
  assert.deepEqual([22,34].map(offset => bytes.readUInt16LE(offset)), [2,24])
  assert.equal(bytes.readUInt32LE(24), 48000)
  assert.equal(bytes.readUInt32LE(40) / 6, 1680000)
  assert.equal(bytes.length, 44 + 1680000 * 6)
  // Check the full output against the approved mix, including the seam and tails.
  const expected = await page.evaluate(async () => {
    const wav = engine.wav(await engine.render(mix))
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await wav.arrayBuffer())))
  })
  assert.deepEqual([...require('node:crypto').createHash('sha256').update(bytes).digest()], expected)
  await restored.click('dialog [data-act=phone]')
  const playlist = await download(restored, '[data-act=playlist]')
  const json = await readFile(await playlist.path(), 'utf8')
  const track = {id: 'imported-file', ...describeFile(wav.suggestedFilename())}
  const merged = mergeLibrary(json, [track], [], new Set())
  assert.equal(merged.matched, 1)
  assert.deepEqual(merged.mixes[0].ids, [track.id])
  if (process.env.KICKFOX_PLAYER_PATH) await playInKickfox(browser, wav, bytes, json)
  assert.equal(await restored.evaluate(() => project.exports[0].checked), false)
})
