// Production jobs work on an immutable revision. Only the final explicit
// acceptance changes the session, and the source remains available to undo.
function openProduction(){
  canEdit()
  if(incoming)throw Error('Review the pending mix first.')
  const t=channel()
  const pattern=media.get(t?.media)?.pattern
  const tool=(key,glyph,title,desc,disabled=false)=>'<button data-tool="'+key+'" '+(disabled?'disabled':'')+'>'+icon(glyph,20)+'<span>'+title+'<small>'+desc+'</small></span>'+icon('chevron-right')+'</button>'
  const section=(name,detail,items)=>'<section><h3>'+name+'<small title="'+esc(detail)+'">'+esc(detail)+'</small></h3><div>'+items+'</div></section>'
  modal('Production tools','<div class="production-tools">'+
    section('Create','New tracks',
      tool('new','piano','New pattern','Piano roll, drum steps and MIDI')+
      (engine.native?tool('capture','circle-dot','Record inputs','Up to eight mono tracks'):'')+
      (pattern?tool('pattern','chart-spline','Edit pattern','Selected track · Notes and automation'):''))+
    section('Selected clip',t?t.name+' · '+fmt(span(t)):'Select a clip first',
      tool('parts','layers','Separate stems','Drums, bass, vocals and other parts',!t)+
      tool('fx','plug','VST3 effects','Render a clip with an installed effect',!t))+
    section('Working mix',mix.tracks.length+(mix.tracks.length===1?' track · ':' tracks · ')+fmt(dur(mix)),
      tool('sequence','workflow','Arrange sections',mix.tracks.length<2?'Add a second track to arrange':'Order clips and blend transitions',mix.tracks.length<2)+
      tool('mastering','chart-spline','Mastering','Spectrum, loudness and peak ceiling',!t)+
      tool('finish','gauge','Mix and master','Balance tracks and target loudness',!t))+'</div>')
  dialog.classList.add('productionMenu')
  dialog.querySelectorAll('[data-tool]').forEach(b=>b.onclick=async()=>{
    try{
      const action=b.dataset.tool
      if(action==='new'||action==='pattern')return openComposer(action==='new')
      if(action==='capture')return await openRecording()
      engine.pause()
      if(action==='mastering')return await openMastering()
      if(action==='finish')return masterDialog()
      if(action==='sequence')return sequenceDialog()
      if(span(t)<.1||span(t)>900)throw Error('Choose a clip between 0.1 seconds and 15 minutes.')
      if(!token)return toolNotice('Offline mode','Save your project and reopen Kickfox-Studio.exe with its full application folder to use effects and stem separation.')
      await processing('Checking local tools',async job=>{
        const info=await (await bridge('production',{signal:job.signal})).json()
        if(job.live())action==='parts'?stemDialog(info):effectsDialog(info)
      })
    }catch(e){error(e)}
  })
}
const jobButton=label=>'<div class="actions"><button data-act="produce" class="line">Back</button><button id="processGo" class="primary">'+label+'</button></div>'
function toolNotice(title,detail){
  modal(title,'<p role="status">'+esc(detail)+'</p><div class="actions">'+btn('produce','arrow-left','Back to tools','line')+'</div>')
}
function clipScope(track){
  return '<div class="clipScope">'+icon('audio-lines')+'<b>'+esc(track.name)+'</b><small>'+fmt(span(track))+' · Before mix effects</small></div>'
}
async function processing(title,work){
  const ctrl=new AbortController(),rev=mixRevision
  modal(title,'<progress></progress><p id="process-progress" role="status">Processing locally…</p>'+btn('close','','Cancel','line'))
  const status=$('#process-progress'),cancel=()=>{if(!dialog.open)ctrl.abort()}
  const job={signal:ctrl.signal,live:()=>status.isConnected&&dialog.open&&!ctrl.signal.aborted&&mixRevision===rev,
    report:message=>{status.textContent=message}}
  dialog.addEventListener('close',cancel)
  try{await work(job)}
  catch(e){if(job.live())modal('Processing paused','<p>'+esc(e.message)+'</p>'+btn('produce','rotate-ccw','Back to tools','line'))}
  finally{dialog.removeEventListener('close',cancel)}
}
function modelChoice(){
  return '<label>Assistant<select id="productionModel"><option value="">Local analysis</option>'+
    api.models.map(m=>'<option>'+esc(m)+'</option>').join('')+'</select></label>'
}
async function consult(job,model,prompt){
  job.report('Asking the local model…')
  const res=await bridge('ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model,prompt}),signal:job.signal})
  return (await res.json()).text
}
function masterDialog(){
  modal('Mix and master','<p>Measure the full song, adjust the master gain and check the result with peak protection enabled. You can preview each change before keeping it.</p>'+
    '<div class="two"><label>Target loudness<select id="masterGoal"><option value="-14">−14 LUFS</option><option value="-16">−16 LUFS</option><option value="-18">−18 LUFS</option><option value="-12">−12 LUFS</option></select></label>'+modelChoice()+'</div>'+
    '<label class="pair"><input type="checkbox" id="masterBalance" checked>Balance tracks before mastering</label>'+jobButton('Measure and preview'))
  $('#processGo').onclick=()=>{
    const goal=Number($('#masterGoal').value),model=$('#productionModel').value,balance=$('#masterBalance').checked
    processing('Mix and master',async job=>{
      job.report('Measuring the full working mix…')
      const measureMix=async m=>KFMeter.loudness(await engine.render(copy(m)))
      const a=await measureMix(mix)
      if(!job.live())return
      if(a.lufs==null||!Number.isFinite(a.lufs))throw Error('Use a longer, audible section for a loudness reading.')
      let next=copy(mix)
      if(model){
        const task=balance?'Balance tracks, preserve dynamics and shape tone.':'Adjust only the master level and peak protection.'
        const answer=await consult(job,model,KFGuide.prompt(task+' Aim for '+goal+' LUFS. Current level '+a.lufs.toFixed(2)+' LUFS.',mix,selection))
        const plan=KFGuide.parse(answer,mix,selection)
        if(balance)next=plan.mix
        else next.master=plan.mix.master
      }else if(balance){
        try{next=KFGuide.local('Mix the session',mix,selection).mix}
        catch(e){if(!/no change|already/i.test(e.message))throw e}
      }
      next.limit=true
      let b
      for(let i=0;i<4&&job.live();i++){
        job.report('Checking output · pass '+(i+1))
        b=await measureMix(next)
        if(!Number.isFinite(b.lufs))throw Error('Cannot measure this output.')
        const gain=Math.round(clamp(next.master+goal-b.lufs,-60,12)*10)/10
        if(i===3||Math.abs(goal-b.lufs)<.15||gain===next.master)break
        next.master=gain
      }
      if(!job.live())return
      if(!diffEdits(next).length)throw Error('The current mix already matches these settings.')
      const note='Target '+goal+' LUFS · Initial preview '+b.lufs.toFixed(1)+' LUFS · '+b.peak.toFixed(1)+' dBFS sample peak.'+
        (Math.abs(goal-b.lufs)>.5?' The preview missed the target. Review the peak guard and available gain.':'')
      dialog.close()
      proposalStart({mix:next,source:model?'Ollama · '+model:'Local analysis',title:balance?'Mix and master':'Mastering',note,measurement:{a,b}},false)
    })
  }
}

function sequenceDialog(){
  modal('Arrange sections','<p>Each track becomes one section. Use this on successive takes or song sections. Layered stems will move apart.</p>'+
    '<label>Order<select id="sectionOrder"><option value="energy">Build energy</option><option value="arc">Build and release</option><option value="tracks">Top to bottom</option></select></label>'+
    '<div class="two">'+field('Crossfade (seconds)','cross',1,true,'min="0" max="10"')+modelChoice()+'</div>'+jobButton('Preview arrangement'))
  $('#processGo').onclick=()=>{
    const model=$('#productionModel').value,order=$('#sectionOrder').value,blend=Number(getField('cross'))
    processing('Arrange sections',async job=>{
      if(!(blend>=0&&blend<=10))throw Error('Choose a crossfade of up to ten seconds.')
      const next=copy(mix),rows=next.tracks.map((t,i)=>{
        const raw=media.get(t.media).buffer
        let sum=0,n=0
        for(let c=0;c<raw.numberOfChannels;c++){
          const read=KFMeter.channelReader(raw,c)
          for(let j=Math.round(t.in*48000);j<Math.round(t.out*48000);j+=17){sum+=read(j)**2;n++}
        }
        return {id:i+1,seconds:rnd(span(t)),level:rnd(db(Math.sqrt(sum/n))+t.gain)}
      })
      let ids=rows.map(r=>r.id)
      if(model){
        const prompt='Sequence these audio clips. Order goal '+order+'. Use every id once. Reply only as JSON with an order array of integer ids. Level is RMS in dB. '+JSON.stringify(rows)
        ids=JSON.parse(await consult(job,model,prompt)).order
        if(!Array.isArray(ids)||ids.length!==rows.length||new Set(ids).size!==ids.length||ids.some(i=>!Number.isInteger(i)||i<1||i>rows.length))
          throw Error('The model must place each section exactly once.')
      }else if(order!=='tracks'){
        ids.sort((i,j)=>rows[i-1].level-rows[j-1].level)
        if(order==='arc'&&ids.length>2)ids.push(ids.splice(1,1)[0])
      }
      let previous=null
      for(const index of ids){
        const t=next.tracks[index-1]
        const sec=previous?Math.floor(Math.min(blend,span(t)/2,span(previous)/2)*1000)/1000:0
        t.start=previous?rnd(end(previous)-sec):0
        if(previous){previous.fadeOut=sec;t.fadeIn=sec}
        if(end(t)>1200||t.fadeIn+t.fadeOut>span(t)+1e-6)throw Error('Choose shorter clips or fades for this order.')
        previous=t
      }
      if(!job.live())return
      if(!diffEdits(next).length)throw Error('The sections already follow this order and blend.')
      dialog.close()
      proposalStart({mix:next,title:'Arrange sections',source:model?'Ollama · '+model:'Local analysis',
        note:ids.map(i=>next.tracks[i-1].name).join(' → '),focus:[0,engine.duration(next)]},false)
      loop=false;sync()
    })
  }
}
// The desktop helper receives only the selected, trimmed clip without mix FX.
function selectedPCM(t){
  const src=media.get(t.media).buffer
  const first=Math.round(t.in*48000),last=Math.round(t.out*48000)
  const b=new AudioBuffer({numberOfChannels:2,length:last-first,sampleRate:48000})
  for(let c=0;c<2;c++)src.copyFromChannel(b.getChannelData(c),c%src.numberOfChannels,first)
  return b
}
async function audioJob(job,kind,options,source){
  const headers={'X-Kickfox-Job':JSON.stringify(options),'Content-Type':source?'audio/wav':'application/json'}
  const body=source?engine.wav(source):'{}'
  return bridge(kind,{method:'POST',signal:job.signal,headers,body})
}
function stemDialog(info){
  const track=channel()
  if(!info.stems)return toolNotice('Separate stems','The local Demucs model is missing. Follow the stem setup in PRODUCTION.md, then reopen Studio.')
  const choices=[['drums','Drums'],['bass','Bass'],['vocals','Vocals'],['other','Other instruments']]
  modal('Separate stems',clipScope(track)+'<p>Choose parts to extract locally with Demucs. Each estimate may contain bleed.</p><div class="stemOptions">'+
    choices.map(([v,n])=>'<label class="pair"><input type="checkbox" name="stem" value="'+v+'" checked>'+n+'</label>').join('')+
    '</div><p id="capacity" role="status"></p>'+jobButton('Separate and review'))
  const parts=()=>$$('input[name=stem]:checked').map(el=>el.value)
  function budget(){
    const count=parts().length,size=count*(Math.ceil(span(track)*48000)*4+44)/1048576
    const available=MEDIA_BUDGET/1048576-[...activeMedia().values()].reduce((n,m)=>n+m.raw.byteLength/1048576,0)
    const valid=count>0&&size<=available&&Math.max(mix.tracks.length,activeMedia().size)+count<=64
    $('#capacity').textContent=size.toFixed(1)+' MB · '+available.toFixed(1)+' MB available.'+(!count?' Choose at least one part.':valid?' Separation can take several minutes.':' Select fewer parts or a shorter clip.')
    $('#processGo').disabled=!valid
  }
  $$('input[name=stem]').forEach(el=>el.onchange=budget);budget()
  $('#processGo').onclick=()=>{
    const chosen=parts()
    processing('Separate stems',async job=>{
      job.report('Separating '+chosen.length+' parts with Demucs…')
      const source=selectedPCM(track)
      const res=await audioJob(job,'stems',{parts:chosen.join(',')},source)
      const pcm=await res.arrayBuffer(),files=[]
      for(let j=0;j<chosen.length&&job.live();j++){
        const name=choices.find(c=>c[0]===chosen[j])[1]
        job.report('Reading '+name+'…')
        const raw=extractStem(pcm,chosen.length,j,source.length)
        const buffer=await engine.decodeSource(raw)
        files.push({name,raw,buffer})
      }
      if(job.live())stageAudio(track,files,source,true)
    })
  }
}
function extractStem(bytes,count,index,frames){
  if(bytes.byteLength!==44+frames*count*4)throw Error('Stem length changed during separation.')
  const result=new ArrayBuffer(44+frames*4),out=new DataView(result)
  new Uint8Array(result,0,44).set(new Uint8Array(bytes,0,44))
  out.setUint32(4,result.byteLength-8,true);out.setUint16(22,2,true)
  out.setUint32(28,192000,true);out.setUint16(32,4,true);out.setUint32(40,frames*4,true)
  const pairs=new Uint32Array(bytes,44),target=new Uint32Array(result,44)
  for(let i=0;i<frames;i++)target[i]=pairs[i*count+index]
  return result
}
function effectsDialog(info){
  if(!info.effects.length)return toolNotice('VST3 effects','No installed effects found. Install a trusted x64 VST3 effect in Common Files / VST3, then reopen this panel.')
  const track=channel()
  modal('VST3 effects',clipScope(track)+'<p>Choose a trusted stereo effect. The effect runs in its own local process with your Windows permissions.</p>'+
    '<label>Installed effect<select id="fxChoose">'+info.effects.map(v=>'<option value="'+esc(v.key)+'">'+esc(v.name)+'</option>').join('')+'</select></label>'+jobButton('Load controls'))
  const load=(key,index)=>processing('Opening effect',async job=>{
    const res=await audioJob(job,'inspect',{key,index})
    const data=await res.json()
    if(!job.live())return
    modal('VST3 effects',clipScope(track)+'<label>Effect<select id="fxSlot">'+data.effects.map((v,i)=>'<option value="'+i+'" '+(i===index?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>'+
      '<p>Normalized controls · Clip length and mix settings stay unchanged.</p>'+
      (data.parameters.length>6?'<input type="search" id="fxSearch" aria-label="Filter effect controls" placeholder="Filter controls…">':'')+
      '<div id="fxParams">'+data.parameters.map(p=>'<label><span>'+esc(p.name)+'</span><input type="range" min="0" max="1" step=".001" value="'+Number(p.value)+'" data-fx="'+Number(p.id)+'"><output></output></label>').join('')+'</div>'+
      '<p id="fxEmpty" role="status" '+(data.parameters.length?'hidden':'')+'>'+(data.parameters.length?'No matching controls.':'No editable controls. The effect will use its defaults.')+'</p>'+jobButton('Render preview'))
    $('#fxSlot').onchange=e=>load(key,+e.target.value)
    const values={}
    for(const sl of $$('[data-fx]')){
      const readout=()=>{
        const value=(sl.valueAsNumber*100).toFixed(1)+'%'
        sl.nextElementSibling.value=value
        sl.setAttribute('aria-valuetext',value)
      }
      sl.oninput=()=>{values[sl.dataset.fx]=sl.valueAsNumber;readout()}
      readout()
    }
    const filter=$('#fxSearch')
    if(filter)filter.oninput=()=>{
      const q=filter.value.trim().toLowerCase()
      for(const row of $$('#fxParams label'))row.hidden=!row.firstElementChild.textContent.toLowerCase().includes(q)
      $('#fxEmpty').hidden=!!$('#fxParams label:not([hidden])')
    }
    $('#processGo').onclick=()=>processing('Rendering effect',async job=>{
      const source=selectedPCM(track)
      const res=await audioJob(job,'effect',{key,index,values},source)
      const raw=await res.arrayBuffer(),buffer=await engine.decodeSource(raw)
      if(buffer.length!==source.length)throw Error('The effect changed the clip length.')
      if(job.live())stageAudio(track,[{name:data.effects[index],raw,buffer}],source,false)
    })
  })
  $('#processGo').onclick=()=>load($('#fxChoose').value,0)
}
function stageAudio(track,files,original,split){
  const snapshot=mix,rows=[{name:'Original',buffer:original},...files]
  modal(split?'Review stems':'Review effect',clipScope(track)+'<p>Listen to the first six seconds of each source.'+
    (split?' Keeping adds aligned tracks and mutes the source.':' Keeping uses the rendered audio on this clip.')+' Undo restores the original.</p><div id="layerList">'+
    rows.map((f,i)=>'<div class="listrow"><b>'+esc(f.name)+'</b><div class="grow"></div><button class="line" data-hear="'+i+'">'+icon('play')+'Listen</button></div>').join('')+
    '</div><div class="actions">'+btn('close','','Discard','line')+'<button id="keepLayers" class="primary">'+icon('check')+(split?'Keep stems':'Keep effect')+'</button></div>')
  $$('[data-hear]').forEach(el=>el.onclick=async()=>{
    const stopping=el.dataset.active==='true'
    stopFile();$$('[data-hear]').forEach(b=>{b.dataset.active='false';b.innerHTML=icon('play')+'Listen'})
    if(stopping)return
    const buf=rows[+el.dataset.hear].buffer
    auditionSource=engine.audition(buf)
    el.dataset.active='true';el.innerHTML=icon('square')+'Stop'
    const current=auditionSource
    setTimeout(()=>{if(current===auditionSource){stopFile();el.dataset.active='false';el.innerHTML=icon('play')+'Listen'}},Math.min(6,buf.duration)*1000+120)
  })
  $('#keepLayers').onclick=()=>{
    try{
      canEdit();stopFile()
      if(mix!==snapshot)throw Error('The working mix changed. Process this clip again.')
      const retained=split?activeMedia():activeMedia({...mix,tracks:mix.tracks.filter(t=>t!==track)})
      if(retained.size+files.length>64||[...retained.values(),...files].reduce((n,m)=>n+m.raw.byteLength,0)>MEDIA_BUDGET)
        throw Error('Save the project and try a shorter clip or fewer sources.')
      const next=copy(mix),ix=mix.tracks.indexOf(track)
      const added=files.map((f,i)=>{
        const key=id(),stats=measure(f.buffer)
        const name=(track.name+' · '+f.name).slice(0,512)
        const asset={...f,key,stats,name:name+'.wav'}
        const t={...copy(track),media:key,in:0,out:f.buffer.duration,stats,name}
        if(split){t.id=id();t.color=(mix.tracks.length+i)%palette.length;t.mute=false}
        return {asset,t}
      })
      if(split){next.tracks[ix].mute=true;next.tracks[ix].solo=false}
      next.tracks.splice(ix+(split?1:0),split?0:1,...added.map(a=>a.t))
      added.forEach(({asset})=>{media.set(asset.key,asset);engine.buffers.set(asset.key,asset.buffer)})
      dialog.close();commit(split?'separate stems':'apply VST3 effect',next,added[0].t.id)
    }catch(e){error(e)}
  }
}
