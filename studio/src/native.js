// WebView2 transports planar PCM in shared memory. Only the JUCE host owns
// playback and rendering. Use WebView2 for decoding, EQ plots and WAV I/O.
(() => {
  'use strict'
  const RATE=48000
  const PACKET=10*RATE
  const frames=s=>Math.round(s*RATE)
  const silent={left:0,right:0,tracks:Object.create(null)}
  const fields=['id','start','in','out','fadeIn','fadeOut','gain','pan','low','mid','high','compress','space','mute','solo']

  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

  class KFNativeAudio {
    constructor(view,report){
      this.ctx=new AudioContext({sampleRate:RATE,latencyHint:'interactive'})
      this.buffers=new Map()
      this.native=true
      this.renderQueue=Promise.resolve()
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
        if(typeof m==='string')return // Native window actions are separate from audio replies.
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

    retainSources(keep=new Set(this.buffers.values())){
      this.enqueue(async()=>{
        const before=this.sources.size
        for(const b of this.sources.keys())if(!keep.has(b))this.sources.delete(b)
        if(this.sources.size!==before)await this.request('retain',{keys:[...this.sources.values()]})
      }).catch(this.report)
    }

    async decode(bytes) {
      const input = ArrayBuffer.isView(bytes)
        ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        : bytes.slice(0);
      const b = await this.ctx.decodeAudioData(input);
      if (b.numberOfChannels > 2) throw Error('Use mono or stereo audio with the JUCE engine.');
      return b;
    }

    duration(mix) {
      return mix.tracks.reduce((end, t) => {
        const out = t.out ?? this.buffers.get(t.media)?.duration ?? 0;
        return Math.max(end, frames(t.start) + frames(out) - frames(t.in));
      }, 0) / RATE;
    }

    wavHeader(length, sampleRate, mono = false) {
      const stride = mono ? 3 : 6, size = length * stride;
      // Align odd-length mono data to RIFF's word boundary. The data chunk
      // excludes the pad byte and the enclosing RIFF length includes it.
      const padded = size + (size % 2);
      if (padded > 0xffffffff - 36) throw new Error('This export is too long for a standard WAV file.');
      const bytes = new Uint8Array(44), header = new DataView(bytes.buffer);
      const tag = (offset, s) => { for (let i = 0; i < s.length; i++) bytes[offset+i] = s.charCodeAt(i); };
      const u16 = (i, n) => header.setUint16(i, n, true);
      const u32 = (i, n) => header.setUint32(i, n, true);
      tag(0, 'RIFF'); u32(4, padded + 36); tag(8, 'WAVEfmt '); u32(16, 16);
      u16(20, 1); u16(22, mono ? 1 : 2); u32(24, sampleRate); u32(28, sampleRate * stride);
      u16(32, stride); u16(34, 24); tag(36, 'data'); u32(40, size);
      return bytes;
    }

    wavPCM(buffer, mono = false) {
      const size = buffer.length * (mono ? 3 : 6);
      const bytes = new Uint8Array(size + size % 2);
      const l = buffer.getChannelData(0), r = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l;
      let o = 0;
      for (let i = 0; i < buffer.length; i++) {
        const a = clamp(Math.round(l[i] * 8388608), -8388608, 8388607);
        bytes[o++] = a; bytes[o++] = a >> 8; bytes[o++] = a >> 16;
        if (!mono) {
          const b = clamp(Math.round(r[i] * 8388608), -8388608, 8388607);
          bytes[o++] = b; bytes[o++] = b >> 8; bytes[o++] = b >> 16;
        }
      }
      return new Blob([bytes]);
    }

    wav(buffer, mono = false) {
      return new Blob([this.wavHeader(buffer.length,buffer.sampleRate,mono), this.wavPCM(buffer,mono)], {type: 'audio/wav'});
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

    // The offline worker owns its own files. Never populate the playback
    // cache or queue a second packet while one is still being written.
    async renderExport(input,signal,progress){
      const mix=this.snapshot({...input,monitor:0}),total=frames(this.duration(input))
      if(!total)throw Error('Add audio before exporting a mix.')
      const sources=new Map()
      let size=0
      for(const t of mix.tracks){
        const b=t.media
        if(!b||b.sampleRate!==RATE||b.numberOfChannels>2)throw Error('Check the source audio before exporting.')
        if(!sources.has(b)){
          sources.set(b,crypto.randomUUID())
          size+=b.length
        }
        t.media=sources.get(b)
      }
      const result=this.renderQueue.then(async()=>{
        signal.throwIfAborted()
        const cancel=()=>this.request('diskCancel').catch(this.report)
        signal.addEventListener('abort',cancel,{once:true})
        try{
          let sent=0
          for(const [b,key] of sources){
            const channels=b.numberOfChannels
            for(let pos=0;pos<b.length;pos+=PACKET){
              signal.throwIfAborted()
              const count=Math.min(PACKET,b.length-pos)
              await this.request('diskAllocate',{frames:count,channels},(m,data)=>{
                if(data.length!==channels*count)throw Error('Incorrect export block size.')
                for(let ch=0;ch<channels;ch++)data.set(b.getChannelData(ch).subarray(pos,pos+count),ch*count)
              })
              signal.throwIfAborted()
              await this.request('diskWrite',{key,total:b.length})
              sent+=count
              progress('Preparing temporary audio',sent/size)
            }
          }
          const meter=KFMeter.stream(total),parts=[this.wavHeader(total,RATE)]
          let done=0
          while(done<total){
            signal.throwIfAborted()
            const b=await this.request('diskNext',done?{}:{mix},(m,data)=>{
              const n=m.frames
              if(m.channels!==2||n!==Math.min(PACKET,total-done)||data.length!==2*n)
                throw Error('Unexpected disk render length or channel count.')
              const block=this.ctx.createBuffer(2,n,RATE)
              block.getChannelData(0).set(data.subarray(0,n))
              block.getChannelData(1).set(data.subarray(n))
              return block
            })
            meter.add(b)
            parts.push(this.wavPCM(b))
            done+=b.length
            progress('Mixing and checking peaks',done/total)
          }
          signal.throwIfAborted()
          return {stats:meter.finish(),blob:new Blob(parts,{type:'audio/wav'})}
        }finally{
          signal.removeEventListener('abort',cancel)
          await this.request('diskEnd')
        }
      })
      this.renderQueue=result.then(()=>{},()=>{})
      return result
    }

    // Verify the assembled header and decode the complete payload in slices.
    // Each decoder call sees an independent, correctly sized stereo WAV.
    async verifyWav(blob,seconds,signal,progress){
      const total=frames(seconds),header=this.wavHeader(total,RATE)
      const bytes=new Uint8Array(await blob.slice(0,44).arrayBuffer())
      if(blob.size!==44+6*total||!header.every((x,i)=>bytes[i]===x))throw Error('Invalid WAV header or length.')
      for(let pos=0;pos<total;pos+=PACKET){
        signal.throwIfAborted()
        const count=Math.min(PACKET,total-pos)
        const part=new Blob([this.wavHeader(count,RATE),blob.slice(44+6*pos,44+6*(pos+count))])
        const b=await this.decode(await part.arrayBuffer())
        if(b.numberOfChannels!==2||b.length!==count||b.sampleRate!==RATE)throw Error('WAV verification failed.')
        progress('Verifying rendered audio',(pos+count)/total)
      }
      return {duration:total/RATE,numberOfChannels:2}
    }

    async render(input,windowFrames){
      const mix=this.snapshot({...input,monitor:0})
      const total=frames(this.duration(input))
      if(!total)throw Error('Add audio before rendering a mix.')
      const options={mix}
      if(windowFrames){
        const {firstFrame,frameCount}=windowFrames
        if(!Number.isInteger(firstFrame)||firstFrame<0||!Number.isInteger(frameCount)||
           frameCount<1||frameCount>60*RATE+32||firstFrame+frameCount>total)
          throw Error('Invalid analysis window.')
        Object.assign(options,{firstFrame,frameCount})
      }
      const length=options.frameCount??total
      // JUCE has one offline worker. Wait outside the upload/transport queue
      // so playback and A/B switching stay responsive during long renders.
      const result=this.renderQueue.then(()=>this.enqueue(async()=>{
        for(const t of mix.tracks)t.media=await this.upload(t.media)
        return {output:this.request('render',options,(m,data)=>{
          if(m.channels!==2||m.frames!==length||data.length!==2*length)
            throw Error('Unexpected JUCE render length or channel count.')
          const b=this.ctx.createBuffer(2,length,RATE)
          b.getChannelData(0).set(data.subarray(0,length))
          b.getChannelData(1).set(data.subarray(length))
          return b
        })}
      })).then(job=>job.output)
      this.renderQueue=result.then(()=>{},()=>{})
      return result
    }
  }
  window.KFNativeAudio=KFNativeAudio
})()
