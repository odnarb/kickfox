// The browser owns the current session. The optional local relay is disabled on open.
let linkEnabled=false,linkSeen=null,linkExpiry=0,linkTimer,linkGeneration=0,linkBusy=false
const pageId=id()
let mixRevision=id(),incoming=null,linkEvents=[]
function advanceRevision(){
  mixRevision=id()
  if(incoming){incoming=null;tip('Working mix changed. Ask Codex for a fresh proposal.')}
}
const boundary=KFCommands.create({
  snapshot(){
    if(!ready||!linkEnabled||Date.now()>=linkExpiry)throw Error('Offline')
    return {mix,revision:mixRevision,selection,range,loop}
  },
  render(m){return engine.render(m)},
  offer(p){
    if(!linkEnabled||incoming||proposal||listenA||agentAbort||liveEdit||drag||knobDrag||dialog.open||mixRevision!==p.revision)throw Error('Busy')
    incoming=p
    $('#app').classList.remove('hiddenPanel')
    if(matchMedia('(max-width:940px)').matches)$('#app').classList.add('mobilePanel')
    drawAside()
    tip('Codex has a mix ready to review. Your audio is unchanged.')
  }
})
function updateLink(){
  const el=$('#connect')
  el.classList.toggle('online',linkEnabled)
  const label=linkEnabled?(linkSeen?'Codex active':'Codex enabled'):'Connect Codex'
  el.querySelector('span').textContent=label;el.setAttribute('aria-label',label);el.title=label
  if($('#linkHealth')){
    $('#linkHealth').textContent=linkEnabled?(linkSeen?'Last request at '+new Date(linkSeen).toLocaleTimeString():'Waiting for a request'):'Pairing off'
    if($('#events'))$('#events').innerHTML=linkEvents.slice(-5).reverse().map(e=>'<div>'+esc(e.title)+'<small>'+esc(e.time)+'</small></div>').join('')
  }
}
const labels={get_session:'Read session',measure_mix:'Measured mix',propose_mix:'Proposed mix'}
async function linkRequest(action,data={},keepalive=false){
  const r=await bridge('mcp/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,pageId,...data}),keepalive})
  return r.json()
}
function disconnectLocal(){
  clearTimeout(linkTimer);linkGeneration++;linkEnabled=false;linkExpiry=0;linkSeen=null
  incoming=null;linkEvents=[];updateLink()
  if(ready)drawAside()
}
async function revokeLink(){
  const on=linkEnabled
  disconnectLocal()
  if(token&&on)try{await linkRequest('disable',{},true)}catch{tip('Link closed here. Stop the desktop helper to revoke its session immediately.')}
}
async function answerCall(command,gen){
  const {id:callId,tool,args}=command
  let reply={id:callId}
  try{reply.result=await boundary.invoke(tool,args)}
  catch(e){reply.error=e.code?e.code+' — '+e.message:'Studio could not handle this request.'}
  if(gen!==linkGeneration||!linkEnabled)return
  try{
    await linkRequest('result',reply)
    if(gen!==linkGeneration)return
    linkEvents.push({title:reply.error?'Declined · '+(labels[tool]||'Unknown'):reply.result.duplicate?'Retry acknowledged':labels[tool],time:new Date().toLocaleTimeString()})
    if(linkEvents.length>16)linkEvents.shift()
    updateLink()
  }catch{
    if(gen===linkGeneration&&reply.result?.status==='staged'&&incoming?.requestId===reply.result.requestId){incoming=null;drawAside()}
    if(gen===linkGeneration)tip('Codex missed the response. Check the Studio connection.')
  }
}
async function linkPoll(gen){
  if(!linkEnabled||gen!==linkGeneration)return
  try{
    const info=await linkRequest('poll')
    if(gen!==linkGeneration)return
    if(!info.enabled||Date.now()>=info.expiresAt)throw Error('expired')
    linkSeen=info.lastSeen;linkExpiry=info.expiresAt;updateLink()
    if(info.command)void answerCall(info.command,gen)
    linkTimer=setTimeout(()=>linkPoll(gen),900)
  }catch{
    if(gen===linkGeneration){
      disconnectLocal();tip('Codex connection ended. Enable it again to continue.')
      if(dialog.open&&$('#linkHealth'))connectionDialog()
    }
  }
}
async function enableLink(){
  if(!token||linkBusy||linkEnabled)return
  linkBusy=true
  const gen=++linkGeneration
  try{
    const result=await linkRequest('enable')
    if(!result.enabled||gen!==linkGeneration||!dialog.open||!$('#linkHealth')){
      await linkRequest('disable');return
    }
    linkEnabled=true;linkSeen=null;linkExpiry=result.expiresAt;agentMode='ai'
    dialog.close();updateLink();drawAside();linkPoll(gen);tip('Codex enabled. Waiting for a request.')
  }finally{linkBusy=false}
}
function initLink(){
  if(token)linkRequest('disable').catch(()=>{})
  window.addEventListener('pagehide',()=>{if(linkEnabled||linkBusy){disconnectLocal();linkRequest('disable',{},true).catch(()=>{})}})
}
function connectionDialog(){
  const state=linkEnabled?(linkSeen?'Codex active':'Codex enabled'):token?'Allow this session':'Desktop kit required'
  const info=linkEnabled?'Access ends at '+new Date(linkExpiry).toLocaleTimeString()+' or when this project closes.':
    token?'An MCP client running as your computer user can request the current song for up to an hour.':
    'The standalone editor works offline. To connect Codex, extract the desktop kit, start Studio with the launcher and register its local MCP server.'
  const options=linkEnabled?btn('disableLink','unplug','Disconnect','line'):token?btn('enableLink','plug-zap','Enable for this song','primary'):btn('close','check','Got it','primary')
  modal('Connect Codex','<div class="connection"><div class="linkTitle">'+icon(linkEnabled?'plug-zap':'plug',22)+'<h3>'+state+'</h3></div><p>'+esc(info)+'</p>'+
    '<div class="permissions">'+[['audio-lines','Read track settings and measurements'],['gauge','Measure the full mix locally'],['sliders-horizontal','Suggest changes for your approval']].map(([g,t])=>'<div>'+icon(g,17)+t+'</div>').join('')+'</div>'+
    '<p>Studio shares settings, track IDs, role hints and measurements. Audio and filenames stay on this device. Playback, approval and export stay with you.</p>'+
    '<div id="linkHealth"></div><div id="events"></div>'+
    '<div class="actions">'+(token?btn('close','','Back','line'):'')+options+'</div></div>')
  updateLink()
}
function engineerContext(){
  return linkEnabled?'<button class="connectionBanner" data-act="connect">'+icon('plug-zap')+'<span><b>Codex enabled</b><small>Ask in Codex to stage a mix here.</small></span>'+icon('chevron-right',14)+'</button>':''
}
function offerHTML(){
  const changes=diffEdits(incoming.mix)
  return '<div class="asideMain offer"><div class="offerOrigin">'+icon('plug-zap')+'Codex proposal</div><h3>Ready to audition</h3><p>Listen before accepting any of these '+changes.length+' changes. Your working mix is unchanged.</p>'+
    changes.map(x=>'<div class="offered"><b>'+esc(x.i<0?'Master':mix.tracks[x.i].name)+' · '+(x.key==='master'?'Gain':names[x.key])+'</b><small>'+pretty(x.key,x.before)+' → '+pretty(x.key,x.after)+'</small></div>').join('')+
    '</div><div class="decision"><div class="row">'+btn('dismissOffer','','Dismiss','line')+btn('auditionOffer','play','Audition','primary')+'</div></div>'
}
function auditionOffer(){
  if(!incoming||!linkEnabled||mixRevision!==incoming.revision){dismissOffer();return tip('Request a new mix for this revision.')}
  canEdit()
  const p=incoming;incoming=null
  proposalStart({...p,source:'Codex · MCP',title:'Mix proposal'})
}
function dismissOffer(){incoming=null;drawAside()}
