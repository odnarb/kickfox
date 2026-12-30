// WebView2 transports planar PCM in shared memory. Only the JUCE host owns
// playback and rendering. KFAudio still supplies decoding, duration and WAV I/O.
(() => {
  'use strict'
  const RATE=48000
  const frames=s=>Math.round(s*RATE)
  const silent={left:0,right:0,tracks:Object.create(null)}
  const fields=['id','start','in','out','fadeIn','fadeOut','gain','pan','low','mid','high','compress','space','mute','solo']

  class KFNativeAudio extends KFAudio {
    constructor(view,report){
      super()
      this.native=true
      this.view=view
      this.report=report
      this.sequence=0
      this.pending=new Map()
      this.sources=new Map()
      this.queue=Promise.resolve()
      this.cursor=0
      this.meters=silent
      this.end=0
      this.session=null
      view.addEventListener('message',e=>{
        const m=e.data
        if(m.op==='fault'){
          this.session=null
          this.report(Error(m.error))
        }else if(m.op==='meter'){
          const s=this.session
          if(!s&&this.pauseRevision===m.revision){
            this.cursor=Math.min(this.end,m.frame)
            this.pauseRevision=null
            return
          }
          if(!s||s.revision!==m.revision)return
          if(!s.preview){
            this.cursor=m.frame
            this.meters=m
          }
          if(!m.playing)this.session=null
        }else this.finish(m)
      })
      view.addEventListener('sharedbufferreceived',e=>{
        const buffer=e.getBuffer()
        try{this.finish(e.additionalData,buffer)}
        finally{view.releaseBuffer(buffer)}
      })
    }

    request(op,args={},transfer){
      const id=++this.sequence
      return new Promise((resolve,reject)=>{
        this.pending.set(id,{resolve,reject,transfer})
        try{this.view.postMessage({id,op,...args})}
        catch(e){this.pending.delete(id);reject(e)}
      })
    }

    finish(m,buffer){
      const p=this.pending.get(m.id)
      if(!p)return
      this.pending.delete(m.id)
      try{
        if(!m.ok)throw Error(m.error||'JUCE audio request failed.')
        if(!!p.transfer!==!!buffer)throw Error('Unexpected JUCE audio response.')
        p.resolve(buffer?p.transfer(m,new Float32Array(buffer)):m)
      }catch(e){p.reject(e)}
    }

    // Serialize allocation through commit. Offline rendering can continue in
    // parallel once the host has received its immutable mix and source keys.
    enqueue(job){
      const result=this.queue.then(job)
      this.queue=result.catch(()=>{})
      return result
    }

    retainSources(){
      this.enqueue(async()=>{
        const keep=new Set(this.buffers.values())
        const before=this.sources.size
        for(const b of this.sources.keys())if(!keep.has(b))this.sources.delete(b)
        if(this.sources.size!==before)await this.request('retain',{keys:[...this.sources.values()]})
      }).catch(this.report)
    }

    async decode(bytes){
      const b=await super.decode(bytes)
      if(b.numberOfChannels>2)throw Error('Use mono or stereo audio with the JUCE engine.')
      return b
    }

    async upload(b){
      if(this.sources.has(b))return this.sources.get(b)
      if(!b)throw Error('Reopen the missing audio source.')
      const channels=b.numberOfChannels,key=crypto.randomUUID()
      if(b.sampleRate!==RATE||channels>2)throw Error('Use mono or stereo audio decoded at 48 kHz.')
      await this.request('allocate',{key,frames:b.length,channels},(m,data)=>{
        if(data.length!==channels*b.length)throw Error('Incorrect JUCE source buffer size.')
        for(let i=0;i<channels;i++)data.set(b.getChannelData(i),i*b.length)
      })
      await this.request('commit',{key})
      this.sources.set(b,key)
      return key
    }

    snapshot(mix,buffers=this.buffers){
      // Controls mutate while dragging. Capture values and source references
      // before yielding, and keep filenames and analysis out of the protocol.
      const tracks=mix.tracks.map(t=>{
        const track={media:buffers.get(t.media)}
        for(const field of fields)track[field]=t[field]
        return track
      })
      return {tracks,master:mix.master,limit:mix.limit,monitor:mix.monitor||0}
    }

    get playing(){return !!this.session&&!this.session.preview}
    get position(){return this.cursor/RATE}
    peaks(){return this.playing?this.meters:silent}

    // A new play or pause invalidates every pending operation for the old
    // session. Changes made during upload are folded into the next command.
    flush(s,throwOnError=false){
      if(s.queued)return s.queued
      s.queued=this.enqueue(async()=>{
        try{
          while(this.session===s){
            const mix=s.mix
            if(mix){
              for(const t of mix.tracks){
                if(this.session!==s||s.mix!==mix)break
                t.media=await this.upload(t.media)
              }
              if(this.session!==s||s.mix!==mix)continue
              const args={mix,loop:s.loop}
              if(!s.started)args.frame=s.frame
              s.mix=null
              if(!s.started)s.frame=null
              const ack=this.request(s.started?'update':'play',args)
              s.revision=this.sequence
              s.started=true
              await ack
            }else if(s.frame!==null){
              const ack=this.request('seek',{frame:s.frame})
              s.frame=null
              s.revision=this.sequence
              await ack
            }else break
          }
        }catch(e){
          if(this.session===s){
            this.pause()
            if(throwOnError)throw e
            this.report(e)
          }
        }finally{s.queued=null}
      })
      return s.queued
    }

    async play(mix,seconds=this.position,loop=null){
      this.end=frames(this.duration(mix))
      if(!this.end)throw Error('Add an audio clip before pressing play.')
      this.cursor=Math.max(0,frames(seconds))
      if(this.cursor>=this.end)this.cursor=0
      if(loop&&(this.position<loop[0]||this.position>=loop[1]))this.cursor=frames(loop[0])
      this.meters=silent
      this.pauseRevision=null
      this.session={mix:this.snapshot(mix),loop,frame:this.cursor}
      return this.flush(this.session,true)
    }

    pause(){
      if(!this.session)return
      const capture=this.playing&&this.session.revision
      this.session=null
      this.request('pause').catch(this.report)
      this.pauseRevision=capture?this.sequence:null
    }

    seek(seconds){
      this.pauseRevision=null
      this.cursor=Math.max(0,Math.min(this.end,frames(seconds)))
      if(this.playing){
        this.session.frame=this.cursor
        this.session.revision=null
        this.flush(this.session)
      }
    }

    update(mix,loop=null){
      this.end=frames(this.duration(mix))
      this.cursor=Math.min(this.cursor,this.end)
      if(!this.end)this.pause()
      if(!this.playing)return
      this.session.mix=this.snapshot(mix)
      this.session.loop=loop
      this.flush(this.session)
    }

    audition(buffer){
      this.pauseRevision=null
      const key=crypto.randomUUID()
      const t=record('',key,null,0,Math.min(6,buffer.duration),0,0)
      const mix=this.snapshot({tracks:[t],master:0,limit:false},new Map([[key,buffer]]))
      const s=this.session={preview:true,mix,loop:null,frame:0}
      this.flush(s)
      return {stop:()=>{
        if(this.session===s)this.pause()
        this.retainSources()
      }}
    }

    devices(){return this.request('devices')}
    device(name){return this.request('device',{name})}

    async render(input){
      const mix=this.snapshot({...input,monitor:0})
      const length=frames(this.duration(input))
      if(!length)throw Error('Add audio before rendering a mix.')
      const {output}=await this.enqueue(async()=>{
        for(const t of mix.tracks)t.media=await this.upload(t.media)
        return {output:this.request('render',{mix},(m,data)=>{
          if(m.channels!==2||m.frames!==length||data.length!==2*length)
            throw Error('Unexpected JUCE render length or channel count.')
          const b=this.ctx.createBuffer(2,length,RATE)
          b.getChannelData(0).set(data.subarray(0,length))
          b.getChannelData(1).set(data.subarray(length))
          return b
        })}
      })
      return output
    }
  }
  window.KFNativeAudio=KFNativeAudio
})()
