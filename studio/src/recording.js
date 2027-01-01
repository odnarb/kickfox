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
    '<div class="row"><p id="audioStatus" class="grow" role="status">Looking for audio devices…</p>'+
    '<button id="refreshAudio" type="button" title="Refresh audio devices" aria-label="Refresh audio devices" disabled>'+icon('refresh-cw',15)+'Refresh</button></div>'+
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
  const rescan=$('#refreshAudio')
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
  async function refresh(initial=false,preserve=false){
    const previous=preserve?{output:output.value,input:input.value}:null
    rescan.disabled=driver.disabled=apply.disabled=output.disabled=input.disabled=true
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
      const selected=previous||s
      output.value=s.outputs.includes(selected.output)?selected.output:''
      input.value=s.inputs.includes(selected.input)?selected.input:''
      output.disabled=false;input.disabled=s.asio
      status.textContent=s.asio&&!s.outputs.length?'No ASIO driver found. Choose WASAPI or install the interface driver.':deviceStatus(s)
      update()
    }finally{driver.disabled=rescan.disabled=false}
  }
  rescan.onclick=()=>refresh(false,true).catch(error)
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
      rescan.disabled=apply.disabled=driver.disabled=output.disabled=input.disabled=buffer.disabled=true
      for(const el of $$('#audioArmed,[data-arm]'))el.disabled=true
      engine.pause()
      await engine.request('configureAudio',config)
      if(!visible())return
      if(!recording){dialog.close();return}
      if(window.kickfoxRecovery){
        plan.draftId=recordingDraft()
        plan.startFrame=Math.round(start*48000)
        status.textContent='Saving the song before recording…'
        await checkpointTake().catch(()=>{plan.noDraft=true})
        if(!visible())return
      }
      const s=await engine.request('recordStart',plan)
      if(!visible()){await stopCapture(false);return}
      recordingDialog(plan,start,s)
    }catch(e){
      if(!visible())return
      rescan.disabled=apply.disabled=driver.disabled=output.disabled=buffer.disabled=false
      input.disabled=asio()
      for(const el of $$('#audioArmed,[data-arm]'))el.disabled=false
      update()
      error(e)
    }
  }
  await refresh(true)
}

// Only one second of one input crosses WebView2 at once. Keep the same
// 24-bit samples in the editor, on disk and after reopening the project.
async function readRecording(channel,total,progress,takeId){
  const wav=new Uint8Array(44+total*3+total%2)
  wav.set(engine.wavHeader(total,48000,true))
  for(let offset=0;offset<total;offset+=48000){
    const frames=Math.min(48000,total-offset)
    await engine.request('recordRead',{channel,offset,frames,...(takeId?{takeId}:{})},(m,data)=>{
      if(m.channels!==1||m.frames!==frames||data.length!==frames)throw Error('Unexpected recording block.')
      const part={length:frames,numberOfChannels:1,getChannelData:()=>data}
      wav.set(engine.encodePCM(part,true).subarray(0,frames*3),44+offset*3)
    })
    progress((offset+frames)/total)
  }
  const buffer=await engine.decodeSource(wav.buffer)
  return {buffer,raw:wav.buffer,stats:measure(buffer)}
}

// The local link belongs to this draft, never to an imported project file.
const recordingDraftIds=new WeakMap()
function recordingDraft(){
  if(!recordingDraftIds.has(project))recordingDraftIds.set(project,id())
  return recordingDraftIds.get(project)
}
async function checkpointTake(){
  const job=++saveGen
  clearTimeout(saveTimer)
  saveTimer=null
  try{
    await draft('put',serial(false))
    if(saveGen===job)statusText('Draft saved')
  }catch(e){
    if(saveGen===job)statusText('Draft unavailable · save a file')
    throw e
  }
}

