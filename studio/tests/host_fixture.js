// Playwright-only contract fixture. No playback, mixing or processing here.
// Native CTest covers the sound of the actual render and the WASAPI transport.
(() => {
  const listeners = {}
  const emit = data => listeners.message({data})
  let revision, frame=0, mark=0, loop, running=false
  const now = () => performance.now()
  function meter(){
    if(!running)return
    const t=now()
    frame+=Math.round((t-mark)*48)
    mark=t
    if(loop && frame>=48000*loop[1])frame-=Math.round((loop[1]-loop[0])*48000)
    emit({op:'meter',revision,frame,playing:true,tracks:{},left:0,right:0})
  }
  window.sampleMeter=meter
  setInterval(meter,16)
  function receive(m){
    const reply={id:m.id,ok:true}
    if(m.op==='allocate'||m.op==='render'){
      let data
      if(m.op==='allocate')data=new Float32Array(m.frames*m.channels)
      else{
        window.lastRender=m.mix
        if(m.mix.monitor!==0)throw Error('Monitor correction leaked into a render')
        reply.frames=Math.max(...m.mix.tracks.map(t=>Math.round(t.start*48000)+
          Math.round(t.out*48000)-Math.round(t.in*48000)))
        reply.channels=2
        // A fixed pair of non-silent levels exercises the comparison UI,
        // project round trip and encoders independently of the Windows mixer.
        data=new Float32Array(2*reply.frames)
        const gain=m.mix.limit ? .12 : .09
        for(let i=0;i<data.length;++i)data[i]=(i%48<24?gain:-gain)
      }
      listeners.sharedbufferreceived({getBuffer:()=>data.buffer,additionalData:reply})
      return
    }
    switch(m.op){
      case 'devices':Object.assign(reply,{names:[],selected:''});break
      case 'device':case 'retain':case 'commit':break
      case 'pause':running=false;break
      case 'play':case 'update':case 'seek':
        if(m.op!=='play')meter()
        if(m.frame!=null)frame=m.frame
        if(m.mix){window.lastPlayback=m.mix;loop=m.loop}
        mark=now();running=true;revision=m.id;break
      default:throw Error('Unexpected native request '+m.op)
    }
    emit(reply)
  }
  window.kickfoxNative=true
  window.chrome ??= {}
  window.chrome.webview={
    addEventListener:(event,fn)=>listeners[event]=fn,
    postMessage:message=>queueMicrotask(()=>receive(message)),
    releaseBuffer:()=>{}
  }
})()
