// The Studio window owns the current session. The optional local relay is disabled on open.
let linkEnabled=false,linkSeen=null,linkExpiry=0,linkTimer,linkGeneration=0,linkBusy=false
const pageId=id()
let mixRevision=id(),incoming=null,linkEvents=[]
function advanceRevision(){
  mixRevision=id()
  if(incoming){
    chatDecision(incoming,'Expired · Request a fresh review')
    incoming=null
    if(linkEnabled)asidePage='chat'
    tip('Working mix changed. Ask Codex for a fresh proposal.')
  }
}
function showEngineer(){
  $('#app').classList.remove('hiddenPanel')
  drawAside()
}
const boundary=KFCommands.create({
  snapshot(){
    if(!ready||!linkEnabled||Date.now()>=linkExpiry)throw Error('Offline')
    return {mix,revision:mixRevision,selection,range,loop}
  },
  render(m,windowFrames){return engine.render(m,windowFrames)},
  offer(p){
    if(!linkEnabled||Date.now()>=linkExpiry||incoming||proposal||listenA||agentAbort||liveEdit||drag||knobDrag||curveDrag||dialog.open||mixRevision!==p.revision)throw Error('Busy')
    incoming={...p,grant:chatGrant,edits:diffEdits(p.mix)}
    // A late offer must not interrupt a follow-up draft or reopen a dock the
    // user just closed. The Review tab and transport still signal the offer.
    const composer=$('.chatComposer textarea')
    if(!(composer?.value&&composer===document.activeElement)&&!chatComposing)asidePage='review'
    drawAside()
    drawFoot()
    measureAB()
    tip('Codex has a mix ready to review. Your audio is unchanged.')
  }
})
function updateLink(){
  const el=$('#connect')
  el.classList.toggle('online',linkEnabled)
  const label=linkEnabled?(linkSeen?'Codex active':'Codex enabled'):'Connect Codex'
  el.querySelector('span').textContent=label;el.setAttribute('aria-label',label);el.title=label
  if($('#chatTitle'))$('#chatTitle').textContent=label
  if($('#codexStatus'))$('#codexStatus').textContent=linkStatus()
  if($('#linkHealth')){
    $('#linkHealth').textContent=linkEnabled?linkStatus():'Pairing off'
    if($('#events'))$('#events').innerHTML=linkEvents.slice(-5).reverse().map(e=>'<div>'+esc(e.title)+'<small>'+esc(e.time)+'</small></div>').join('')
  }
}
function linkStatus(){return linkSeen?'Last request at '+new Date(linkSeen).toLocaleTimeString():'Waiting for a request'}
const labels={get_session:'Read session',measure_mix:'Measured mix',measure_preview:'Measured preview',
  measure_region:'Measured section',measure_track:'Measured track',compare_tracks:'Compared tracks',propose_mix:'Proposed mix'}