const takeKey=(take,i)=>'take_'+take.id+'_'+i
function takeIssue(take){
  const active=activeMedia(),count=take.armed.length
  // A crash can land between committing the draft and removing the files.
  if(take.id&&take.armed.some((_,i)=>active.has(takeKey(take,i))))
    return 'This recording is already in the song. Check your tracks before discarding the recovery copy.'
  let bytes=count*(44+take.frames*3+take.frames%2)
  for(const f of active.values())bytes+=f.raw.byteLength
  if(Math.max(active.size,mix.tracks.length)+count>64||bytes>MEDIA_BUDGET)
    return 'This song has no room for the recording. Open a smaller project and choose Recover recordings.'
}
async function stopCapture(keep,status){
  const start=performance.now()
  for(;;){
    const result=await engine.request(keep?'recordStop':'recordCancel',{poll:true})
    if(!result.draining)return result
    const elapsed=performance.now()-start
    if(status&&elapsed>=250)status.textContent=keep?
      'Waiting for disk · '+fmt(result.saved/48000)+' of '+fmt(result.frames/48000)+' saved across all inputs':
      'Waiting for the last disk write before discarding…'
    await new Promise(resolve=>setTimeout(resolve,elapsed<250?16:100))
  }
}
async function releaseTake(takeId){
  await (takeId?engine.request('takeRelease',{takeId}):stopCapture(false)).catch(()=>{})
}
async function keepTake(take,owner,status){
  const {armed,frames,id:takeId}=take,start=take.startFrame/48000,files=[]
  const check=()=>{
    if(project!==owner)throw Error('Project changed during capture.')
    canEdit()
    const issue=takeIssue(take)
    if(issue)throw Error(issue)
  }
  check()
  for(const [i,input] of armed.entries()){
    const name='Input '+input+' · Take '+(media.size+1)
    const audio=await readRecording(i,frames,fraction=>{
      status.textContent='Saving input '+input+' · '+Math.round(100*(i+fraction)/armed.length)+'%'
    },takeId)
    files.push({key:takeId?takeKey(take,i):id(),name,...audio})
  }
  check()
  const next=copy(mix)
  for(const f of files){
    next.tracks.push(record(f.name,f.key,f.stats,0,f.buffer.duration,start,next.tracks.length))
    media.set(f.key,{...f,name:f.name+'.wav'})
    engine.buffers.set(f.key,f.buffer)
  }
  loop=false;range=[0,Math.max(...next.tracks.map(end))]
  commit('record inputs',next,next.tracks.at(-files.length).id)
  zoomTo(1);seek(start)
  if(!takeId)return stopCapture(false)
  status.textContent='Saving the draft…'
  try{await checkpointTake()}
  catch{throw Error('Tracks added. The draft could not be saved. Save a project file now. The recovery copy is still on disk.')}
  try{await engine.request('takeErase',{takeId})}
  catch{throw Error('Tracks saved to the draft. Studio could not remove the recovery copy.')}
}

async function recoverTakes(startup=false){
  if(takeActive)return
  const owner=project
  const {takes}=await engine.request('takeList')
  if(project!==owner||takeActive)return
  if(!takes.length){
    if(!startup)modal('Recover recordings','<p>No unfinished recordings found on this device.</p><div class="actions">'+btn('close','','Done','line')+'</div>')
    return
  }
  const stamp=t=>new Date(t.createdMs).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'medium'})
  modal('Recover a recording','<section id="takeRecovery">'+
    (takes.length===1?'<div class="takeStamp">'+icon('audio-lines',20)+esc(stamp(takes[0]))+'</div>':
      '<label>Unfinished recording<select id="whichTake">'+takes.map((t,i)=>'<option value="'+i+'">'+esc(stamp(t))+' · '+fmt(t.frames/48000)+'</option>').join('')+'</select></label>')+
    '<dl class="takeSummary"></dl><p id="takeNote"></p><p id="takeWait" role="status"></p>'+
    '<div class="actions"><button class="line" id="eraseTake">Discard…</button>'+btn('close','','Later','line')+
    '<button class="primary" id="restoreTake"></button></div></section>')
  dialog.classList.add('deviceDialog')
  const select=$('#whichTake'),restore=$('#restoreTake'),erase=$('#eraseTake'),status=$('#takeWait')
  const matches=t=>t.draftId===recordingDraftIds.get(owner)
  if(select)select.selectedIndex=Math.max(0,takes.findIndex(matches))
  const selected=()=>takes[select?.selectedIndex||0]
  function show(){
    const take=selected(),same=matches(take),issue=takeIssue(take)
    $('.takeSummary').innerHTML=[['Duration',fmt(take.frames/48000)],['Inputs',take.armed.join(', ')],['Starts at',fmt(take.startFrame/48000)]]
      .map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')
    $('#takeNote').textContent=issue||(same?'Restore the saved audio to “'+owner.name+'”. You can undo all inputs together.':
      'This recording could belong to a different draft. Add it to “'+owner.name+'” or choose Later to open the original song.')
    status.textContent='Later keeps the recording on this device.'
    restore.textContent=same?'Restore tracks':'Add to this song'
    restore.disabled=!!issue
    $('#error').hidden=true
  }
  const block=e=>e.preventDefault()
  async function decide(discard){
    const take=selected(),takeId=take.id
    if(takeActive||discard&&!confirm('Permanently delete this recovery copy from this device?'))return
    takeActive=true
    dialog.addEventListener('cancel',block)
    const controls=$$('#dialog button,#whichTake')
    for(const el of controls)el.disabled=true
    try{
      if(!discard){canEdit();engine.pause()}
      const {take:current}=await engine.request('takeClaim',{takeId})
      if(current.id!==takeId||current.draftId!==take.draftId||current.frames!==take.frames||
         current.startFrame!==take.startFrame||String(current.armed)!==String(take.armed))
        throw Error('Recording changed. Reopen Recover recordings from Project.')
      if(discard)await engine.request('takeErase',{takeId})
      else await keepTake(current,owner,status)
      dialog.close()
      tip((discard?'Recovery copy discarded.':'Recording restored.')+(takes.length>1?' More recordings are available in Project.':''))
    }catch(e){
      await releaseTake(takeId)
      for(const el of controls)el.disabled=false
      show()
      error(e)
    }finally{
      dialog.removeEventListener('cancel',block)
      takeActive=false
    }
  }
  if(select)select.onchange=show
  restore.onclick=()=>decide(false)
  erase.onclick=()=>decide(true)
  show()
}

