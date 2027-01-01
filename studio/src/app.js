// The working edit is the only object that can be saved or rendered. Auditions are separate.
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s))
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const icon=(name,size=17)=>'<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+ICONS[name]+'</svg>'
const btn=(action,glyph,label,cls='',title='',extra='')=>'<button data-act="'+action+'" class="'+cls+'" title="'+esc(title||label)+'" aria-label="'+esc(title||label)+'" '+extra+'>'+(glyph?icon(glyph):'')+esc(label)+'</button>'
const id=()=>crypto.randomUUID(), copy=x=>structuredClone(x), clamp=(x,l,h)=>Math.max(l,Math.min(h,x)), rnd=n=>Math.round(n*1000)/1000
const z=n=>String(n).padStart(2,'0')
function fmt(time,frac=2){const s=Math.round(Math.max(0,time||0)*10**frac)/10**frac;return z(Math.floor(s/60))+':'+(s%60).toFixed(frac).padStart(frac?3+frac:2,'0')}
function readTime(s){
  const a=s.trim().split(':')
  if(a.length>2||!a.every(k=>/^\d+(\.\d+)?$/.test(k))||a.length===2&&Number(a[1])>=60)throw Error('Use seconds or minutes and seconds, like 0:17.50.')
  return Number(a.pop())+Number(a.pop()||0)*60
}
const db=n=>n>0?20*Math.log10(n):-120
const dbText=n=>(n>0?'+':'')+n.toFixed(1)+' dB'
const end=t=>t.start+t.out-t.in, span=t=>t.out-t.in
const palette=['#5cdec0','#b29afa','#ffa36e','#70bcff','#f18eb6','#c3dd7d']
let toastTimer
function tip(text){const t=$('#toast'); t.textContent=text;t.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.hidden=true,4000)}
const dialog=$('#dialog')
function modal(title,html,wide=false){
  dialog.className=wide?'wide':''
  dialog.innerHTML='<div class="dlgHead row"><h2 id="dialogtitle">'+esc(title)+'</h2><div class="grow"></div>'+btn('close','x','','','Close dialog')+'</div><div class="dlgBody">'+html+'<p role="alert" id="error" hidden></p></div>'
  if(!dialog.open)dialog.showModal()
  const f=dialog.querySelector('[autofocus]'); if(f)f.focus()
}
function error(e){const message=e?.message||String(e);if(dialog.open&&$('#error')){$('#error').textContent=message;$('#error').hidden=false}else tip(message)}
if(window.kickfoxNative!==true || !window.chrome?.webview){
  const message='Open Kickfox-Studio.exe to use the Studio editor.'
  document.body.replaceChildren(document.createTextNode(message))
  throw Error(message)
}
const engine=new KFNativeAudio(window.chrome.webview,error)
const MEDIA_BUDGET=320*1024**2
let media=new Map(),project,mix,selection,range,loop=false,snap=true,zoom=1,viewStart=0,inspector='mixer',historyBack=[],historyAhead=[],reference=0,listenA=false,proposal=null,ready=false,dirty=false,drag=null
let agentMode='quick',request='',pasteContext=null,assistantError='',api={mp3:false,models:[]},agentAbort=null
function desktopToken(){
  if(location.hostname!=='127.0.0.1')return ''
  const key=location.hash.slice(1)
  try{
    if(key){sessionStorage.setItem('kf-session',key);history.replaceState(null,'',location.pathname)}
    return key||sessionStorage.getItem('kf-session')||''
  }catch{return key}
}
const token=desktopToken()
async function bridge(path,options={}){
  if(!token)throw Error('Reopen Kickfox-Studio.exe with its local helper to use this feature.')
  const r=await fetch('/api/'+path,{...options,headers:{'X-Kickfox-Token':token,...options.headers}})
  if(!r.ok)throw Error((await r.json().catch(()=>({}))).error||'Desktop helper is unavailable.')
  return r
}
function channel(){return mix.tracks.find(t=>t.id===selection)}
function reviewCount(p=proposal){
  return p?.edits.filter(x=>x.on&&x.after!==x.before).length||0
}
function matchAvailable(p=proposal){
  const me=p?.measurement
  return !!me&&!p.measuring&&Number.isFinite(me.a.lufs)&&Number.isFinite(me.b.lufs)
}
function matchingActive(p=proposal){return !!p?.match&&matchAvailable(p)}
function audible(){
  if(!proposal)return listenA?project.versions[reference].mix:mix
  const m=listenA?mix:proposal.mix
  if(!matchingActive())return m
  const {a,b}=proposal.measurement
  return {...m,monitor:Math.min(a.lufs,b.lufs)-(listenA?a.lufs:b.lufs)}
}
function dur(m=audible()){return engine.duration(m)||0}
function live(){return loop&&range[1]>range[0]&&range[1]<=dur()+1e-5?range.slice():null}
function frozen(){return !!proposal||listenA}
function canEdit(){
  if(proposal)throw Error('Keep or discard the preview before editing.')
  if(listenA)throw Error('Switch to B to edit the working mix.')
}
function normalize(){
  if(!channel())selection=mix.tracks[0]?.id||''
  const d=dur()
  if(!range||range[1]>d+.0001||range[0]>=range[1])range=[0,d]
  if(!d)loop=false
  viewStart=clamp(viewStart,0,Math.max(0,d-d/zoom))
}
function redraw(){
  if(!ready)return
  normalize()
  drawTop()
  if(workspace==='mix')drawConsole()
  else{drawTime();drawInspector()}
  drawAside();drawFoot();drawOverview();updateHead()
}
function sync(){normalize();engine.update(audible(),live());redraw()}
// Count only media that will be serialized. Previous pattern renders can
// still be undone, but must not exhaust active source slots or native memory.
function activeMedia(working=mix){
  const keys=new Set([working,...project.versions.map(v=>v.mix)].flatMap(v=>v.tracks.map(t=>t.media)))
  return new Map(Array.from(keys,key=>[key,media.get(key)]))
}
function refreshMedia(){
  const active=activeMedia()
  if(media.size>active.size){
    const keep=new Set(active.keys())
    for(const h of [...historyBack,...historyAhead])for(const t of h.mix.tracks)keep.add(t.media)
    for(const key of media.keys())if(!keep.has(key)){media.delete(key);engine.buffers.delete(key)}
  }
  if(engine.native)engine.retainSources(new Set(Array.from(active.values(),f=>f.buffer)))
}
function commit(title,next,sel=selection){
  canEdit()
  if(JSON.stringify(mix)===JSON.stringify(next))return
  historyBack.push({title,mix,selection}); if(historyBack.length>100)historyBack.shift()
  mix=next;advanceRevision();selection=sel;historyAhead=[];refreshMedia();if(!dur())engine.pause()
  sync();saveSoon()
}
function edit(title,fn,sel){const n=copy(mix);fn(n,n.tracks.find(t=>t.id===selection));commit(title,n,sel)}
function historyMove(undo){
  canEdit()
  const src=undo?historyBack:historyAhead,dst=undo?historyAhead:historyBack
  if(!src.length)return
  const back=src.pop();dst.push({title:back.title,mix,selection});mix=back.mix;advanceRevision();selection=back.selection
  refreshMedia()
  if(!dur())engine.pause()
  sync();saveSoon();tip((undo?'Undid ':'Redid ')+back.title)
}
function selectTrack(k){
  if(frozen())return
  selection=k;$$('.lane,.clip').forEach(el=>el.classList.toggle('selected',el.dataset.track===k))
  if(workspace==='mix')drawConsole();else drawInspector();drawAside();drawTop()
}
function zoomTo(factor,anchor=engine.position){
  const d=dur(),relative=clamp((anchor-viewStart)/(d/zoom||1),0,1)
  zoom=clamp(factor,1,Math.max(1,Math.min(128,d/.3)));viewStart=anchor-relative*d/zoom;normalize()
  drawTime();drawTop();updateHead()
}
function seek(s,allowOutside=true){
  if(!dur())return
  const a=clamp(s,0,dur())
  if(allowOutside&&loop&&(a<range[0]||a>=range[1])){loop=false;engine.update(audible(),null);redraw()}
  engine.seek(a);updateHead()
}
async function play(force=false){
  if(!dur())return tip('Import audio to start mixing.')
  if(engine.playing&&!force){engine.pause();updateHead();return}
  const r=live();let p=engine.position
  if(r&&(p<r[0]||p>=r[1]-.00001))p=r[0]
  else if(p>=dur()-.00001)p=0
  await engine.play(audible(),p,r);updateHead()
}
function toggleLoop(){
  if(!dur())return
  loop=!loop
  if(loop&&(engine.position<range[0]||engine.position>=range[1]))engine.seek(range[0])
  sync()
}
function proposalStart(p,autoplay=true){
  canEdit();assistantError='';pasteContext=null
  if(incoming)throw Error('Audition or dismiss the pending Codex mix first.')
  proposal={...p,revision:mixRevision,edits:diffEdits(p.mix),measuring:false,
    before:{range:[...range],loop,position:engine.position,playing:engine.playing,zoom,viewStart,inspector}}
  asidePage='review'
  $('#app').classList.remove('hiddenPanel')
  if(p.focus&&p.focus[1]-p.focus[0]>.01){range=p.focus.slice();loop=true;zoom=1;viewStart=0}
  const pair=transitionPair()
  if(pair){focusJoin(pair);inspector='transition'}
  engine.update(audible(),live());if(p.focus)engine.seek(range[0])
  redraw();if(autoplay)play(true).catch(error)
  if(!p.measurement||!('truePeak' in p.measurement.b))measureAB()
}
function proposalFinish(keep){
  const prev=proposal;if(!prev)return
  if(keep&&!reviewCount(prev))return tip('Select a change to keep.')
  const stale=prev.revision!==mixRevision||prev.requestId&&(!linkEnabled||Date.now()>=linkExpiry||prev.grant!==chatGrant)
  if(keep&&stale){proposalFinish(false);return tip('Request a new mix for this revision.')}
  proposal=null;listenA=false
  if(linkEnabled&&prev.requestId)asidePage='chat'
  if(keep){
    commit(prev.title,prev.mix)
    const pass=rememberPass(prev)
    chatDecision(prev,'Kept in working mix',pass)
    drawAside()
    tip('Applied '+prev.title+' · Ctrl Z to undo')
  }else{
    chatDecision(prev,'Preview discarded')
    const before=prev.before
    inspector=before.inspector
    range=before.range;loop=before.loop;zoom=before.zoom;viewStart=before.viewStart
    if(!before.playing)engine.pause()
    sync();engine.seek(before.position)
    if(before.playing&&!engine.playing)play(true).catch(error)
    tip('Preview discarded. Working mix unchanged.')
  }
}
function compare(a){
  if(incoming)return tip('Audition or dismiss the pending Codex mix first.')
  if(a===listenA||(!proposal&&!project.versions.length)||(!a&&proposal&&!reviewCount()))return
  listenA=a;sync()
}
function localPlan(q){try{proposalStart({...KFGuide.local(q,mix,selection),source:'Quick tools'})}catch(e){assistantError=e.message;drawAside()}}
function freshSession(name,artist,tracks,demo=false){
  const original={tracks,master:0,limit:false}
  return {format:'kickfox-studio',schema:1,name,artist,demo,mix:original,versions:tracks.length?[{name:'Original',mix:copy(original)}]:[],exports:[],revision:1}
}
function record(name,mId,stats,inTime,outTime,start,ordinal){
  return {id:id(),name,media:mId,start,in:inTime,out:outTime,fadeIn:0,fadeOut:0,gain:0,pan:0,low:0,mid:0,high:0,compress:0,space:0,mute:false,solo:false,color:ordinal%palette.length,stats}
}
function install(data,files,recovered=false){
  if(ready)revokeLink();advanceRevision();
  engine.pause();agentAbort?.abort();agentAbort=null;engine.buffers.clear();media=files
  files.forEach((m,k)=>engine.buffers.set(k,m.buffer))
  engine.retainSources()
  project=data;mix=data.mix;selection=data.selection||mix.tracks[0]?.id;reference=data.reference||0
  mixerTrack=selection;curveDrag=drag=null;asidePage='quick';selectedPass=null
  historyBack=[];historyAhead=[];liveEdit=null;knobDrag=null;proposal=null;listenA=false;assistantError='';request='';pasteContext=null;agentMode='quick';inspector='mixer'
  range=data.range||[0,engine.duration(mix)];loop=!!data.loop;zoom=1;viewStart=0;ready=true
  normalize();engine.update(mix,live());engine.seek(live()?.[0]||0)
  $('#desk').classList.remove('compactDesk')
  dirty=recovered;redraw();statusText(recovered?'Recovered draft':data.demo?'Demo project':'In memory');dialog.close()
}
function statusText(s){$('#status').textContent=s}
function measure(b){
  let energy=0,peak=0
  for(let k=0;k<b.numberOfChannels;k++){
    const read=KFMeter.channelReader(b,k)
    for(let i=0;i<b.length;i++){const v=read(i);energy+=v*v;peak=Math.max(peak,Math.abs(v))}
  }
  return {...KFMeter.bands(b),rms:rnd(db(Math.sqrt(energy/(b.length*b.numberOfChannels)))),peak:rnd(db(peak))}
}
function base64(bytes){
  if(bytes.toBase64)return bytes.toBase64()
  let a=''
  for(let i=0;i<bytes.length;i+=24576)a+=btoa(String.fromCharCode(...bytes.subarray(i,i+24576)))
  return a
}
function rawData(str){
  if(typeof str!=='string')throw Error('Invalid project audio.')
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(str).buffer
  const text=atob(str),bytes=new Uint8Array(text.length)
  for(let i=0;i<text.length;i++)bytes[i]=text.charCodeAt(i)
  return bytes.buffer
}
async function demo(){
  const raw=rawData($('#music').textContent),buffer=await engine.decode(raw),stats=measure(buffer)
  const a=record('Take A','fox',stats,9,27,0,0),b=record('Take B','fox',stats,26,44,17,1)
  a.fadeIn=.18;b.fadeOut=1.25;a.gain=-1;b.gain=-1
  const data=freshSession('Foxfire','Arc Relay',[a,b],true)
  data.range=[14,21];data.loop=true
  install(data,new Map([['fox',{name:'Foxfire.mp3',raw,buffer,stats}]]))
}
