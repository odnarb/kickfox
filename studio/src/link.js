// The Studio window owns the current session. The optional local relay is disabled on open.
let linkEnabled=false,linkSeen=null,linkExpiry=0,linkTimer,linkGeneration=0,linkBusy=false
const pageId=id()
let mixRevision=id(),incoming=null,linkEvents=[]
function advanceRevision(){
  mixRevision=id()
  if(incoming){incoming=null;tip('Working mix changed. Ask Codex for a fresh proposal.')}
}
function showEngineer(){
  $('#app').classList.remove('hiddenPanel')
  if(matchMedia('(max-width:940px)').matches)$('#app').classList.add('mobilePanel')
  drawAside()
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
    showEngineer()
    tip('Codex has a mix ready to review. Your audio is unchanged.')
  }
})
function updateLink(){
  const el=$('#connect')
  el.classList.toggle('online',linkEnabled)
  const label=linkEnabled?(linkSeen?'Codex active':'Codex enabled'):'Connect Codex'
  el.querySelector('span').textContent=label;el.setAttribute('aria-label',label);el.title=label
  if($('#codexStatus'))$('#codexStatus').textContent=linkStatus()
  if($('#linkHealth')){
    $('#linkHealth').textContent=linkEnabled?linkStatus():'Pairing off'
    if($('#events'))$('#events').innerHTML=linkEvents.slice(-5).reverse().map(e=>'<div>'+esc(e.title)+'<small>'+esc(e.time)+'</small></div>').join('')
  }
}
function linkStatus(){return linkSeen?'Last request at '+new Date(linkSeen).toLocaleTimeString():'Waiting for a request'}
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
    assistantError=''
    dialog.close();updateLink();showEngineer();linkPoll(gen);tip('Codex enabled. Waiting for a request.')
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
    'Save your project, close Studio and run Connect-Codex.cmd in the studio folder. Reopen the project and enable this song.'
  const options=linkEnabled?btn('disableLink','unplug','Disconnect','line'):token?btn('enableLink','plug-zap','Enable for this song','primary'):btn('close','check','Got it','primary')
  modal('Connect Codex','<div class="connection"><div class="linkTitle">'+icon(linkEnabled?'plug-zap':'plug',22)+'<h3>'+state+'</h3></div><p>'+esc(info)+'</p>'+
    '<div class="permissions">'+[['audio-lines','Read track settings and measurements'],['gauge','Measure the full mix locally'],['sliders-horizontal','Suggest changes for your approval']].map(([g,t])=>'<div>'+icon(g,17)+t+'</div>').join('')+'</div>'+
    '<p>Studio shares settings, track IDs, role hints and measurements. Audio and filenames stay on this device. Playback, approval and export stay with you.</p>'+
    '<div id="linkHealth"></div><div id="events"></div>'+
    '<div class="actions">'+(token?btn('close','','Back','line'):'')+options+'</div></div>')
  updateLink()
}
function codexPanel(overlap){
  const disabled=mix.tracks.length?'':'disabled'
  return '<button class="connectionBanner" data-act="connect">'+icon('plug-zap')+'<span><b>Codex enabled</b><small id="codexStatus">'+esc(linkStatus())+'</small></span>'+icon('chevron-right',14)+'</button>'+
    '<h3>Direct the mix</h3><p>Copy your prompt and paste it into a local Codex chat. Review the proposed changes here before you listen.</p>'+
    '<div class="suggestions">'+(overlap?btn('fillJoin','blend','Draft a crossfade','suggest'):'')+btn('fillSession','sparkles','Draft a full mix request','suggest','',disabled)+'</div></div>'+
    '<div class="promptBox"><textarea aria-label="Mix instructions" rows="5" id="request" maxlength="1500" placeholder="Describe a change or leave blank for a full mix">'+esc(request)+'</textarea>'+
    btn('send','clipboard-copy','Copy prompt for Codex','primary full','',disabled)+'<small>Copies your words and mix revision</small></div>'
}
async function copyCodexPrompt(){
  const revision=mixRevision,gen=linkGeneration
  const text=[
    'Use only the kickfox-studio MCP tools. Stop if unavailable. Call get_session first.',
    'Continue only if the revision is exactly '+revision+'. Stop and ask me for a fresh prompt if it differs or becomes stale.',
    'Call measure_mix for that revision, then use propose_mix once for the same revision if the changes are supported. Leave other settings alone.',
    'Use stable track IDs, absolute control values and a unique requestId. Reuse the ID only for an identical retry.',
    'Report the measured loudness and peak, explain each proposed change and wait for my review. Do not play, apply, save or export.',
    '',
    request.trim()||'Mix the whole session. Balance levels and tone, smooth joins and preserve dynamics.'
  ].join('\n')
  try{
    await navigator.clipboard.writeText(text)
    tip('Prompt copied. Paste it into your local Codex chat.')
  }catch{
    if(gen!==linkGeneration||revision!==mixRevision||dialog.open||incoming||proposal)return
    modal('Copy prompt for Codex','<p>Press Ctrl+C, close this dialog, then paste into your local Codex chat.</p>'+
      '<textarea id="codexPrompt" aria-label="Codex prompt" readonly rows="10" autofocus>'+esc(text)+'</textarea>')
    $('#codexPrompt').select()
  }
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
