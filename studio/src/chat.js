// Chat state lives only as long as the opt-in song connection. Never serialize
// this transcript into a project, an autosave or the external MCP descriptor.
let chatGrant=null, chatPending=null, chatTurns=[], asidePage='quick'
let chatComposing=false
let chatView=null, chatDraft='', chatSelection=null, selectedPass=null
function clearChat(grant=null){
  chatGrant=grant;chatPending=null;chatTurns=[]
  chatComposing=false;chatView=chatSelection=null;chatDraft='';request=''
  if(!proposal){asidePage=grant?'chat':'quick';agentMode=grant?'ai':'quick'}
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
      [(m.track?'Track':'Master')+' L vs R correlation',m.correlation],['Mono change · dB',m.monoDeltaDb]]
  let trial=null
  if(m.edits){
    const signature=JSON.stringify(m.edits)
    const trials=turn.trials??=[]
    if(!trials.includes(signature))trials.push(signature)
    trial=trials.indexOf(signature)+1
  }
  return {title,at:turn.at,range:fmt(m.start)+' – '+fmt(m.end),trial,values:values.map(([k,v])=>[k,level(v)])}
}
function chatEvidence(t){
  if(!t.evidence?.length)return ''
  const parts=t.evidence.map(e=>'<section><strong>'+esc(e.title)+'</strong><small>'+
    (e.trial?'Trial '+e.trial+(t.offeredTrial===e.trial?' · Offered':''):'At request')+' · '+esc(e.range)+(e.at?' · '+esc(e.at):'')+'</small><dl>'+
    e.values.map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>').join('')+'</dl></section>')
  return '<details class="chatEvidence"><summary>Section readings ('+parts.length+')</summary>'+parts.join('')+'</details>'
}
function chatLine(t){
  const state=t.status==='running'?'<div class="chatState" role="status">'+
    '<i></i><span>'+esc(t.activity||'Thinking…')+'</span></div>':''
  return '<article class="chatTurn" data-turn="'+esc(t.id)+'"><div class="yourMessage" aria-label="You">'+esc(t.prompt)+'</div>'+
    '<div class="agentName">'+icon('bot-message-square',15)+' Codex</div>'+
    '<div class="agentMessage">'+esc(t.text)+'</div>'+state+chatEvidence(t)+
    (t.error?'<p class="chatError" role="alert">'+esc(t.error)+'</p>':'')+
    chatReceipt(t)+'</article>'
}
function sendButton(disabled=''){
  return btn('send','send','','primary','Send to Codex',disabled)
}
function codexPanel(overlap){
  const disabled=mix.tracks.length?'':'disabled'
  const starters='<div class="starters"><h3>What should we work on?</h3><p>Ask for a mix or a second opinion. You decide which edits to keep.</p>'+
    '<div class="suggestions">'+btn('fillMeasure','activity','Check levels & headroom','suggest','',disabled)+
    (range&&range[1]-range[0]>=.1?btn('fillRegion','audio-lines',range[1]-range[0]>60?'Inspect first 60 s of range':'Inspect selected range','suggest','',disabled):'')+
    (overlap?btn('fillJoin','blend','Draft a crossfade','suggest'):'')+
    btn('fillSession','sliders-horizontal','Draft a full mix request','suggest','',disabled)+'</div></div>'+
    '<p class="askHint" hidden>Ask why a change was suggested or how it affects the mix. Return to Review to choose what to keep.</p>'
  const actions=chatPending?btn('stopChat','square','Stop','line','Stop reply and reset Codex context'):sendButton(disabled)
  const menu='<details id="chatMenu"><summary aria-label="Codex access and chat options">Access'+icon('chevron-down',14)+'</summary><div>'+
    '<small id="codexStatus">'+esc(linkStatus())+'</small>'+btn('connect','plug-zap','Connection settings')+
    btn('copyCodex','clipboard-copy','Copy prompt','','Copy prompt for Codex CLI',disabled)+
    btn('quick','sliders-horizontal','Quick tools','','',proposal||incoming?'disabled':'')+'</div></details>'
  return '<div class="chatHead"><div><b>'+icon('bot-message-square',16)+'Codex <i aria-label="Connected"></i></b>'+
    '<small title="'+esc(project.name)+'">'+esc(project.name)+' · Session chat</small></div>'+menu+'</div>'+
    '<button data-act="returnReview" class="reviewLink" hidden>'+icon('git-compare-arrows',15)+'<span></span>Back to review'+icon('arrow-right',14)+'</button>'+
    '<div class="chatLog" role="log" aria-label="Song conversation" tabindex="0">'+
    (chatTurns.length?chatTurns.map(chatLine).join(''):starters)+'</div>'+
    '<div class="promptBox chatComposer">'+btn('latest','arrow-down','Latest','line','Jump to latest message','hidden')+
    '<div class="chatPolicy">'+icon('shield-check',14)+'<span></span></div>'+
    '<div class="messageBox"><textarea aria-label="Mix instructions" rows="2" id="request" maxlength="1500" placeholder="Ask about this mix…" '+disabled+'>'+esc(chatDraft)+'</textarea>'+
    '<div class="row"><small>Enter to send</small><div class="grow"></div>'+actions+'</div></div></div>'
}
function chatScroll(){
  const log=$('.chatLog')
  if(log)log.scrollTop=log.scrollHeight
  const jump=$('[data-act="latest"]')
  if(jump)jump.hidden=true
}
function atLatest(log){return log.scrollHeight-log.clientHeight-log.scrollTop<=8}
// Retain the tail on a compact or immersive resize only if the reader was
// following it. An older message or expanded measurement stays anchored.
new ResizeObserver(()=>{
  const log=$('.chatLog')
  if(log?.clientHeight&&$('[data-act=latest]')?.hidden)chatScroll()
}).observe($('#aside'))
function rememberReader(){
  const log=$('.chatLog')
  if(!log||!chatGrant||log.dataset.grant!==chatGrant)return
  const input=$('.chatComposer textarea')
  chatDraft=input.value
  chatSelection=[input.selectionStart,input.selectionEnd,input.selectionDirection]
  if(!log.clientHeight)return
  const top=log.getBoundingClientRect().top
  const first=$$('.chatTurn').find(el=>el.getBoundingClientRect().bottom>top)
  chatView={bottom:atLatest(log),first:first?.dataset.turn,offset:first?first.getBoundingClientRect().top-top:0,
    open:$$('.chatTurn details[open]').map(d=>d.closest('.chatTurn').dataset.turn)}
}
function restoreReader(){
  const log=$('.chatLog')
  log.dataset.grant=chatGrant
  const composer=$('.chatComposer textarea')
  composer.oncompositionstart=()=>{chatComposing=true}
  composer.oncompositionend=()=>{chatComposing=false}
  composer.onblur=()=>{chatComposing=false}
  log.onscroll=()=>{const jump=$('[data-act="latest"]');if(jump)jump.hidden=atLatest(log)}
  if(chatSelection)$('#request').setSelectionRange(...chatSelection)
  for(const turn of $$('.chatTurn')){
    const d=turn.querySelector('details')
    if(d&&chatView?.open.includes(turn.dataset.turn))d.open=true
    if(turn.dataset.turn===chatView?.first)log.scrollTop+=turn.getBoundingClientRect().top-log.getBoundingClientRect().top-chatView.offset
  }
  if(!chatView||chatView.bottom)chatScroll()
  else log.onscroll()
}
function refreshComposer(){
  const composer=$('.chatComposer')
  if(!composer)return
  const p=proposal||incoming,back=$('.reviewLink')
  $('#chatMenu [data-act="quick"]').disabled=!!p
  const send=composer.querySelector('[data-act="send"]')
  if(send)send.disabled=!mix.tracks.length
  back.hidden=!p
  if(p)back.querySelector('span').textContent=(proposal?'Preview':'Proposal')+' · '+reviewCount(p)+' of '+p.edits.length
  if($('.chatLog .starters')){
    $('.chatLog .starters').hidden=!!p
    $('.chatLog .askHint').hidden=!p
  }
  composer.querySelector('.chatPolicy span').textContent=p?'Questions only during review':'Disconnect clears chat'
  composer.querySelector('textarea').placeholder=p?'Ask about these changes…':'Ask about this mix…'
}
function refreshReceipts(log){
  for(const node of log.querySelectorAll('.chatDecision')){
    const id=node.closest('.chatTurn').dataset.turn
    const turn=chatTurns.find(t=>t.id===id)
    if(!turn?.pass)continue
    const tmp=document.createElement('template')
    tmp.innerHTML=chatReceipt(turn)
    const replacement=tmp.content.firstElementChild
    if(node.isEqualNode(replacement))continue
    const focused=node.contains(document.activeElement)
    node.replaceWith(replacement)
    if(focused)(replacement.querySelector('button')||log).focus({preventScroll:true})
  }
}
function updateChatRow(turn){
  const node=$$('.chatTurn').find(el=>el.dataset.turn===turn.id)
  if(!node)return
  const open=node.querySelector('details')?.open
  const tmp=document.createElement('template')
  tmp.innerHTML=chatLine(turn)
  const replacement=tmp.content.firstElementChild
  if(open&&replacement.querySelector('details'))replacement.querySelector('details').open=true
  node.replaceWith(replacement)
}
function chatUpdate(reply){
  const t=chatPending
  if(!t||!reply||reply.id!==t.id||t.stopping&&reply.status!=='stopped')return
  const log=$('.chatLog')
  const follow=log&&atLatest(log)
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
    t.review=null
    if(log){
      updateChatRow(t)
      const stop=$('[data-act="stopChat"]')
      if(stop)stop.outerHTML=sendButton()
      refreshComposer()
      if(follow)chatScroll()
    }
  }
  if(log&&!follow)log.onscroll()
  const note=$('#offerReply')
  if(note&&incoming?.chatId===t.id)note.textContent=t.error||t.text||'Preparing review…'
}
// Bind questions to the subset visible at send time. Only the embedded
// chat sees these anonymous settings. Never expose labels or media paths.
function reviewAtQuestion(p){
  if(!p)return null
  const levels=s=>s?{lufs:s.lufs,peak:s.peak,truePeak:s.truePeak??null}:null
  return {
    stage:p===incoming?'offered':'audition',monitor:p===incoming?'working':listenA?'A':'B',
    changes:p.edits.map(x=>({track:x.i<0?'master':mix.tracks[x.i].id,
      parameter:x.key==='master'?'gain':x.key,before:x.before,after:x.after,selected:x.on})),
    fullSong:{original:levels(p.measurement?.a||p.original),
      preview:p.measuring?null:levels(p.measurement?.b),updating:!!p.measuring}
  }
}
async function sendChat(){
  if(chatPending||!linkEnabled||!chatGrant)return
  const prompt=request.trim()
  if(!prompt){$('#request')?.focus();return tip('Write a message or choose a suggestion.')}
  if(!mix.tracks.length)throw Error('Import some audio first.')
  const t=chatPending={id:id(),at:new Date().toLocaleTimeString(),revision:mixRevision,review:reviewAtQuestion(proposal||incoming),prompt,status:'running',text:'',activity:'Starting Codex…'}
  chatTurns.push(t)
  if(chatTurns.length>30)chatTurns.shift()
  // Keep the composer mounted. A delayed response must never redirect the
  // keyboard away from a fader or dialog the user has moved to since sending.
  request=chatDraft='';chatSelection=null
  const input=$('#request'),log=$('.chatLog')
  if(input&&log){
    input.value=''
    const follow=atLatest(log)||chatTurns.length===1
    if(chatTurns.length===1)log.replaceChildren()
    if(log.childElementCount>=30)log.firstElementChild.remove()
    log.insertAdjacentHTML('beforeend',chatLine(t))
    $('.chatComposer [data-act="send"]').outerHTML=btn('stopChat','square','Stop','line','Stop reply and reset Codex context')
    input.focus({preventScroll:true})
    if(follow)chatScroll();else log.onscroll()
  }
  try{
    t.started=linkRequest('chat',{grantId:chatGrant,turnId:t.id,prompt,revision:t.revision})
    const response=await t.started
    if(t===chatPending)chatUpdate(response.chat)
  }catch(e){
    if(t!==chatPending)return
    chatUpdate({id:t.id,status:'error',error:e.message})
    if(!chatDraft){chatDraft=prompt;const el=$('.chatComposer textarea');if(el)el.value=request=prompt}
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
    if(t.before&&t.after)seedReview(incoming,t.before,t.after)
    drawAside()
  }
}
function chatDecision(p,label,pass){
  const turn=chatTurns.find(t=>t.id===p?.chatId)
  if(!turn||turn.decision)return
  if(pass){
    // References and skipped rows are connection-local. Only the accepted
    // parameters live on the project object serialized by sessions.js.
    turn.pass=pass
    turn.skipped=p.edits.filter(x=>!x.on||x.before===x.after).map(x=>({
      track:x.i<0?null:mix.tracks[x.i].id,key:x.key
    }))
    const both=pass.changes.length===2&&['fadeIn','fadeOut'].every(k=>pass.changes.some(c=>c.key===k))
    const summary=both?'Both fades':pass.changes.map(changeLabel).join(', ')
    turn.summary=summary+(turn.skipped.some(c=>c.key==='master')?' · Master unchanged':'')
    turn.decision='Kept '+pass.changes.length+' of '+p.edits.length+' changes'
  }else turn.decision=label
  updateChatRow(turn)
}
function chatReceipt(t){
  if(!t.decision)return ''
  const pass=t.pass
  let body='<b>'+esc(t.decision)+'</b>'
  if(pass){
    body+='<span>'+esc(t.summary)+'</span>'
    if(!project.passes?.includes(pass))body+='<span>No longer in recent decisions</span>'
    else{
      const count=activeCount(pass)
      if(count!==pass.changes.length)body+='<span>'+count+' of '+pass.changes.length+' kept edits active</span>'
      body+=btn('viewPass','arrow-right','View decisions','','View decisions for this proposal','data-turn-id="'+esc(t.id)+'"')
    }
  }
  return '<div class="chatDecision">'+body+'</div>'
}
function chatComparison(p){
  if(!p.chatId)return ''
  const reply=chatTurns.find(t=>t.id===p.chatId)
  return '<div id="offerReply" class="agentMessage">'+esc(reply?.error||reply?.text||'Preparing review…')+'</div>'+(reply?chatEvidence(reply):'')
}
