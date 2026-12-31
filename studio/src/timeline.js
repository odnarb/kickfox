// Timeline coordinates are always seconds. A waveform is sampled from decoded audio.
let lastPlaying=null,heldPeak=0,lastTick=0
const trackColor=t=>palette[t.color%palette.length]
function channelIcon(t){
  const label=t.name||''
  if(/\b(drums?|percussion|kick|snare)\b/i.test(label))return 'drum'
  if(/\b(guitar|bass)\b/i.test(label))return 'guitar'
  if(/\b(keys|keyboard|piano|organ)\b/i.test(label))return 'piano'
  return 'audio-lines'
}
function geometry(){
  const d=dur()||1,visible=d/zoom
  return {d,visible,pct:s=>(s-viewStart)/visible*100}
}
// Frame the whole join with four seconds of context either side. Never seek,
// change the loop or start playback just because the user reframed a view.
function focusJoin(pair=overlapPair()){
  const d=dur()
  if(!pair||!d)return false
  const visible=Math.min(d,Math.max(pair.len+8,d/128))
  zoom=d/visible
  viewStart=clamp(pair.b.start-(visible-pair.len)/2,0,d-visible)
  viewport().holdView=engine.playing
  return true
}
function waveform(el,t,leftSec,rightSec){
  const buf=engine.buffers.get(t.media)
  if(!buf||rightSec<=leftSec)return
  const ratio=Math.min(devicePixelRatio||1,2),w=el.width=Math.ceil(el.clientWidth*ratio),h=el.height=Math.ceil(el.clientHeight*ratio)
  if(!w||!h)return
  const ctx=el.getContext('2d'),count=buf.numberOfChannels>1?2:1,bar=h/count,rate=buf.sampleRate
  const start=t.in+leftSec-t.start,perPixel=(rightSec-leftSec)/w
  ctx.fillStyle=trackColor(t)
  // Draw actual per-channel peaks and RMS under the same linear fade envelope
  // as the engine. The join remains legible even with both fades selected.
  for(let ch=0;ch<count;ch++){
    const samples=buf.getChannelData(ch),mid=bar*(ch+.5)
    ctx.globalAlpha=.26;ctx.fillRect(0,mid,w,1)
    for(let x=0;x<w;x++){
      const a=Math.max(0,Math.floor((start+x*perPixel)*rate)),b=Math.min(samples.length,Math.max(a+1,Math.round((start+(x+1)*perPixel)*rate)))
      // Bound redraw cost on long songs. Metering uses the full audio path.
      const stride=Math.max(1,Math.ceil((b-a)/256))
      let peak=0,sum=0
      for(let j=a;j<b;j+=stride){const v=samples[j];peak=Math.max(peak,Math.abs(v));sum+=v*v}
      const secs=leftSec+(x+.5)*perPixel
      const gain=Math.min(1,t.fadeIn?(secs-t.start)/t.fadeIn:1,t.fadeOut?(end(t)-secs)/t.fadeOut:1)
      const outer=Math.min(1,peak*1.65)*bar*.48*gain
      const inner=Math.min(outer,Math.sqrt(sum/Math.max(1,Math.ceil((b-a)/stride)))*bar*1.24*gain)
      ctx.globalAlpha=.65;ctx.fillRect(x,mid-outer,1,2*outer)
      ctx.globalAlpha=.96;ctx.fillRect(x,mid-inner,1,2*inner)
    }
  }
  const pos=s=>(s-leftSec)*w/(rightSec-leftSec)
  ctx.globalAlpha=1
  ;[[t.start,t.fadeIn],[end(t),-t.fadeOut]].forEach(([s,amt])=>{
    if(!amt||Math.max(s,s+amt)<leftSec||Math.min(s,s+amt)>rightSec)return
    ctx.beginPath();ctx.moveTo(pos(s),h);ctx.lineTo(pos(s),0);ctx.lineTo(pos(s+amt),0);ctx.closePath()
    ctx.fillStyle='rgba(15,18,21,.47)';ctx.fill()
    ctx.beginPath();ctx.moveTo(pos(s),h);ctx.lineTo(pos(s+amt),0);ctx.strokeStyle='#fff1da';ctx.lineWidth=1.7*ratio;ctx.stroke()
  })
}
function drawTime(){
  if(workspace!=='arrange')return
  const board=$('#timeline'),scroll=$('.lanes')?.scrollTop??viewport().timeline
  const m=audible(),{visible,pct}=geometry(),w=$('#songRail .overview').clientWidth
  const step=[.05,.1,.2,.5,1,2,5,10,15,20,30,60,120,300,600,1800,3600].find(s=>s/visible*w>=(s<1?68:46))||3600
  const overlaps=[]
  for(const a of m.tracks)for(const b of m.tracks){
    if(a.start<b.start&&end(a)>b.start&&end(a)<end(b)&&b.start<viewStart+visible&&end(a)>viewStart)overlaps.push([b.start,end(a)])
  }
  const seams=new Set(overlaps.flat().map(rnd))
  let ticks='',lines=''
  for(let j=Math.ceil((viewStart-.000001)/step);j*step<=viewStart+visible+.00001;j++){
    const x=pct(j*step)
    if((100-x)*w/100>=(step<1?63:42))ticks+='<span class="'+(seams.has(rnd(j*step))?'joinTick':'')+'" style="left:'+x+'%">'+fmt(j*step,step<1?2:0)+'</span>'
    lines+='<i style="left:'+x+'%"></i>'
  }
  for(let j=Math.floor(viewStart/step)*4;j*step/4<viewStart+visible;j++){
    if(j%4)lines+='<i class="minor" style="left:'+pct(j*step/4)+'%"></i>'
  }
  const solo=m.tracks.some(t=>t.solo),locked=frozen()?'disabled':''
  const blob=m.tracks.map((t,i)=>{
    const from=Math.max(t.start,viewStart),to=Math.min(end(t),viewStart+visible)
    const l=pct(from),r=pct(to),silenced=t.mute||solo&&!t.solo,selected=selection===t.id?' selected':''
    const tr=' data-track="'+esc(t.id)+'"'
    function fade(key,s){
      if(s<from||s>to)return ''
      const ix=proposal&&!listenA?proposal.edits.findIndex(x=>x.i===i&&x.key===key&&x.on):-1
      if(locked&&ix<0)return t[key]?'<i class="fadePin" style="left:'+(s-from)*100/(to-from)+'%"></i>':''
      return '<i class="handle fade '+key+'" data-handle="'+key+'" '+(ix<0?'':'data-tune="'+ix+'" ')+
        'style="left:clamp(12px,'+(s-from)*100/(to-from)+'%,calc(100% - 12px))" title="Drag '+names[key].toLowerCase()+(ix<0?'':' in preview')+'"></i>'
    }
    const changedIn=proposal&&!listenA&&t.fadeIn!==mix.tracks[i]?.fadeIn&&from===t.start
    const cap=changedIn?'In '+t.fadeIn.toFixed(2):t.fadeOut&&to===end(t)?'Out '+t.fadeOut.toFixed(2):t.fadeIn&&from===t.start?'In '+t.fadeIn.toFixed(2):span(t).toFixed(2)
    const state=silenced?t.mute?'Muted':'Solo off':dbText(t.gain)
    return '<div class="lane'+selected+(silenced?' silent':'')+'" style="--tone:'+trackColor(t)+'"'+tr+'>'+
    '<div class="laneTitle"><div class="row"><span class="num">'+z(i+1)+'</span><button class="name" title="'+esc(t.name)+'" data-act="select" '+locked+'>'+esc(t.name)+'</button></div>'+
    '<div class="row switches">'+btn('mute','','M','',t.mute?'Unmute '+t.name:'Mute '+t.name,'aria-pressed="'+t.mute+'" '+locked)+btn('solo','','S','',t.solo?'Unsolo '+t.name:'Solo '+t.name,'aria-pressed="'+t.solo+'" '+locked)+
    '<small title="'+state+'">'+(silenced?state:state.replace(' dB','<span> dB</span>'))+'</small></div>'+
    '<div class="trackTime">'+fmt(t.start,0)+' – '+fmt(end(t),0)+'</div><div class="trackmeter"><i></i></div></div>'+
    '<div class="bed">'+lines+(to>from?'<div class="clip'+selected+'"'+tr+' style="left:'+l+'%;width:'+(r-l)+'%" title="'+esc(t.name)+' · '+fmt(t.start)+' – '+fmt(end(t))+'" role="button" tabindex="0" aria-label="'+esc(t.name)+' from '+fmt(t.start)+' to '+fmt(end(t))+'">'+
    '<div class="clipCap">'+icon(channelIcon(t),14)+'<b>'+esc(t.name)+'</b><small>'+cap+' s</small></div><canvas data-index="'+i+'" data-from="'+from+'" data-to="'+to+'"></canvas>'+
    (!locked&&from===t.start?'<i class="handle trim left" data-handle="trimL" title="Trim start"></i>':'')+
    (!locked&&to===end(t)?'<i class="handle trim right" data-handle="trimR" title="Trim end"></i>':'')+
    fade('fadeIn',t.start+t.fadeIn)+fade('fadeOut',end(t)-t.fadeOut)+'</div>':'')+'</div></div>'
  }).join('')
  board.classList.toggle('many',m.tracks.length>2)
  board.innerHTML='<div class="rulerrow"><div class="row tracksize"><b>'+m.tracks.length+(m.tracks.length===1?' track':' tracks')+'</b>'+(locked?'<small>Stereo</small>':btn('addTrack','plus','','','Add a track'))+'</div>'+
    '<div class="ruler" title="Click to seek or drag to loop"><div class="ticks">'+ticks+'</div></div></div>'+
    '<div class="lanes" style="--count:'+Math.max(1,Math.min(4,m.tracks.length))+'">'+(blob||'<div class="blank">'+icon('audio-lines',36)+'<h2>Start with your audio</h2><p>Drop a recording or a set of stems here.</p>'+btn('import','plus','Import audio','line')+'</div>')+'</div>'+
    '<div class="overlay"><div id="loopShade" class="'+(loop?'enabled':'')+'"></div>'+
    overlaps.slice(0,12).map(([a,b])=>'<div class="seam" style="left:'+pct(a)+'%;width:'+(b-a)*100/visible+'%"></div>').join('')+'<div id="playhead"></div></div>'
  const lanes=$('.lanes')
  lanes.scrollTop=scroll
  board.style.setProperty('--gutter',(lanes.offsetWidth-lanes.clientWidth)+'px')
  $$('.clip canvas').forEach(el=>waveform(el,m.tracks[+el.dataset.index],+el.dataset.from,+el.dataset.to))
  drawLoop(range)
  updateOverviewFrame()
}
function drawLoop([a,b]){
  const {pct}=geometry(),start=clamp(pct(a),0,100),width=clamp(pct(b),0,100)-start
  const el=$('#loopShade')
  el.style.left=start+'%';el.style.width=width+'%'
  el.hidden=width<=0
  el.innerHTML=icon('repeat-2',13)+'<span>'+rnd(a)+'–'+rnd(b)+' s</span>'
}

