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
  x.on=checked;t[x.key]=value;listenA=false;proposal.measurement=null;proposal.match=false;sync()
}
function dialFrac(k,v){const [lo,hi]=bounds[k];return (v-lo)/(hi-lo)}
function dial(k,v,locked){
  const [min,max,step]=bounds[k],pct=dialFrac(k,v)
  return '<label class="dial" title="'+helpText[k]+' · Drag up or down, double-click to reset"><span>'+names[k]+'</span><div class="knob" style="--turn:'+(pct*270-135)+'deg;--arc:'+pct*270+'deg"><i></i><input type="range" aria-label="'+names[k]+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+v+'" data-param="'+k+'" '+locked+'></div><output>'+pretty(k,v)+'</output></label>'
}
function meter(m,locked){
  return '<section class="master"><div class="row"><b>Master</b><div class="grow"></div><small id="pk">−∞ dB</small></div>'+
  ['left','right'].map(k=>'<div class="peakRow">'+k[0].toUpperCase()+'<div class="meter"><i id="meter-'+k+'"></i></div></div>').join('')+
  '<div class="row"><input type="range" min="-60" max="12" step=".1" data-param="master" aria-label="Master volume" value="'+m.master+'" '+locked+'><output>'+dbText(m.master)+'</output></div></section>'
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
  }else if(t&&inspector==='clip'){
    area='<div class="clipFields">'+field('Clip name','clip',t.name,false,locked)+[['start','Start (s)'],['in','Source in'],['out','Source out'],['fadeIn','Fade in (s)'],['fadeOut','Fade out (s)']].map(([k,l])=>field(l,k,rnd(t[k]),true,'min="0" '+locked)).join('')+btn('clipSave','check','Update','line','Apply clip settings',locked)+'</div>'
  }else if(t){
    area='<div class="masterTools">'+dial('master',m.master,locked)+'<div><label class="pair"><input id="limit" type="checkbox" '+(m.limit?'checked ':'')+locked+'>Peak guard</label><p>Soft clip · −1 dBFS ceiling</p></div><div>'+btn('analyze','activity','Measure mix','line')+btn('mastering','chart-spline','Mastering','line','Mastering',locked)+'<p id="analysis">Whole song · before encoding</p></div></div>'+meter(m,locked)
  }
  $('#inspect').innerHTML='<div class="tabs row">'+tab('mixer','Track controls')+tab('clip','Clip timing')+tab('master','Master')+
  '<div class="grow"></div>'+(t?'<span class="selectedName" style="color:'+trackColor(t)+'">'+icon('audio-lines',15)+esc(t.name)+'</span>':'')+btn('reset','rotate-ccw','','','Reset '+(inspector==='master'?'master':'track settings'),locked||(!t?'disabled':''))+'</div><div class="controls">'+area+'</div>'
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
  const disabled=(key,v)=>$$('button[data-act="'+key+'"]').forEach(el=>el.disabled=!!v)
  $('#project').innerHTML='<b>'+esc(project.name)+'</b>'+icon('chevron-down',15)
  document.title=project.name+' · Kickfox Studio'
  for(const [key,list,txt] of [['undo',historyBack,'Undo'],['redo',historyAhead,'Redo']]){
    const b=$('[data-act="'+key+'"]');b.disabled=frozen()||!list.length;b.title=txt+(list.length?' '+list.at(-1).title:'')
  }
  for(let key of ['split','delete','dup'])disabled(key,!channel()||frozen())
  for(let key of ['project','import','export','save'])disabled(key,!!proposal||(key!=='project'&&key!=='save'&&(listenA||key==='export'&&!mix.tracks.length)))
  $('[data-act="snap"]').setAttribute('aria-pressed',snap)
  $('#range').innerHTML=icon('repeat-2',16)+'<span>'+fmt(range[0],1)+' – '+fmt(range[1],1)+'</span>'
  $('#range').classList.toggle('loop',loop)
  disabled('zoomout',zoom<=1);disabled('zoomin',zoom>=128)
}
function drawFoot(){
  const ab=proposal?['Before','Preview']:[project.versions[reference]?.name||'Original','Working mix']
  $('#now').innerHTML='<div class="cover '+(project.demo?'fox':'')+'">'+(project.demo?'':icon('music-2',21))+'</div><div><b>'+esc(project.name)+'</b><small>'+esc(project.artist||'Local project')+'</small></div>'
  $('#counter').innerHTML='<b id="elapsed">'+fmt(engine.position)+'</b><small> / '+fmt(dur())+'</small>'
  $('[data-act="loop"]').setAttribute('aria-pressed',loop)
  $('#compare').innerHTML='<div class="seg compare">'+btn('a',null,'A','',ab[0],'aria-pressed="'+listenA+'" '+(!proposal&&!project.versions.length?'disabled':''))+btn('b',null,'B','',ab[1],'aria-pressed="'+!listenA+'"')+'</div><span>'+esc(ab[listenA?0:1])+'</span>'+btn('versions','history','','','Versions and exports',proposal?'disabled':'')+'<i class="divider"></i>'+btn('settings','headphones','','','Output and shortcuts')
}
let aiModel='',typedReply='',instructions=''
function reviewHTML(){
  const p=proposal,me=p.measurement,stats=m=>(m.lufs==null?'—':m.lufs.toFixed(1))
  const total=p.edits.filter(x=>x.on).length
  return '<div class="reviewHead"><div class="row"><h3>'+esc(p.title)+'</h3></div><p>'+esc(p.source||'AI engineer')+' · '+total+' of '+p.edits.length+' changes enabled</p><div class="seg switch">'+btn('a',null,'A  Before','','Before','aria-pressed="'+listenA+'"')+btn('b',null,'B  Preview','','Preview','aria-pressed="'+!listenA+'"')+ '</div><div class="scope">'+btn('reviewScope',loop?'play':'repeat-2',loop?'Play full song':(p.focus?'Loop the edit':'Loop selection'),'subtle')+'</div></div>'+
  '<div class="reviewList">'+(p.note?'<p class="purpose">'+esc(p.note)+'</p>':'')+p.edits.map((x,i)=>{
    const target=x.i===-1?'Master':mix.tracks[x.i].name
    const marker=i===0||p.edits[i-1].i!==x.i?'<div class="trackGroup" style="--tone:'+(x.i<0?'var(--fire)':trackColor(mix.tracks[x.i]))+'">'+icon(x.i<0?'headphones':'audio-lines',14)+esc(target)+'</div>':''
    return marker+'<div class="adjustRow"><label class="change"><input type="checkbox" data-edit="'+i+'" '+(x.on?'checked':'')+'><div><b>'+(x.key==='master'?'Gain':names[x.key])+'</b><small>'+pretty(x.key,x.before)+' → '+pretty(x.key,x.after)+'</small></div></label>'+btn('fineTune',x.key==='limit'?'info':'pencil','','','Review '+target+' '+names[x.key],'data-index="'+i+'"')+'</div>'
  }).join('')+'</div><div class="decision">'+(me?'<p>'+stats(me.a)+' → '+stats(me.b)+' LUFS · full mix</p><label class="pair"><input type="checkbox" id="match" '+(p.match?'checked':'')+(me.a.lufs==null||me.b.lufs==null?' disabled':'')+'>Match listening levels</label>':btn('measureAB','gauge',p.measuring?'Measuring…':'Compare loudness','subtle','Measure both versions',p.measuring?'disabled':''))+'<div class="row">'+btn('reject','','Discard','line')+btn('keep','check','Keep mix','primary','Keep enabled changes',total?'':'disabled')+'</div></div>'
}
function drawAside(){
  // A remote offer or dismissal can refresh only this panel.
  for(const b of $$('#productionActions button'))b.disabled=frozen()||!!incoming
  const a=$('#aside'),n=mix.tracks.length,unavailable=!n||listenA
  const close=btn('panel','panel-right-close','','','Hide mix assistant')
  let html='<div class="scene '+(proposal?'compact':'')+'">'+close+'<h2>'+icon('sparkles',21)+'Mix assistant</h2></div>'
  if(incoming&&!proposal){
    a.innerHTML=html+offerHTML()
    return
  }
  if(proposal){const scroll=a.querySelector('.reviewList')?.scrollTop||0;a.innerHTML=html+reviewHTML();a.querySelector('.reviewList').scrollTop=scroll;return}
  if(listenA){a.innerHTML=html+'<div class="asideMain"><h3>Reference A</h3><p>Listening to '+esc(project.versions[reference]?.name)+'. Your working mix is unchanged.</p>'+btn('b','audio-lines','Return to B','line')+'</div>';return}
  const ai=agentMode==='ai',local=token&&api.models.length,wait=!!agentAbort
  const overlap=mix.tracks.some(t=>mix.tracks.some(u=>u.start>t.start&&u.start<end(t)&&end(u)>end(t)))
  const action=(ico,text,q)=>btn('suggest',ico,text,'suggest',text,'data-q="'+esc(q)+'" '+(unavailable?'disabled':''))
  html+='<div class="asideMain"><div class="seg switch">'+btn('quick','audio-lines','Quick tools','','Quick tools','aria-pressed="'+!ai+'"')+btn('ai','sparkles','AI engineer','','AI engineer','aria-pressed="'+ai+'"')+'</div>'
  if(!ai){
    html+='<h3>'+(n?'Mix the session':'Add a recording')+'</h3><p>'+(n?'Balance levels, tone and dynamics '+(n===1?'on your recording':n===2?'across both tracks':'across all '+n+' tracks')+'. Review each change by ear.':'Start with a song, a few sections or individual instrument tracks.')+'</p>'+
    btn(n?'automix':'import',n?'wand-sparkles':'plus',n?'Preview full mix':'Import audio','primary full')+btn('mastering','chart-spline','Mastering','line full kfMastering','Mastering',unavailable?'disabled':'')+(project.passes?.length?btn('decisions','history','Review mix decisions','full'):'')+
    '<h4>Quick adjustments</h4><div class="suggestions">'+(overlap?action('blend','Smooth the join','Smooth the join'):'')+
    action('audio-lines','Make the bass heavier','Make the bass heavier')+action('waves','Soften the highs','Soften the high frequencies')+action('sliders-horizontal','Set master level','Master the mix')+'</div>'
    if(n&&overlap)html+=overlapHint()
  }else if(linkEnabled&&!wait){
    a.innerHTML=html+codexPanel(overlap);chatScroll()
    return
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
  canEdit();assistantError=''
  if(agentMode==='quick')return localPlan(request||'Mix the session')
  if(linkEnabled)return sendChat()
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
async function measureAB(){
  const p=proposal,snapshot=JSON.stringify(p.mix)
  p.measuring=true;drawAside()
  try{
    const a=KFMeter.loudness(await engine.render(copy(mix)))
    if(p!==proposal||JSON.stringify(p.mix)!==snapshot)return
    const b=KFMeter.loudness(await engine.render(copy(p.mix)))
    if(p===proposal&&JSON.stringify(p.mix)===snapshot)p.measurement={a,b}
  }finally{p.measuring=false;drawAside()}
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
  modal((x.i<0?'Master':t.name)+' · '+(k==='master'?'Gain':names[k]),'<p>'+explainChange(x)+'</p><p>Before · '+pretty(k,x.before)+' &nbsp; / &nbsp; Proposed · '+pretty(k,x.suggested)+'</p>'+
  (k==='limit'?'<p>Use the check box to turn this suggestion on or off.</p>':field('Preview value'+unit,'adjust',x.after,true,'autofocus min="'+lo+'" max="'+hi+'"')+
  '<div class="actions">'+btn('resetValue','rotate-ccw','Suggested','line','Reset value','data-index="'+i+'"')+btn('tuneValue','check','Preview change','primary','Preview change','data-index="'+i+'"')+'</div>'))
}
function setTune(i){
  const f=$('#f-adjust'),x=proposal.edits[i],v=Number(f.value)
  if(!f.value||!Number.isFinite(v)||v<Number(f.min)-1e-7||v>Number(f.max)+1e-7)throw Error('Enter a value between '+rnd(Number(f.min))+' and '+rnd(Number(f.max))+'.')
  x.after=clamp(rnd(v),Number(f.min),Number(f.max))
  revise(i,x.after!==x.before);dialog.close()
}
