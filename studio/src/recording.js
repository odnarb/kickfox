// Windows device settings and synchronized mono takes. Enumerating endpoints
// never starts a stream. Recording is the only action that requests input.
function openAudioSettings(){return deviceDialog(false)}
function openRecording(){return deviceDialog(true)}

function deviceStatus(s,recording=false){
  if(!s.active)return '48 kHz · Driver may adjust the requested buffer.'
  const ms=n=>n>0?(n/48).toFixed(1)+' ms':'unavailable'
  return [s.driver,s.actualBuffer+' samples',recording?'Input '+ms(s.inputLatency):'',
    'Output '+ms(s.outputLatency),s.xruns>=0?s.xruns+' dropouts':''].filter(Boolean).join(' · ')
}

function recordingPlan(text,start){
  const armed=text.split(',').map(n=>n.trim())
  if(armed.length>8||armed.some(n=>!/^\d+$/.test(n)||+n<1||+n>64)||new Set(armed.map(Number)).size!==armed.length)
    throw Error('Choose up to eight different input numbers from 1 to 64, separated by commas.')
  const count=armed.length
  if(Math.max(mix.tracks.length,activeMedia().size)+count>64)throw Error('Keep the project within 64 tracks and sources.')
  let bytes=MEDIA_BUDGET
  for(const file of activeMedia().values())bytes-=file.raw.byteLength
  // 24-bit mono WAV per track, bounded by project and native capture storage.
  const capacity=Math.floor(Math.min((1200-start)*48000,32*1024**2/count,(bytes/count-45)/3))
  if(capacity<48000)throw Error('Leave at least one second of timeline and project storage for each input.')
  return {armed:armed.map(Number).sort((a,b)=>a-b),capacity}
}

async function deviceDialog(recording){
  if(!engine.native)return
  if(recording){canEdit();engine.pause()}
  const start=engine.position
  modal(recording?'Record inputs':'Audio settings',
    '<section id="devicePlan"><div class="two"><label>Driver<select id="audioDriver"><option value="wasapi">WASAPI</option><option value="asio">ASIO</option></select></label>'+
    '<label>Buffer<select id="audioBuffer">'+[0,32,64,128,256,512,1024,2048,4096].map(n=>'<option value="'+n+'">'+(n?n+' samples':'Automatic')+'</option>').join('')+'</select></label></div>'+
    '<div class="two"><label>Stereo output<select id="audioOut"></select></label><label>Recording input<select id="audioIn"></select></label></div>'+
    '<p id="audioStatus" role="status">Looking for audio devices…</p>'+
    (recording?'<section class="armPanel"><div class="armHead"><h3>Record at '+fmt(start)+'</h3><small>Mono · 48 kHz · 24-bit</small></div>'+
      '<div class="armControls"><label>Input numbers<input id="audioArmed" value="1" aria-describedby="takeLimit" placeholder="1, 2, 3, 4"></label>'+
      '<button class="line" data-arm="1">Input 1</button><button class="line" data-arm="1, 2">Inputs 1 + 2</button></div>'+
      '<p id="takeLimit" role="status"></p><small>Separate inputs with commas for individual tracks. Playback and monitoring stay off.</small></section>':'')+
    '<div class="actions">'+
    (recording?btn('close','','Cancel','line'):btn('help','keyboard','Help and shortcuts','line'))+
    '<button class="primary" id="deviceApply" disabled>'+(recording?icon('circle-dot')+'Start recording':'Apply')+'</button></div></section>')
  dialog.classList.add('deviceDialog')
  const driver=$('#audioDriver'),buffer=$('#audioBuffer'),output=$('#audioOut'),input=$('#audioIn')
  const status=$('#audioStatus'),apply=$('#deviceApply'),armed=$('#audioArmed')
  const visible=()=>dialog.open&&apply.isConnected
  const asio=()=>driver.value==='asio'
  function update(){
    if(asio())input.value=output.value
    apply.disabled=output.disabled||(asio()&&!output.value)||(recording&&!input.value)
    if(!recording)return
    const hint=$('#takeLimit')
    try{
      const plan=recordingPlan(armed.value,start)
      armed.setAttribute('aria-invalid','false')
      hint.textContent=!input.value?'Choose a recording input to arm channels.':
        plan.armed.length+' armed · Up to '+fmt(plan.capacity/48000,0)+' per take'
    }catch(e){
      armed.setAttribute('aria-invalid','true')
      hint.textContent=e.message
      apply.disabled=true
    }
  }
  async function refresh(initial=false){
    driver.disabled=apply.disabled=output.disabled=input.disabled=true
    status.textContent='Looking for audio devices…'
    try{
      const s=await engine.request('audioSettings',initial?{}:{asio:asio()})
      if(!visible())return
      driver.value=s.asio?'asio':'wasapi'
      if(initial)buffer.value=s.buffer
      output.replaceChildren(new Option(s.asio?'Choose interface':'System default',''))
      input.replaceChildren(new Option(s.asio?'Same interface as output':'Off',''))
      for(const name of s.outputs)output.add(new Option(name,name))
      for(const name of s.inputs)input.add(new Option(name,name))
      output.value=s.outputs.includes(s.output)?s.output:''
      input.value=s.inputs.includes(s.input)?s.input:''
      output.disabled=false;input.disabled=s.asio
      status.textContent=s.asio&&!s.outputs.length?'No ASIO driver found. Choose WASAPI or install the interface driver.':deviceStatus(s)
      update()
    }finally{driver.disabled=false}
  }
  driver.onchange=()=>refresh().catch(error)
  output.onchange=input.onchange=update
  if(armed){
    armed.oninput=update
    for(const button of $$('[data-arm]'))button.onclick=()=>{
      armed.value=button.dataset.arm
      armed.focus()
      update()
    }
  }
  apply.onclick=async()=>{
    try{
      const plan=recording?recordingPlan(armed.value,start):null
      const config={asio:asio(),buffer:+buffer.value,output:output.value,input:input.value}
      apply.disabled=driver.disabled=output.disabled=input.disabled=buffer.disabled=true
      for(const el of $$('#audioArmed,[data-arm]'))el.disabled=true
      engine.pause()
      await engine.request('configureAudio',config)
      if(!visible())return
      if(!recording){dialog.close();return}
      const s=await engine.request('recordStart',plan)
      if(!visible()){await engine.request('recordCancel');return}
      recordingDialog(plan,start,s)
    }catch(e){
      if(!visible())return
      apply.disabled=driver.disabled=output.disabled=buffer.disabled=false
      input.disabled=asio()
      for(const el of $$('#audioArmed,[data-arm]'))el.disabled=false
      update()
      error(e)
    }
  }
  await refresh(true)
}