async function linkRequest(action,data={},keepalive=false){
  const r=await bridge('mcp/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,pageId,...data}),keepalive})
  return r.json()
}
function disconnectLocal(){
  clearTimeout(linkTimer);linkGeneration++;linkEnabled=false;linkExpiry=0;linkSeen=null
  clearChat();incoming=null;linkEvents=[];updateLink()
  if(proposal?.requestId&&proposal.revision===mixRevision)proposalFinish(false)
  else if(ready){drawAside();drawFoot()}
}
async function revokeLink(){
  const on=linkEnabled
  disconnectLocal()
  if(token&&on)try{await linkRequest('disable',{},true)}catch{tip('Link closed here. Stop the desktop helper to revoke its session immediately.')}
}
async function answerCall(command,gen){
  const {id:callId,tool,args}=command
  const expired=()=>gen!==linkGeneration||!linkEnabled||
    (command.chatId&&(command.chatId!==chatPending?.id||chatPending.stopping))
  if(expired())return
  let reply={id:callId}
  // Keep a question read-only for its entire turn, even if the user
  // dismisses the proposal while the model is still working.
  const review=command.chatId&&chatPending?.review
  try{
    if(review&&tool==='propose_mix')reply.error='This question is read-only. Finish the review before requesting new edits.'
    else{
      reply.result=await boundary.invoke(tool,args)
      if(review&&tool==='get_session'&&reply.result.revision===chatPending?.revision)
        reply.result.reviewAtQuestion=review
    }
  }
  catch(e){reply.error=e.code?e.code+' — '+e.message:'Studio could not handle this request.'}
  if(expired())return
  try{
    rememberChatMeasurements(command,reply.result)
    await linkRequest('result',reply)
    if(gen!==linkGeneration)return
    linkEvents.push({title:reply.error?'Declined · '+(labels[tool]||'Unknown'):reply.result.duplicate?'Retry acknowledged':labels[tool],time:new Date().toLocaleTimeString()})
    if(linkEvents.length>16)linkEvents.shift()
    updateLink()
  }catch{
    if(expired())return
    if(reply.result?.status==='staged'&&incoming?.requestId===reply.result.requestId){incoming=null;drawAside()}
    tip('Codex missed the response. Check the Studio connection.')
  }
}
async function linkPoll(gen){
  if(!linkEnabled||gen!==linkGeneration)return
  try{
    const info=await linkRequest('poll')
    if(gen!==linkGeneration)return
    if(!info.enabled||Date.now()>=info.expiresAt)throw Error('expired')
    if(info.grantId!==chatGrant)throw Error('replaced')
    linkSeen=info.lastSeen;linkExpiry=info.expiresAt;updateLink()
    chatUpdate(info.chat)
    if(info.command)void answerCall(info.command,gen)
    linkTimer=setTimeout(()=>linkPoll(gen),chatPending?220:900)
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
  const previous=$('#request')
  if(previous)previous.disabled=true
  const gen=++linkGeneration
  try{
    const result=await linkRequest('enable')
    if(!result.enabled||gen!==linkGeneration||!dialog.open||!$('#linkHealth')){
      await linkRequest('disable');return
    }
    clearChat(result.grantId)
    linkEnabled=true;linkSeen=null;linkExpiry=result.expiresAt;agentMode='ai'
    assistantError=''
    dialog.close();updateLink();showEngineer();linkPoll(gen);$('.chatComposer textarea')?.focus()
  }finally{
    linkBusy=false
    if(previous?.isConnected)previous.disabled=frozen()||!mix.tracks.length
  }
}
function initLink(){
  if(token)linkRequest('disable').catch(()=>{})
  window.addEventListener('pagehide',()=>{if(linkEnabled||linkBusy){disconnectLocal();linkRequest('disable',{},true).catch(()=>{})}})
}
function connectionDialog(){
  const state=linkEnabled?(linkSeen?'Codex active':'Codex enabled'):token?'Allow this session':'Offline mode'
  const info=linkEnabled?'Access ends at '+new Date(linkExpiry).toLocaleTimeString()+' or when this project closes.':
    token?'An MCP client running as your computer user can request the current song for up to an hour.':
    window.kickfoxHelperUnavailable?'Studio could not start its local helper. Save the project and reopen Kickfox-Studio.exe with the complete application folder.':
    'Save your project and reopen Kickfox-Studio.exe without holding Shift to use Codex.'
  const options=linkEnabled?btn('disableLink','unplug','Disconnect','line'):token?btn('enableLink','plug-zap','Enable for this song','primary'):btn('close','check','Got it','primary')
  modal('Connect Codex','<div class="connection"><div class="linkTitle">'+icon(linkEnabled?'plug-zap':'plug',22)+'<h3>'+state+'</h3></div>'+
    '<p><span class="songName">'+esc(project.name)+'</span> · '+esc(info)+'</p>'+
    '<div class="permissions">'+[['audio-lines','Read track settings and measurements'],['gauge','Measure sections, tracks and mix locally'],['sliders-horizontal','Suggest changes for your approval']].map(([g,t])=>'<div>'+icon(g,17)+t+'</div>').join('')+'</div>'+
    '<p class="accessNote"><b>Shared with your Codex account</b><br>Messages, track IDs, roles, mix settings, review selections and measurements.</p>'+
    '<p class="accessNote"><b>Stays on this device</b><br>Audio and filenames. Studio holds up to 30 turns in memory. Disconnecting clears chat and the unsent draft.</p>'+
    '<div id="linkHealth"></div><div id="events"></div>'+
    '<div class="actions">'+(token?btn('close','','Back','line'):'')+options+'</div></div>')
  updateLink()
}
async function copyCodexPrompt(){
  const revision=mixRevision,gen=linkGeneration
  const text=[
    'Use only the kickfox-studio MCP tools. Stop if unavailable. Call get_session first.',
    'Continue only if the revision is exactly '+revision+'. Stop and ask me for a fresh prompt if it differs or becomes stale.',
    'Call measure_mix. For specific passages use measure_region, measure_track or compare_tracks, including candidate edits if relevant. For any proposal call measure_preview first, compare the results, then use propose_mix once with those same edits at the same revision if justified. Leave other settings alone.',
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
function offerHTML(){return reviewHTML(incoming)}
function auditionOffer(){
  if(!incoming||!linkEnabled||Date.now()>=linkExpiry||incoming.grant!==chatGrant||mixRevision!==incoming.revision){
    dismissOffer();return tip('Request a new mix for this revision.')
  }
  if(liveEdit||drag||knobDrag||curveDrag||dialog.open)return tip('Finish the current edit first.')
  canEdit()
  const p=incoming;incoming=null
  proposalStart({...p,source:p.chatId?'Codex · Studio chat':'Codex · MCP',title:'Mix proposal'})
}
function dismissOffer(){
  chatDecision(incoming,'Dismissed');incoming=null
  if(linkEnabled)asidePage='chat'
  drawAside();drawFoot()
}
