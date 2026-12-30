// A project holds source bytes, immutable mix snapshots and an output log.
let importAsTrack=false,dbHandle,saveTimer,saveGen=0,importBatch=[],auditionSource=null,exportJob=null
function storage(){
  return dbHandle||=new Promise((resolve,reject)=>{
    const req=indexedDB.open('kickfox-studio-1',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('drafts')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
}
async function draft(action,value){
  const db=await storage()
  return new Promise((res,rej)=>{
    const tx=db.transaction('drafts',action==='get'?'readonly':'readwrite')
    const o=tx.objectStore('drafts'),r=action==='get'?o.get('last'):action==='put'?o.put(value,'last'):o.delete('last')
    tx.oncomplete=()=>res(r.result);tx.onabort=()=>rej(tx.error)
  })
}
function serial(portable){
  const needed=new Set([mix,...project.versions.map(x=>x.mix)].flatMap(m=>m.tracks.map(t=>t.media)))
  const files=Array.from(media).filter(([k])=>needed.has(k)).map(([key,m])=>({key,name:m.name,...(m.pattern?{pattern:m.pattern}:{}),bytes:portable?base64(new Uint8Array(m.raw)):m.raw}))
  const obj={...project,mix,selection,reference,range,loop,files,savedAt:new Date().toISOString()}
  return obj
}
function saveSoon(){
  dirty=true;const job=++saveGen
  clearTimeout(saveTimer);statusText('Saving draft…')
  saveTimer=setTimeout(async()=>{
    try{await draft('put',serial(false));if(saveGen===job)statusText('Draft saved')}
    catch{if(saveGen===job)statusText('Draft unavailable · save a file')}
  },450)
}
function cleanName(s){return String(s||'Untitled').trim().replace(/[\\\/:*?"<>|\x00-\x1f]/g,'_').replace(/\s+[-–—]\s+/g,' – ').replace(/[ .]+$/g,'').slice(0,100)||'Untitled'}
function download(blob,name){
  const obj=URL.createObjectURL(blob),a=document.createElement('a');a.href=obj;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(obj),90000)
}
function saveFile(){
  const o=serial(true)
  download(new Blob([JSON.stringify(o)],{type:'application/octet-stream'}),cleanName(project.name)+'.kickfox')
  dirty=false;tip('Project download requested · includes all referenced audio and versions.')
}
const validID=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x)
function validate(m,files){
  const num=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b
  if(!Array.isArray(m?.tracks)||m.tracks.length>64||!num(m.master,-60,12)||typeof m.limit!=='boolean')throw Error('Invalid mix settings.')
  delete m.monitor
  const seen=new Set()
  for(let t of m.tracks){
    const src=files.get(t.media)
    if(!validID(t.id)||seen.has(t.id)||!src||typeof t.name!=='string'||t.name.length>512||!num(t.in,0,src.buffer.duration)||!num(t.out,t.in+.001,src.buffer.duration+.000001)||!num(t.start,0,1200)||end(t)>1200.001||
    !num(t.fadeIn,0,span(t)+.000001)||!num(t.fadeOut,0,span(t)-t.fadeIn+.000001)||!num(t.gain,-60,12)||!num(t.pan,-1,1)||![t.low,t.mid,t.high].every(x=>num(x,-12,12))||![t.compress,t.space].every(x=>num(x,0,100))||typeof t.solo!=='boolean'||typeof t.mute!=='boolean'||!Number.isInteger(t.color)||t.color<0)throw Error('Invalid or missing clip data. The current project is intact.')
    t.stats=src.stats;seen.add(t.id)
  }
}
async function openSnapshot(o){
  if(o?.format!=='kickfox-studio'||o.schema!==1||!Array.isArray(o.files)||o.files.length>64||typeof o.name!=='string'||typeof o.artist!=='string'||!Array.isArray(o.versions)||o.versions.length>100||!Array.isArray(o.exports))throw Error('Choose a Kickfox Studio project file.')
  const files=new Map();let total=0
  for(const f of o.files){
    const raw=f.bytes instanceof ArrayBuffer?f.bytes:rawData(f.bytes)
    if(!validID(f.key)||files.has(f.key)||typeof f.name!=='string'||(total+=raw.byteLength)>192*1024**2)throw Error('Project media cannot be restored in this build.')
    const buffer=await engine.decode(raw);files.set(f.key,{name:f.name,raw,buffer,stats:measure(buffer),...(f.pattern!=null?{pattern:KFInstrument.validate(f.pattern)}:{})})
  }
  validate(o.mix,files)
  o.versions.forEach(v=>{if(typeof v.name!=='string')throw Error('Invalid version.');validate(v.mix,files)})
  if(!Number.isInteger(o.reference)||o.reference<0||o.reference>=o.versions.length)o.reference=0
  if(!Array.isArray(o.range)||o.range.length!==2||!o.range.every(x=>Number.isFinite(x)&&x>=0))o.range=null
  // A missing or malformed flag never counts as a listening confirmation.
  o.exports=o.exports.filter(x=>x&&['name','artist','title','fingerprint'].every(k=>typeof x[k]==='string'))
    .map(x=>({...x,checked:x.checked===true}))
  o.passes=validPasses(o.passes)
  delete o.files
  install(o,files,true)
}
function projectMenu(){
  modal('Project','<form id="projectForm"><div class="two">'+field('Song title','title',project.name)+field('Artist','artist',project.artist)+'</div><div class="actions">'+btn('rename','check','Update credits','line')+'</div></form>'+
  '<div class="menu">'+btn('save','save','Save project with audio')+btn('open','folder-open','Open project file')+btn('new','file-plus-2','New project')+btn('demo','disc-3','Open Foxfire demo')+btn('produce','blocks','Production tools')+btn('versions','history','Versions and exports')+btn('help','keyboard','Shortcuts and setup')+'</div><p>Drafts stay in this Studio profile. Save a project file before changing devices or switching launchers.</p>')
}
async function replaceSession(fn){
  if(dirty&&!confirm('Replace this working draft? Save a project file first to keep it.'))return
  await fn();clearTimeout(saveTimer);saveGen++
  try{await draft('delete')}catch{}
}
function field(title,key,val,number=false,attrs=''){
  return '<label>'+esc(title)+'<input id="f-'+key+'" '+(number?'type="number" step="0.001"':'type="text" maxlength="90"')+' value="'+esc(val)+'" '+attrs+'></label>'
}
function getField(key){return $('#f-'+key).value.trim()}
function saveVersion(){
  const name=getField('ver')
  if(!name||project.versions.some(v=>v.name.toLowerCase()===name.toLowerCase()))throw Error('Use a new version name.')
  if(project.versions.length>=100)throw Error('This preview stores up to 100 versions.')
  project.versions.push({name,mix:copy(mix)});reference=project.versions.length-1
  // If A is playing, immediately switch the graph to the newly selected snapshot.
  if(listenA)sync();else drawFoot()
  saveSoon();versions();tip('Saved “'+name+'” as reference A.')
}
function versions(){
  const rows=project.versions.map((v,i)=>'<div class="listrow"><div><b>'+esc(v.name)+'</b><p>'+fmt(dur(v.mix))+' · '+v.mix.tracks.length+' tracks</p></div><div class="grow"></div>'+btn('useRef',null,'Listen A',reference===i?'tint':'line','Compare '+v.name,'data-index="'+i+'"')+btn('resume',null,'Use a copy','line','Copy to working mix','data-index="'+i+'"')+'</div>').join('')
  const logs=project.exports.slice().reverse().map((item,i)=>'<div class="listrow"><div><b>'+esc(item.name)+'</b><p>'+esc(item.fingerprint===fingerprint(mix)?'Current mix':'Earlier mix')+' · '+(item.checked?'Listening confirmed':'Awaiting your check')+'</p></div><div class="grow"></div>'+btn('phone','smartphone','Review','line','Phone check','data-index="'+(project.exports.length-1-i)+'"')+'</div>').join('')
  modal('Versions and exports','<h3>Save a snapshot of B</h3><div class="row stretch">'+field('Version name','ver','Mix '+project.versions.length)+btn('versionSave','plus','Save version','primary','',''+(!mix.tracks.length?'disabled':''))+'</div><p>A plays the selected snapshot. B keeps your working mix intact.</p>'+(project.passes?.length&&!frozen()?btn('decisions','sliders-horizontal','Review mix decisions','line full'):'')+rows+'<h3>Export history</h3>'+(logs||'<p>No files rendered yet.</p>'))
}
function phone(i){
  const item=project.exports[i]
  modal('Check in Kickfox','<h3>'+esc(item.name)+'</h3><p>Copy the file from Downloads to your phone. In Kickfox, open <b>Library → Import</b> and choose it. Identical files may be skipped.</p><p>For an existing playlist, choose <b>Edit playlist</b>, add this version and save. For a new one, create it in Library or import the audio and then restore the playlist JSON below in Settings.</p><p>Play the new version on the phone. Confirm the song, version and playlist position yourself. Studio cannot detect transfers.</p><div class="actions">'+btn('playlist','list-music','Playlist JSON','line','Download new playlist reference','data-index="'+i+'"')+btn('confirmPhone','check',item.checked?'Checked':'I listened','primary','','data-index="'+i+'"')+'</div>')
}
function sameBytes(a,b){
  if(a.byteLength!==b.byteLength)return false
  const u=new Uint8Array(a),v=new Uint8Array(b);for(let i=0;i<u.length;i++)if(u[i]!==v[i])return false;return true
}
function stopFile(){if(auditionSource){auditionSource.stop();auditionSource=null}}
async function prepareImports(list){
  canEdit()
  engine.pause();stopFile()
  let batch=importBatch=[],seconds=0,total=[...activeMedia().values()].reduce((v,f)=>v+f.raw.byteLength,0)
  modal('Import audio','<p id="importProgress">Reading audio on this device…</p>')
  for(let f of [...list].slice(0,32)){
    if(importBatch!==batch||!dialog.open)return
    $('#importProgress').textContent='Reading '+f.name+'…'
    try{
      if(f.size>96*1024**2||f.size+total>192*1024**2)throw Error('Too large for this local session.')
      const raw=await f.arrayBuffer()
      if([...activeMedia().values(),...batch].some(m=>m.raw&&sameBytes(m.raw,raw)))throw Error('Identical audio already loaded. Duplicate the clip to reuse it.')
      const buffer=await engine.decode(raw)
      if(buffer.duration<.01||buffer.duration>1200||seconds+buffer.duration>1800)throw Error('Use shorter source files in this preview.')
      const stats=measure(buffer)
      batch.push({name:f.name,buffer,stats,raw,key:id()});total+=raw.byteLength;seconds+=buffer.duration
    }catch(e){batch.push({name:f.name,error:e.message||'Cannot decode this file.'})}
  }
  if(!dialog.open||importBatch!==batch)return
  const ok=batch.filter(m=>!m.error),first=mix.tracks.length===0||project.demo&&!importAsTrack
  modal('Import audio','<p>Choose where these recordings belong. Your source files stay untouched.</p>'+
  batch.map((m,i)=>'<div class="listrow"><div><b>'+esc(m.name)+'</b><p>'+esc(m.error||fmt(m.buffer.duration)+' · '+m.buffer.numberOfChannels+' ch · '+(m.raw.byteLength/1048576).toFixed(1)+' MB')+'</p></div><div class="grow"></div>'+(m.error?'':btn('auditionFile','play','','line','Audition '+m.name,'data-index="'+i+'"')+btn('orderUp','chevron-up','','','Move up','data-index="'+i+'"'))+'</div>').join('')+
  (list.length>32?'<p>Only the first 32 files were inspected.</p>':'')+
  (ok.length?'<div id="importOptions"><label>Placement<select id="mode"><option value="seq">Arrange sections in order</option><option value="aligned">Layer stems at 0:00</option><option value="cursor">Layer at the playhead</option></select></label>'+
  field('Overlap between sections (s)','overlap',ok.length>1?1:0,true,'min="0"')+
  (mix.tracks.length?'<label class="pair"><input type="checkbox" id="fresh" '+(first?'checked':'')+'> Start a new song with these files</label>':'')+
  '</div><div class="actions">'+btn('import','plus','Pick again','line')+btn('place','check','Import '+ok.length,'primary')+'</div>':btn('import','plus','Pick other files','line')))
  if($('#mode')&&importAsTrack){$('#mode').value='aligned';$('#f-overlap').disabled=true}
  if($('#mode'))$('#mode').onchange=()=>$('#f-overlap').disabled=$('#mode').value!=='seq'
}
function place(){
  canEdit()
  const files=importBatch.filter(x=>!x.error),fresh=!mix.tracks.length||!!$('#fresh')?.checked,mode=$('#mode').value
  const tracks=fresh?[]:copy(mix.tracks),overlap=Number(getField('overlap'))
  if(!Number.isFinite(overlap)||overlap<0)throw Error('Use a positive overlap or zero.')
  if(files.length+tracks.length>64||files.length+(fresh?0:activeMedia().size)>64)throw Error('Use up to 64 clips and sources per song.')
  let cursor=(fresh?0:dur()),newID
  for(const f of files){
    if(mode==='seq'&&tracks.length&&overlap>=Math.min(f.buffer.duration,span(tracks[tracks.length-1])))throw Error('Choose an overlap shorter than both clips.')
    const start=mode==='aligned'?0:mode==='cursor'?(fresh?0:engine.position):Math.max(0,cursor-overlap)
    const t=record(f.name.replace(/\.[^.]+$/,''),f.key,f.stats,0,f.buffer.duration,start,tracks.length)
    if(end(t)>1200)throw Error('Keep this preview under 20 minutes.')
    tracks.push(t);cursor=end(t);newID??=t.id
  }
  if(fresh&&dirty&&!confirm('Replace your current draft with these files? Cancel and save a copy first to keep it.'))return
  stopFile()
  const map=fresh?new Map():media
  files.forEach(m=>{map.set(m.key,m);if(!fresh)engine.buffers.set(m.key,m.buffer)})
  if(fresh){
    const [first,...rest]=tracks[0].name.split(' - ')
    install(freshSession(rest.length?rest.join(' - '):first,rest.length?first:'',tracks),map)
    saveSoon()
  }else{dialog.close();loop=false;range=[0,Math.max(...tracks.map(end))];commit('import audio',{...mix,tracks},newID);zoomTo(1)}
  importBatch=[]
}
function fingerprint(m){return JSON.stringify([m,project.name,project.artist])}
function exportScope(){
  const solo=mix.tracks.filter(t=>t.solo).length,muted=mix.tracks.filter(t=>t.mute).length
  const heard=mix.tracks.filter(t=>!t.mute&&(!solo||t.solo))
  const current=JSON.stringify(mix)
  const saved=project.versions.findLast(v=>JSON.stringify(v.mix)===current)
  const rows=[
    ['Source','Working mix · '+project.name+' · '+(saved?saved.name:'Current edits')],
    ['Range','Full song · '+fmt(dur(mix))],
    ['Playback loop',loop?'Ignored · '+fmt(range[0])+' – '+fmt(range[1]):'Off'],
    ['Audible',heard.map(t=>t.name).join(', ')||'None'],
    ['Solo / mute',solo+' solo · '+muted+' muted'],
    ['Master gain',dbText(mix.master)],
    ['Proposal',incoming?'Pending · excluded':'None pending']
  ]
  return '<dl class="exportScope">'+rows.map(([k,v])=>'<dt>'+k+'</dt><dd>'+esc(v)+'</dd>').join('')+
    '</dl><p class="exportNote">'+(heard.length?'Only accepted and manual edits are included. Monitor matching stays out of the file.':'No audible tracks. Check mute and solo before rendering.')+'</p>'
}
function exportDialog(){
  canEdit();if(!mix.tracks.length)throw Error('Import a recording first.')
  const secs=dur(mix),mp3=api.mp3&&secs<=900
  const v=project.exports.length+1
  modal('Check export',exportScope()+'<div class="two">'+field('Title','title',project.name+' (v'+v+')')+field('Artist','artist',project.artist||'Unknown artist')+'</div>'+
  '<label>Format<select id="format"><option value="wav">WAV · stereo, 48 kHz, 24-bit · '+(secs*288000/1048576).toFixed(1)+' MB</option><option value="mp3" '+(mp3?'':'disabled')+'>MP3 · tagged, 256 kbps · '+(secs*32000/1048576).toFixed(1)+' MB</option></select></label>'+
  (!mp3?'<p>'+(secs>900?'MP3 is limited to 15 minutes.':'MP3 needs the desktop launcher with FFmpeg installed. Kickfox can also import WAV.')+'</p>':'')+
  '<p id="filename"></p><div class="actions">'+btn('close','','Cancel','line')+btn('render','download','Render and download','primary')+'</div>')
  const show=()=>$('#filename').textContent='Downloads · '+outputName()
  dialog.oninput=show;show()
}
// Kickfox splits a WAV filename at the first space-delimited dash. Keep that
// separator unambiguous and use the same credits in the playlist and tags.
function outputArtist(){return cleanName(getField('artist')).replace(/\s+[-–—]\s+/g,'–')}
function outputName(){return outputArtist()+' - '+cleanName(getField('title'))+'.'+$('#format').value}
async function renderFile(){
  canEdit()
  const format=$('#format').value,artist=outputArtist(),title=cleanName(getField('title')),name=outputName()
  if(!getField('title')||!getField('artist'))throw Error('Enter an artist and title.')
  if(project.exports.some(v=>v.name.toLowerCase()===name.toLowerCase()))throw Error('This file was already rendered. Use a new version name.')
  if(mix.tracks.every(t=>t.mute||mix.tracks.some(x=>x.solo)&&!t.solo))throw Error('All tracks are silent. Check mute and solo.')
  const m=copy(mix),secs=dur(m),ctrl=exportJob=new AbortController(),active=()=>exportJob===ctrl&&!ctrl.signal.aborted
  dialog.oninput=null;engine.pause()
  modal('Rendering '+name,'<progress></progress><p id="stage">Mixing '+fmt(secs)+' in memory…</p>'+btn('close','','Cancel export','line'))
  await new Promise(r=>setTimeout(r,45))
  if(!active())return
  try{
    const buf=await engine.render(m)
    if(!active())return
    const stats=KFMeter.loudness(buf)
    if(stats.peak>0.0001)throw Error('Sample peak '+dbText(stats.peak)+' exceeds full scale. Enable the master ceiling or lower the master and retry.')
    if(stats.peak< -110)throw Error('The rendered signal is silent. Check the mix before exporting.')
    let blob=engine.wav(buf)
    if(format==='mp3'){
      $('#stage').textContent='Encoding and tagging MP3…'
      blob=await (await bridge('mp3?'+new URLSearchParams({title,artist}),{method:'POST',headers:{'Content-Type':'audio/wav'},body:blob,signal:ctrl.signal})).blob()
    }
    if(!active())return
    $('#stage').textContent='Verifying the rendered audio…'
    const verified=await engine.decode(await blob.arrayBuffer())
    if(Math.abs(verified.duration-secs)>(format==='mp3'?.08:.00005)||verified.numberOfChannels!==2)throw Error('Duration or channel verification failed.')
    if(!active())return
    download(blob,name)
    project.exports.push({title,artist,name,checked:false,fingerprint:fingerprint(m)})
    saveSoon()
    modal('Render verified','<h3>'+esc(name)+'</h3><p>'+fmt(verified.duration)+' · Stereo · '+(blob.size/1048576).toFixed(1)+' MB</p><p>Master before encoding · '+(stats.lufs==null?'Loudness unavailable':stats.lufs.toFixed(1)+' LUFS integrated')+' · '+stats.peak.toFixed(1)+' dBFS sample peak</p><p>Download requested. Check your Downloads folder before copying to a phone.</p><div class="actions">'+btn('close','','Done','line')+btn('phone','smartphone','Phone check','primary','','data-index="'+(project.exports.length-1)+'"')+'</div>')
  }catch(e){if(active()){modal('Export paused','<p>'+esc(e.message)+'</p>'+btn('export','rotate-ccw','Return to export','line'))}}
  finally{if(active())exportJob=null}
}
dialog.addEventListener('close',()=>{stopFile();dialog.oninput=null;importBatch=[];if(exportJob){exportJob.abort();exportJob=null}})


// Retain readings only for the exact working snapshot that was measured.
const acceptedReadings=new WeakMap()
function mixReadings(){
  const reading=acceptedReadings.get(mix)
  if(!Number.isFinite(reading?.lufs))return ''
  const peak=Number.isFinite(reading.truePeak)?' · '+reading.truePeak.toFixed(2)+' dBTP est.':''
  return '<br>Full song · '+reading.lufs.toFixed(2)+' LUFS'+peak
}
// Revisit one accepted decision without rolling back later edits to other controls.
function rememberPass(p){
  const changes=p.edits.filter(x=>x.on&&x.before!==x.after).map(x=>({
    track:x.i===-1?null:mix.tracks[x.i].id, key:x.key, before:x.before, after:x.after
  }))
  if(!changes.length)return
  const pass={name:p.title,changes}
  if(!p.measuring&&p.measurement?.b)acceptedReadings.set(mix,p.measurement.b)
  project.passes=[pass,...(project.passes||[])].slice(0,20)
  selectedPass=pass
  return pass
}
function validPasses(list){
  if(!Array.isArray(list))return []
  return list.slice(0,20).filter(p=>typeof p?.name==='string'&&Array.isArray(p.changes)&&p.changes.length<=710&&p.changes.every(c=>{
    if(c?.track===null?!['master','limit'].includes(c.key):!validID(c?.track)||!['gain','pan','space','compress','low','mid','high','fadeIn','fadeOut','start'].includes(c.key))return false
    const [l,h]=bounds[c.key]||[0,1200]
    return [c.before,c.after].every(v=>c.key==='limit'?typeof v==='boolean':Number.isFinite(v)&&v>=l&&v<=h)
  }))
}
function targetOf(c,m){return c.track===null?m:m.tracks.find(t=>t.id===c.track)}
function changeLabel(c){
  const t=targetOf(c,mix)
  return (c.track===null?'Master':t?.name||'Removed clip')+' · '+(c.key==='master'?'Gain':names[c.key])
}
function activeCount(pass){return pass.changes.filter(c=>targetOf(c,mix)?.[c.key]===c.after).length}
function decisionPanel(){
  const p=selectedPass
  if(!p)return '<div class="asideMain"><h3>Mix decisions</h3><p>Keep a change to review or undo it here.</p></div>'
  const choices=project.passes.map((pass,i)=>'<option value="'+i+'" '+(pass===p?'selected':'')+'>'+esc(pass.name)+' · '+(i?i+' earlier':'Latest')+'</option>').join('')
  const receipt=chatTurns.find(t=>t.pass===p)
  const row=(name,detail,action='')=>'<div class="passRow"><div><b>'+esc(name)+'</b><small>'+esc(detail)+'</small></div>'+action+'</div>'
  const rows=p.changes.map((c,j)=>{
    const current=targetOf(c,mix)?.[c.key],applied=current===c.after,available=applied||current===c.before
    const label=changeLabel(c),verb=applied?'Undo':'Restore'
    const state=available?(applied?'Applied':'Undone'):current===undefined?'Unavailable':'Manual edit protected'
    return row(label,state+' · '+pretty(c.key,c.before)+' → '+pretty(c.key,c.after),
      btn('toggleOne',applied?'undo-2':'redo-2',verb,'line',verb+' '+label,'data-index="'+j+'" '+(available&&!frozen()&&!incoming?'':'disabled')))
  }).join('')
  return '<div class="asideMain decisions"><h3>Mix decisions</h3><p>'+esc(project.name)+' · Undo one setting without rolling back the rest.</p>'+
    '<label '+(project.passes.length===1?'hidden':'')+'>Mix pass<select id="passPick">'+choices+'</select></label>'+
    '<div class="passCount">'+p.changes.length+' kept / '+activeCount(p)+' active</div>'+rows+
    (receipt?.skipped||[]).map(label=>row(label,'Skipped · Unchanged')).join('')+
    '<h4>Working mix</h4><p>'+fmt(dur(mix))+' · '+mix.tracks.length+' tracks · Master '+dbText(mix.master)+mixReadings()+'</p>'+
    (receipt?btn('viewTurn','message-square-text','View conversation','line','View this conversation','data-turn-id="'+esc(receipt.id)+'"'):'')+
    '<p>Studio keeps up to 20 accepted passes. Later manual edits take priority. Disconnect clears chat.</p></div>'+
    '<div class="decision">'+btn('export','download','Check export','primary full','Check export',frozen()||!mix.tracks.length?'disabled':'')+'</div>'
}
function revisit(i=0){
  const pass=project.passes?.[i]
  if(!pass)return tip('No longer in recent decisions.')
  if(dialog.open)dialog.close()
  selectedPass=pass;asidePage='decisions';showEngineer()
  $('#aside [data-page="decisions"]')?.focus({preventScroll:true})
}
function toggleOne(j){
  canEdit()
  if(incoming||!project.passes?.includes(selectedPass))throw Error('Return to the current decision first.')
  const c=selectedPass.changes[j],next=copy(mix),item=targetOf(c,next)
  if(!item||![c.before,c.after].includes(item[c.key]))throw Error('Setting was changed separately.')
  item[c.key]=item[c.key]===c.before?c.after:c.before
  if(c.track&&item.fadeIn+item.fadeOut>span(item)+1e-6)throw Error('That fade conflicts with the current clip length.')
  if(c.key==='start'&&end(item)>1200)throw Error('Move the clip earlier to keep it inside the timeline.')
  commit('adjust '+names[c.key],next)
}
