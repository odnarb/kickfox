// Timeline coordinates are always seconds. A waveform is sampled from decoded audio.
let lastPlaying=null,heldPeak=0,lastTick=0
const trackColor=t=>palette[t.color%palette.length]
function geometry(){
  const d=dur()||1,visible=d/zoom
  return {d,visible,pct:s=>(s-viewStart)/visible*100}
}
function waveform(el,t,leftSec,rightSec){
  const buf=engine.buffers.get(t.media)
  if(!buf)return
  const ratio=Math.min(devicePixelRatio||1,2),w=el.width=Math.ceil(el.clientWidth*ratio),h=el.height=Math.ceil(el.clientHeight*ratio)
  if(!w||!h)return
  const ctx=el.getContext('2d'),count=buf.numberOfChannels>1?2:1,bar=h/count,rate=buf.sampleRate
  const start=t.in+leftSec-t.start,perPixel=(rightSec-leftSec)/w
  ctx.fillStyle=trackColor(t)
  for(let ch=0;ch<count;ch++){
    let samples=buf.getChannelData(ch),mid=bar*(ch+.5)
    ctx.globalAlpha=.46;ctx.fillRect(0,mid,w,1);ctx.globalAlpha=.96
    for(let x=0;x<w;x++){
      let a=Math.floor((start+x*perPixel)*rate),b=Math.min(samples.length,Math.max(a+1,Math.round((start+(x+1)*perPixel)*rate))),lo=0,hi=0,sum=0
      for(let j=Math.max(0,a);j<b;j++){let v=samples[j];if(v>hi)hi=v;if(v<lo)lo=v;sum+=v*v}
      const scale=.48*bar, peak=m=>Math.min(1,Math.pow(m,.9)*1.65)*scale
      const upper=peak(hi),lower=peak(-lo)
      ctx.globalAlpha=.45
      ctx.fillRect(x,mid-upper,1,Math.max(1,upper+lower))
      const rms=Math.sqrt(sum/Math.max(1,b-a))*scale*2.6
      ctx.globalAlpha=.97
      ctx.fillRect(x,mid-Math.min(upper,rms),1,Math.max(1,Math.min(lower,rms)+Math.min(upper,rms)))
    }
  }
  const pos=s=>(s-leftSec)*w/(rightSec-leftSec)
  ;[[t.start,t.fadeIn],[end(t),-t.fadeOut]].forEach(([s,amt])=>{
    if(!amt)return
    ctx.beginPath();ctx.moveTo(pos(s),h);ctx.lineTo(pos(s),0);ctx.lineTo(pos(s+amt),0);ctx.closePath()
    ctx.fillStyle='rgba(15,18,21,.65)';ctx.fill()
    ctx.beginPath();ctx.moveTo(pos(s),h);ctx.lineTo(pos(s+amt),0);ctx.strokeStyle='#ffd1a0';ctx.lineWidth=1.8*ratio;ctx.stroke()
  })
}
function drawTime(){
  if(workspace!=='arrange')return
  const board=$('#timeline'),scroll=$('.lanes')?.scrollTop??viewport().timeline
  const m=audible(),{d,visible,pct}=geometry(),w=board.clientWidth-parseFloat(getComputedStyle(board).getPropertyValue('--head')||180)
  const step=[.05,.1,.2,.5,1,2,5,10,15,20,30,60,120,300,600,1800,3600].find(s=>s/visible*w>=68)||3600
  let ticks='',lines=''
  for(let j=Math.ceil((viewStart-.000001)/step);j*step<=viewStart+visible+.00001;j++){
    const x=pct(j*step)
    const edge=x*w/100<22?'first':(100-x)*w/100<22?'last':''
    ticks+='<span class="'+edge+'" style="left:'+x+'%">'+fmt(j*step,step<1?2:0)+'</span>'
    lines+='<i style="left:'+x+'%"></i>'
  }
  for(let j=Math.floor(viewStart/step)*5;j*step/5<viewStart+visible;j++){
    if(j%5===0)continue
    const x=pct(j*step/5)
    ticks+='<i style="left:'+x+'%"></i>'
    lines+='<i class="minor" style="left:'+x+'%"></i>'
  }
  const solo=m.tracks.some(t=>t.solo),locked=frozen()?'disabled':''
  const blob=m.tracks.map((t,i)=>{
    const from=Math.max(t.start,viewStart),to=Math.min(end(t),viewStart+visible)
    const l=pct(from),r=pct(to),silenced=t.mute||solo&&!t.solo,selected=selection===t.id?' selected':''
    const tr=' data-track="'+esc(t.id)+'"'
    const fade=(key,s)=>s<from||s>to?'':'<i class="handle fade '+key+'" data-handle="'+key+'" style="left:clamp(12px,'+(s-from)*100/(to-from)+'%,calc(100% - 12px))" title="Drag '+names[key].toLowerCase()+'"></i>'
    const changedIn=proposal&&!listenA&&t.fadeIn!==mix.tracks[i]?.fadeIn&&from===t.start
    const cap=changedIn?'Fade in · '+rnd(t.fadeIn)+' s':t.fadeOut&&to===end(t)?'Fade out · '+rnd(t.fadeOut)+' s':t.fadeIn&&from===t.start?'Fade in · '+rnd(t.fadeIn)+' s':fmt(span(t))
    return '<div class="lane'+selected+(silenced?' silent':'')+'" style="--tone:'+trackColor(t)+'"'+tr+'>'+
    '<div class="laneTitle"><div class="row"><span class="num">'+z(i+1)+'</span><button class="name" title="'+esc(t.name)+'" data-act="select" '+locked+'>'+esc(t.name)+'</button></div>'+
    '<div class="row switches">'+btn('mute','','M','',t.mute?'Unmute '+t.name:'Mute '+t.name,'aria-pressed="'+t.mute+'" '+locked)+btn('solo','','S','',t.solo?'Unsolo '+t.name:'Solo '+t.name,'aria-pressed="'+t.solo+'" '+locked)+'<div class="grow"></div><small>'+esc(silenced?t.mute?'Muted':'Solo off':dbText(t.gain))+'</small></div><div class="trackmeter"><i></i></div></div>'+
    '<div class="bed">'+lines+(to>from?'<div class="clip'+selected+'"'+tr+' style="left:'+l+'%;width:'+(r-l)+'%" title="'+esc(t.name)+' · '+fmt(t.start)+' – '+fmt(end(t))+'" role="button" tabindex="0" aria-label="'+esc(t.name)+' from '+fmt(t.start)+' to '+fmt(end(t))+'">'+
    '<div class="clipCap"><b>'+esc(t.name)+'</b><small>'+cap+'</small></div><canvas data-index="'+i+'" data-from="'+from+'" data-to="'+to+'"></canvas>'+
    (!frozen()&&from===t.start?'<i class="handle trim left" data-handle="trimL" title="Trim start"></i>':'')+
    (!frozen()&&to===end(t)?'<i class="handle trim right" data-handle="trimR" title="Trim end"></i>':'')+
    (!frozen()?fade('fadeIn',t.start+t.fadeIn)+fade('fadeOut',end(t)-t.fadeOut):'')+'</div>':'')+'</div></div>'
  }).join('')
  const overlaps=[]
  for(let a of m.tracks)for(let b of m.tracks)if(a.start<b.start&&end(a)>b.start&&end(a)<end(b))overlaps.push([pct(b.start),pct(end(a))])
  board.innerHTML='<div class="rulerrow"><div class="row tracksize"><div><b>'+m.tracks.length+(m.tracks.length===1?' track':' tracks')+'</b><small>'+rnd(dur())+' s</small></div>'+(locked?'':btn('addTrack','plus','','','Add a track'))+'</div>'+
    '<div class="ruler" title="Click to seek or drag to loop"><div class="ticks">'+ticks+'</div></div></div>'+
    '<div class="lanes" style="--count:'+Math.max(1,Math.min(4,m.tracks.length))+'">'+(blob||'<div class="blank">'+icon('audio-lines',36)+'<h2>Start with your audio</h2><p>Drop a recording or a set of stems here.</p>'+btn('import','plus','Import audio','line')+'</div>')+'</div>'+
    '<div class="overlay"><div id="loopShade" class="'+(loop?'enabled':'')+'" style="left:'+pct(range[0])+'%;width:'+(range[1]-range[0])*100/visible+'%"></div>'+
    overlaps.slice(0,12).map(([a,b])=>'<div class="seam" style="left:'+a+'%;width:'+(b-a)+'%"></div>').join('')+'<div id="playhead"></div></div>'+
    (zoom>1?'<input type="range" id="scroll" min="0" max="'+(d-visible)+'" value="'+viewStart+'" step="any" aria-label="Timeline view start">':'')
  const lanes=$('.lanes')
  lanes.scrollTop=scroll
  board.style.setProperty('--gutter',(lanes.offsetWidth-lanes.clientWidth)+'px')
  $$('.clip canvas').forEach(el=>waveform(el,m.tracks[+el.dataset.index],+el.dataset.from,+el.dataset.to))
  if($('#scroll'))$('#scroll').oninput=e=>{viewStart=+e.target.value;const control=e.target;requestAnimationFrame(()=>{if(!control.isConnected)return;drawTime();$('#scroll')?.replaceWith(control);updateHead()})}
}
let pendingDraw=0
function scheduleDraw(){if(!pendingDraw)pendingDraw=requestAnimationFrame(()=>{pendingDraw=0;drawTime();updateHead()})}
function updateHead(){
  if(!ready)return
  const pos=engine.position,playing=engine.playing,{pct}=geometry()
  if($('#playhead'))$('#playhead').style.left=pct(pos)+'%'
  if($('#overviewPlay')){$('#overviewPlay').style.left=(pos/(dur()||1)*100)+'%';if(document.activeElement!==$('#scrub'))$('#scrub').value=pos}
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
  if(engine.playing&&zoom>1&&!drag){
    let x=geometry().pct(engine.position)
    if(x>100.5||x<-.5){viewStart=clamp(engine.position-dur()/zoom*.08,0,dur()*(1-1/zoom));scheduleDraw()}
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
  if(clip&&!frozen()){
    clip.focus({preventScroll:true})
    const handle=clipHandle(clip,e)
    if(handle===null)return
    k=handle?.dataset.handle||'start'
    handle?.classList.add('active')
  }
  drag={x:e.clientX,k,sec,origin:sec(e.clientX),clip,base:copy(channel()),moved:false,rect}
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
    const el=$('#loopShade');el.classList.add('enabled');el.style.left=geometry().pct(a)+'%';el.style.width=(b-a)*100/geometry().visible+'%'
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
  if(cancel){redraw();return}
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
  }else if(zoom>1&&(e.deltaX||e.shiftKey)){e.preventDefault();viewStart=clamp(viewStart+(e.deltaX||e.deltaY)/400*geometry().visible,0,dur()-geometry().visible);scheduleDraw()}
},{passive:false})
new ResizeObserver(()=>{if(ready)scheduleDraw()}).observe($('#timeline'))
