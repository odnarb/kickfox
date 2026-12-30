// One pattern is an immutable source in the media pool. Time is measured in
// integer MIDI ticks. PCM is deterministic so editing and rendering agree.
const KFInstrument=(()=>{
  const beat=480, bar=beat*4, rate=48000
  const voices={keys:'Electric keys',bass:'Round bass',pad:'Glass pad',drums:'Studio kit'}
  const kit={36:'Kick',38:'Snare',39:'Clap',42:'Hi-hat',46:'Open hat',45:'Tom',51:'Ride',49:'Crash'}
  const lanes={volume:108,pan:64}
  function blank(bpm=120){
    return {voice:'keys',bpm,bars:1,tone:72,attack:8,depth:12,notes:[],volume:[],pan:[]}
  }
  function validate(p){
    const check=ok=>{if(!ok)throw Error('Invalid pattern. Use 1–64 bars, 40–240 BPM and up to 2,048 notes.')}
    const integer=(n,a,b)=>check(Number.isInteger(n)&&n>=a&&n<=b)
    check(p&&typeof p.voice==='string'&&Object.hasOwn(voices,p.voice))
    integer(p.bars,1,64)
    check(Number.isFinite(p.bpm)&&p.bpm>=40&&p.bpm<=240)
    for(const key of ['tone','attack','depth'])integer(p[key],0,100)
    const length=p.bars*bar
    check(Array.isArray(p.notes)&&p.notes.length<=2048)
    let total=0
    for(const n of p.notes){
      check(n)
      integer(n.at,0,length-1);integer(n.len,1,length-n.at)
      integer(n.key,0,127);integer(n.vel,1,127)
      total+=n.len
    }
    if(total*60/(beat*p.bpm)>900)throw Error('Shorten the sustained notes in this part to reduce rendering time.')
    for(const lane of Object.keys(lanes)){
      check(Array.isArray(p[lane])&&p[lane].length<=2048)
      let prev=-1
      for(const point of p[lane]){
        check(point);integer(point.at,prev+1,length);integer(point.value,0,127);prev=point.at
      }
    }
    return p
  }
  function valueAt(p,lane,tick){
    const points=p[lane]
    let start=0,value=lanes[lane]
    for(const next of points){
      if(next.at>tick)return value+(next.value-value)*(tick-start)/(next.at-start)
      start=next.at;value=next.value
    }
    return value
  }

  function synth(p,ctx,{click=false,count=false}={}){
    validate(p)
    const frames=ticks=>Math.round(ticks*60*rate/(p.bpm*beat))
    const lead=count?bar:0,size=frames(p.bars*bar+lead)
    const b=ctx.createBuffer(2,size,rate),left=b.getChannelData(0),right=b.getChannelData(1)
    const drum=p.voice==='drums',pad=p.voice==='pad',bass=p.voice==='bass'
    const cutoff=140*100**(p.tone/100),alpha=1-Math.exp(-2*Math.PI*cutoff/rate)
    for(const n of p.notes){
      const start=frames(n.at+lead),gate=frames(n.at+n.len+lead)-start
      const amp=n.vel/127,step=2*Math.PI*440*2**((n.key-69)/12)/rate
      const kick=[35,36].includes(n.key),snare=[38,39,40].includes(n.key),tom=[41,43,45,47,48,50].includes(n.key)
      const decay=kick?12:snare?17:tom?11:[42,44].includes(n.key)?40:n.key===46?10:n.key===51?5:6
      const length=Math.min(size-start,drum?Math.ceil(7*rate/decay):gate+Math.round((pad?.24:.06)*rate))
      const rise=rate*(.001+.00001*p.attack**2*(pad ? 4 : drum ? .1 : 1))
      const upper2=step*2<Math.PI*.96,upper3=step*3<Math.PI*.96
      let phase=0,seed=1234567+n.key,prev=0,filtered=0
      for(let i=0;i<length;i++){
        const t=i/rate
        let sample
        if(drum){
          seed=(Math.imul(seed,1664525)+1013904223)>>>0
          const noise=seed/2147483648-1
          phase+=2*Math.PI*(kick?51+130*Math.exp(-45*t):snare?195:tom?110*2**((n.key-45)/12):8000)/rate
          if(kick)sample=Math.sin(phase)*.94
          else if(n.key===39)sample=noise*(t<.036?Math.exp(-140*(t%.012)):.45)
          else if(snare)sample=Math.sin(phase)*.28+noise*.63
          else if(tom)sample=Math.sin(phase)*.66+noise*.07
          else if(n.key===51)sample=(noise-prev)*.16+Math.sin(phase*.43)*.16
          else sample=(noise-prev)*.33
          sample*=Math.exp(-decay*t)
          prev=noise
        }else{
          phase+=step*(1+.006*(p.depth/100)*Math.sin(30*t))
          const env=i<=gate?1:((length-i)/(length-gate))**2
          const fundamental=Math.sin(phase),second=upper2?Math.sin(phase*2):0,third=upper3?Math.sin(phase*3):0
          const wave=pad ? .42*(fundamental+Math.sin(phase*1.004))+.16*second :
            bass ? .8*fundamental+.18*second+.10*third :
            (.72*fundamental+.27*Math.exp(-5*t)*third)*(.32+.68*Math.exp(-1.8*t))
          sample=wave*env
        }
        filtered+=alpha*(sample-filtered)
        left[start+i]+=filtered*amp*(drum?.88:.47)*Math.min(1,i/rise)
      }
    }
    // Interpolate controller points once per segment. The last millisecond
    // fades to silence at the loop seam, including sustained final notes.
    const boundaries=[...new Set([0,...p.volume.map(x=>x.at),...p.pan.map(x=>x.at),p.bars*bar])].sort((a,b)=>a-b)
    for(let j=1;j<boundaries.length;j++){
      const a=boundaries[j-1],z=boundaries[j],first=frames(lead+a),last=frames(lead+z)
      const volume=valueAt(p,'volume',a),pan=valueAt(p,'pan',a)
      const dv=(valueAt(p,'volume',z)-volume)/(last-first),dp=(valueAt(p,'pan',z)-pan)/(last-first)
      for(let i=first;i<last;i++){
        const v=(volume+(i-first)*dv)/127,x=pan+(i-first)*dp
        const s=Math.tanh(left[i]*v)*Math.min(1,(size-i)/48)
        left[i]=s*Math.min(1,(127-x)/63)
        right[i]=s*Math.min(1,x/64)
      }
    }
    for(let tick=0;tick<(click?p.bars*bar+lead:lead);tick+=beat){
      const first=frames(tick)
      for(let j=0;j<2000&&first+j<size;j++){
        const pulse=.23*Math.sin(2*Math.PI*(tick%bar?880:1320)*j/rate)*Math.exp(-j/350)
        left[first+j]+=pulse;right[first+j]+=pulse
      }
    }
    return b
  }

  // Standard MIDI File type 0. Channel 10 is reserved for the kit.
  function midi(p){
    validate(p)
    const channel=p.voice==='drums'?9:0,tempo=Math.round(60000000/p.bpm)
    const events=[[0,0xff,81,3,tempo>>16,(tempo>>8)&255,tempo&255],[0,0xc0+channel,{keys:4,bass:33,pad:89,drums:0}[p.voice]]]
    for(const lane of Object.keys(lanes))for(const point of p[lane])events.push([point.at,176+channel,lane==='volume'?7:10,point.value])
    for(const n of [...p.notes].sort((a,b)=>a.at-b.at)){
      events.push([n.at,144+channel,n.key,n.vel],[n.at+n.len,128+channel,n.key,0])
    }
    events.push([p.bars*bar,255,47,0])
    let tick=0
    const bytes=[]
    for(const [at,...event] of events.sort((a,b)=>a[0]-b[0])){
      let delta=at-tick
      const vlq=[delta&127]
      while(delta>>=7)vlq.unshift(128|(delta&127))
      bytes.push(...vlq,...event);tick=at
    }
    const n=bytes.length
    return Uint8Array.from([77,84,104,100,0,0,0,6,0,0,0,1,beat>>8,beat&255,77,84,114,107,0,n>>16,(n>>8)&255,n&255,...bytes])
  }
  // Parse only bounded chunks. Return independent track/channel parts so the
  // player can choose which notes to place on each Studio lane.
  function parseMidi(bytes){
    let pos=0,limit=bytes.length,bpm=120,tempoTick=Infinity,changes=false,noteCount=0
    const fail=()=>{throw Error('Choose a valid type 0 or 1 MIDI file with beat-based timing.')}
    const byte=()=>pos<limit?bytes[pos++]:fail()
    const data=()=>{const n=byte();return n<128?n:fail()}
    const u16=()=>byte()*256+byte(),u32=()=>u16()*65536+u16()
    function delta(){
      let n=0
      for(let i=0;i<4;i++){
        const x=byte();n=n*128+(x&127)
        if(x<128)return n
      }
      fail()
    }
    if(limit>2**21||u32()!==0x4d546864||u32()!==6||u16()>1)fail()
    const tracks=u16(),division=u16(),parts=[]
    if(!division||division>32767||!tracks||tracks>128)fail()
    for(let i=0;i<tracks;i++){
      if(u32()!==0x4d54726b)fail()
      const size=u32()
      limit=pos+size
      if(limit>bytes.length)fail()
      const channels=new Map()
      let time=0,at=0,running=0
      while(pos<limit){
        time+=delta();at=Math.round(time*beat/division)
        const code=bytes[pos]>=128?byte():running
        if(!code)fail()
        running=code<240?code:0
        if(code===255||code===240||code===247){
          const kind=code===255?byte():-1,len=delta()
          if(kind===81&&len===3){
            const tempo=byte()*65536+byte()*256+byte()
            if(!tempo)fail()
            const v=Math.round(60000000/tempo*100)/100
            if(tempoTick!==Infinity&&bpm!==v)changes=true
            if(at<tempoTick){tempoTick=at;bpm=v}
          }else pos+=len
          if(pos>limit)fail()
          continue
        }
        if(code>=240)fail()
        const ch=code&15,op=code>>4,a=data(),b=op===12||op===13?0:data()
        if(!channels.has(ch))channels.set(ch,{pattern:{...blank(),voice:ch===9?'drums':'keys'},held:new Map()})
        const {pattern:p,held}=channels.get(ch)
        if(op===12&&ch!==9)p.voice=a>=32&&a<=39?'bass':a>=88&&a<=95?'pad':'keys'
        if(op===9&&b){
          if(++noteCount>32768)throw Error('Import a smaller MIDI selection.')
          const note={at,key:a,vel:b,len:0}
          p.notes.push(note)
          if(!held.has(a))held.set(a,[])
          held.get(a).push(note)
        }else if(op===8||op===9){
          const n=held.get(a)?.shift()
          if(n)n.len=Math.max(1,at-n.at)
        }else if(op===11&&(a===7||a===10)){
          const lane=a===7?p.volume:p.pan
          if(lane.at(-1)?.at===at)lane.pop()
          lane.push({at,value:b})
        }
      }
      for(const [ch,{pattern:p}] of channels){
        if(!p.notes.length)continue
        let end=at
        for(const n of p.notes){n.len||=Math.max(1,at-n.at);end=Math.max(end,n.at+n.len)}
        p.bars=Math.ceil(end/bar)
        parts.push({label:'Track '+(i+1)+' · Ch '+(ch+1)+' · '+p.notes.length+' notes',pattern:p})
      }
      limit=bytes.length
    }
    if(!parts.length)throw Error('No MIDI notes found.')
    for(const part of parts)part.pattern.bpm=bpm
    return {parts,changes}
  }
  return {bar,beat,kit,voices,lanes,blank,validate,synth,midi,parseMidi,valueAt}
})()
