// Injected only into a disposable native test package. Use the same asymmetric,
// non-periodic PCM for each format, crossing both mixer and ten-second packets.
(async()=>{
  const format=TEST_FORMAT, length=TEST_LENGTH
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
      samples[length-1]=ch?-.375:.625
    }
    const stats=measure(buffer)
    const track=record('Probe','probe',stats,0,buffer.duration,0,0)
    const session=freshSession('Café','東京',[track])
    const raw=await engine.wav(buffer).arrayBuffer()
    install(session,new Map([['probe',{name:'probe.wav',buffer,raw,stats}]]))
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
    while(saveTimer!=null)await wait()
    window.chrome.webview.postMessage({test:'ok',download:true})
  }catch(e){window.chrome.webview.postMessage({test:String(e)+' '+e.stack})}
})()