// While zoomed, the full-song rail moves the viewport without making a seek
// or altering the active loop. At fit it remains the normal position slider.
const rail=$('#songRail'),scrub=$('#scrub')
let panOverview=null
rail.insertAdjacentHTML('afterbegin','<div class="overviewLabel">Overview <span></span></div>')
$('#sweep').insertAdjacentHTML('afterend','<div id="viewFrame"></div>')
function updateOverviewFrame(){
  const {d,visible}=geometry(),frame=$('#viewFrame'),panning=zoom>1
  rail.style.setProperty('--gutter',$('#timeline').style.getPropertyValue('--gutter'))
  frame.style.left=viewStart/d*100+'%';frame.style.width=100/zoom+'%'
  frame.hidden=!panning
  scrub.max=panning?d-visible:d
  scrub.disabled=!dur()
  scrub.value=panning?viewStart:engine.position
  scrub.setAttribute('aria-label',panning?'Timeline view start in seconds':'Song position in seconds')
  scrub.title=panning?'Drag to reframe the timeline · Ctrl-click to seek':'Seek through the whole song'
}
function drawOverview(){
  const c=$('#sweep')
  if(!c.clientWidth)return
  const d=dur(),m=audible(),ratio=Math.min(2,devicePixelRatio||1)
  const w=c.width=Math.ceil(c.clientWidth*ratio),h=c.height=Math.ceil(c.clientHeight*ratio)
  $('.overviewLabel span').textContent=rnd(d)+' s'
  if(!d)return
  const ctx=c.getContext('2d'),solo=m.tracks.some(t=>t.solo)
  for(const t of m.tracks){
    const buf=engine.buffers.get(t.media)
    if(!buf)continue
    const channels=Array.from({length:buf.numberOfChannels},(_,i)=>buf.getChannelData(i))
    const l=Math.floor(t.start/d*w),r=Math.ceil(end(t)/d*w)
    ctx.fillStyle=trackColor(t);ctx.globalAlpha=(t.mute||solo&&!t.solo) ? .2 : .94
    // Bound overview sampling independently of project duration. These are
    // waveform thumbnails, never used for levels, analysis or export.
    for(let i=l;i<r;i++){
      const a=Math.floor((t.in+(i-l)/(r-l)*span(t))*buf.sampleRate)
      const b=Math.ceil((t.in+(i+1-l)/(r-l)*span(t))*buf.sampleRate)
      const stride=Math.max(1,Math.ceil((b-a)/80))
      let v=0
      for(const channel of channels)for(let j=a;j<b;j+=stride)v=Math.max(v,Math.abs(channel[j]||0))
      const height=Math.max(1,Math.min(h,h*v*1.6))
      ctx.fillRect(i,(h-height)/2,1,height)
    }
  }
}
function panTo(start){
  const {d,visible}=geometry()
  viewStart=clamp(start,0,d-visible)
  viewport().holdView=engine.playing
  scheduleDraw()
}
scrub.oninput=()=>zoom>1?panTo(+scrub.value):seek(+scrub.value)
scrub.onkeydown=e=>{
  if(zoom<=1)return
  if(e.key==='Enter'){e.preventDefault();panTo(engine.position-geometry().visible/2)}
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();panTo(viewStart+(e.key==='ArrowLeft'?-1:1))}
}
scrub.onpointerdown=e=>{
  if(e.button!==0||zoom<=1)return
  e.preventDefault()
  const box=scrub.getBoundingClientRect(),{d,visible}=geometry()
  const t=(e.clientX-box.left)/box.width*d
  if(e.ctrlKey||e.metaKey){seek(t);return}
  scrub.focus({preventScroll:true})
  scrub.setPointerCapture(e.pointerId)
  const offset=t>=viewStart&&t<=viewStart+visible?t-viewStart:visible/2
  panOverview={id:e.pointerId,offset,box}
  panTo(t-offset)
}
scrub.onpointermove=e=>{
  if(panOverview?.id!==e.pointerId)return
  const {box,offset}=panOverview
  panTo((e.clientX-box.left)/box.width*dur()-offset)
}
scrub.onlostpointercapture=()=>{panOverview=null}
let pendingDraw=0
function scheduleDraw(){if(!pendingDraw)pendingDraw=requestAnimationFrame(()=>{pendingDraw=0;drawTime();updateHead()})}
function updateHead(){
  if(!ready)return
  const pos=engine.position,playing=engine.playing,{pct}=geometry()
  if($('#playhead'))$('#playhead').style.left=pct(pos)+'%'
  if(workspace==='arrange'){$('#overviewPlay').style.left=(pos/(dur()||1)*100)+'%';if(zoom===1&&document.activeElement!==$('#scrub'))$('#scrub').value=pos}
  if($('#elapsed'))$('#elapsed').textContent=fmt(pos)
  if(lastPlaying!==playing){
    $('#play').innerHTML=icon(playing?'pause':'play',23)
    $('#play').setAttribute('aria-label',playing?'Pause':'Play')
    lastPlaying=playing
  }
}
function animate(now){
  requestAnimationFrame(animate)
  if(!ready||now-lastTick<28||document.hidden)return
  lastTick=now
  updateHead()
  if(!engine.playing||zoom<=1)viewport().holdView=false
  else if(!drag&&!panOverview&&workspace==='arrange'){
    const x=geometry().pct(engine.position)
    if(x<=100.5&&x>=-.5)viewport().holdView=false
    else if(!viewport().holdView){viewStart=clamp(engine.position-dur()/zoom*.08,0,dur()*(1-1/zoom));scheduleDraw()}
  }
  const p=engine.peaks()
  if(workspace==='mix')animateConsole(p,now)
  const width=n=>clamp((db(n)+54)/54*100,0,100)+'%'
  for(let el of $$('.lane'))el.querySelector('.trackmeter i').style.width=width(p.tracks[el.dataset.track]||0)
  for(let key of ['left','right']){
    const el=$('#meter-'+key)
    if(el)el.style.width=width(p[key])
  }
  if(engine.playing){
    heldPeak=Math.max(p.left,p.right,heldPeak*.982)
    const el=$('#pk')
    if(el){el.textContent=heldPeak>1?'CLIP':heldPeak>.0001?db(heldPeak).toFixed(1)+' dB':'−∞ dB';el.classList.toggle('hot',heldPeak>1)}
  }else if($('#pk')){$('#pk').textContent='−∞ dB';$('#pk').classList.remove('hot');heldPeak=0}
}
const gridTime=(x,e)=>snap&&!e.shiftKey?Math.round(x*10)/10:rnd(x)
function trimLimits(t,key,n){
  const min=.01,l=span(t),length=engine.buffers.get(t.media).duration
  if(key==='start')t.start=clamp(n,0,Math.max(0,1200-l))
  if(key==='trimL'){
    const amount=clamp(n-t.start,-Math.min(t.start,t.in),l-min)
    t.in+=amount;t.start+=amount
  }
  if(key==='trimR')t.out=clamp(n-t.start+t.in,t.in+min,Math.min(length,1200-t.start+t.in))
  if(key==='fadeIn')t.fadeIn=clamp(n,0,l-t.fadeOut)
  if(key==='fadeOut')t.fadeOut=clamp(n,0,l-t.fadeIn)
  t.fadeIn=clamp(t.fadeIn,0,span(t));t.fadeOut=clamp(t.fadeOut,0,span(t)-t.fadeIn)
}
// Very short clips and complementary fades can share pixels. Use the nearest
// target, breaking exact ties toward the nearest edge. The small halo outside
// a target is intentionally inert so a near miss cannot drag the whole clip.
function clipHandle(clip,e){
  const area=clip.getBoundingClientRect(),left=e.clientX<area.left+area.width/2
  let best,score=Infinity
  for(const h of clip.querySelectorAll('.handle')){
    const r=h.getBoundingClientRect()
    const dx=Math.max(0,r.left-e.clientX,e.clientX-r.right)
    const dy=Math.max(0,r.top-e.clientY,e.clientY-r.bottom)
    if(dx>4||dy>4)continue
    const preferred=left===['trimL','fadeIn'].includes(h.dataset.handle)
    const d=(dx||dy?100:0)+Math.abs(e.clientX-r.left-r.width/2)+(preferred?0:0.01)
    if(d<score){score=d;best=dx||dy?null:h}
  }
  return best
}
$('#timeline').addEventListener('pointerdown',e=>{
  if(!ready||e.button!==0||e.target.closest('button,input')||!dur())return
  const rect=$('.ruler').getBoundingClientRect(),lane=e.target.closest('.lane'),clip=e.target.closest('.clip')
  if(lane&&!frozen()&&selection!==lane.dataset.track)selectTrack(lane.dataset.track)
  if(e.clientX<rect.left)return
  const sec=x=>clamp(viewStart+(x-rect.left)*geometry().visible/rect.width,0,dur())
  let k='seek'
  const handle=clip&&clipHandle(clip,e)
  const tune=handle?.dataset.tune
  if(clip&&(!frozen()||tune!=null)){
    if(handle===null)return
    clip.focus({preventScroll:true})
    k=handle?.dataset.handle||'start'
    handle?.classList.add('active')
  }
  const base=tune==null?channel():proposal.mix.tracks[proposal.edits[tune].i]
  drag={x:e.clientX,k,sec,origin:sec(e.clientX),clip,base:copy(base),moved:false,rect,tune,proposal}
  e.preventDefault()
})
window.addEventListener('pointermove',e=>{
  if(!drag)return
  const {k,x,origin,sec,base,clip,rect}=drag
  if(Math.abs(e.clientX-x)<3&&!drag.moved)return
  drag.moved=true
  let point=sec(e.clientX)
  if(k==='seek'){
    const a=clamp(gridTime(Math.min(point,origin),e),0,dur()),b=clamp(gridTime(Math.max(point,origin),e),0,dur())
    drag.range=[a,b]
    $('#loopShade').classList.add('enabled');drawLoop(drag.range)
    $('#range').textContent=fmt(a)+' – '+fmt(b);return
  }
  const t=copy(base),delta=(e.clientX-x)*geometry().visible/rect.width
  const startValue=k==='trimR'?end(t):k.startsWith('fade')?t[k]:t.start
  trimLimits(t,k,gridTime(startValue+delta*(k==='fadeOut'?-1:1),e))
  drag.t=t
  clip.style.left=geometry().pct(t.start)+'%';clip.style.width=span(t)*100/geometry().visible+'%'
  const label=({start:'Move',trimL:'Trim start',trimR:'Trim end',fadeIn:'Fade in',fadeOut:'Fade out'})[k]
  const description=label+' · '+rnd(k==='trimR'?end(t):k.startsWith('fade')?t[k]:t.start)+' s'
  $('#bar').classList.add('editing')
  $('#editContext').hidden=false;$('#editContext').textContent=description
  clip.querySelector('b').textContent=description
  if(k.startsWith('fade')){
    const from=Math.max(t.start,viewStart),to=Math.min(end(t),viewStart+geometry().visible)
    clip.style.left=geometry().pct(from)+'%';clip.style.width=(to-from)*100/geometry().visible+'%'
    const pos=k==='fadeIn'?t.start+t[k]:end(t)-t[k]
    clip.querySelector('.'+k).style.left='clamp(12px,'+(pos-from)*100/(to-from)+'%,calc(100% - 12px))'
    waveform(clip.querySelector('canvas'),t,from,to)
  }
})
function endDrag(cancel){
  const g=drag;drag=null;if(!g)return
  $('#bar').classList.remove('editing')
  g.clip?.querySelector('.handle.active')?.classList.remove('active')
  if(cancel||proposal!==g.proposal){redraw();return}
  if(g.tune!=null){
    // A preview drag can only tune that exact enabled edit. Reuse Review's
    // invalidation and remeasurement path, never commit to the working mix.
    const change=proposal.edits[g.tune]
    if(listenA||proposal.revision!==mixRevision||!change.on||change.after!==g.base[g.k]){redraw();return}
    if(!g.moved)return fineTune(+g.tune)
    change.after=g.t[g.k]
    revise(+g.tune,change.after!==change.before)
    return
  }
  if(!g.moved){seek(g.origin);return}
  if(g.range&&g.range[1]-g.range[0]>=.01){range=g.range;loop=true;sync();engine.seek(range[0]);return}
  if(g.t){edit(g.k==='start'?'move clip':g.k.startsWith('fade')?'change fade':'trim clip',(_,t)=>Object.assign(t,g.t))}
  redraw()
}
window.addEventListener('pointerup',()=>endDrag(false))
window.addEventListener('pointercancel',()=>endDrag(true))
$('#timeline').addEventListener('wheel',e=>{
  if(!ready)return
  if(e.ctrlKey||e.metaKey){
    e.preventDefault();const rect=$('.ruler').getBoundingClientRect()
    zoomTo(zoom*(e.deltaY>0?.8:1.25),viewStart+clamp((e.clientX-rect.left)/rect.width,0,1)*geometry().visible)
  }else if(zoom>1&&(e.deltaX||e.shiftKey)){e.preventDefault();panTo(viewStart+(e.deltaX||e.deltaY)/400*geometry().visible)}
},{passive:false})
new ResizeObserver(()=>{if(ready)scheduleDraw()}).observe($('#timeline'))
