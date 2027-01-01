// Playwright-only contract fixture. No playback, mixing or processing here.
// Native CTest covers the sound of the actual render and the WASAPI transport.
(() => {
  const listeners = {}
  const emit = data => listeners.message({data})
  window.downloadResult=(url,complete)=>emit({op:'download',url,complete})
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
      if(m.op==='allocate'){
        data=new Float32Array(m.frames*m.channels)
        window.lastUpload={key:m.key,frames:m.frames,channels:m.channels,data}
      }
      else{
        window.lastRender=m.mix
        if(m.mix.monitor!==0)throw Error('Monitor correction leaked into a render')
        reply.frames=Math.max(...m.mix.tracks.map(t=>Math.round(t.start*48000)+
          Math.round(t.out*48000)-Math.round(t.in*48000)))
        if(m.firstFrame!==undefined){
          if(m.firstFrame<0||m.frameCount<1||m.firstFrame+m.frameCount>reply.frames)
            throw Error('Invalid render region')
          window.lastWindow={firstFrame:m.firstFrame,frameCount:m.frameCount}
          reply.frames=m.frameCount
        }
        reply.channels=2
        // A calibration signal with adjustable master level lets the editor
        // exercise its loudness feedback loop independently of the mixer.
        data=new Float32Array(2*reply.frames)
        const gain=(m.mix.limit ? .12 : .09)*10**(m.mix.master/20)
        for(let i=0;i<data.length;++i)data[i]=(((m.firstFrame||0)+i%reply.frames)%48<24?gain:-gain)
      }
      listeners.sharedbufferreceived({getBuffer:()=>data.buffer,additionalData:reply})
      return
    }
    switch(m.op){
      case 'audioSettings':
        Object.assign(reply,{asio:!!m.asio,inputs:window.inputMissing?[]:['Test'],outputs:[],buffer:0,input:'Test'})
        break
      case 'configureAudio':break
      case 'recordCancel':
        window.releasedCapture=true;window.captureDisposition=m.op;break
      case 'takeRelease':case 'takeErase':
        if(!m.takeId||m.takeId!==window.captureId)throw Error('Wrong take')
        window.releasedCapture=true;window.captureDisposition=m.op;break
      case 'takeList':reply.takes=[];break
      case 'recordStart':
        window.lastCapture=m;window.releasedCapture=false;window.captureDisposition=''
        window.capturedFrames=window.slowWriter?76800:4800
        if(window.kickfoxRecovery)reply.takeId=window.captureId=crypto.randomUUID().replaceAll('-','')
        break
      case 'recordStatus':
        Object.assign(reply,{frames:window.capturedFrames,saved:4800,levels:[.25,.5],interrupted:!!window.inputWarning})
        break
      case 'recordStop':
        if(window.slowWriter&&m.poll){Object.assign(reply,{draining:true,saved:4800,frames:window.capturedFrames});break}
        Object.assign(reply,{frames:window.capturedFrames,channels:window.lastCapture.armed.length,warning:window.inputWarning})
        break
      case 'recordRead':{
        if(m.takeId!==window.captureId)throw Error('Wrong take')
        if(window.releasedCapture||m.frames>48000||m.offset+m.frames>window.capturedFrames)throw Error('Invalid recording block')
        const data=new Float32Array(m.frames).fill(m.channel?-.5:.25)
        Object.assign(reply,{frames:m.frames,channels:1})
        listeners.sharedbufferreceived({getBuffer:()=>data.buffer,additionalData:reply})
        return
      }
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
