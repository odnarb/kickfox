const names={start:'Start',gain:'Gain',master:'Master',low:'Low',mid:'Mid',high:'High',compress:'Compress',space:'Room',pan:'Pan',fadeIn:'Fade in',fadeOut:'Fade out',limit:'Peak guard'}
const bounds={gain:[-60,12,.1],master:[-60,12,.1],low:[-12,12,.1],mid:[-12,12,.1],high:[-12,12,.1],compress:[0,100,1],space:[0,100,1],pan:[-1,1,.01]}
const helpText={low:'150 Hz shelf',mid:'1 kHz bell',high:'6 kHz shelf',space:'Stereo room reverb',compress:'Stereo dynamics compression',pan:'Left to right',gain:'Clip gain',master:'Output gain'}
function pretty(k,v){
  if(k==='pan')return v?Math.round(100*Math.abs(v))+'% '+(v>0?'R':'L'):'Center'
  if(k==='limit')return v?'On':'Off'
  if(k==='compress'||k==='space')return rnd(v)+'%'
  return k==='start'?fmt(v,3):k.startsWith('fade')?rnd(v)+' s':dbText(v)
}
function diffEdits(next){
  let rows=[]
  function push(i,key,b,a){
    if(b===a)return
    rows.push({i,key,before:b,after:a,suggested:a,on:true})
  }
  mix.tracks.forEach((t,i)=>['gain','pan','low','mid','high','compress','space','fadeIn','fadeOut','start'].forEach(k=>push(i,k,t[k],next.tracks[i][k])))
  for(let k of ['master','limit'])push(-1,k,mix[k],next[k])
  return rows
}
function revise(i,checked){
  const x=proposal.edits[i],t=x.i===-1?proposal.mix:proposal.mix.tracks[x.i]
  const value=checked?x.after:x.before
  if((x.key==='fadeIn'||x.key==='fadeOut')&&value+t[x.key==='fadeIn'?'fadeOut':'fadeIn']>span(t)+1e-6){drawAside();return tip('These fades would overlap. Shorten the other fade first.')}
  x.on=checked&&x.before!==x.after;t[x.key]=value
  if(!reviewCount())listenA=true
  proposal.original??=proposal.measurement?.a
  proposal.measurement=null
  proposal.measuring=true
  sync()
  measureAB()
}
function dialFrac(k,v){const [lo,hi]=bounds[k];return (v-lo)/(hi-lo)}
function dial(k,v,locked){
  const [min,max,step]=bounds[k],pct=dialFrac(k,v)
  return '<label class="dial" title="'+helpText[k]+' · Drag up or down, double-click to reset"><span>'+names[k]+'</span><div class="knob" style="--turn:'+(pct*270-135)+'deg;--arc:'+pct*270+'deg"><i></i><input type="range" aria-label="'+names[k]+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+v+'" data-param="'+k+'" '+locked+'></div><output>'+pretty(k,v)+'</output></label>'
}
function meter(m,locked){
  return '<label class="master"><span>Master</span><input type="range" min="-60" max="12" step=".1" data-param="master" aria-label="Master volume" value="'+m.master+'" '+locked+'><output>'+dbText(m.master)+'</output></label>'
}
function drawInspector(){
  const m=audible(),t=m.tracks.find(o=>o.id===selection)||m.tracks[0],locked=frozen()?'disabled':''
  const previous=$('.clipFields')
  const keepFields=t&&!locked&&previous?.dataset.rev===mixRevision&&previous.dataset.id===t.id?
    Array.from(previous.querySelectorAll('input'),i=>[i.id,i.value]):[]
  const tab=(key,text)=>btn('tab',null,text,key===inspector?'chosen':'',text,'data-tab="'+key+'" aria-pressed="'+(key===inspector)+'"')
  let area=''
  if(t&&inspector==='mixer'){
    area='<div class="dials" style="--tone:'+trackColor(t)+'">'+['gain','pan','low','mid','high','compress','space'].map(k=>dial(k,t[k],locked)).join('')+'</div>'+meter(m,locked)
  }else if(t&&inspector==='clip'&&locked){
    area='<dl class="clipReadings">'+[['start','Start'],['in','Source in'],['out','Source out'],['fadeIn','Fade in'],['fadeOut','Fade out']].map(([k,l])=>{
      const changed=proposal&&!listenA&&mix.tracks.find(v=>v.id===t.id)?.[k]!==t[k]
      return '<div class="'+k+'"><dt>'+l+'</dt><dd'+(changed?' class="changed"':'')+'>'+t[k].toFixed(Number.isInteger(t[k]*100)?2:3)+' s</dd></div>'
    }).join('')+'</dl>'
  }else if(t&&inspector==='clip'){
    area='<div class="clipFields">'+field('Clip name','clip',t.name,false,locked)+[['start','Start (s)'],['in','Source in'],['out','Source out'],['fadeIn','Fade in (s)'],['fadeOut','Fade out (s)']].map(([k,l])=>field(l,k,rnd(t[k]),true,'min="0" '+locked)).join('')+btn('clipSave','check','Update','line','Apply clip settings',locked)+'</div>'
  }else if(t){
    area='<div class="masterTools">'+dial('master',m.master,locked)+'<div><label class="pair"><input id="limit" type="checkbox" '+(m.limit?'checked ':'')+locked+'>Peak guard</label><p>Soft clip · −1 dBFS ceiling</p></div><div>'+btn('analyze','activity','Measure mix','line')+btn('mastering','chart-spline','Mastering','line','Mastering',locked)+'<p id="analysis">Whole song · before encoding</p></div></div>'+meter(m,locked)
  }
  $('#inspect').innerHTML='<div class="tabs row">'+tab('mixer','Track controls')+tab('clip','Clip timing')+tab('master','Master')+
    '<div class="grow"></div>'+(t?'<span class="selectedName" style="color:'+trackColor(t)+'">'+icon('audio-lines',15)+esc(t.name)+'</span>':'')+
    (proposal?'<small class="monitorSide">'+(listenA?'A · Original':'B · Preview')+'</small>':btn('reset','rotate-ccw','','','Reset '+(inspector==='master'?'master':'track settings'),locked||(!t?'disabled':'')))+'</div><div class="controls">'+area+'</div>'
  const fields=$('.clipFields')
  if(fields&&!locked){
    fields.dataset.rev=mixRevision;fields.dataset.id=t.id
    for(const [id,value] of keepFields)document.getElementById(id).value=value
  }
}
let liveEdit=null,knobDrag=null
function changeControl(inp,val,finish=false){
  if(frozen())return
  const key=inp.dataset.param
  if(!liveEdit)liveEdit=copy(mix)
  const targetID=inp.closest('[data-track]')?.dataset.track||selection
  const item=key==='master'?liveEdit:liveEdit.tracks.find(t=>t.id===targetID)
  if(!item)return
  const [mn,mx,step]=bounds[key];val=rnd(clamp(Math.round(val/step)*step,mn,mx))
  item[key]=val;inp.value=val
  let knob=inp.closest('.knob')
  if(knob){
    knob.style.setProperty('--turn',(dialFrac(key,val)*270-135)+'deg');knob.style.setProperty('--arc',dialFrac(key,val)*270+'deg')
    knob.nextElementSibling.textContent=pretty(key,val)
  }else if(inp.nextElementSibling)inp.nextElementSibling.textContent=pretty(key,val)
  inp.setAttribute('aria-valuetext',pretty(key,val));engine.update(liveEdit,live())
  if(key==='master')$$('[data-param=master]').forEach(el=>{el.value=val})
  if(workspace==='mix'){
    if(['low','mid','high'].includes(key))drawCurve(item)
    if(key==='gain'||key==='master')inp.closest('.strip')?.querySelector('.faderLabel')?.replaceChildren(pretty(key,val))
  }
  if(finish){
    const n=liveEdit;liveEdit=null;commit(names[key],n)
    const list=$$('[data-param="'+key+'"]')
    const next=list.find(el=>el.closest('[data-track]')?.dataset.track===targetID&&!el.closest('[hidden]'))||list.find(el=>!el.closest('[hidden]'))
    next?.focus({preventScroll:true})
  }
}
$('#desk').addEventListener('pointerdown',e=>{
  const el=e.target.closest('.knob input')
  if(!el||el.disabled||e.button!==0)return
  e.preventDefault();el.focus()
  if(e.detail>1)return changeControl(el,0,true)
  knobDrag={x:e.clientX,y:e.clientY,value:+el.value,el}
})
window.addEventListener('pointermove',e=>{
  if(!knobDrag)return
  const {x,y,value,el}=knobDrag,[l,h]=bounds[el.dataset.param]
  changeControl(el,value+(e.clientX-x+y-e.clientY)*(h-l)/(e.shiftKey?1200:230))
})
window.addEventListener('pointerup',()=>{if(knobDrag){const el=knobDrag.el;knobDrag=null;changeControl(el,+el.value,true)}})
$('#desk').addEventListener('dblclick',e=>{if(e.target.dataset.param)changeControl(e.target,0,true)})
$('#desk').addEventListener('input',e=>{if(e.target.dataset.param)changeControl(e.target,+e.target.value)})
$('#desk').addEventListener('change',e=>{
  if(e.target.dataset.param)changeControl(e.target,+e.target.value,true)
  if(e.target.id==='limit'){edit('peak guard',n=>n.limit=e.target.checked);$('#limit')?.focus({preventScroll:true})}
})
function drawTop(){
  updateWorkspace();updateLink()
  const app=$('#app'),context=$('#editContext'),pair=workspace==='arrange'&&overlapPair()
  app.classList.toggle('auditioning',!!proposal)
  context.hidden=!pair&&!drag
  context.textContent=pair?'Overlap '+rnd(pair.b.start)+'–'+rnd(end(pair.a))+' s':''
  const disabled=(key,v)=>$$('button[data-act="'+key+'"]').forEach(el=>el.disabled=!!v)
  $('#project').innerHTML='<b>'+esc(project.name)+'</b>'+icon('chevron-down',15)
  document.title=project.name+' · Kickfox Studio'
  for(const [key,list,txt] of [['undo',historyBack,'Undo'],['redo',historyAhead,'Redo']]){
    const b=$('[data-act="'+key+'"]');b.disabled=frozen()||!list.length;b.title=txt+(list.length?' '+list.at(-1).title:'')
  }
  for(let key of ['split','delete','dup'])disabled(key,!channel()||frozen())
  for(let key of ['project','import','export','save'])disabled(key,!!proposal||(key!=='project'&&key!=='save'&&(listenA||key==='export'&&!mix.tracks.length)))
  $('[data-act="snap"]').setAttribute('aria-pressed',snap)
  const interval=rnd(range[0])+'–'+rnd(range[1])+' s'
  $('#range').innerHTML=icon('repeat-2',16)+'<span>'+interval+'</span>'
  $('#range').title='Set loop range · '+interval
  $('#range').classList.toggle('loop',loop)
  disabled('zoomout',zoom<=1);disabled('zoomin',zoom>=128)
}
function drawFoot(){
  const active=$('#compare').contains(document.activeElement)&&document.activeElement.dataset.act
  const ab=proposal?['Original','Preview']:[project.versions[reference]?.name||'Original','Working mix']
  const count=$('#reviewCount')
  count.hidden=!proposal
  count.textContent=proposal?reviewCount()+'/'+proposal.edits.length:''
  const monitor=proposal?(listenA?'A · ':'B · ')+ab[listenA?0:1]+(matchingActive()?' · Matched':proposal.match?' · Unmatched':''):ab[listenA?0:1]
  $('#now').innerHTML='<div class="cover '+(project.demo?'fox':'')+'">'+(project.demo?'':icon('music-2',21))+'</div><div><b>'+esc(project.name)+'</b><small>'+esc(project.artist||'Local project')+'</small></div>'
  $('#counter').innerHTML='<b id="elapsed">'+fmt(engine.position)+'</b><small> / '+fmt(dur())+'</small>'
  $('[data-act="loop"]').setAttribute('aria-pressed',loop)
  $('#compare').innerHTML='<div class="seg compare">'+btn('a',null,'A','',ab[0],'aria-pressed="'+listenA+'" '+(!proposal&&!project.versions.length?'disabled':''))+btn('b',null,'B','',ab[1],'aria-pressed="'+!listenA+'" '+(proposal&&!reviewCount()?'disabled':''))+'</div><span title="'+esc(monitor)+'">'+esc(monitor)+'</span>'+btn('versions','history','','','Versions and exports',proposal?'disabled':'')+'<i class="divider"></i>'+btn('settings','headphones','','','Output and shortcuts')
  if(active)$('#compare [data-act="'+active+'"]')?.focus({preventScroll:true})
}
let aiModel='',typedReply='',instructions=''
function reviewContext(p){
  const out=p.edits.find(e=>e.key==='fadeOut')
  const into=p.edits.find(e=>e.key==='fadeIn')
  if(out&&into&&out.i!==into.i){
    const left=mix.tracks[out.i],right=mix.tracks[into.i]
    if(left.start<right.start&&right.start<end(left)&&end(left)<end(right)){
      const full=!left.fadeOut&&!right.fadeIn&&left.start+left.fadeIn<=right.start&&end(right)-right.fadeOut>=end(left)
      const gain=p.edits.some(x=>x.key==='master')
      return {
        title:'Overlap at '+rnd(right.start)+'–'+rnd(end(left))+' s',
        summary:full&&gain?'Both clips play at full level at the join. Compare the fades before changing master gain.':
          'Listen for a smooth handoff as the incoming clip fades in and the outgoing clip fades out.'
      }
    }
  }
  return {title:p.requestId?'Mix proposal':p.title,summary:'Listen to the preview and choose which edits to keep.'}
}
function reviewValue(k,v){
  if(k==='pan')return v?rnd(Math.abs(v)*100)+'% '+(v>0?'R':'L'):'Center'
  if(k==='start'||k.startsWith('fade'))return rnd(v)+' s'
  if(['limit','compress','space'].includes(k))return pretty(k,v)
  return (v>0?'+':'')+rnd(v)+' dB'
}
function reviewEdit(x,i,pending){
  const target=x.i===-1?'Master':mix.tracks[x.i].name
  const title=target+' · '+(x.key==='master'?'Gain':names[x.key])
  const before=reviewValue(x.key,x.before),after=reviewValue(x.key,x.after)
  const reason={
    fadeIn:'Ease in the incoming clip.',fadeOut:'Fade down the outgoing clip.',
    master:x.after<x.before?'Lower the entire song.':'Raise the entire song.'
  }[x.key]||explainChange(x)
  const info='<div><b title="'+esc(title)+'">'+esc(title)+'</b><small>'+before+' → '+after+'</small><span id="editReason'+i+'">'+esc(reason)+'</span></div>'
  if(pending)return '<div class="offered">'+info+'</div>'
  return '<div class="adjustRow"><label class="change"><input type="checkbox" data-edit="'+i+'" '+(x.on?'checked':'')+
    ' aria-describedby="editReason'+i+'" aria-label="'+esc(title+' '+before+' to '+after)+'">'+info+'</label>'+
    btn('fineTune',x.key==='limit'?'info':'pencil','','','Review '+title,'data-index="'+i+'"')+'</div>'
}
function readingHTML(p){
  const a=p.measurement?.a||p.original,b=p.measurement?.b
  const level=n=>Number.isFinite(n)?n.toFixed(2).replace('-','−'):'—'
  const row=(unit,key)=>'<span>'+unit+'</span><b>'+level(a?.[key])+'</b><b>'+level(b?.[key])+'</b>'
  const message=p.measureFailed?'Measurement failed · Unmatched':p.measuring?'Updating · Unmatched':
    !reviewCount(p)?'No changes selected':!matchAvailable(p)?'Loudness unavailable · Unmatched':'4× estimate · Before monitor matching'
  return '<div class="chatCompare"><span>Master output</span><span>A · Original</span><span>B · Preview</span>'+
    row('Loudness · LUFS','lufs')+row('True peak¹ · dBTP','truePeak')+row('Sample peak · dBFS','peak')+
    '</div><small class="readState" role="status">'+message+'</small>'
}
function reviewHTML(p=proposal){
  const pending=p===incoming,total=reviewCount(p)
  const origin=pending?(p.chatId?'Codex · Studio chat':'Codex · MCP'):p.source||'AI engineer'
  const context=reviewContext(p)
  const summary=pending?'Working mix unchanged. Audition to select edits.':p.note||context.summary
  const buttons=pending?
    btn('dismissOffer','','Dismiss','line')+btn('auditionOffer','play','Audition','primary'):
    btn('reject','','Discard','line')+btn('keep','check','Keep '+total+' change'+(total===1?'':'s'),'primary','',total?'':'disabled')
  const controls='<div class="seg switch">'+btn('a',null,'A  Original','','Original','aria-pressed="'+listenA+'"')+
    btn('b',null,'B  Preview','','Preview','aria-pressed="'+!listenA+'" '+(total?'':'disabled'))+'</div>'+
    '<label class="pair"><input type="checkbox" id="match" '+(p.match?'checked ':'')+(matchAvailable(p)?'':'disabled')+'>Match loudness<small>Monitor only</small></label>'
  return '<section class="reviewPane'+(pending?' pending':'')+'">'+
    '<div class="reviewHead"><div class="row"><h3>'+esc(context.title)+'</h3><span>'+total+' of '+p.edits.length+'</span></div>'+
    '<div class="row"><small>'+esc(origin)+'</small>'+(pending?'':btn('reviewScope',loop?'play':'repeat-2',loop?'Full song':p.focus?'Loop edit':'Loop selection','mini'))+'</div></div>'+
    '<div class="reviewList"><p class="purpose">'+esc(summary)+'</p>'+p.edits.map((x,i)=>reviewEdit(x,i,pending)).join('')+
    (pending?chatComparison(p):'')+'</div>'+
    '<div class="reviewMeter"><div class="row"><b>Full song</b><small>'+rnd(dur(mix))+' s · Before encoding</small>'+
    btn('measureAB','gauge',p.measureFailed?'Retry':'','mini','Measure full song',total?'':'disabled')+'</div>'+
    '<div class="readings">'+readingHTML(p)+'</div></div>'+
    '<div class="decision">'+(pending?'':controls)+'<div class="row">'+buttons+'</div></div></section>'
}
function dockHeader(page){
  const tab=(name,glyph,text)=>btn(['quick','ai'].includes(name)?name:'dockTab',glyph,text,'',text,'data-page="'+name+'" aria-pressed="'+(name===page)+'"')
  let tabs=proposal||incoming?tab('review','git-compare-arrows','Review'):''
  if(linkEnabled)tabs+=tab('chat','message-square-text','Chat')
  if(!proposal&&!incoming&&(!linkEnabled||page==='quick'))tabs+=tab('quick','audio-lines','Tools')
  if(!linkEnabled&&!proposal&&!incoming)tabs+=tab('ai','sparkles','AI engineer')
  if(linkEnabled||project.passes?.length)tabs+=tab('decisions','history','Decisions')
  return '<nav aria-label="Assistant" class="scene dockTabs">'+tabs+'<div class="grow"></div>'+
    btn('panel','panel-right-close','','','Hide mix assistant')+'</nav>'
}
function drawAside(){
  for(const b of $$('#productionActions button'))b.disabled=frozen()||!!incoming
  const a=$('#aside'),n=mix.tracks.length,unavailable=!n||listenA
  const overlap=mix.tracks.some(t=>mix.tracks.some(u=>u.start>t.start&&u.start<end(t)&&end(u)>end(t)))
  if(asidePage==='review'&&!proposal&&!incoming)asidePage=linkEnabled?'chat':agentMode
  if(asidePage==='chat'&&!linkEnabled)asidePage='quick'
  if(asidePage==='decisions'&&!project.passes?.includes(selectedPass))selectedPass=project.passes?.[0]
  if((proposal||incoming)&&!['review','chat','decisions'].includes(asidePage))asidePage='review'
  let html=dockHeader(asidePage)
  const log=a.querySelector('.chatLog')
  if(log&&log.dataset.grant===chatGrant){
    if(asidePage==='chat'&&(proposal||!listenA)&&n===Number(a.dataset.tracks)){
      // Leave the actual input, selection, open readings and scroll anchor in
      // place when selecting lanes, moving a fader or changing workspace.
      const nav=a.querySelector('.dockTabs')
      if(nav.dataset.review!==String(!!(incoming||proposal))){
        nav.outerHTML=html
        a.querySelector('.dockTabs').dataset.review=String(!!(incoming||proposal))
      }
      refreshReceipts(log)
      refreshComposer()
      return
    }
    rememberReader()
  }
  a.dataset.tracks=n
  if(asidePage==='review'){
    const scroll=a.querySelector('.reviewList')?.scrollTop||0
    const typing=document.activeElement===$('.chatComposer textarea')
    a.innerHTML=html+(proposal?reviewHTML():offerHTML())
    const list=a.querySelector('.reviewList')
    if(list)list.scrollTop=scroll
    if(typing)a.querySelector('[data-page="review"]').focus({preventScroll:true})
    return
  }
  if(listenA&&!proposal){a.innerHTML=html+'<div class="asideMain"><h3>Reference A</h3><p>Listening to '+esc(project.versions[reference]?.name)+'. Your working mix is unchanged.</p>'+btn('b','audio-lines','Return to B','line')+'</div>';return}
  if(asidePage==='decisions'){a.innerHTML=html+decisionPanel();return}
  if(asidePage==='chat'){
    agentMode='ai'
    request=chatDraft
    a.innerHTML=html+codexPanel(overlap)
    a.querySelector('.dockTabs').dataset.review=String(!!(incoming||proposal))
    restoreReader();refreshComposer()
    return
  }
  const ai=agentMode==='ai',local=token&&api.models.length,wait=!!agentAbort
  const action=(ico,text,q)=>btn('suggest',ico,text,'suggest',text,'data-q="'+esc(q)+'" '+(unavailable?'disabled':''))
  html+='<div class="asideMain">'
  if(!ai){
    html+='<h3>'+(n?'Mix the session':'Add a recording')+'</h3><p>'+(n?'Balance levels, tone and dynamics '+(n===1?'on your recording':n===2?'across both tracks':'across all '+n+' tracks')+'. Review each change by ear.':'Start with a song, a few sections or individual instrument tracks.')+'</p>'+
    btn(n?'automix':'import',n?'wand-sparkles':'plus',n?'Preview full mix':'Import audio','primary full')+btn('mastering','chart-spline','Mastering','line full kfMastering','Mastering',unavailable?'disabled':'')+(project.passes?.length?btn('decisions','history','Review mix decisions','full'):'')+
    '<h4>Quick adjustments</h4><div class="suggestions">'+(overlap?action('blend','Smooth the join','Smooth the join'):'')+
    action('audio-lines','Make the bass heavier','Make the bass heavier')+action('waves','Soften the highs','Soften the high frequencies')+action('sliders-horizontal','Set master level','Master the mix')+'</div>'
    if(n&&overlap)html+=overlapHint()
  }else{
    if(token)html+=btn('connect','plug-zap','Connect Codex','line full chatConnect')
    html+=btn('produce','blocks','Production tools','line full','Open production tools',unavailable?'disabled':'')
    html+=(project.demo&&mix.tracks.length===2&&JSON.stringify(mix)===JSON.stringify(project.versions[0]?.mix)?'<h3>Foxfire</h3><p>Hear a prepared AI pass on this demo, then adjust any change.</p>'+btn('demoPass','play','Preview AI demo mix','line full'):'')+'<h3>Direct a mix</h3><p>Uses your request, settings and measurements. Audio files stay here.</p>'+
    (local?'<label>Local Ollama model<select id="aiModel">'+api.models.map(x=>'<option '+(aiModel===x?'selected':'')+'>'+esc(x)+'</option>').join('')+'</select></label>':'<p>Copy a mix request into Codex or ChatGPT, then paste its JSON reply here. The desktop kit also supports local Ollama.</p>')+
    btn('fillSession','sparkles','Draft a full mix request','line full')+
    (pasteContext?'<label>Mix request<textarea id="copied" readonly>'+esc(instructions)+'</textarea></label><label>AI reply<textarea id="reply" placeholder="Paste JSON" maxlength="32768">'+esc(typedReply)+'</textarea></label>'+btn('parse','play','Preview AI edits','line full'):'')
  }
  if(assistantError)html+='<p role="alert" class="warn">'+esc(assistantError)+'</p>'
  a.innerHTML=html+'</div><div class="promptBox"><div class="prompt"><textarea aria-label="Mix instructions" rows="2" id="request" maxlength="1500" placeholder="'+(ai?'Describe your mix…':'Try “Warm up the mix”')+'">'+esc(request)+'</textarea>'+
  btn(wait?'cancelAI':'send',wait?'x':ai&&!local?'clipboard-copy':'arrow-up','','',wait?'Cancel request':ai&&!local?'Copy mix request':'Preview request',unavailable?'disabled':'')+'</div><small>'+(ai?(wait?'Waiting for local model…':local?'Local model · settings only':'Copy request · no audio attached'):'Rule-based · runs offline')+'</small></div>'
  if(assistantError) a.querySelector('.asideMain').scrollTop=a.querySelector('.asideMain').scrollHeight
}
async function sendRequest(){
  if(linkEnabled&&asidePage==='chat')return sendChat()
  canEdit();assistantError=''
  if(agentMode==='quick')return localPlan(request||'Mix the session')
  const snapshot=JSON.stringify(mix),context=KFGuide.prompt(request||'Mix and master the whole session',mix,selection)
  if(!$('#aiModel')){
    instructions=context;pasteContext=snapshot;typedReply='';drawAside()
    try{await navigator.clipboard.writeText(context);tip('Mix request copied. Paste it into your AI assistant.')}
    catch{$('#copied').select();tip('Press Ctrl C to copy the selected request.')}
    $('#reply')?.scrollIntoView({block:'nearest'})
    return
  }
  aiModel=$('#aiModel').value
  const controller=agentAbort=new AbortController();drawAside()
  try{
    const res=await bridge('ask',{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({model:aiModel,prompt:context})})
    const ans=await res.json()
    if(controller.signal.aborted)return
    if(snapshot!==JSON.stringify(mix)||frozen()||dialog.open)throw Error('The mix changed during analysis. Ask again with the new settings.')
    proposalStart({...KFGuide.parse(ans.text,mix,selection),source:'Ollama · '+aiModel})
  }catch(e){if(!controller.signal.aborted)assistantError=e.message}
  finally{if(agentAbort===controller){agentAbort=null;drawAside()}}
}
// A and B always mean the unattenuated, full-song renders. Reuse chat
// measurements only if the command layer measured this exact normalized edit set.
function reviewSignature(p){
  return JSON.stringify(['full',p.revision,p.requestId,p.edits.filter(x=>x.on).map(x=>[
    x.i<0?'master':p.mix.tracks[x.i].id,x.key,x.after
  ])])
}
function seedReview(p,a,b){
  if(p!==incoming||a.revision!==mixRevision||b.revision!==mixRevision||p.revision!==mixRevision)return
  const measured=b.edits
  if(!measured||measured.reduce((n,e)=>n+Object.keys(e).length-1,0)!==p.edits.length)return
  for(const x of p.edits){
    const target=x.i<0?'master':mix.tracks[x.i].id
    if(measured.find(e=>e.track===target)?.[x.key==='master'?'gain':x.key]!==x.after)return
  }
  p.generation++
  p.measuring=false;p.measureFailed=false;p.measurement={a,b}
}
function updateReadings(p){
  // Leave the active list, composer, open evidence and keyboard focus alone.
  const box=$('.reviewMeter .readings')
  if(box){
    box.innerHTML=readingHTML(p)
    const button=$('.reviewMeter [data-act=measureAB]')
    button.textContent=p.measureFailed?'Retry':''
    button.insertAdjacentHTML('afterbegin',icon('gauge'))
    button.disabled=!reviewCount(p)
    const match=$('#match')
    if(match){
      if(match===document.activeElement&&!matchAvailable(p))button.focus({preventScroll:true})
      match.disabled=!matchAvailable(p)
    }
  }
  if(p===proposal){
    engine.update(audible(),live())
    const action=$('#compare :focus')?.dataset.act
    drawFoot()
    if(action)$('#compare [data-act="'+action+'"]')?.focus({preventScroll:true})
  }
}
// The native host permits one offline render at once. Coalesce rapid edits
// and retire work even if a later selection returns to the same values.
let reviewQueue=Promise.resolve()
function measureAB(){
  const p=proposal||incoming
  if(!p)return
  const signature=reviewSignature(p)
  const generation=p.generation=(p.generation||0)+1
  const current=()=>p===(proposal||incoming)&&generation===p.generation&&p.revision===mixRevision&&
    (!p.requestId||linkEnabled&&p.grant===chatGrant&&Date.now()<linkExpiry)
  p.measuring=true;p.measureFailed=false
  updateReadings(p)
  const measure=async m=>{
    const audio=await engine.render(copy(m))
    if(!current())return
    const reading=await KFMeter.masteringAsync(audio,current,false)
    if(current())return {...KFMeter.loudness(audio),truePeak:reading?.truePeak??null}
  }
  reviewQueue=reviewQueue.then(async()=>{
    if(!current())return
    try{
      const a=p.original||await measure(mix)
      if(!current())return
      p.original=a
      if(!reviewCount(p))return
      const b=await measure(p.mix)
      if(current()&&signature===reviewSignature(p))p.measurement={a,b}
    }catch{
      if(current()){p.measureFailed=true;p.measurement=null}
    }finally{
      if(current()){p.measuring=false;updateReadings(p)}
    }
  })
  return reviewQueue
}


