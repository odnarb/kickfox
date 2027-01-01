// Injected into a disposable offline package by disk_project.py.
(async () => {
  const check=(ok,message)=>{if(!ok)throw Error(message)}
  const wait=()=>new Promise(resolve=>setTimeout(resolve,50))
  const seconds=300, rate=48000, bytes=316800220
  const phase=TEST_PHASE, processors=TEST_PROCESSORS
  let stage='startup',output
  const checkpoint=download
  download=(blob,name)=>{output={blob,name}}

  // One reusable second per source, with distinct integer-cycle tones.
  function source(index){
    const width=index?2:3, align=2*width, size=seconds*rate*align
    const header=new DataView(new ArrayBuffer(44))
    const tag=(offset,text)=>[...text].forEach((c,i)=>header.setUint8(offset+i,c.charCodeAt(0)))
    tag(0,'RIFF');tag(8,'WAVEfmt ');tag(36,'data')
    for(const [offset,n] of [[4,size+36],[16,16],[24,rate],[28,rate*align],[40,size]])
      header.setUint32(offset,n,true)
    for(const [offset,n] of [[20,1],[22,2],[32,align],[34,width*8]])header.setUint16(offset,n,true)
    const pcm=new Uint8Array(rate*align)
    for(let frame=0;frame<rate;frame++)for(let ch=0;ch<2;ch++){
      const hz=220+index*70+ch*30
      const sample=Math.round(2**(width*8-5)*Math.sin(2*Math.PI*hz*frame/rate))
      for(let k=0;k<width;k++)pcm[frame*align+ch*width+k]=sample>>(8*k)
    }
    return new File([header,...Array(seconds).fill(new Blob([pcm]))],
      index?'Stem '+index+'.wav':'Test - Disk project.wav',{type:'audio/wav'})
  }

  function verify(snapshot){
    check(snapshot.name==='Disk project'&&snapshot.mix.master===-3&&snapshot.mix.tracks.length===5,
      'Working mix or approved edit lost')
    check(snapshot.versions[0].mix.master===0&&snapshot.passes[0].changes[0].after===-3,
      'Original or approval history lost')
    if(processors)check(snapshot.mix.limit&&snapshot.mix.ceiling===-6&&snapshot.mix.limiterRelease===80&&
      snapshot.mix.tracks.every((t,i)=>t.midHz===220+i*70&&t.midQ===1.5&&t.release===125&&t.compress===50)&&
      !('ceiling' in snapshot.versions[0].mix),'Lost processing settings or changed the original')
    check(snapshot.files.length===5&&snapshot.files.reduce((n,f)=>n+f.bytes.byteLength,0)===bytes,
      'Wrong media size')
    check(!linkEnabled&&!engine.playing&&!proposal&&!incoming,'Unexpected access, playback or pending edit')
  }

  async function save(){
    stage='import'
    await prepareImports([0,1,2,3,4].map(source))
    check(importBatch.length===5&&importBatch.every(f=>!f.error),importBatch.map(f=>f.error).join(' '))
    $('#mode').value='aligned'
    place()
    if(processors)edit('channel processing',m=>{
      m.tracks.forEach((t,i)=>Object.assign(t,{gain:10,lowHz:100,lowQ:.6,low:-2,midHz:220+i*70,
        midQ:1.5,mid:8,highHz:7500,highQ:.85,high:1,compress:50,threshold:-30,ratio:3,attack:4,release:125}))
      Object.assign(m,{limit:true,ceiling:-6,limiterRelease:80})
    })
    stage='approval'
    proposalStart({title:'Headroom',source:'Quick tools',mix:{...copy(mix),master:-3}},false)
    check(mix.master===0&&reviewCount()===1,'Preview changed working mix')
    proposalFinish(true)
    verify(serial(false))
    stage='initial autosave'
    while(saveTimer!=null)await wait()
    check($('#status').textContent==='Draft saved',$('#status').textContent)
    verify(await draft('get'))
    stage='portable save'
    await saveFile()
    check(output.name.endsWith('.kickfox')&&output.blob.size>bytes*4/3,'Missing project download')
    stage='portable reopen'
    const original=media
    const projectData=await readProject(output.blob)
    check(projectData.files.every(f=>f.bytes instanceof Blob),'Expected sliced project audio')
    output=null
    await openSnapshot(projectData)
    for(const [key,m] of media)check(m.raw===original.get(key).raw&&m.buffer===original.get(key).buffer,
      'Reopen duplicated unchanged audio')
    verify(serial(false))
    stage='draft write'
    // Distinguish this write from the earlier autosave after a forced exit.
    selectTrack(mix.tracks[4].id)
    await draft('put',serial(false))
    stage='draft read'
    const stored=await draft('get')
    verify(stored)
    for(const f of stored.files)check(sameBytes(f.bytes,media.get(f.key).raw),'Draft bytes changed')
    // The runner kills the test process only after the transaction completed.
    checkpoint(new Blob(['saved']),'checkpoint.txt')
  }

  async function recover(){
    stage='recovery'
    check(dirty,'Expected automatic draft recovery')
    verify(serial(false))
    check(selection===mix.tracks[4].id,'Recovered stale autosave')
    if(TEST_PLAYBACK){
      stage='disk transport'
      const until=async predicate=>{
        for(let i=0;i<100;i++){if(predicate())return;await wait()}
        throw Error('Playback did not reach its target at '+engine.position)
      }
      check(window.kickfoxDiskPlayback,'Disk playback missing')
      await engine.play(mix,278.95,[278.5,279.1])
      await until(()=>engine.playing&&engine.position<278.9&&engine.peaks().left>0)
      if(processors)await until(()=>engine.peaks().limiterReduction>0&&
        mix.tracks.every(t=>engine.peaks().reduction?.[t.id]>0))
      check(engine.sources.size===5,'Missing native source cache')
      engine.update({...mix,master:-9},null)
      engine.seek(4.25)
      await until(()=>engine.playing&&engine.position>4.3&&engine.position<6&&engine.peaks().right>0)
      const section=await engine.render(mix,{firstFrame:48000,frameCount:48001})
      check(section.length===48001&&engine.playing,'Parallel analysis stopped playback')
      engine.pause()
      check(mix.master===-3,'Monitoring altered the approved mix')
    }
    stage='render'
    exportDialog()
    await renderFile()
    check(output?.name.endsWith('.wav'),dialog.textContent)
    const {blob}=output
    const h=new DataView(await blob.slice(0,44).arrayBuffer())
    check(blob.size===86400044&&h.getUint32(0)===0x52494646&&h.getUint32(8)===0x57415645&&
      h.getUint16(22,true)===2&&h.getUint32(24,true)===rate&&h.getUint16(34,true)===24&&
      h.getUint32(40,true)===blob.size-44,'Expected five-minute stereo 24-bit WAV')
    const stats=acceptedReadings.get(mix)
    check(Number.isFinite(stats?.lufs)&&Number.isFinite(stats?.truePeak),'Missing full render metering')
    // Confirm the accepted -3 dB master actually reached both channels, all
    // the way to the final frame. The generated tones repeat every second.
    // Check exactly the same positions without decoding a five-minute
    // channel for every individual sample on a packed source.
    const gain=10**(-3/20),point=new Float32Array(1)
    if(processors)check(stats.truePeak<=-6&&stats.truePeak>-6.4,'Unexpected true peak '+stats.truePeak)
    // Compare the streamed 24-bit download to independent analysis requests.
    // Include the last sample, where lookahead must drain without shifting audio.
    const prefix=processors&&await engine.render(mix,{firstFrame:0,frameCount:rate*10+1})
    const tail=processors&&await engine.render(mix,{firstFrame:rate*seconds-1,frameCount:1})
    for(const frame of [1,rate*10-1,rate*10,rate*seconds-1]){
      const pcm=new Uint8Array(await blob.slice(44+6*frame,50+6*frame).arrayBuffer())
      for(let ch=0;ch<2;ch++){
        const p=ch*3
        const sample=(pcm[p]<<8 | pcm[p+1]<<16 | pcm[p+2]<<24)>>8
        if(processors){
          const reference=frame<prefix.length?prefix.getChannelData(ch)[frame]:tail.getChannelData(ch)[0]
          check(Math.abs(sample-Math.round(reference*8388608))<=2,'Processed PCM mismatch at '+frame)
          continue
        }
        const sum=mix.tracks.reduce((n,t)=>{
          media.get(t.media).buffer.copyFromChannel(point,ch,frame)
          return n+point[0]
        },0)
        check(Math.abs(sample-Math.round(sum*gain*8388608))<=2,'Unexpected approved master PCM')
      }
    }
    check(project.exports.length===1&&!project.exports[0].checked,'Invalid listening confirmation')
    while(saveTimer!=null)await wait()
    const saved=await draft('get')
    verify(saved)
    check(saved.exports.length===1,'Export log did not autosave')
    window.chrome.webview.postMessage({test:'ok'})
  }

  try{
    while(!ready||$('#app').inert)await wait()
    check(engine.native&&window.kickfoxDiskRender&&location.protocol==='file:','Expected native disk kit')
    check(!linkEnabled&&!engine.playing,'Unexpected access or playback')
    if(phase==='save')await save()
    else await recover()
  }catch(e){window.chrome.webview.postMessage({test:stage+': '+String(e)})}
})()
