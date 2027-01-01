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
// The same source key can represent different audio after opening a project.
// Cache by immutable bytes instead. Desktop audio lives in write-once
// files. Only the strict IndexedDB commit makes a set of files current.
const draftKeys=new WeakMap()
// A project can reuse a source ID for new audio. Compare every block, keeping
// the immutable original until the first mismatch, then copy the common prefix.
function sourceReader(size,previous){
  let bytes=previous?.byteLength===size?previous:new ArrayBuffer(size),pos=0
  return {
    append(data){
      if(bytes===previous){
        if(!equalBlock(previous,pos,data)){
          bytes=new ArrayBuffer(size)
          new Uint8Array(bytes).set(new Uint8Array(previous,0,pos))
        }
      }
      if(bytes!==previous)new Uint8Array(bytes,pos,data.length).set(data)
      pos+=data.length
    },
    finish(){
      if(pos!==size)throw Error('Incomplete project audio.')
      return bytes
    }
  }
}
const diskKeys=new WeakMap(),draftPacket=4*1024**2
// If recovery failed, the demo is only a fallback view. Never autosave
// that view over the user's unreadable draft without an explicit replacement.
let draftProtected=false
function replaceDraft(message){
  if(draftProtected)return confirm('Studio could not read your last draft. Replace it and its audio?')
  return !dirty||confirm(message)
}
async function storeDraftAudio(snapshot,sources){
  const {files}=await engine.request('draftList')
  const saved=new Map(files.map(f=>[f.key,f.size]))
  for(const [i,bytes] of sources.entries()){
    const size=bytes.byteLength
    let key=diskKeys.get(bytes)
    if(!key||saved.get(key)!==size){
      key=id().replaceAll('-','')
      for(let offset=0;offset<size;offset+=draftPacket){
        const count=Math.min(draftPacket,size-offset)
        await engine.request('draftBuffer',{bytes:count},(m,data)=>{
          if(m.bytes!==count)throw Error('Wrong draft buffer size.')
          new Uint8Array(data.buffer,0,count).set(new Uint8Array(bytes,offset,count))
        })
        await engine.request('draftWrite',{key,size,offset})
      }
      // The final write has been flushed. Never reuse a partial file.
      diskKeys.set(bytes,key)
      saved.set(key,size)
    }
    Object.assign(snapshot.files[i],{disk:key,size})
  }
  snapshot.draftStorage='disk-1'
}
async function loadDraftAudio(snapshot){
  if(!window.kickfoxDiskDraft||!Array.isArray(snapshot.files)||snapshot.files.length>64)
    throw Error('Open this draft with the Windows editor.')
  let total=0
  for(const f of snapshot.files){
    const {disk:key,size}=f
    if(typeof key!=='string'||!/^[0-9a-f]{32}$/.test(key)||!Number.isSafeInteger(size)||
        size<=0||(total+=size)>MEDIA_BUDGET)throw Error('Invalid draft audio.')
    const previous=media.get(f.key)?.raw
    const reader=sourceReader(size,diskKeys.get(previous)===key?previous:null)
    for(let offset=0;offset<size;offset+=draftPacket){
      await engine.request('draftRead',{key,size,offset},(m,data)=>{
        if(m.bytes!==Math.min(draftPacket,size-offset))throw Error('Incomplete draft audio.')
        reader.append(new Uint8Array(data.buffer,0,m.bytes))
      })
    }
    f.bytes=reader.finish()
    if(f.bytes!==previous&&diskKeys.get(previous)===key)diskKeys.delete(previous)
    diskKeys.set(f.bytes,key)
    delete f.disk
    delete f.size
  }
  delete snapshot.draftStorage
}
// Serialize across windows as well as successive edits. A reader must finish
// before another window can retire its files. Copy metadata before awaiting
// the lock so edits made during a save cannot leak into its snapshot.
async function draft(action,value){
  if(draftProtected&&action!=='get')throw Error('The previous draft is protected. Save a project file.')
  const disk=window.kickfoxDiskDraft&&navigator.locks
  const sources=value?.files.map(f=>f.bytes)
  let snapshot
  if(action==='put'){
    snapshot=copy({...value,files:value.files.map(({bytes,...f})=>f)})
    if(window.kickfoxRecovery)snapshot.recordingDraft=recordingDraft()
    if(!disk)snapshot.files.forEach((f,i)=>{f.bytes=sources[i]})
  }
  if(!disk)return databaseDraft(action,snapshot)
  return navigator.locks.request('kickfox-studio-draft',async()=>{
    if(action==='put')await storeDraftAudio(snapshot,sources)
    const result=await databaseDraft(action,snapshot)
    if(action==='get'){
      if(result?.draftStorage==='disk-1')await loadDraftAudio(result)
    }else{
      // Only collect after commit. A crash or a failed cleanup leaves at most
      // unreferenced files, which the next successful save will reclaim.
      const keys=snapshot?.files.map(f=>f.disk)||[]
      await engine.request('draftRetain',{keys}).catch(()=>{})
    }
    return result
  })
}
// Keep inline and chunked reads for older drafts and browser-only profiles.
// Large IndexedDB records spill into WebView2 blob storage. A second 302 MiB
// draft could then fail with InvalidBlob even with ample disk space.
const assetChunk=60*1024,assetBatch=64
const partKey=(asset,i)=>asset+'-'+String(i).padStart(5,'0')
async function databaseDraft(action,value){
  const db=await storage()
  return new Promise((res,rej)=>{
    const tx=db.transaction('drafts',action==='get'?'readonly':'readwrite',{durability:'strict'})
    const o=tx.objectStore('drafts')
    let result
    tx.oncomplete=()=>res(result);tx.onabort=()=>rej(tx.error||Error('Draft transaction failed.'))
    if(action==='delete'){o.clear();return}
    if(action==='put'&&value.draftStorage==='disk-1'){
      // Drop legacy chunks in the same transaction as the new manifest.
      o.clear()
      try{o.put(value,'last')}catch{tx.abort()}
      return
    }
    if(action==='get'){
      const read=o.get('last')
      read.onsuccess=()=>{
        result=read.result
        if(result?.draftStorage){
          if(result.draftStorage!=='disk-1'||!window.kickfoxDiskDraft||!navigator.locks)tx.abort()
          return
        }
        // Older drafts have inline bytes. Keep reading them until the next save.
        const pending=[]
        let total=0
        for(const f of result?.files||[]){
          if(f.bytes instanceof ArrayBuffer)continue
          if(typeof f.asset!=='string'||!f.asset.startsWith('media-')||!Number.isSafeInteger(f.size)||
             f.size<=0||(total+=f.size)>MEDIA_BUDGET){tx.abort();return}
          const previous=media.get(f.key)?.raw
          const reader=sourceReader(f.size,draftKeys.get(previous)===f.asset?previous:null)
          const count=Math.ceil(f.size/assetChunk)
          for(let i=0;i<count;i+=assetBatch){
            const end=Math.min(i+assetBatch,count)
            const keys=IDBKeyRange.bound(partKey(f.asset,i),partKey(f.asset,end-1))
            pending.push({keys,reader,f,i,end,count})
          }
        }
        function next(){
          if(!pending.length)return
          const {keys,reader,f,i,end,count}=pending.shift(),source=o.getAll(keys)
          source.onsuccess=()=>{
            if(source.result.length!==end-i){tx.abort();return}
            for(let n=i;n<end;n++){
              const data=source.result[n-i],pos=n*assetChunk
              if(!(data instanceof ArrayBuffer)||data.byteLength!==Math.min(assetChunk,f.size-pos)){
                tx.abort();return
              }
              reader.append(new Uint8Array(data))
            }
            if(end===count){
              f.bytes=reader.finish()
              const old=media.get(f.key)?.raw
              if(f.bytes!==old&&draftKeys.get(old)===f.asset)draftKeys.delete(old)
              draftKeys.set(f.bytes,f.asset)
              delete f.size
              delete f.asset
            }
            next()
          }
        }
        next()
      }
      return
    }
    const assets=new Map()
    const files=value.files.map(({bytes,...f})=>{
      if(!draftKeys.has(bytes))draftKeys.set(bytes,'media-'+id())
      const asset=draftKeys.get(bytes)
      for(let pos=0;pos<bytes.byteLength;pos+=assetChunk)
        assets.set(partKey(asset,pos/assetChunk),{bytes,pos})
      return {...f,asset,size:bytes.byteLength}
    })
    const keys=o.getAllKeys()
    o.put({...value,files},'last')
    keys.onsuccess=()=>{
      try{
        for(const key of keys.result){
          if(key==='last')continue
          if(!assets.delete(key))o.delete(key)
        }
        // Bound the in-flight writes and let the UI run between batches.
        const blocks=assets.entries()
        function write(){
          try{
            let last
            for(let n=0;n<assetBatch;n++){
              const item=blocks.next()
              if(item.done)return
              const [key,{bytes,pos}]=item.value
              last=o.put(bytes.slice(pos,pos+assetChunk),key)
            }
            last.onsuccess=write
          }catch{tx.abort()}
        }
        write()
      }catch{tx.abort()}
    }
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
    finally{if(saveGen===job)saveTimer=null}
  },450)
}
function cleanName(s){return String(s||'Untitled').trim().replace(/[\\\/:*?"<>|\x00-\x1f]/g,'_').replace(/\s+[-–—]\s+/g,' – ').replace(/[ .]+$/g,'').slice(0,100)||'Untitled'}
function download(blob,name){
  const obj=URL.createObjectURL(blob),a=document.createElement('a');a.href=obj;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(obj),90000)
  return obj
}
function projectBlob({files,...header}=serial(false),progress=()=>{}){
  // Emit schema 1 as WebView2 consumes it. Stacking hundreds of separate
  // Blobs retains both their encoded payloads and the browser's copies.
  const head=JSON.stringify(header).slice(0,-1)+',"files":['
  const step=3*256*1024 // Multiples of three avoid padding inside a source.
  function* parts(){
    yield head
    let sent=0
    for(const [i,{bytes,...info}] of files.entries()){
      yield (i?',':'')+JSON.stringify(info).slice(0,-1)+',"bytes":"'
      const source=new Uint8Array(bytes)
      for(let n=0;n<source.length;n+=step){
        const chunk=source.subarray(n,n+step)
        progress(sent+=chunk.length)
        yield base64(chunk)
      }
      yield '"}'
    }
    yield ']}'
  }
  const strings=parts(),encoder=new TextEncoder()
  return new Response(new ReadableStream({
    pull(controller){
      const {done,value}=strings.next()
      if(done)controller.close()
      else controller.enqueue(encoder.encode(value))
    }
  }),{headers:{'Content-Type':'application/octet-stream'}}).blob()
}
let savingProject=false,pendingProjectDownload
engine.onDownload=({url,complete})=>{
  const pending=pendingProjectDownload
  if(!pending||pending.url!==url)return
  pendingProjectDownload=null
  if(pending.owner!==project)return
  if(!complete){
    error(Error('Project download interrupted. Check the destination and free space, then save again.'))
    return
  }
  if(pending.gen===saveGen)dirty=false
  tip(pending.gen===saveGen?'Project saved with audio and versions.':'Project saved. Newer edits still need saving.')
}
async function saveFile(){
  if(savingProject)return
  const owner=project,gen=saveGen,snapshot=serial(false),name=cleanName(project.name)+'.kickfox'
  const size=snapshot.files.reduce((n,f)=>n+f.bytes.byteLength,0)
  let bar
  if(size>8*1024**2){
    modal('Saving project','<progress id="savingProject" aria-label="Packing audio"></progress><p>Including audio and versions in '+esc(name)+'</p>'+btn('close','','Cancel save','line'))
    bar=$('#savingProject')
  }else if(dialog.open)dialog.close()
  const cancelled=()=>bar&&(!dialog.open||!bar.isConnected)
  savingProject=true
  try{
    const blob=await projectBlob(snapshot,bytes=>{
      if(cancelled())throw new DOMException('Save cancelled','AbortError')
      if(bar)bar.value=bytes/size
    })
    if(cancelled())return
    const url=download(blob,name)
    if(url)pendingProjectDownload={url,owner,gen}
    if(bar)dialog.close()
    tip('Project download requested · includes all referenced audio and versions.')
  }catch(e){
    if(!cancelled()){
      if(bar)dialog.close()
      throw e
    }
  }finally{savingProject=false}
}
// Schema 1 stores each source as one unescaped Base64 string. Find long
// spans between ASCII quotes by byte offset so UTF-8 names, whitespace and
// field order survive. JSON.parse still validates the surrounding document.
async function readProject(file,checkOpen){
  const step=1024**2,parts=[],audio=new Map()
  let quote=-1,start=0,escaped=false
  for(let pos=0;pos<file.size;pos+=step){
    checkOpen?.()
    const chunk=new Uint8Array(await file.slice(pos,pos+step).arrayBuffer())
    checkOpen?.()
    let offset=0
    for(let i=chunk.indexOf(34);i>=0;i=chunk.indexOf(34,i+1)){
      const end=pos+i,begin=quote+1
      const plain=!escaped&&(end-begin>=65536)&&!chunk.subarray(offset,i).includes(92)
      quote=end
      offset=i+1
      escaped=false
      if(!begin||!plain)continue
      const prefix=await file.slice(Math.max(0,begin-129),begin-1).text()
      if(!/[,{]\s*"bytes"\s*:\s*$/.test(prefix))continue
      if(audio.size>=64)throw Error('Too many project sources.')
      const token=id()
      parts.push(file.slice(start,begin),token)
      audio.set(token,file.slice(begin,end))
      start=end
    }
    // Noncanonical JSON escapes (e.g. \/ in older tools) need JSON.parse.
    escaped||=chunk.subarray(offset).includes(92)
  }
  checkOpen?.()
  const data=JSON.parse(await new Blob([...parts,file.slice(start)]).text())
  if(Array.isArray(data?.files))for(const f of data.files){
    const part=audio.get(f?.bytes)
    if(part){audio.delete(f.bytes);f.bytes=part}
  }
  if(audio.size)throw Error('Invalid project audio fields.')
  return data
}
async function readAudio(blob,previous,budget,checkOpen){
  const step=1024**2,tail=await blob.slice(-2).text()
  const size=Math.floor(blob.size*3/4)-(tail==='=='?2:tail.endsWith('=')?1:0)
  if(size>budget)throw Error('Project media cannot be restored in this build.')
  const reader=sourceReader(size,previous)
  const scratch=new Uint8Array(Math.min(size,step*3/4))
  for(let pos=0;pos<blob.size;pos+=step){
    checkOpen?.()
    const text=await blob.slice(pos,pos+step).text()
    checkOpen?.()
    // Base64 decoders accept raw newlines, but JSON strings cannot.
    if(/[\x00-\x1f]/.test(text))throw Error('Invalid project audio.')
    if(scratch.setFromBase64){
      const {read,written}=scratch.setFromBase64(text)
      if(read!==text.length)throw Error('Invalid project audio.')
      reader.append(scratch.subarray(0,written))
    }else reader.append(new Uint8Array(rawData(text)))
  }
  return reader.finish()
}
const validID=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x)
function validate(m,files){
  const num=(x,a,b)=>Number.isFinite(x)&&x>=a&&x<=b
  function validateControls(item,keys){
    for(const k of keys)if(Object.hasOwn(item,k)&&!num(item[k],...bounds[k]))
      throw Error('Invalid '+names[k]+' setting. The current project is intact.')
  }
  if(!Array.isArray(m?.tracks)||m.tracks.length>64||!num(m.master,-60,12)||typeof m.limit!=='boolean')throw Error('Invalid mix settings.')
  validateControls(m,limitParams)
  delete m.monitor
  const seen=new Set()
  for(let t of m.tracks){
    const src=files.get(t.media)
    if(!validID(t.id)||seen.has(t.id)||!src||typeof t.name!=='string'||t.name.length>512||!num(t.in,0,src.buffer.duration)||!num(t.out,t.in+.001,src.buffer.duration+.000001)||!num(t.start,0,1200)||end(t)>1200.001||
    !num(t.fadeIn,0,span(t)+.000001)||!num(t.fadeOut,0,span(t)-t.fadeIn+.000001)||!num(t.gain,-60,12)||!num(t.pan,-1,1)||![t.low,t.mid,t.high].every(x=>num(x,-12,12))||![t.compress,t.space].every(x=>num(x,0,100))||typeof t.solo!=='boolean'||typeof t.mute!=='boolean'||!Number.isInteger(t.color)||t.color<0)throw Error('Invalid or missing clip data. The current project is intact.')
    validateControls(t,eqParams)
    validateControls(t,compParams)
    t.stats=src.stats;seen.add(t.id)
  }
}
async function openSnapshot(o,checkOpen){
  checkOpen?.()
  if(o?.format!=='kickfox-studio'||o.schema!==1||!Array.isArray(o.files)||o.files.length>64||typeof o.name!=='string'||typeof o.artist!=='string'||!Array.isArray(o.versions)||o.versions.length>100||!Array.isArray(o.exports))throw Error('Choose a Kickfox Studio project file.')
  const files=new Map();let total=0
  for(const f of o.files){
    checkOpen?.()
    if(!validID(f.key)||files.has(f.key)||typeof f.name!=='string')throw Error('Project media cannot be restored in this build.')
    const old=media.get(f.key)
    let raw
    if(f.bytes instanceof Blob)raw=await readAudio(f.bytes,old?.raw,MEDIA_BUDGET-total,checkOpen)
    else{
      raw=f.bytes instanceof ArrayBuffer?f.bytes:rawData(f.bytes)
      if(old&&old.raw!==raw&&sameBytes(old.raw,raw))raw=old.raw
    }
    if((total+=raw.byteLength)>MEDIA_BUDGET)throw Error('Project media cannot be restored in this build.')
    const reuse=old?.raw===raw
    const buffer=reuse?old.buffer:await engine.decodeSource(raw)
    const stats=reuse?old.stats:measure(buffer)
    files.set(f.key,{name:f.name,raw,buffer,stats,...(f.pattern!=null?{pattern:KFInstrument.validate(f.pattern)}:{})})
  }
  validate(o.mix,files)
  o.versions.forEach(v=>{if(typeof v.name!=='string')throw Error('Invalid version.');validate(v.mix,files)})
  if(!Number.isInteger(o.reference)||o.reference<0||o.reference>=o.versions.length)o.reference=0
  if(!Array.isArray(o.range)||o.range.length!==2||!o.range.every(x=>Number.isFinite(x)&&x>=0))o.range=null
  // A missing or malformed flag never counts as a listening confirmation.
  o.exports=o.exports.filter(x=>x&&['name','artist','title','fingerprint'].every(k=>typeof x[k]==='string'))
    .map(x=>({...x,checked:x.checked===true}))
  o.passes=validPasses(o.passes)
  delete o.recordingDraft
  delete o.draftStorage
  delete o.files
  checkOpen?.()
  install(o,files,true)
}
function projectMenu(){
  modal('Project','<div class="songSummary">'+icon('audio-lines',20)+'<b>'+esc(project.name)+'</b><span>'+mix.tracks.length+' tracks · '+fmt(dur(mix))+'</span></div>'+
  '<form id="projectForm"><div class="two">'+field('Song title','title',project.name)+field('Artist','artist',project.artist)+'</div><div class="actions">'+btn('rename','check','Update credits','line')+'</div></form>'+
  '<div class="menu sessionMenu">'+btn('save','save','Save project with audio')+btn('open','folder-open','Open project file')+btn('new','file-plus-2','New project')+btn('demo','disc-3','Open Foxfire demo')+btn('produce','blocks','Production tools')+btn('versions','history','Versions and exports')+
  (window.kickfoxRecovery?btn('recoverTakes','audio-lines','Recover recordings'):'')+
  btn('help','keyboard','Shortcuts and setup')+'</div><p>Save a project file to move your song. For an older offline draft, hold Shift while opening Studio.</p>')
}
async function replaceSession(fn){
  if(!replaceDraft('Replace this working draft? Save a project file first to keep it.'))return
  await fn();clearTimeout(saveTimer);saveTimer=null;saveGen++
  draftProtected=false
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
  const rows=project.versions.map((v,i)=>'<div class="listrow"><div><b title="'+esc(v.name)+'">'+esc(v.name)+'</b><p>'+(reference===i?'Reference A · ':'')+fmt(dur(v.mix))+' · '+v.mix.tracks.length+' tracks</p></div><div class="grow"></div>'+btn('useRef',null,'Listen A',reference===i?'tint':'line','Compare '+v.name,'data-index="'+i+'"')+btn('resume',null,'Use a copy','line','Copy to working mix','data-index="'+i+'"')+'</div>').join('')
  const logs=project.exports.slice().reverse().map((item,i)=>'<div class="listrow"><div><b>'+esc(item.name)+'</b><p>'+esc(item.fingerprint===fingerprint(mix)?'Current mix':'Earlier mix')+' · '+(item.checked?'Listening confirmed':'Awaiting your check')+'</p></div><div class="grow"></div>'+btn('phone','smartphone','Review','line','Phone check','data-index="'+(project.exports.length-1-i)+'"')+'</div>').join('')
  modal('Versions and exports','<div class="versionHistory"><h3>Save the working mix</h3><div class="row stretch">'+field('Version name','ver','Mix '+project.versions.length)+btn('versionSave','plus','Save version','primary','',''+(!mix.tracks.length?'disabled':''))+'</div><p>Listen to a saved version on A. Switch back to B to hear your working mix.</p>'+(project.passes?.length&&!frozen()?btn('decisions','sliders-horizontal','Review mix decisions','line full'):'')+rows+'<h3>Export history</h3>'+(logs||'<p>No files rendered yet.</p>')+'</div>')
}
function phone(i){
  const item=project.exports[i]
  modal('Check in Kickfox','<h3>'+esc(item.name)+'</h3><p>Copy the file from Downloads to your phone. In Kickfox, open <b>Library → Import</b> and choose it. Identical files may be skipped.</p><p>For an existing playlist, choose <b>Edit playlist</b>, add this version and save. For a new one, create it in Library or import the audio and then restore the playlist JSON below in Settings.</p><p>Play the new version on the phone. Confirm the song, version and playlist position yourself. Studio cannot detect transfers.</p><div class="actions">'+btn('playlist','list-music','Playlist JSON','line','Download new playlist reference','data-index="'+i+'"')+btn('confirmPhone','check',item.checked?'Checked':'I listened','primary','','data-index="'+i+'"')+'</div>')
}
function equalBlock(bytes,offset,block){
  // Both IndexedDB and base64 reads normally land on word boundaries.
  // Always compare the last few bytes and support unaligned callers.
  let i=0
  if(!((offset|block.byteOffset)&3)){
    const count=block.length>>>2
    const a=new Uint32Array(bytes,offset,count),b=new Uint32Array(block.buffer,block.byteOffset,count)
    for(let j=0;j<count;j++)if(a[j]!==b[j])return false
    i=count*4
  }
  const tail=new Uint8Array(bytes,offset+i,block.length-i)
  for(let j=0;j<tail.length;j++)if(tail[j]!==block[i+j])return false
  return true
}
function sameBytes(a,b){
  return a===b||a.byteLength===b.byteLength&&equalBlock(a,0,new Uint8Array(b))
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
      if(f.size>96*1024**2||f.size+total>MEDIA_BUDGET)throw Error('Too large for this local session.')
      const raw=await f.arrayBuffer()
      if([...activeMedia().values(),...batch].some(m=>m.raw&&sameBytes(m.raw,raw)))throw Error('Identical audio already loaded. Duplicate the clip to reuse it.')
      const buffer=await engine.decodeSource(raw)
      if(buffer.duration<.01||buffer.duration>1200||seconds+buffer.duration>1800)throw Error('Use shorter source files in this preview.')
      const stats=measure(buffer)
      batch.push({name:f.name,buffer,stats,raw,key:id()});total+=raw.byteLength;seconds+=buffer.duration
    }catch(e){batch.push({name:f.name,error:e.message||'Cannot decode this file.'})}
  }
  if(!dialog.open||importBatch!==batch)return
  const ok=batch.filter(m=>!m.error),first=mix.tracks.length===0||project.demo&&!importAsTrack
  const failed=batch.length-ok.length
  modal('Import audio','<div class="importSummary">'+icon('audio-lines',20)+'<b>'+ok.length+' ready to import</b>'+
  (failed?'<span>'+failed+' skipped</span>':'')+'</div><div class="importFiles">'+
  batch.map((m,i)=>'<div class="listrow'+(m.error?' skipped':'')+'"><div><b title="'+esc(m.name)+'">'+esc(m.name)+'</b><p>'+esc(m.error||fmt(m.buffer.duration)+' · '+m.buffer.numberOfChannels+' ch · '+(m.raw.byteLength/1048576).toFixed(1)+' MB')+'</p></div><div class="grow"></div>'+(m.error?'':btn('auditionFile','play','','line','Audition '+m.name,'data-index="'+i+'"')+btn('orderUp','chevron-up','','','Move up '+m.name,'data-index="'+i+'" '+(i===0?'disabled':'')))+'</div>').join('')+'</div>'+
  (list.length>32?'<p>Only the first 32 files were inspected.</p>':'')+
  (ok.length?'<div id="importOptions"><label>Placement<select id="mode"><option value="seq">Arrange sections in order</option><option value="aligned">Layer stems at 0:00</option><option value="cursor">Layer at the playhead</option></select></label>'+
  field('Overlap (s)','overlap',ok.length>1?1:0,true,'min="0"')+
  (mix.tracks.length?'<label class="pair"><input type="checkbox" id="fresh" '+(first?'checked':'')+'> Start a new song with these files</label>':'')+
  '</div><div class="actions">'+btn('import','plus','Pick again','line')+btn('place','check','Import '+ok.length,'primary')+'</div>':btn('import','plus','Pick other files','line')))
  const mode=$('#mode')
  if(mode){
    if(importAsTrack)mode.value='aligned'
    mode.onchange=()=>{
      $('#f-overlap').disabled=mode.value!=='seq'
      $('#f-overlap').closest('label').hidden=mode.value!=='seq'
      mode.closest('label').classList.toggle('fullRow',mode.value!=='seq')
    }
    mode.onchange()
  }
}
function place(){
  canEdit()
  const files=importBatch.filter(x=>!x.error),fresh=!mix.tracks.length||!!$('#fresh')?.checked,mode=$('#mode').value
  const tracks=fresh?[]:copy(mix.tracks),overlap=Number(getField('overlap'))
  if(mode==='seq'&&(!Number.isFinite(overlap)||overlap<0))throw Error('Use a positive overlap or zero.')
  if(files.length+tracks.length>64||files.length+(fresh?0:activeMedia().size)>64)throw Error('Use up to 64 clips and sources per song.')
  let cursor=(fresh?0:dur()),newID
  for(const f of files){
    if(mode==='seq'&&tracks.length&&overlap>=Math.min(f.buffer.duration,span(tracks[tracks.length-1])))throw Error('Choose an overlap shorter than both clips.')
    const start=mode==='aligned'?0:mode==='cursor'?(fresh?0:engine.position):Math.max(0,cursor-overlap)
    const t=record(f.name.replace(/\.[^.]+$/,''),f.key,f.stats,0,f.buffer.duration,start,tracks.length)
    if(end(t)>1200)throw Error('Keep this preview under 20 minutes.')
    tracks.push(t);cursor=end(t);newID??=t.id
  }
  if(fresh&&!replaceDraft('Replace your current draft with these files? Cancel and save a copy first to keep it.'))return
  stopFile()
  const map=fresh?new Map():media
  files.forEach(m=>{map.set(m.key,m);if(!fresh)engine.buffers.set(m.key,m.buffer)})
  if(fresh){
    const [first,...rest]=tracks[0].name.split(' - ')
    install(freshSession(rest.length?rest.join(' - '):first,rest.length?first:'',tracks),map)
    draftProtected=false
    saveSoon()
  }else{dialog.close();loop=false;range=[0,Math.max(...tracks.map(end))];commit('import audio',{...mix,tracks},newID);zoomTo(1)}
  importBatch=[]
}
function fingerprint(m){return JSON.stringify([m,project.name,project.artist])}
function levelSummary(stats){
  const reading=(n,unit)=>Number.isFinite(n)?n.toFixed(2).replace('-','−')+' '+unit:'Unavailable'
  return '<div class="levelSummary">'+[['Integrated',stats.lufs,'LUFS'],['Sample peak',stats.peak,'dBFS'],['True peak · est.',stats.truePeak,'dBTP']]
    .map(([name,n,unit])=>'<div><small>'+name+'</small><b>'+reading(n,unit)+'</b></div>').join('')+'</div>'
}
function exportScope(){
  const solo=mix.tracks.filter(t=>t.solo).length,muted=mix.tracks.filter(t=>t.mute).length
  const heard=mix.tracks.filter(t=>!t.mute&&(!solo||t.solo))
  const fades=heard.filter(t=>t.fadeIn||t.fadeOut).map(t=>t.name+' · '+[
    t.fadeIn?'in '+rnd(t.fadeIn)+' s':'',t.fadeOut?'out '+rnd(t.fadeOut)+' s':''
  ].filter(Boolean).join(' / '))
  const current=JSON.stringify(mix)
  const saved=project.versions.findLast(v=>JSON.stringify(v.mix)===current)
  const rows=[
    ['Source','Working mix · '+project.name+' · '+(saved?saved.name:'Current edits')],
    ['Range','Full song · '+fmt(dur(mix))],
    ['Playback loop',loop?'Ignored · '+fmt(range[0])+' – '+fmt(range[1]):'Off'],
    ['Audible',heard.map(t=>t.name).join(', ')||'None'],
    ...(fades.length?[['Fades',fades.join(', ')]]:[]),
    ['Solo / mute',solo+' solo · '+muted+' muted'],
    ['Master gain',dbText(mix.master)],
    ['Proposal',incoming?'Pending · excluded':'None pending']
  ]
  const measured=acceptedReadings.get(mix)
  return '<section class="exportDetails"><dl class="exportScope">'+rows.map(([k,v])=>'<dt>'+k+'</dt><dd>'+esc(v)+'</dd>').join('')+
    '</dl>'+(measured?levelSummary(measured):'')+
    '<p class="exportNote">'+(heard.length?(solo||muted?'Check the audible tracks. ':'')+'Monitor matching stays out of the file.':'No audible tracks. Check mute and solo before rendering.')+'</p></section>'
}
function exportDialog(){
  canEdit();if(!mix.tracks.length)throw Error('Import a recording first.')
  const secs=dur(mix),mp3=api.mp3&&secs<=900
  const v=project.exports.length+1
  modal('Check export','<div class="exportLayout">'+exportScope()+'<section class="exportSettings"><h3>Output file</h3><div class="two">'+field('Title','title',project.name+' (v'+v+')')+field('Artist','artist',project.artist||'Unknown artist')+'</div>'+
  '<label>Format<select id="format"><option value="wav">WAV · stereo, 48 kHz, 24-bit · '+(secs*288000/1048576).toFixed(1)+' MB</option>'+
  (window.kickfoxFlac&&window.kickfoxDiskRender?'<option value="flac">FLAC · lossless, 48 kHz, 24-bit</option>':'')+
  '<option value="mp3" '+(mp3?'':'disabled')+'>MP3 · tagged, 256 kbps · '+(secs*32000/1048576).toFixed(1)+' MB</option></select></label>'+
  '<p id="formatNote"></p>'+
  '<p id="filename"></p></section></div><div class="actions">'+btn('close','','Cancel','line')+btn('render','download','Render and download','primary')+'</div>')
  const show=()=>{
    $('#filename').textContent='Downloads · '+outputName()
    const note=$('#formatNote')
    note.textContent=$('#format').value==='flac'?'Same audio as the WAV master, with title and artist tags.':
      mp3?'':secs>900?'MP3 is limited to 15 minutes.':'MP3 needs the Studio helper and FFmpeg.'
    note.hidden=!note.textContent
  }
  dialog.oninput=show;show()
}
// Kickfox splits an audio filename at the first space-delimited dash. Keep that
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
  modal('Rendering '+name,'<progress></progress><p id="stage">Preparing '+fmt(secs)+'…</p>'+btn('close','','Cancel export','line'))
  await new Promise(r=>setTimeout(r,45))
  if(!active())return
  try{
    const streaming=window.kickfoxDiskRender===true
    const progress=(stage,fraction)=>{
      if(!active())return
      $('dialog progress').value=fraction
      $('#stage').textContent=stage+' · '+Math.round(fraction*100)+'%'
    }
    const flac=format==='flac'
    if(flac&&(!streaming||!window.kickfoxFlac))throw Error('FLAC requires an updated Studio host.')
    const rendered=streaming?await engine.renderExport(m,ctrl.signal,progress,flac?{title,artist}:null):null
    const buf=streaming?null:await engine.render(m)
    if(!active())return
    const stats=rendered?.stats??KFMeter.loudness(buf)
    if(stats.peak>0.0001)throw Error('Sample peak '+dbText(stats.peak)+' exceeds full scale. Enable the master ceiling or lower the master and retry.')
    if(stats.peak< -110)throw Error('The rendered signal is silent. Check the mix before exporting.')
    if(!streaming){
      $('#stage').textContent='Checking the full song for intersample peaks…'
      const analysis=await KFMeter.masteringAsync(buf,active,false)
      if(!active())return
      stats.truePeak=analysis?.truePeak??null
    }
    acceptedReadings.set(mix,stats)
    let blob=rendered?.blob??engine.wav(buf)
    if(format==='mp3'){
      $('dialog progress').removeAttribute('value')
      $('#stage').textContent='Encoding and tagging MP3…'
      blob=await (await bridge('mp3?'+new URLSearchParams({title,artist}),{method:'POST',headers:{'Content-Type':'audio/wav'},body:blob,signal:ctrl.signal})).blob()
    }
    if(!active())return
    $('#stage').textContent='Verifying the rendered audio…'
    const verified=flac?await engine.verifyFlac(blob,secs):
      streaming&&format==='wav'?await engine.verifyWav(blob,secs,ctrl.signal,progress):await engine.decode(await blob.arrayBuffer())
    if(Math.abs(verified.duration-secs)>(format==='mp3'?.08:.00005)||verified.numberOfChannels!==2)throw Error('Duration or channel verification failed.')
    if(!active())return
    download(blob,name)
    project.exports.push({title,artist,name,checked:false,fingerprint:fingerprint(m)})
    saveSoon()
    modal('Render verified','<h3>'+esc(name)+'</h3><p>'+fmt(verified.duration)+' · Stereo · '+(blob.size/1048576).toFixed(1)+' MB</p><h3>Master before encoding</h3>'+levelSummary(stats)+'<p>Download requested. Check your Downloads folder before copying to a phone.</p><div class="actions">'+btn('close','','Done','line')+btn('phone','smartphone','Phone check','primary','','data-index="'+(project.exports.length-1)+'"')+'</div>')
  }catch(e){if(active()){modal('Export paused','<p>'+esc(e.message)+'</p>'+btn('export','rotate-ccw','Return to export','line'))}}
  finally{if(active())exportJob=null}
}
dialog.addEventListener('close',()=>{stopFile();dialog.oninput=null;importBatch=[];if(exportJob){exportJob.abort();exportJob=null}})