// A fixed, human-reviewable mix authored for the supplied Foxfire demo.
// No live model is called here. Keep the same validation path as an AI reply.
function foxfirePass(autoplay=true){
  const plan=KFGuide.parse(JSON.stringify({edits:[
    {track:'T1',fadeIn:.33,fadeOut:1,high:-1,low:-.5},
    {track:'T2',fadeIn:1,high:-1,low:-.5,fadeOut:2.45},
    {track:'master',gain:1.8,limit:true}
  ]}),mix,selection)
  plan.title='Foxfire · AI demo mix';plan.source='Prepared demo'
  plan.note='The synth is already wide. The crossfade removes a doubled beat, and a small high cut softens the bright lead. No extra room or compression.'
  plan.focus=[14,21]
  proposalStart(plan,autoplay)
}
function explainChange(x){
  const fall=x.after<x.before
  switch(x.key){
    case 'gain':return fall?'Bring this section down relative to the other tracks.':'Bring this section forward relative to the other tracks.'
    case 'pan':return 'Move this track in the stereo image. Center keeps both sides balanced.'
    case 'compress':return 'Reduce the difference between quiet and louder notes. Listen for any lost punch.'
    case 'space':return 'Send some signal to a short stereo room. A higher send makes the part feel more distant.'
    case 'low':return fall?'Trim energy below 150 Hz to make room for the rest of the mix.':'Add weight below 150 Hz. This affects every low sound in the clip.'
    case 'mid':return fall?'Pull the middle of the sound back around 1 kHz.':'Emphasize the body of notes around 1 kHz.'
    case 'high':return fall?'Soften the top end above 6 kHz. Listen to cymbals and sharp synth notes.':'Brighten details above 6 kHz. Check for excessive sharpness.'
    case 'start':return 'Move this section on the timeline. The audio and trims stay the same.'
    case 'fadeIn':return 'Raise the clip gradually from silence. Compare the attack with and without the blend.'
    case 'fadeOut':return 'Fade this clip down to silence. A matching fade on the next clip can smooth the overlap.'
    case 'master':return 'Set overall level before peak protection. Use matched listening levels to compare the tone.'
    case 'limit':return 'The soft clipper bends peaks above −3 dBFS toward a −1 dBFS sample ceiling.'
  }
}
function fineTune(i){
  const x=proposal.edits[i],k=x.key,t=proposal.mix.tracks[x.i]
  const [lo,hi,step]=k==='start'?[0,1200-span(t),.001]:bounds[k]||[0,t?span(t)-t[k==='fadeIn'?'fadeOut':'fadeIn']:1,.001]
  const unit=k==='pan'?' (−1 left to +1 right)':k==='space'||k==='compress'?' (%)':k==='start'||k.startsWith('fade')?' (s)':' (dB)'
  modal((x.i<0?'Master':t.name)+' · '+(k==='master'?'Gain':names[k]),'<p>'+explainChange(x)+'</p><p>Before · '+reviewValue(k,x.before)+' &nbsp; / &nbsp; Proposed · '+reviewValue(k,x.suggested)+'</p>'+
  (k==='limit'?'<p>Use the check box to turn this suggestion on or off.</p>':field('Preview value'+unit,'adjust',x.after,true,'autofocus min="'+lo+'" max="'+hi+'"')+
  '<div class="actions">'+btn('resetValue','rotate-ccw','Suggested','line','Reset value','data-index="'+i+'"')+btn('tuneValue','check','Preview change','primary','Preview change','data-index="'+i+'"')+'</div>'))
}
function setTune(i){
  const f=$('#f-adjust'),x=proposal.edits[i],v=Number(f.value)
  if(!f.value||!Number.isFinite(v)||v<Number(f.min)-1e-7||v>Number(f.max)+1e-7)throw Error('Enter a value between '+rnd(Number(f.min))+' and '+rnd(Number(f.max))+'.')
  x.after=clamp(rnd(v),Number(f.min),Number(f.max))
  revise(i,x.after!==x.before);dialog.close()
}