// A closed dialog can still be writing the take. Its elements also remain
// mounted after completion, so the window cannot infer this from the DOM.
let takeActive=false
function recordingDialog({armed,capacity,noDraft},start,initial){
  takeActive=true
  modal('Recording at '+fmt(start),'<section id="liveInput"><div class="armHead"><h2 id="takeTime">00:00.00</h2><small>Input peaks · dBFS</small></div><p id="takeStatus" role="status">'+esc(deviceStatus(initial,true))+'</p>'+
    armed.map(n=>'<div class="listrow"><span>Input '+n+'</span><div class="meter"><i></i></div><kbd>−∞</kbd></div>').join('')+
    '<p id="takeHint">'+(noDraft?'Draft unavailable. Save a project file after recording. ':'')+
    'Recording to disk. Stops at '+fmt(capacity/48000,0)+'. Closing this window keeps the take.</p>'+
    '<div class="actions"><button id="takeDiscard" class="line">Discard</button><button class="primary" id="takeStop" autofocus>Stop and keep</button></div></section>')
  dialog.classList.add('deviceDialog')
  const stop=$('#takeStop'),discard=$('#takeDiscard'),rows=$$('#dialog .listrow')
  const time=$('#takeTime'),status=$('#takeStatus')
  const title=$('#dialogtitle'),hint=$('#takeHint'),liveInput=$('#liveInput')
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
    title.textContent=keep?'Saving recording':'Discarding recording'
    liveInput.classList.add('stopped')
    status.classList.remove('backlog')
    hint.textContent=keep?'Capture stopped. Finishing the disk writes for all inputs.':''
    stop.textContent=keep?'Saving…':'Stopped'
    status.textContent=keep?'Saving tracks…':'Discarding take…'
    try{
      if(!keep){await stopCapture(false,status);dialog.close();return}
      const {channels,frames,warning}=await stopCapture(true,status)
      if(channels!==armed.length||!Number.isInteger(frames)||frames<480||frames>capacity)throw Error('Unexpected recording size.')
      time.textContent=fmt(frames/48000)
      if(warning&&dialog.open){
        title.textContent='Recording interrupted'
        status.textContent=warning
        hint.textContent=fmt(frames/48000)+' was saved across all inputs. Closing this window keeps the partial take.'
        stop.textContent='Keep partial take'
        stop.disabled=discard.disabled=false
        if(exit)exit.disabled=false
        stop.focus()
        const accept=await new Promise(resolve=>{decide=resolve})
        decide=null
        stop.disabled=discard.disabled=true
        if(exit)exit.disabled=true
        if(!accept){await stopCapture(false,status);dialog.close();return}
        title.textContent='Saving recording'
        hint.textContent=''
        reason='Partial take'
      }
      await keepTake({id:initial.takeId,armed,frames,startFrame:Math.round(start*48000)},owner,status)
      dialog.close()
      tip((reason?reason+' · ':'')+channels+' '+(channels===1?'track':'tracks')+' kept · '+fmt(frames/48000))
    }catch(e){
      await releaseTake(initial.takeId)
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
      const behind=(s.frames-s.saved)/48000
      status.classList.toggle('backlog',behind>=1)
      status.textContent=behind>=1?'Slow disk · '+behind.toFixed(1)+' s queued. Recording stops if the 2 s buffer fills.':deviceStatus(s,true)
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