// Retain readings only for the exact working snapshot that was measured.
const acceptedReadings=new WeakMap()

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
  const trackKeys=['gain','pan','space','compress','low','mid','high','fadeIn','fadeOut','start',...eqParams,...compParams]
  const masterKeys=['master','limit',...limitParams]
  return list.slice(0,20).filter(p=>typeof p?.name==='string'&&Array.isArray(p.changes)&&p.changes.length<=64*trackKeys.length+masterKeys.length&&p.changes.every(c=>{
    if(c?.track===null?!masterKeys.includes(c.key):!validID(c?.track)||!trackKeys.includes(c.key))return false
    const [l,h]=bounds[c.key]||[0,1200]
    // An omitted before value records an optional setting absent in the original mix.
    const valid=v=>c.key==='limit'?typeof v==='boolean':Number.isFinite(v)&&v>=l&&v<=h
    return valid(c.after)&&(valid(c.before)||(c.before===undefined&&Object.hasOwn(fxDefaults,c.key)))
  }))
}
function targetOf(c,m){return c.track===null?m:m.tracks.find(t=>t.id===c.track)}
function changeLabel(c){
  const t=targetOf(c,mix)
  return (c.track===null?'Master':t?.name||'Removed clip')+' · '+(c.key==='master'?'Gain':names[c.key])
}
function activeCount(pass){return pass.changes.filter(c=>targetOf(c,mix)?.[c.key]===c.after).length}
function decisionPanel(){
  const p=selectedPass,reviewing=!!(proposal||incoming)
  const back=btn('returnReview','arrow-left','Back to review','line')
  if(!p)return '<div class="asideMain decisions"><h3>Mix decisions</h3><p>'+(reviewing?
    'Review is open. Your working mix is unchanged.</p>'+back:'Keep a change to review or undo it here.</p>')+'</div>'
  const choices=project.passes.map((pass,i)=>'<option value="'+i+'" '+(pass===p?'selected':'')+'>'+esc(pass.name)+' · '+(i?i+' earlier':'Latest')+'</option>').join('')
  const receipt=chatTurns.find(t=>t.pass===p)
  const row=(c,j)=>{
    const skipped=j===null,target=targetOf(c,mix),current=target?.[c.key],applied=current===c.after,available=target&&(applied||current===c.before)
    const label=changeLabel(c)
    const state=skipped?'Skipped':available?(applied?'Applied':'Undone'):current===undefined?'Unavailable':'Manual edit protected'
    const detail=state+(current===undefined?'':' · Now '+reviewValue(c.key,current))
    const verb=skipped?'':(applied?'Undo to ':'Restore ')+reviewValue(c.key,applied?c.before:c.after)
    const action=skipped?'':btn('toggleOne','',verb,'line',verb+' · '+label,'data-index="'+j+'" '+(available&&!frozen()&&!incoming?'':'disabled'))
    return '<div class="passRow"><div><b>'+esc(label)+'</b><small>'+esc(detail)+'</small></div>'+action+'</div>'
  }
  const reading=acceptedReadings.get(mix)
  const level=(val,unit)=>Number.isFinite(val)?val.toFixed(2).replace('-','−')+' '+unit:'—'
  const facts=[['Full song',level(reading?.lufs,'LUFS')],['Estimated true peak',level(reading?.truePeak,'dBTP')],['Master gain',dbText(mix.master)]]
  return '<div class="asideMain decisions"><h3>Mix decisions</h3>'+
    '<label '+(project.passes.length===1?'hidden':'')+'>Mix pass<select id="passPick">'+choices+'</select></label>'+
    '<div class="passCount">'+esc(p.name)+' · '+p.changes.length+' kept / '+activeCount(p)+' active</div>'+p.changes.map(row).join('')+
    (receipt?.skipped||[]).map(c=>row(c,null)).join('')+
    '<h4>Working mix</h4><dl class="passLevels">'+facts.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+value+'</dd></div>').join('')+'</dl>'+
    '<p>Undo affects one control. A later manual adjustment is protected.</p>'+
    (receipt?btn('viewTurn','message-square-text','View conversation','line','View this conversation','data-turn-id="'+esc(receipt.id)+'"'):'')+'</div>'+
    '<div class="decision">'+(reviewing?back:btn('export','download','Check export','primary full','Check export',frozen()||!mix.tracks.length?'disabled':''))+'</div>'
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
  const value=item[c.key]===c.before?c.after:c.before
  if(value===undefined)delete item[c.key]
  else item[c.key]=value
  if(c.track&&item.fadeIn+item.fadeOut>span(item)+1e-6)throw Error('That fade conflicts with the current clip length.')
  if(c.key==='start'&&end(item)>1200)throw Error('Move the clip earlier to keep it inside the timeline.')
  commit('adjust '+names[c.key],next)
}
