// Injected only into a disposable native test package. Use the same asymmetric,
// non-periodic PCM for each format, crossing both mixer and ten-second packets.
(async()=>{
  const format=TEST_FORMAT, length=TEST_LENGTH, processors=TEST_PROCESSORS
  const check=(ok,message)=>{if(!ok)throw Error(message)}
  const wait=()=>new Promise(resolve=>setTimeout(resolve,40))
  try{
    while(!ready||$('#app').inert)await wait()
    check(window.kickfoxFlac&&window.kickfoxDiskRender&&!token,'Expected offline native codecs')
    const buffer=engine.ctx.createBuffer(2,length,48000)
    let seed=1234
    for(let ch=0;ch<2;ch++){
      const samples=buffer.getChannelData(ch)
      for(let i=0;i<length;i++){
        seed=(Math.imul(1664525,seed)+1013904223)>>>0
        // Exercise variable compressed packet sizes on the long phone probe.
        const noise=seed/2**32-.5
        samples[i]=length>48000*60?
          Math.sin((220+ch*21)*Math.PI*2*i/48000+2400*i*i/(length*48000))*.22+
            noise*(.0001+.00009*Math.sin(i/84000)):noise*.3
      }
      if(processors){
        // A 12 kHz wave offset by 45 degrees. The sample peaks are below
        // the ceiling while its intersample peaks are substantially higher.
        for(let i=0;i<length;i++)samples[i]=(ch?-.3:.61)*Math.sin(Math.PI*(i%4+.5)/2)*
          Math.min(1,i/2400,(length-i-1)/2400)
      }else samples[length-1]=ch?-.375:.625
    }
    const stats=measure(buffer)
    const track=record('Probe','probe',stats,0,buffer.duration,0,0)
    const session=freshSession('Café','東京',[track])
    const raw=await engine.wav(buffer).arrayBuffer()
    install(session,new Map([['probe',{name:'probe.wav',buffer,raw,stats}]]))
    if(processors){
      edit('processor check',(m,t)=>{
        Object.assign(t,{midHz:12000,midQ:2,mid:1,compress:15,threshold:-18,ratio:2,attack:3,release:100})
        Object.assign(m,{ceiling:-6,limiterRelease:75})
      })
      const baseline=await engine.render(mix,{firstFrame:0,frameCount:48000})
      const meter=KFMeter.stream(baseline.length)
      meter.add(baseline)
      const before=meter.finish()
      check(before.peak<-6&&before.truePeak>-4.5,'Probe must trigger only on intersample peaks')
      edit('enable limiter',m=>m.limit=true)
    }
    range=[1,2];loop=true
    if(format==='flac'){
      const ctrl=new AbortController()
      let stopped=false
      try{
        await engine.renderExport(mix,ctrl.signal,stage=>{
          if(stage.startsWith('Mixing'))ctrl.abort()
        },{title:'Cancelled',artist:'Test'})
      }catch(e){stopped=e.name==='AbortError'}
      check(stopped&&!project.exports.length,'Cancellation failed')
    }
    exportDialog()
    const select=$('#format')
    check(select.value==='wav','WAV default changed')
    select.value=format
    select.dispatchEvent(new Event('input',{bubbles:true}))
    const filename='東京 - Café (v1).'+format
    check($('#filename').textContent.endsWith(filename),'Export name')
    await renderFile()
    check(project.exports.length===1&&project.exports[0].name===filename&&
      !project.exports[0].checked&&!engine.playing&&!linkEnabled&&!proposal,dialog.textContent)
    check(Number.isFinite(acceptedReadings.get(mix)?.truePeak),'Missing true peak')
    if(processors){
      const {truePeak,peak}=acceptedReadings.get(mix)
      check(truePeak<=-6&&truePeak>=-6.3&&peak<truePeak-2.9,'Incorrect limited output '+truePeak+' / '+peak)
    }
    while(saveTimer!=null)await wait()
    window.chrome.webview.postMessage({test:'ok',download:true})
  }catch(e){window.chrome.webview.postMessage({test:String(e)+' '+e.stack})}
})()
