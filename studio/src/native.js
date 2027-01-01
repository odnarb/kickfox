// WebView2 transports planar PCM in shared memory. Only the JUCE host owns
// playback and rendering. Use WebView2 for decoding, EQ plots and WAV I/O.
// Missing controls are meaningful. Never materialize defaults during recall.
const fxDefaults={lowHz:150,midHz:1000,highHz:6000,lowQ:Math.SQRT1_2,midQ:1,highQ:Math.SQRT1_2,
  threshold:-18,ratio:4,attack:10,release:100,ceiling:-1,limiterRelease:100}
const eqParams=['lowHz','midHz','highHz','lowQ','midQ','highQ']
const compParams=['threshold','ratio','attack','release'],limitParams=['ceiling','limiterRelease']
const usesCompressor=t=>compParams.some(k=>t[k]!=null)
;(() => {
  'use strict'
  const RATE=48000
  const PACKET=10*RATE
  const frames=s=>Math.round(s*RATE)
  const silent={left:0,right:0,tracks:Object.create(null)}
  const fields=['id','start','in','out','fadeIn','fadeOut','gain','pan','low','mid','high','compress','space','mute','solo',...eqParams,...compParams]

  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

  // Sessions already retain the immutable WAV for autosave and portable files.
  // Read canonical 48 kHz PCM in place instead of keeping another Float32 copy.
  // Extra chunks, other rates and nonstandard headers use the browser decoder.
  function pcmSource(bytes){
    if(!(bytes instanceof ArrayBuffer)||bytes.byteLength<44)return
    const h=new DataView(bytes),u16=i=>h.getUint16(i,true),u32=i=>h.getUint32(i,true)
    const channels=u16(22),width=u16(34)/8,stride=width*channels,size=u32(40)
    if(h.getUint32(0)!==0x52494646||u32(4)!==bytes.byteLength-8||
       h.getUint32(8)!==0x57415645||h.getUint32(12)!==0x666d7420||u32(16)!==16||
       u16(20)!==1||(channels!==1&&channels!==2)||(width!==2&&width!==3)||
       u32(24)!==RATE||u32(28)!==RATE*stride||u16(32)!==stride||
       h.getUint32(36)!==0x64617461||!size||size%stride||44+size+size%2!==bytes.byteLength)return
    const length=size/stride,pcm=new Uint8Array(bytes,44,size)
    // Bulk reads are on the import, analysis and native upload paths. Keep
    // format selection and sample decoding outside the per-sample callback.
    const words=width===2?new Int16Array(bytes,44,size/2):null
    function channelReader(ch){
      if(!Number.isInteger(ch)||ch<0||ch>=channels)throw new RangeError('Invalid audio channel.')
      const start=ch*width
      // Left-align the sign bit in a signed 32-bit word, then normalize.
      return width===2 ? i=>{
        const p=start+i*stride
        return (pcm[p]<<16|pcm[p+1]<<24)/2**31
      } : i=>{
        const p=start+i*stride
        return (pcm[p]<<8|pcm[p+1]<<16|pcm[p+2]<<24)/2**31
      }
    }
    function copyFromChannel(dest,ch,first=0){
      if(!Number.isInteger(ch)||ch<0||ch>=channels||!Number.isInteger(first)||first<0)
        throw new RangeError('Invalid audio channel or offset.')
      const count=Math.min(dest.length,length-first)
      if(words){
        for(let i=0,p=first*channels+ch;i<count;i++,p+=channels)dest[i]=words[p]/32768
      }else{
        for(let i=0,p=first*stride+ch*3;i<count;i++,p+=stride)
          dest[i]=(pcm[p]<<8|pcm[p+1]<<16|pcm[p+2]<<24)/2**31
      }
    }
    return {
      sampleRate:RATE,numberOfChannels:channels,length,duration:length/RATE,
      channelReader,copyFromChannel,
      getChannelData(ch){
        const data=new Float32Array(length)
        copyFromChannel(data,ch)
        return data
      }
    }
  }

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
        if(m.op==='download'){
          this.onDownload?.(m)
        }else if(m.op==='fault'){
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
          if(m.buffering){
            s.waitingSince??=performance.now()
            if(!s.warned&&performance.now()-s.waitingSince>600){
              s.warned=true
              this.report(Error('Waiting for disk audio. Playback will resume at the same position.'))
            }
          }else s.waitingSince=null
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

    async decodeSource(bytes){
      const source=pcmSource(bytes)
      if(!source)return this.decode(bytes)
      // Allow input and paint between full-track scans on draft recovery.
      await new Promise(resolve=>setTimeout(resolve,0))
      return source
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

    encodePCM(buffer, mono = false) {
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
      return bytes;
    }

    wavPCM(buffer, mono = false) {
      return new Blob([this.encodePCM(buffer,mono)]);
    }

    wav(buffer, mono = false) {
      return new Blob([this.wavHeader(buffer.length,buffer.sampleRate,mono), this.wavPCM(buffer,mono)], {type: 'audio/wav'});
    }

    async upload(b,active=()=>true,progress=()=>{}){
      if(this.sources.has(b))return this.sources.get(b)
      if(!b)throw Error('Reopen the missing audio source.')
      const channels=b.numberOfChannels,key=crypto.randomUUID()
      if(b.sampleRate!==RATE||channels>2)throw Error('Use mono or stereo audio decoded at 48 kHz.')
      // The browser-only test host still implements the original one-shot
      // protocol. Desktop uploads are bounded and keep the same cache key.
      const step=window.kickfoxDiskPlayback?PACKET:b.length
      try{
        for(let pos=0;pos<b.length;pos+=step){
          if(!active())throw new DOMException('Upload cancelled','AbortError')
          const count=Math.min(step,b.length-pos)
          await this.request('allocate',{key,frames:count,channels},(m,data)=>{
            if(data.length!==channels*count)throw Error('Incorrect JUCE source buffer size.')
            for(let i=0;i<channels;i++)b.copyFromChannel(data.subarray(i*count,(i+1)*count),i,pos)
          })
          await this.request('commit',{key,total:b.length})
          progress(pos+count)
        }
      }catch(e){
        if(window.kickfoxDiskPlayback)await this.request('dropUpload')
        throw e
      }
      this.sources.set(b,key)
      return key
    }

    snapshot(mix,buffers=this.buffers){
      // Controls mutate while dragging. Capture values and source references
      // before yielding, and keep filenames and analysis out of the protocol.
      const tracks=mix.tracks.map(t=>{
        const track={media:buffers.get(t.media)}
        for(const field of fields)if(t[field]!==undefined)track[field]=t[field]
        return track
      })
      const snapshot={tracks,master:mix.master,limit:mix.limit,monitor:mix.monitor||0}
      for(const key of limitParams)if(mix[key]!==undefined)snapshot[key]=mix[key]
      return snapshot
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
                t.media=await this.upload(t.media,()=>this.session===s)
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

    // Reuse immutable cached sources for playback, analysis and export.
    async renderExport(input,signal,progress,flac=null){
      const mix=this.snapshot({...input,monitor:0}),total=frames(this.duration(input))
      if(!total)throw Error('Add audio before exporting a mix.')
      if(flac&&!window.kickfoxFlac)throw Error('Reopen Studio with the FLAC-capable native host.')
      const result=this.renderQueue.then(async()=>{
        signal.throwIfAborted()
        const cancel=()=>this.request('diskCancel').catch(this.report)
        signal.addEventListener('abort',cancel,{once:true})
        try{
          const meter=KFMeter.stream(total),parts=flac?null:[this.wavHeader(total,RATE)]
          let done=0
          const next=()=>this.request('diskNext',done?{}:flac?{mix,flac}:{mix},(m,data)=>{
              const n=m.frames
              if(m.channels!==2||n!==Math.min(PACKET,total-done)||data.length!==2*n)
                throw Error('Unexpected disk render length or channel count.')
              // Meter and pack while this read-only shared buffer is valid.
              // No AudioBuffer or whole packet copy survives the callback.
              signal.throwIfAborted()
              const block={length:n,sampleRate:RATE,numberOfChannels:2,
                getChannelData:ch=>data.subarray(ch*n,(ch+1)*n)}
              meter.add(block)
              if(parts)parts.push(this.wavPCM(block))
              return n
          })
          // Post the first request before the cache can be pruned. Once
          // native has the snapshot it owns the files for the whole job.
          const first=await this.enqueue(async()=>{
            const size=mix.tracks.reduce((sum,t)=>sum+(t.media?.length||0),0)
            let sent=0
            for(const t of mix.tracks){
              signal.throwIfAborted()
              const source=t.media
              t.media=await this.upload(source,()=>!signal.aborted,n=>
                progress('Preparing temporary audio',(sent+n)/size))
              sent+=source.length
            }
            signal.throwIfAborted()
            return {output:next()}
          })
          while(done<total){
            const count=await (done?next():first.output)
            signal.throwIfAborted()
            done+=count
            progress('Mixing and checking peaks',done/total)
            signal.throwIfAborted()
          }
          signal.throwIfAborted()
          const stats=meter.finish()
          const blob=flac?await this.finishFlac(signal,progress):new Blob(parts,{type:'audio/wav'})
          return {stats,blob}
        }finally{
          signal.removeEventListener('abort',cancel)
          await this.request('diskEnd')
        }
      })
      this.renderQueue=result.then(()=>{},()=>{})
      return result
    }

    async finishFlac(signal,progress){
      progress('Checking every FLAC sample',0)
      const {bytes}=await this.request('flacFinish')
      signal.throwIfAborted()
      if(!Number.isSafeInteger(bytes)||bytes<42)throw Error('Invalid FLAC length.')
      // Native has decoded both channels and checked the master against
      // the encoded file. Copy only the valid bytes before releasing each
      // shared buffer. The final 32-bit word may include padding.
      let offset=0
      const pull=async controller=>{
        signal.throwIfAborted()
        const packet=await this.request('flacRead',{offset},(m,data)=>{
          const count=Math.min(1024*1024,bytes-offset)
          if(m.bytes!==count||data.byteLength!==Math.ceil(count/4)*4)
            throw Error('Unexpected FLAC packet size.')
          return new Uint8Array(data.buffer,0,count).slice()
        })
        signal.throwIfAborted()
        controller.enqueue(packet)
        offset+=packet.length
        progress('Preparing FLAC download',offset/bytes)
        if(offset===bytes)controller.close()
      }
      const blob=await new Response(new ReadableStream({pull}),{headers:{'Content-Type':'audio/flac'}}).blob()
      if(blob.size!==bytes)throw Error('Incomplete FLAC download.')
      return blob
    }

    // Validate the transferred STREAMINFO independently of the native
    // round trip. Avoid decoding a full-length second copy in WebView2.
    async verifyFlac(blob,seconds){
      const info=new DataView(await blob.slice(0,42).arrayBuffer())
      if(blob.size<=42||info.getUint32(0)!==0x664c6143||(info.getUint32(4)&0x7fffffff)!==34)
        throw Error('Invalid FLAC header.')
      const format=info.getUint32(18)
      const count=(format&15)*2**32+info.getUint32(22)
      if((format>>>12)!==RATE||((format>>>9)&7)!==1||((format>>>4)&31)!==23||count!==frames(seconds))
        throw Error('FLAC sample rate, channel count, bit depth or duration failed verification.')
      return {duration:count/RATE,numberOfChannels:2}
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
