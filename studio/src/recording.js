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
  // Each mono WAV needs a 44-byte header and up to one pad byte.
  const capacity=Math.min(1200*48000-Math.round(start*48000),Math.floor((bytes/count-45)/3))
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

// Only one second of one input crosses WebView2 at once. Fill the final
// editor and project buffers directly, including RIFF padding on the last page.
async function readRecording(channel,total,progress){
  const buffer=engine.ctx.createBuffer(1,total,48000),plane=buffer.getChannelData(0)
  const wav=new Uint8Array(44+total*3+total%2)
  wav.set(engine.wavHeader(total,48000,true))
  for(let offset=0;offset<total;offset+=48000){
    const frames=Math.min(48000,total-offset)
    await engine.request('recordRead',{channel,offset,frames},(m,data)=>{
      if(m.channels!==1||m.frames!==frames||data.length!==frames)throw Error('Unexpected recording block.')
      plane.set(data,offset)
      const part={length:frames,numberOfChannels:1,getChannelData:()=>data}
      wav.set(engine.encodePCM(part,true).subarray(0,frames*3),44+offset*3)
    })
    progress((offset+frames)/total)
  }
  return {buffer,raw:wav.buffer,stats:measure(buffer)}
}

// A closed dialog can still be writing the take. Its elements also remain
// mounted after completion, so the window cannot infer this from the DOM.
let takeActive=false
function recordingDialog({armed,capacity},start,initial){
  takeActive=true
  modal('Recording at '+fmt(start),'<section id="liveInput"><div class="armHead"><h2 id="takeTime">00:00.00</h2><small>Input peaks · dBFS</small></div><p id="takeStatus">'+esc(deviceStatus(initial,true))+'</p>'+
    armed.map(n=>'<div class="listrow"><span>Input '+n+'</span><div class="meter"><i></i></div><kbd>−∞</kbd></div>').join('')+
    '<p id="takeHint">Recording to temporary disk storage. Stops at '+fmt(capacity/48000,0)+'. Closing this window keeps the take.</p>'+
    '<div class="actions"><button id="takeDiscard" class="line">Discard</button><button class="primary" id="takeStop" autofocus>Stop and keep</button></div></section>')
  dialog.classList.add('deviceDialog')
  const stop=$('#takeStop'),discard=$('#takeDiscard'),rows=$$('#dialog .listrow')
  const time=$('#takeTime'),status=$('#takeStatus')
  let timer,finishing=false,decide
  const close=()=>decide?decide(true):finish(true)
  const escape=e=>{e.preventDefault();close()}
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
      const {channels,frames,warning}=await engine.request('recordStop')
      if(channels!==armed.length||!Number.isInteger(frames)||frames<480||frames>capacity)throw Error('Unexpected recording size.')
      time.textContent=fmt(frames/48000)
      if(warning&&dialog.open){
        status.textContent=warning
        $('#takeHint').textContent=fmt(frames/48000)+' was saved across all inputs. Closing this window keeps the partial take.'
        stop.textContent='Keep partial take'
        stop.disabled=discard.disabled=false
        if(exit)exit.disabled=false
        const accept=await new Promise(resolve=>{decide=resolve})
        decide=null
        stop.disabled=discard.disabled=true
        if(exit)exit.disabled=true
        if(!accept){await engine.request('recordCancel');dialog.close();return}
        reason='Partial take'
      }
      const files=[]
      for(const [i,input] of armed.entries()){
        const name='Input '+input+' · Take '+(media.size+1)
        const audio=await readRecording(i,frames,fraction=>{
          status.textContent='Saving input '+input+' · '+Math.round(100*(i+fraction)/armed.length)+'%'
        })
        files.push({key:id(),name,...audio})
      }
      await engine.request('recordCancel') // Release the completed temporary files.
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
      tip((reason?reason+' · ':'')+files.length+' '+(files.length===1?'track':'tracks')+' kept · '+fmt(frames/48000))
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
  dialog.querySelector('[data-act="close"]').onclick=e=>{e.stopPropagation();close()}
  stop.onclick=close
  discard.onclick=()=>decide?decide(false):finish(false)
  poll()
}