// A closed dialog can still be writing the take. Its elements also remain
// mounted after completion, so the window cannot infer this from the DOM.
let takeActive=false
function recordingDialog({armed,capacity},start,initial){
  takeActive=true
  modal('Recording at '+fmt(start),'<section id="liveInput"><div class="armHead"><h2 id="takeTime">00:00.00</h2><small>Input peaks · dBFS</small></div><p id="takeStatus">'+esc(deviceStatus(initial,true))+'</p>'+
    armed.map(n=>'<div class="listrow"><span>Input '+n+'</span><div class="meter"><i></i></div><kbd>−∞</kbd></div>').join('')+
    '<p>Stops at '+fmt(capacity/48000,0)+'. Closing this window keeps the take.</p>'+
    '<div class="actions"><button id="takeDiscard" class="line">Discard</button><button class="primary" id="takeStop" autofocus>Stop and keep</button></div></section>')
  dialog.classList.add('deviceDialog')
  const stop=$('#takeStop'),discard=$('#takeDiscard'),rows=$$('#dialog .listrow')
  const time=$('#takeTime'),status=$('#takeStatus')
  let timer,finishing=false
  const escape=e=>{e.preventDefault();finish(true)}
  const close=()=>finish(true)
  dialog.addEventListener('cancel',escape)
  dialog.addEventListener('close',close)
  const owner=project
  async function finish(keep,reason=''){
    if(finishing)return
    finishing=true
    clearTimeout(timer)
    stop.disabled=discard.disabled=true
    const exit=dialog.querySelector('[data-act="close"]')
    if(exit)exit.disabled=true
    status.textContent=keep?'Saving tracks…':'Discarding take…'
    try{
      if(!keep){await engine.request('recordCancel');dialog.close();return}
      const buffers=await engine.request('recordStop',{},(m,data)=>{
        if(m.channels!==armed.length||data.length!==m.frames*armed.length||m.frames>capacity)throw Error('Unexpected recording size.')
        return armed.map((n,i)=>{
          const b=engine.ctx.createBuffer(1,m.frames,48000)
          b.getChannelData(0).set(data.subarray(i*m.frames,(i+1)*m.frames))
          return b
        })
      })
      const files=[]
      for(const [i,buffer] of buffers.entries()){
        const name='Input '+armed[i]+' · Take '+(media.size+1)
        files.push({key:id(),name,buffer,raw:await engine.wav(buffer,true).arrayBuffer(),stats:measure(buffer)})
      }
      if(project!==owner)throw Error('Project changed during capture.')
      canEdit()
      const next=copy(mix)
      for(const f of files){
        next.tracks.push(record(f.name,f.key,f.stats,0,f.buffer.duration,start,next.tracks.length))
        media.set(f.key,{...f,name:f.name+'.wav'})
        engine.buffers.set(f.key,f.buffer)
      }
      loop=false;range=[0,Math.max(...next.tracks.map(end))]
      commit('record inputs',next,next.tracks.at(-files.length).id)
      zoomTo(1);seek(start)
      dialog.close()
      tip((reason?reason+' · ':'')+files.length+' '+(files.length===1?'track':'tracks')+' kept · '+fmt(buffers[0].duration))
    }catch(e){
      await engine.request('recordCancel').catch(()=>{})
      dialog.close();error(e)
    }finally{
      takeActive=false
      dialog.removeEventListener('cancel',escape)
      dialog.removeEventListener('close',close)
    }
  }
  async function poll(){
    try{
      const s=await engine.request('recordStatus')
      if(finishing)return
      if(s.interrupted||s.full)return finish(true,s.interrupted?'Device interrupted':'Take limit reached')
      time.textContent=fmt(s.frames/48000)
      status.textContent=deviceStatus(s,true)
      rows.forEach((row,i)=>{
        const peak=s.levels[i]
        row.querySelector('i').style.width=clamp((db(peak)+60)*100/60,0,100)+'%'
        if(peak>=1)row.classList.add('clipped')
        row.querySelector('kbd').textContent=row.classList.contains('clipped')?'CLIP':peak?db(peak).toFixed(1):'−∞'
      })
      timer=setTimeout(poll,80)
    }catch(e){if(!finishing)finish(true,e.message)}
  }
  dialog.querySelector('[data-act="close"]').onclick=e=>{e.stopPropagation();finish(true)}
  stop.onclick=()=>finish(true)
  discard.onclick=()=>finish(false)
  poll()
}
