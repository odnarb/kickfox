const names={start:'Start',gain:'Gain',master:'Master',low:'Low',mid:'Mid',high:'High',compress:'Compress',space:'Room',pan:'Pan',fadeIn:'Fade in',fadeOut:'Fade out',limit:'Peak guard',
  lowHz:'Low Hz',midHz:'Mid Hz',highHz:'High Hz',lowQ:'Low Q',midQ:'Mid Q',highQ:'High Q',
  threshold:'Threshold',ratio:'Ratio',attack:'Attack',release:'Release',ceiling:'Ceiling',limiterRelease:'Release'}
const bounds={gain:[-60,12,.1],master:[-60,12,.1],low:[-12,12,.1],mid:[-12,12,.1],high:[-12,12,.1],compress:[0,100,1],space:[0,100,1],pan:[-1,1,.01],
  lowHz:[30,500,1],midHz:[100,12000,1],highHz:[2000,20000,1],lowQ:[.3,4,.001],midQ:[.3,4,.001],highQ:[.3,4,.001],
  threshold:[-60,0,.1],ratio:[1,20,.1],attack:[.1,100,.1],release:[10,1000,1],ceiling:[-12,0,.1],limiterRelease:[10,1000,1]}
const helpText={low:'Low shelf',mid:'Mid bell',high:'High shelf',space:'Stereo room reverb',compress:'Compression blend',pan:'Left to right',gain:'Clip gain',master:'Output gain'}
function pretty(k,v){
  if(k.endsWith('Hz'))return rnd(v)+' Hz'
  if(k.endsWith('Q'))return String(rnd(v))
  if(k==='ratio')return rnd(v)+':1'
  if(['attack','release','limiterRelease'].includes(k))return rnd(v)+' ms'
  if(k==='ceiling')return rnd(v)+' dBTP'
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
  mix.tracks.forEach((t,i)=>['gain','pan','low','mid','high',...eqParams,'compress',...compParams,'space','fadeIn','fadeOut','start'].forEach(k=>push(i,k,t[k],next.tracks[i][k])))
  for(let k of ['master','limit',...limitParams])push(-1,k,mix[k],next[k])
  return rows
}
function revise(i,checked){
  const x=proposal.edits[i],t=x.i===-1?proposal.mix:proposal.mix.tracks[x.i]
  const value=checked?x.after:x.before
  if((x.key==='fadeIn'||x.key==='fadeOut')&&value+t[x.key==='fadeIn'?'fadeOut':'fadeIn']>span(t)+1e-6){drawAside();return tip('These fades would overlap. Shorten the other fade first.')}
  x.on=checked&&x.before!==x.after
  if(value===undefined)delete t[x.key]
  else t[x.key]=value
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
// Plot the two audible envelopes over the actual overlap, including partial fades.
function transitionInspector({a,b,len},m){
  const tracks=[a,b].map(track=>m.tracks.find(item=>item.id===track.id))
  const curves=tracks.map(t=>{
    const points=[b.start,t.start+t.fadeIn,end(t)-t.fadeOut,end(a)]
      .filter(s=>s>=b.start&&s<=end(a)).sort((x,y)=>x-y).map(s=>{
        const level=Math.min(1,t.fadeIn?(s-t.start)/t.fadeIn:1,t.fadeOut?(end(t)-s)/t.fadeOut:1)
        return rnd(100*(s-b.start)/len)+','+rnd(3+38*(1-level))
      })
    return '<polyline fill="none" stroke="'+trackColor(t)+'" stroke-width="2" vector-effect="non-scaling-stroke" points="'+points.join(' ')+'"/>'
  })
  const fields=tracks.map((t,i)=>{
    const key=i?'fadeIn':'fadeOut',idx=proposal.edits.findIndex(e=>e.key===key&&mix.tracks[e.i]?.id===t.id)
    return '<div style="--tone:'+trackColor(t)+'"><span>'+esc(t.name)+(i?' in':' out')+'</span>'+
      '<button class="line" data-act="fineTune" data-index="'+idx+'" '+(listenA?'disabled':'')+'>'+reviewValue(key,t[key])+icon('chevron-down',13)+'</button></div>'
  })
  return '<div class="transition"><div><span>Overlap</span><b>'+rnd(b.start)+'–'+rnd(end(a))+' s</b></div>'+
    '<svg viewBox="0 0 100 44" preserveAspectRatio="none" role="img" aria-label="Fade levels over the overlap">'+
    '<path d="M50 0V44M0 22H100" stroke="#48525f" vector-effect="non-scaling-stroke" stroke-dasharray="2 4"/>'+curves.join('')+'</svg>'+fields.join('')+'</div>'
}
function drawInspector(){
  const m=audible(),t=m.tracks.find(o=>o.id===selection)||m.tracks[0],locked=frozen()?'disabled':''
  const pair=transitionPair()
  if(!pair&&inspector==='transition')inspector='clip'
  const previous=$('.clipFields')
  const keepFields=t&&!locked&&previous?.dataset.rev===mixRevision&&previous.dataset.id===t.id?
    Array.from(previous.querySelectorAll('input'),i=>[i.id,i.value]):[]
  const tab=(key,text)=>btn('tab',pair?(key==='transition'?'blend':'clock-3'):null,text,key===inspector?'chosen':'',text,'data-tab="'+key+'" aria-pressed="'+(key===inspector)+'"')
  let area=''
  if(pair&&inspector==='transition'){
    area=transitionInspector(pair,m)
  }else if(t&&inspector==='mixer'){
    area='<div class="dials" style="--tone:'+trackColor(t)+'">'+['gain','pan','low','mid','high','compress','space'].map(k=>dial(k,t[k],locked)).join('')+'</div>'+meter(m,locked)
  }else if(t&&inspector==='clip'&&locked){
    area='<dl class="clipReadings">'+[['start','Start'],['in','Source in'],['out','Source out'],['fadeIn','Fade in'],['fadeOut','Fade out']].map(([k,l])=>{
      const changed=proposal&&!listenA&&mix.tracks.find(v=>v.id===t.id)?.[k]!==t[k]
      return '<div class="'+k+'"><dt>'+l+'</dt><dd'+(changed?' class="changed"':'')+'>'+t[k].toFixed(Number.isInteger(t[k]*100)?2:3)+' s</dd></div>'
    }).join('')+'</dl>'
  }else if(t&&inspector==='clip'){
    area='<div class="clipFields">'+field('Clip name','clip',t.name,false,locked)+[['start','Start (s)'],['in','Source in'],['out','Source out'],['fadeIn','Fade in (s)'],['fadeOut','Fade out (s)']].map(([k,l])=>field(l,k,rnd(t[k]),true,'min="0" '+locked)).join('')+btn('clipSave','check','Update','line','Apply clip settings',locked)+'</div>'
  }else if(t){
    area='<div class="masterTools">'+dial('master',m.master,locked)+'<div><label class="pair"><input id="limit" type="checkbox" '+(m.limit?'checked ':'')+locked+'>Peak guard</label>'+
      btn('limiter','sliders-horizontal',guardLabel(m),'guardSettings','Master limiter settings')+'</div><div>'+btn('analyze','activity','Measure mix','line')+btn('mastering','chart-spline','Mastering','line','Mastering',locked)+'<p id="analysis">Whole song · before encoding</p></div></div>'+meter(m,locked)
  }
  $('#inspect').innerHTML='<div class="tabs row">'+(pair?tab('transition','Transition')+tab('clip','Clip timing'):
    tab('mixer','Track controls')+tab('clip','Clip timing')+tab('master','Master'))+
    '<div class="grow"></div>'+(t?'<span class="selectedName" style="color:'+trackColor(t)+'">'+icon('audio-lines',15)+esc(t.name)+'</span>':'')+
    (proposal?'<small class="monitorSide">'+icon('headphones',14)+(listenA?'A · Current':'B · Preview')+'</small>':btn('reset','rotate-ccw','','','Reset '+(inspector==='master'?'master':'track settings'),locked||(!t?'disabled':'')))+'</div><div class="controls">'+area+'</div>'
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
  const item=key==='master'||limitParams.includes(key)?liveEdit:liveEdit.tracks.find(t=>t.id===targetID)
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
    reflectControl(key,val)
    if(['low','mid','high',...eqParams].includes(key))drawCurve(item)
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
$('#desk').addEventListener('dblclick',e=>{const k=e.target.dataset.param;if(k)changeControl(e.target,fxDefaults[k]??0,true)})
$('#desk').addEventListener('input',e=>{if(e.target.dataset.param)changeControl(e.target,+e.target.value)})
$('#desk').addEventListener('change',e=>{
  if(e.target.dataset.param)changeControl(e.target,+e.target.value,true)
  if(e.target.id==='limit'){edit('peak guard',n=>n.limit=e.target.checked);$('#limit')?.focus({preventScroll:true})}
})
function drawTop(){
  updateWorkspace();updateLink()
  const app=$('#app'),context=$('#editContext'),pair=workspace==='arrange'&&overlapPair()
  app.classList.toggle('auditioning',!!proposal)
  const join=$('.joinFocus')
  join.hidden=!pair||!proposal
  join.innerHTML=icon('scan',15)+(zoom>1?'Full song':'Focus join')
  const toggle=$('.inspectToggle')
  toggle.innerHTML='<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2" width="14" height="14" rx="2"/><path d="M2 10H16"/></svg>'
  toggle.hidden=workspace==='mix'
  toggle.setAttribute('aria-pressed',!$('#desk').classList.contains('compactDesk'))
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
  const onMatch=document.activeElement.id==='match'
  const ab=proposal?['Current','Preview']:[project.versions[reference]?.name||'Original','Working mix']
  const count=$('#reviewCount')
  count.hidden=!proposal||!$('#app').classList.contains('hiddenPanel')
  count.textContent=proposal?reviewCount()+'/'+proposal.edits.length:''
  const matched=matchingActive(),trim=audible().monitor||0
  $('#masterGain').textContent=dbText(audible().master)
  const monitor=proposal?(listenA?'A · ':'B · ')+ab[listenA?0:1]+(matched?' · Matched':' · Unmatched'):ab[listenA?0:1]
  $('#counter').innerHTML='<b id="elapsed">'+fmt(engine.position)+'</b><small> / '+fmt(dur(),0)+'</small>'
  $('[data-act="loop"]').setAttribute('aria-pressed',loop)
  const source=(key,index)=>btn(key,null,key.toUpperCase()+(proposal?'  '+ab[index]:''),'',ab[index],
    'aria-pressed="'+(index===Number(!listenA))+'" '+(index===0&&!proposal&&!project.versions.length||index===1&&proposal&&!reviewCount()?'disabled':''))
  const match=proposal?'<label class="matchListen"><input id="match" type="checkbox" aria-label="Match loudness" '+
    (proposal.match?'checked ':'')+(!matchAvailable()||!reviewCount()?'disabled':'')+'>'+icon('headphones',16)+
    '<span title="'+esc(monitor)+'">'+(matched?'Matched':proposal.measuring?'Measuring…':proposal.match?'Unmatched':'Match loudness')+
    '<small>'+(trim?dbText(trim)+' · ':'')+'Monitor only</small></span></label>':'<span title="'+esc(monitor)+'">'+esc(monitor)+'</span>'
  $('#compare').innerHTML='<div class="seg compare">'+source('a',0)+source('b',1)+'</div>'+match+
    btn('versions','history','','','Versions and exports',proposal?'disabled':'')+btn('settings','headphones','','','Output and shortcuts')
  if(active)$('#compare [data-act="'+active+'"]')?.focus({preventScroll:true})
  if(onMatch)$('#match')?.focus({preventScroll:true})
}
let aiModel='',typedReply='',instructions=''
function reviewContext(p){
  const out=p.edits.find(e=>e.key==='fadeOut')
  const into=p.edits.find(e=>e.key==='fadeIn')
  if(out&&into&&out.i!==into.i){
    const left=mix.tracks[out.i],right=mix.tracks[into.i]
    const start=right.start,stop=end(left)
    if(left.start<start&&start<stop&&stop<end(right)){
      const full=!left.fadeOut&&!right.fadeIn&&left.start+left.fadeIn<=start&&end(right)-right.fadeOut>=stop
      const cut=p.edits.some(x=>x.key==='master'&&x.after<x.before)
      const join=!p.edits.some(x=>x.key==='start')&&stop-start<=60&&stop-start>=.001?[start,stop]:null
      const summary=full&&cut?
        'Both takes play at full level from '+rnd(start)+' to '+rnd(stop)+' s. Try the two fades before cutting master gain.':
        'Listen to the handoff from '+rnd(start)+' to '+rnd(stop)+' s as one take fades out and the next fades in.'
      return {title:'Smooth the join',join,summary}
    }
  }
  return {title:p.requestId?'Mix proposal':p.title,summary:'Listen to the preview and choose which edits to keep.'}
}
function reviewValue(k,v){
  if(v===undefined)return k==='ceiling'?'Legacy':'Default'
  if(k==='pan')return v?rnd(Math.abs(v)*100)+'% '+(v>0?'R':'L'):'Center'
  if(k==='start'||k.startsWith('fade'))return v.toFixed(Number.isInteger(v*100)?2:3)+' s'
  if(['limit','compress','space'].includes(k)||Object.hasOwn(fxDefaults,k))return pretty(k,v)
  return (v>0?'+':'')+(Number.isInteger(v*10)?v.toFixed(1):rnd(v))+' dB'
}
function reviewEdit(x,i,pending,preview){
  const track=x.i<0?null:mix.tracks[x.i]
  const target=track?track.name:'Master',kind=x.key==='master'?'Gain':names[x.key]
  const title=target+' · '+kind
  const before=reviewValue(x.key,x.before),after=reviewValue(x.key,x.after)
  const reason=!x.on?'Excluded · stays at '+before:({
    fadeIn:'Bring in the next take',fadeOut:'Ease out the first take',
    master:x.after<x.before?'Lower the entire song':'Raise the entire song'
  }[x.key]||explainChange(x,preview))
  const info='<div class="editInfo" style="--tone:'+(track?trackColor(track):'#dae2ed')+'">'+
    '<div class="editName" title="'+esc(title)+'"><b>'+esc(target)+'</b> · '+esc(kind)+'</div>'+
    '<small>'+before.replace(/ (s|dB)$/,'')+icon('arrow-right',13)+'<strong>'+after+'</strong></small>'+
    '<span id="editReason'+i+'">'+esc(reason)+'</span></div>'
  if(pending)return '<div class="offered">'+icon('arrow-right',16)+info+'</div>'
  return '<div class="adjustRow'+(x.on?'':' skipped')+'"><label class="change"><input type="checkbox" data-edit="'+i+'" '+(x.on?'checked':'')+
    ' aria-describedby="editReason'+i+'" aria-label="'+esc(title+' '+before+' to '+after)+'">'+info+'</label>'+
    btn('fineTune',x.key==='limit'?'info':'pencil','','','Review '+title,'data-index="'+i+'"')+'</div>'
}
function readingHTML(p){
  const region=p.joinReading
  const a=region?region.a:p.measurement?.a||p.original,b=region?region.b:p.measurement?.b
  const level=n=>Number.isFinite(n)?n.toFixed(2).replace('-','−'):'—'
  const row=(name,unit,key)=>'<span>'+name+' <small>'+unit+'</small></span><b>'+level(a?.[key])+'</b><b>'+level(b?.[key])+'</b>'
  const message=p.measureFailed?'Measurement failed · Unmatched':p.measuring?'Updating · Unmatched':
    !reviewCount(p)?'No changes selected':region?.failed?'Join measurement failed':region?.pending?'Measuring join…':
    region?'Master output during the overlap. Monitor trim excluded.':!matchAvailable(p)?'Loudness unavailable · Unmatched':'¹ 4× estimate. Monitor trim excluded.'
  return '<div class="chatCompare"><span>Before encoding</span><span>Current</span><span>Preview</span>'+
    (region?row('RMS','dBFS','rms'):row('Loudness','LUFS','lufs')+row('True peak¹','dBTP','truePeak')+row('Sample peak','dBFS','peak'))+
    '</div><small class="readState" role="status">'+message+'</small>'
}
function reviewHTML(p=proposal){
  const pending=p===incoming,total=reviewCount(p)
  const origin=pending?(p.chatId?'Codex · Studio chat':'Codex · MCP'):p.source||'AI engineer'
  const context=reviewContext(p)
  const summary=pending?'Audition to select individual edits.':p.note||context.summary
  const buttons=pending?
    btn('dismissOffer','','Dismiss','line')+btn('auditionOffer','play','Audition changes','primary'):
    btn('reject','','Discard','line')+btn('keep','check','Keep '+total+' change'+(total===1?'':'s'),'primary','',total?'':'disabled')
  const question=linkEnabled?'<button class="askReview" data-act="askReview">'+icon('message-square-text',16)+
    (pending?'Ask about these edits':'Ask about this preview')+icon('arrow-right',15)+'</button>':''
  const scope=p.joinReading?context.join.map(rnd).join('–')+' s':rnd(dur(mix))+' s'
  const duration=context.join&&!pending?
    '<button data-act="meterScope" class="mini line" aria-pressed="'+!!p.joinReading+'" title="Switch between full song and join readings">'+icon('clock-3',14)+scope+icon('chevron-down',13)+'</button>':
    '<small>'+scope+'</small>'
  const side=pending?'Proposal · '+origin:listenA?'A · Current':'B · Preview'
  return '<section class="reviewPane'+(pending?' pending':'')+'">'+
    '<div class="reviewList"><div class="reviewHead"><div class="row"><b title="'+esc(origin)+'">'+icon('audio-lines',17)+esc(side)+'</b>'+
    '<span>'+total+' of '+p.edits.length+' selected</span></div><h3>'+esc(context.title)+'</h3></div>'+
    '<p class="purpose">'+esc(summary)+'</p>'+p.edits.map((x,i)=>reviewEdit(x,i,pending,p.mix)).join('')+
    question+(pending?chatComparison(p):'')+'</div>'+
    '<div class="reviewMeter"><div class="row"><b>'+(p.joinReading?'Join only':'Full song')+'</b>'+
    (pending?'':btn('reviewScope',loop?'play':'repeat-2','','mini',loop?'Play full song':p.focus?'Loop edit':'Loop selection'))+
    btn('measureAB','refresh-cw',p.measureFailed||p.joinReading?.failed?'Retry':'','mini','Measure full song',total?'':'disabled')+duration+'</div>'+
    '<div class="readings">'+readingHTML(p)+'</div></div>'+
    '<div class="decision"><div class="unchanged">'+icon('shield-check',15)+'Working mix unchanged</div><div class="row">'+buttons+'</div></div></section>'
}
function dockHeader(page){
  const tab=(name,glyph,text)=>btn(['quick','ai'].includes(name)?name:'dockTab',glyph,text,'',text,'data-page="'+name+'" aria-pressed="'+(name===page)+'"')
  let tabs=proposal||incoming?tab('review','git-compare-arrows','Review'):tab('quick','blocks','Tools')
  if(linkEnabled)tabs+=tab('chat','message-square-text','Chat')
  else if(!proposal&&!incoming)tabs+=tab('ai','sparkles','AI engineer')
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
    refreshComposer();restoreReader()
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
// A local region is separate from the whole-song measurements. Changing
// the displayed scope must never alter playback, monitoring or approval.
function toggleMeterScope(){
  if(!proposal||!reviewContext(proposal).join)return
  if(proposal.joinReading)proposal.joinReading=null
  else measureJoin(proposal)
  drawAside()
  $('[data-act=meterScope]')?.focus({preventScroll:true})
}
async function measureJoin(p){
  const bounds=reviewContext(p).join
  if(!bounds){p.joinReading=null;return}
  const reading=p.joinReading={pending:true}
  if(!reviewCount(p)||p.measuring||p.measureFailed)return
  const firstFrame=Math.round(bounds[0]*48000),frameCount=Math.round(bounds[1]*48000)-firstFrame
  const generation=p.generation,signature=reviewSignature(p)
  const current=()=>proposal===p&&p.joinReading===reading&&generation===p.generation&&p.revision===mixRevision&&
    signature===reviewSignature(p)&&(!p.requestId||linkEnabled&&p.grant===chatGrant&&Date.now()<linkExpiry)
  try{
    for(const [key,m] of [['a',mix],['b',p.mix]]){
      const audio=await engine.render(copy(m),{firstFrame,frameCount})
      if(!current())return
      reading[key]=KFMeter.loudness(audio)
    }
  }catch{
    if(current())reading.failed=true
  }finally{
    if(current()){reading.pending=false;updateMeter(p)}
  }
}
function updateMeter(p){
  const box=$('.reviewMeter .readings')
  if(!box)return
  box.innerHTML=readingHTML(p)
  const button=$('.reviewMeter [data-act=measureAB]')
  button.textContent=p.measureFailed||p.joinReading?.failed?'Retry':''
  button.insertAdjacentHTML('afterbegin',icon('refresh-cw'))
  button.disabled=!reviewCount(p)
}
function updateReadings(p){
  // Leave the active list, composer, open evidence and keyboard focus alone.
  if(p.joinReading)measureJoin(p)
  updateMeter(p)
  if(p===proposal){
    engine.update(audible(),live())
    drawFoot()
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
function explainChange(x,preview=proposal.mix){
  const fall=x.after<x.before
  if(compParams.includes(x.key)&&!usesCompressor(mix.tracks[x.i]))
    return 'Switches legacy compression to a stereo linked compressor. Compress controls the blend.'
  if(x.key.endsWith('Hz'))return 'Move the EQ band frequency. Its gain controls how much the sound changes.'
  if(x.key.endsWith('Q'))return x.key==='midQ'?'Higher Q focuses the change on a narrower band.':'Adjust the shape of the shelf around its transition frequency.'
  switch(x.key){
    case 'gain':return fall?'Bring this section down relative to the other tracks.':'Bring this section forward relative to the other tracks.'
    case 'pan':return 'Move this track in the stereo image. Center keeps both sides balanced.'
    case 'compress':return 'Reduce the difference between quiet and louder notes. Listen for any lost punch.'
    case 'space':return 'Send some signal to a short stereo room. A higher send makes the part feel more distant.'
    case 'low':case 'mid':case 'high':{
      const hz=x.key+'Hz'
      return (fall?'Cut':'Boost')+' energy '+({low:'below',mid:'around',high:'above'}[x.key])+' '+pretty(hz,preview.tracks[x.i][hz]??fxDefaults[hz])+'.'
    }
    case 'threshold':return 'Set the level above which compression starts.'
    case 'ratio':return 'A higher ratio reduces loud peaks more strongly.'
    case 'attack':return 'A slower attack lets more of each transient through.'
    case 'release':return 'Set how quickly compression eases after a loud note.'
    case 'start':return 'Move this section on the timeline. The audio and trims stay the same.'
    case 'fadeIn':return 'Raise the clip gradually from silence. Compare the attack with and without the blend.'
    case 'fadeOut':return 'Fade this clip down to silence. A matching fade on the next clip can smooth the overlap.'
    case 'master':return 'Set overall level before peak protection. Use matched listening levels to compare the tone.'
    case 'limit':return preview.ceiling===undefined?'Use the legacy soft clipper for peak protection.':'Enable or bypass true peak limiting.'
    case 'ceiling':return (x.before===undefined?'Switches legacy clipping to true peak limiting.':'Sets the true peak ceiling.')+(preview.limit?'':' Peak guard is off.')
    case 'limiterRelease':return preview.ceiling===undefined?'Inactive until a true peak ceiling is set.':'Set how quickly the limiter recovers after a peak.'
  }
}
function fineTune(i){
  const x=proposal.edits[i],k=x.key,t=proposal.mix.tracks[x.i]
  const [lo,hi,step]=k==='start'?[0,1200-span(t),.001]:bounds[k]||[0,t?span(t)-t[k==='fadeIn'?'fadeOut':'fadeIn']:1,.001]
  const unit=k.endsWith('Hz')?' (Hz)':k.endsWith('Q')?'':k==='ratio'?' (x:1)':k==='ceiling'?' (dBTP)':
    ['attack','release','limiterRelease'].includes(k)?' (ms)':k==='pan'?' (−1 left to +1 right)':k==='space'||k==='compress'?' (%)':k==='start'||k.startsWith('fade')?' (s)':' (dB)'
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
