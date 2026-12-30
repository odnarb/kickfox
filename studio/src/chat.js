// Chat state lives only as long as the opt-in song connection. Never serialize
// this transcript into a project, an autosave or the external MCP descriptor.
let chatGrant=null, chatPending=null, chatTurns=[]
function clearChat(grant=null){
  chatGrant=grant;chatPending=null;chatTurns=[]
}
// Store only concise display values in this song's in-memory history. Capture
// channel labels now, since a later rename/reorder must not relabel evidence.
function evidenceRow(m,turn){
  const name=k=>mix.tracks.find(t=>t.id===k)?.name||'Track'
  const title=m.other?name(m.track)+' + '+name(m.other):m.track?name(m.track):'Master output'
  const level=x=>Number.isFinite(x)?x.toFixed(2).replace('-','−'):'—'
  const values=m.other?
    [['Track correlation',m.correlation],['Sum vs power · dB',m.sumVsPowerDb],['Bass sum · dB',m.bassSumVsPowerDb]]:
    [['LUFS',m.lufs],['True peak · dBTP est.',m.truePeak],['Crest · dB',m.crestDb],
      ['L/R correlation',m.correlation],['Mono change · dB',m.monoDeltaDb]]
  let trial=null
  if(m.edits){
    const signature=JSON.stringify(m.edits)
    const trials=turn.trials??=[]
    if(!trials.includes(signature))trials.push(signature)
    trial=trials.indexOf(signature)+1
  }
  return {title,range:fmt(m.start)+' – '+fmt(m.end),trial,values:values.map(([k,v])=>[k,level(v)])}
}
function chatEvidence(t){
  if(!t.evidence?.length)return ''
  const parts=t.evidence.map(e=>'<section><strong>'+esc(e.title)+'</strong><small>'+
    (e.trial?'Trial '+e.trial+(t.offeredTrial===e.trial?' · Offered':''):'At request')+' · '+esc(e.range)+'</small><dl>'+
    e.values.map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>').join('')+'</dl></section>')
  return '<details class="chatEvidence"><summary>Section readings ('+parts.length+')</summary>'+parts.join('')+'</details>'
}
function chatLine(t){
  const state=t.status==='running'?'<div class="chatState" role="status">'+
    '<i></i><span>'+esc(t.activity||'Thinking…')+'</span></div>':''
  return '<article class="chatTurn"><div class="yourMessage">'+esc(t.prompt)+'</div>'+
    '<div class="agentName">'+icon('audio-lines',15)+' Codex</div>'+
    '<div class="agentMessage">'+esc(t.text)+'</div>'+state+chatEvidence(t)+
    (t.error?'<p class="chatError" role="alert">'+esc(t.error)+'</p>':'')+
    (t.decision?'<small class="chatDecision">'+esc(t.decision)+'</small>':'')+'</article>'
}
function codexPanel(overlap){
  const disabled=mix.tracks.length?'':'disabled'
  const starters='<h3>What should we work on?</h3><p>Ask for a mix or a second opinion. You decide which edits to keep.</p>'+
    '<div class="suggestions">'+btn('fillMeasure','activity','Check levels & headroom','suggest','',disabled)+
    (range&&range[1]-range[0]>=.1?btn('fillRegion','audio-lines',range[1]-range[0]>60?'Inspect first 60 s of range':'Inspect selected range','suggest','',disabled):'')+
    (overlap?btn('fillJoin','blend','Draft a crossfade','suggest'):'')+
    btn('fillSession','sliders-horizontal','Draft a full mix request','suggest','',disabled)+'</div>'
  const connection='<button class="connectionBanner" data-act="connect">'+icon('plug-zap')+
    '<span><b id="chatTitle">'+(linkSeen?'Codex active':'Codex enabled')+'</b><small id="codexStatus">'+esc(linkStatus())+'</small></span>'+icon('chevron-right',14)+'</button>'
  const actions=chatPending?btn('stopChat','square','Stop','line','Stop reply and reset Codex context'):
    btn('send','arrow-up','Send','primary','Send to Codex',disabled)
  return connection+'</div><div class="chatLog" role="log" aria-label="Song conversation">'+
    (chatTurns.length?chatTurns.map(chatLine).join(''):starters)+'</div>'+
    '<div class="promptBox chatComposer"><textarea aria-label="Mix instructions" rows="3" id="request" maxlength="1500" placeholder="Ask Codex about this mix…" '+disabled+'>'+esc(request)+'</textarea>'+
    '<div class="row">'+btn('copyCodex','clipboard-copy','Copy prompt','copyFallback','Copy prompt for Codex CLI',disabled)+
    '<div class="grow"></div>'+actions+'</div><small>Codex uses your account · Audio stays local</small></div>'
}
function chatScroll(){
  const log=$('.chatLog')
  if(log)log.scrollTop=log.scrollHeight
}
function chatUpdate(reply){
  const t=chatPending
  if(!t||!reply||reply.id!==t.id||t.stopping&&reply.status!=='stopped')return
  const log=$('.chatLog')
  const follow=log&&log.scrollHeight-log.clientHeight-log.scrollTop<55
  t.status=reply.status
  t.text=reply.text||''
  t.activity=({get_session:'Reading session',measure_mix:'Measuring mix',measure_preview:'Checking preview',
    measure_region:'Checking section',measure_track:'Isolating track',compare_tracks:'Comparing tracks',propose_mix:'Preparing review'})[reply.activity]
  t.error=reply.error
  if(reply.status==='running'){
    const el=log?.querySelector('.chatTurn:last-child')
    if(el){
      el.querySelector('.agentMessage').textContent=t.text
      el.querySelector('.chatState span').textContent=t.activity||'Thinking…'
      if(follow)chatScroll()
    }
  }else{
    chatPending=null
    if(log){
      const item=log.querySelector('.chatTurn:last-child')
      if(item)item.outerHTML=chatLine(t)
      const stop=$('[data-act="stopChat"]')
      if(stop)stop.outerHTML=btn('send','arrow-up','Send','primary','Send to Codex',mix.tracks.length?'':'disabled')
      if(follow)chatScroll()
    }
  }
  const note=$('#offerReply')
  if(note&&incoming?.chatId===t.id)note.textContent=t.error||t.text||'Preparing review…'
}
async function sendChat(){
  if(chatPending||!linkEnabled||!chatGrant)return
  const prompt=request.trim()
  if(!prompt){$('#request')?.focus();return tip('Write a message or choose a suggestion.')}
  if(!mix.tracks.length)throw Error('Import some audio first.')
  const t=chatPending={id:id(),revision:mixRevision,prompt,status:'running',text:'',activity:'Starting Codex…'}
  chatTurns.push(t)
  if(chatTurns.length>30)chatTurns.shift()
  // Keep the composer mounted while the pending turn is appended.
  request=''
  const input=$('#request'),log=$('.chatLog')
  if(input&&log){
    input.value=''
    const follow=log.scrollHeight-log.clientHeight-log.scrollTop<55||chatTurns.length===1
    if(chatTurns.length===1)log.replaceChildren()
    if(log.childElementCount>=30)log.firstElementChild.remove()
    log.insertAdjacentHTML('beforeend',chatLine(t))
    $('.chatComposer [data-act="send"]').outerHTML=btn('stopChat','square','Stop','line','Stop reply and reset Codex context')
    input.focus({preventScroll:true})
    if(follow)chatScroll()
  }
  try{
    t.started=linkRequest('chat',{grantId:chatGrant,turnId:t.id,prompt,revision:t.revision})
    const response=await t.started
    if(t===chatPending)chatUpdate(response.chat)
  }catch(e){
    if(t!==chatPending)return
    chatUpdate({id:t.id,status:'error',error:e.message})
    if(!request){request=prompt;const el=$('#request');if(el)el.value=request}
  }
}
async function stopChat(){
  const t=chatPending
  if(!t||t.stopping)return
  t.stopping=true
  const stop=$('[data-act="stopChat"]')
  if(stop){if(stop===document.activeElement)$('#request')?.focus();stop.disabled=true;stop.textContent='Stopping…'}
  try{
    await t.started
    if(chatPending!==t)return
    await linkRequest('cancelChat',{grantId:chatGrant,turnId:t.id})
    chatUpdate({id:t.id,status:'stopped',text:t.text||'Stopped.',error:'Next message starts a fresh Codex conversation.'})
  }catch{
    if(chatPending===t){await revokeLink();tip('Disconnected to stop the request.')}
  }
}
function rememberChatMeasurements(command,result){
  const t=chatPending
  if(!t||t.id!==command.chatId||!result||result.revision!==t.revision)return
  if(command.tool==='measure_mix')t.before=result
  if(command.tool==='measure_preview')t.after=result
  if(['measure_region','measure_track','compare_tracks'].includes(command.tool))
    (t.evidence??=[]).push(evidenceRow(result,t))
  if(command.tool==='propose_mix'&&incoming?.requestId===command.args.requestId){
    incoming.chatId=t.id
    if(t.trials)t.offeredTrial=t.trials.indexOf(JSON.stringify(result.edits))+1
    if(t.before&&t.after)incoming.measurement={a:t.before,b:t.after}
    drawAside()
  }
}
function chatDecision(p,label){
  if(!p?.chatId)return
  const turn=chatTurns.find(t=>t.id===p.chatId)
  if(turn)turn.decision=label
}
function chatComparison(p){
  if(!p.chatId)return ''
  const reply=chatTurns.find(t=>t.id===p.chatId)
  const note='<div id="offerReply" class="agentMessage">'+esc(reply?.error||reply?.text||'Preparing review…')+'</div>'+(reply?chatEvidence(reply):'')
  const me=p.measurement
  if(!me)return note
  const level=n=>Number.isFinite(n)?n.toFixed(2).replace('-','−'):'—'
  const row=(unit,key)=>'<span>'+unit+'</span><b>'+level(me.a[key])+'</b><b>'+level(me.b[key])+'</b>'
  return '<div class="chatCompare"><span>Full mix</span><span>Current</span><span>Preview</span>'+
    row('LUFS','lufs')+row('dBTP est.','truePeak')+row('dBFS peak','peak')+'</div>'+note
}
