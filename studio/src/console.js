// Both workspaces share the same transport, history, mix, track IDs and JUCE engine.
let workspace='arrange',mixerTrack=null,curveDrag=null,cachedResponse=null
// DOM trees are rebuilt on a workspace switch; store only viewport offsets per song.
const views=new WeakMap()
function viewport(){
  if(!views.has(project))views.set(project,{timeline:0,bank:0,rack:0})
  return views.get(project)
}
const axes=[['low',150,'Low'],['mid',1000,'Mid'],['high',6000,'High']]
function setWorkspace(view){
  if(!['arrange','mix'].includes(view)||workspace===view)return
  if(knobDrag||liveEdit||curveDrag||drag)return tip('Finish the current edit first.')
  if(workspace==='arrange')viewport().timeline=$('.lanes')?.scrollTop||0
  else {
    viewport().bank=$('.channelBank')?.scrollLeft||0
    viewport().rack=$('.rack')?.scrollTop||0
  }
  workspace=view
  mixerTrack=selection
  redraw()
  $('#workspaceModes [data-view="'+view+'"]').focus({preventScroll:true})
}
function updateWorkspace(){
  const mixer=workspace==='mix'
  $('#app').dataset.view=workspace
  $('#workspaceTitle').textContent=mixer?'Channels':'Arrangement'
  for(let el of $$('#workspaceModes button'))el.setAttribute('aria-pressed',el.dataset.view===workspace)
  for(let q of ['#editActions','#zoomActions','#timeline','#inspect'])$(q).hidden=mixer
  $('#console').hidden=$('#mixerActions').hidden=!mixer
  if(mixer){
    $('#inspect').replaceChildren();$('#timeline').replaceChildren()
    $('#mixerActions').innerHTML=btn('soloClear','','Clear solos','mini','Clear all solos',frozen()||!mix.tracks.some(t=>t.solo)?'disabled':'')+btn('allUnmute','','Unmute all','mini','Unmute all',frozen()||!mix.tracks.some(t=>t.mute)?'disabled':'')+btn('addTrack','plus','Add track','mini','Add track',frozen()?'disabled':'')
  }else $('#console').replaceChildren()
}
function selectMixer(k){
  mixerTrack=k
  if(!frozen()){selection=k;drawAside()}
  if(!$('.rack')?.clientWidth)$('#app').classList.add('hiddenPanel')
  drawConsole()
}
function strip(track,i,locked){
  const master=!track,fieldName=master?'master':'gain',dbValue=master?audible().master:track.gain
  const title=master?'Master':track.name,tone=master?'var(--fire)':trackColor(track),key=master?'master':track.id
  const parts=master?
    '<div class="busHeader">'+icon('headphones',18)+'<b>Master</b></div><div class="guard"><input id="limit" aria-label="Master peak guard" type="checkbox" '+(audible().limit?'checked ':'')+locked+'><label for="limit">Peak guard</label></div>':
    '<button class="stripSelect" data-act="openChannel" aria-pressed="'+(mixerTrack===key)+'" title="Edit '+esc(title)+'"><small>'+z(i+1)+'</small><b>'+esc(title)+'</b></button>'+
    '<div class="row switches">'+btn('mute','','M','',track.mute?'Unmute '+title:'Mute '+title,'aria-pressed="'+track.mute+'" '+locked)+btn('solo','','S','',track.solo?'Unsolo '+title:'Solo '+title,'aria-pressed="'+track.solo+'" '+locked)+'</div>'
  const scale=[12,6,0,-6,-12,-18,-24,-36,-48,-60].map(v=>'<span style="top:'+(12-v)*100/72+'%">'+(v>0?'+':'')+v+'</span>').join('')
  return '<section class="strip '+(master?'bus':mixerTrack===key?'lit':'')+'" data-track="'+esc(key)+'" style="--tone:'+tone+'">'+parts+
    '<div class="trimSpace">'+(master?'<div class="stereoStatus">'+icon('audio-lines',24)+'<small>Stereo</small></div>':dial('pan',track.pan,locked))+'</div>'+
    '<div class="channelPeak" data-value="'+esc(key)+'">−∞</div>'+
    '<div class="faderArea"><div class="scale">'+scale+'</div><div class="fader"><input type="range" orient="vertical" aria-orientation="vertical" min="-60" max="12" step=".1" data-param="'+fieldName+'" value="'+dbValue+'" aria-label="'+esc(title)+' gain" '+locked+'></div>'+
    '<div class="VU"><div><i></i></div>'+(master?'<div><i></i></div>':'')+'</div></div>'+
    '<output class="faderLabel">'+pretty(fieldName,dbValue)+'</output></section>'
}
function drawConsole(){
  const el=$('#console'),m=audible(),locked=frozen()?'disabled':''
  if(!m.tracks.length){el.innerHTML='<div class="blank">'+icon('sliders-vertical',36)+'<h2>No channels yet</h2>'+btn('import','plus','Import audio','line')+'</div>';return}
  if(!m.tracks.find(t=>t.id===mixerTrack))mixerTrack=m.tracks.find(t=>t.id===selection)?.id||m.tracks[0].id
  let track=m.tracks.find(t=>t.id===mixerTrack)
  const last=$('.channelBank')?.scrollLeft??viewport().bank,ys=$('.rack')?.scrollTop??viewport().rack
  el.innerHTML='<div class="bankWrap"><div class="channelBank">'+m.tracks.map((t,i)=>strip(t,i,locked)).join('')+'</div>'+strip(null,-1,locked)+'</div>'+
    '<div class="rack" data-track="'+esc(track.id)+'" style="--tone:'+trackColor(track)+'">'+
    '<div class="rackTitle">'+icon('audio-lines',19)+'<h2>'+esc(track.name)+'</h2><div class="grow"></div>'+btn('resetChannel','rotate-ccw','Reset','mini','Reset channel processing',locked)+'</div>'+
    '<div class="rackSection toneSection"><div class="row"><h3>Equalizer</h3><div class="grow"></div><small class="plotLabel">Source spectrum</small></div>'+
    '<div class="response"><canvas id="curve" aria-label="Estimated source spectrum and EQ gain at 150 Hz, 1 kHz and 6 kHz" role="img"></canvas></div>'+
    '<div class="rackDials">'+axes.map(([key,hz,name])=>dial(key,track[key],locked).replace('>'+name+'</span>','>'+name+' · '+(hz>=1000?hz/1000+' kHz':hz+' Hz')+'</span>')).join('')+'</div></div>'+
    '<div class="rackFloor"><div><h3>Dynamics</h3>'+dial('compress',track.compress,locked)+'<small>Linked stereo</small></div><div><h3>Space</h3>'+dial('space',track.space,locked)+'<small>Short room</small></div></div></div>'
  $('.channelBank').scrollLeft=last;$('.rack').scrollTop=ys
  revealStrip()
  drawCurve(track)
}
function revealStrip(){
  const bank=$('.channelBank'),strip=$('.channelBank .lit')
  if(!bank||!strip)return
  const row=bank.getBoundingClientRect(),box=strip.getBoundingClientRect()
  if(box.left<row.left)bank.scrollLeft+=box.left-row.left
  else if(box.right>row.right)bank.scrollLeft+=box.right-row.right
}
function animateConsole(peaks,now){
  for(const strip of $$('#console .strip')){
    const key=strip.dataset.track,master=key==='master'
    const vals=master?[peaks.left,peaks.right]:[peaks.tracks[key]||0]
    const level=20*Math.log10(Math.max(...vals,1e-6))
    const info=strip.querySelector('.channelPeak')
    info.textContent=level<=-90?'−∞':level>0?'CLIP':level.toFixed(1)
    info.classList.toggle('hot',level>0)
    strip.querySelectorAll('.VU i').forEach((e,i)=>e.style.clipPath='inset('+(100-clamp((db(vals[i])+60)/72,0,1)*100)+'% 0 0)')
  }
}
// A local, deterministic 4096-point spectrum averaged across 12 Hann windows.
// The faint fill is the unprocessed clip's relative spectral energy, not a live output meter.
function spectrum(track){
  const b=engine.buffers.get(track.media),key=[track.id,track.in,track.out].join('/')
  if(cachedResponse?.buffer===b&&cachedResponse.key===key)return cachedResponse.data
  const N=4096,bins=new Float64Array(N/2),real=new Float64Array(N),imag=new Float64Array(N)
  const first=Math.round(track.in*b.sampleRate),last=Math.round(track.out*b.sampleRate)
  for(let ch=0;ch<b.numberOfChannels;ch++){
    const src=b.getChannelData(ch)
    for(let s=0;s<12;s++){
      const pos=first+Math.floor(Math.max(0,last-first-N)*s/11)
      for(let i=0;i<N;i++){
        real[i]=(pos+i<last?(src[pos+i]||0):0)*(.5-.5*Math.cos(2*Math.PI*i/N));imag[i]=0
      }
      for(let j=0,i=1;i<N;i++){
        let bit=N>>1
        for(;j&bit;bit>>=1)j^=bit
        j^=bit
        if(i<j){const swap=real[i];real[i]=real[j];real[j]=swap}
      }
      for(let n=2;n<=N;n*=2){
        const wr=Math.cos(2*Math.PI/n),wi=-Math.sin(2*Math.PI/n)
        for(let j=0;j<N;j+=n){
          let a=1,h=0
          for(let i=j;i<j+n/2;i++){
            const k=i+n/2,u=real[k]*a-imag[k]*h,v=real[k]*h+imag[k]*a
            real[k]=real[i]-u;real[i]+=u;imag[k]=imag[i]-v;imag[i]+=v
            const tmp=a*wr-h*wi;h=a*wi+h*wr;a=tmp
          }
        }
      }
      for(let i=1;i<N/2;i++)bins[i]+=real[i]**2+imag[i]**2
    }
  }
  const data=Array.from({length:132},(_,k)=>{
    const l=Math.round(20*1000**(k/132)*N/b.sampleRate),r=Math.max(l+1,Math.round(20*1000**((k+1)/132)*N/b.sampleRate))
    let power=0;for(let i=l;i<r;i++)power+=bins[i]
    return 10*Math.log10(Math.max(1e-12,power/(r-l)))
  })
  const highest=Math.max(...data)
  cachedResponse={buffer:b,key,data:data.map(v=>highest<=-119?0:clamp(1+(v-highest)/62,0,1))}
  return cachedResponse.data
}
function drawCurve(t){
  const canvas=$('#curve')
  if(!canvas||!t||!canvas.clientWidth)return
  const w=canvas.clientWidth,h=canvas.clientHeight,pr=Math.min(2,devicePixelRatio||1),ctx=canvas.getContext('2d')
  canvas.width=w*pr;canvas.height=h*pr;ctx.scale(pr,pr)
  const x=f=>Math.log10(f/20)/3*(w-43)+28,y=v=>(12-v)/24*(h-38)+14
  const n=240,freq=Float32Array.from({length:n+1},(_,j)=>20*1000**(j/n)),g=new Float32Array(n+1)
  for(let i=0;i<3;i++){
    const filt=new BiquadFilterNode(engine.ctx,{type:['lowshelf','peaking','highshelf'][i],frequency:axes[i][1],Q:1,gain:t[axes[i][0]]})
    const amp=new Float32Array(n+1)
    filt.getFrequencyResponse(freq,amp,new Float32Array(n+1))
    amp.forEach((v,j)=>g[j]+=db(v))
  }
  function rule(x1,y1,x2,y2){ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke()}
  ctx.strokeStyle='#253249';ctx.fillStyle='#96a8c8';ctx.font='10px monospace'
  for(let a of [12,6,0,-6,-12]){
    ctx.textAlign='right';ctx.fillText((a>0?'+':'')+a,22,y(a)+3);rule(28,y(a),w-15,y(a))
  }
  for(let f of [20,50,100,200,500,1000,2000,5000,10000,20000]){
    if(w<400&&[50,200,2000,10000].includes(f))continue
    ctx.textAlign='center';ctx.fillText(f<1000?f:f/1000+'k',x(f),h-7);rule(x(f),y(12),x(f),y(-12))
  }
  const data=spectrum(t),tone=trackColor(t)
  ctx.beginPath();ctx.moveTo(28,y(-12))
  data.forEach((v,i)=>ctx.lineTo(x(20*1000**(i/(data.length-1))),y(-12+v*21)))
  ctx.lineTo(w-15,y(-12));ctx.fillStyle=tone+'30';ctx.fill()
  ctx.beginPath();ctx.lineWidth=2;ctx.strokeStyle=tone
  for(let i=0;i<=n;i++)ctx.lineTo(x(freq[i]),y(g[i]))
  ctx.stroke()
  canvas.anchors=[]
  axes.forEach(([k,f],j)=>{
    const xx=x(f),yy=y(g[Math.round(n*Math.log10(f/20)/3)])
    canvas.anchors.push({x:xx,y:yy,key:k,ratio:k==='mid'?1:.5})
    ctx.beginPath();ctx.arc(xx,yy,5,0,Math.PI*2);ctx.fillStyle='#0c1428';ctx.fill();ctx.stroke()
  })
}
function drawOverview(){
  const c=$('#sweep')
  if(!c||!c.clientWidth)return
  const d=dur(),m=audible(),w=c.width=c.clientWidth*2,h=c.height=c.clientHeight*2
  $('#scrub').max=d||1
  if(!d)return
  const ctx=c.getContext('2d')
  for(let t of m.tracks){
    const buf=engine.buffers.get(t.media),samples=buf.getChannelData(0)
    const l=Math.floor(t.start/d*w),r=Math.ceil(end(t)/d*w)
    ctx.fillStyle=trackColor(t);ctx.globalAlpha=t.mute?.2:.8
    for(let i=l;i<r;i+=4){
      let v=0
      const s=Math.floor((t.in+(i-l)/(r-l)*span(t))*buf.sampleRate)
      for(let f=s;f<s+700;f+=7)v=Math.max(v,Math.abs(samples[f]||0))
      const height=Math.max(2,Math.min(h,h*v*1.9))
      ctx.fillRect(i,(h-height)/2,2.5,height)
    }
  }
}
$('#scrub').oninput=e=>seek(Number(e.target.value))
new ResizeObserver(()=>{if(ready){drawOverview();if(workspace==='mix'){revealStrip();drawCurve(audible().tracks.find(t=>t.id===mixerTrack))}}}).observe($('#desk'))
function overlapPair(){
  const pairs=[]
  for(const a of mix.tracks)for(const b of mix.tracks)if(a.start<b.start&&end(a)>b.start&&end(a)<end(b))pairs.push({a,b,len:end(a)-b.start})
  return pairs.sort((a,b)=>Number(![a.a.id,a.b.id].includes(selection))-Number(![b.a.id,b.b.id].includes(selection))||a.len-b.len)[0]
}
function overlapHint(){
  const pair=overlapPair()
  if(!pair)return ''
  const {a,b,len}=pair,done=Math.abs(a.fadeOut-len)<.001&&Math.abs(b.fadeIn-len)<.001
  return '<button class="seamHint" data-act="overlapListen" title="Loop the overlap"><span class="joinGlyph">'+icon('blend',21)+'</span><span><b>'+len.toFixed(2)+' s '+(done?'crossfade':'overlap')+'</b><small>'+fmt(b.start,1)+' – '+fmt(end(a),1)+'</small></span>'+icon('play',16)+'</button>'
}
function auditionOverlap(){
  const {a,b}=overlapPair()
  range=[Math.max(0,b.start-3),Math.min(end(a)+3,dur())];loop=true;zoom=1;viewStart=0
  sync();engine.seek(range[0]);play(true).catch(error)
}


// Direct manipulation uses the same bounded edit and undo path as a dial.
function eqPoint(e){
  if(frozen()||e.target.id!=='curve')return null
  const r=e.target.getBoundingClientRect()
  return e.target.anchors?.find(a=>Math.hypot(a.x-e.clientX+r.left,a.y-e.clientY+r.top)<15)
}
$('#console').addEventListener('pointerdown',e=>{
  const a=eqPoint(e)
  if(!a||e.button!==0||liveEdit||knobDrag||curveDrag)return
  const el=$('.rack input[data-param="'+a.key+'"]')
  e.preventDefault()
  if(e.detail>1)return changeControl(el,0,true)
  e.target.setPointerCapture(e.pointerId)
  curveDrag={el,id:e.pointerId,start:e.clientY,origin:+el.value,dbPerPixel:24/(e.target.clientHeight-38)/a.ratio}
})
$('#console').addEventListener('pointermove',e=>{
  const t=curveDrag
  if(!t){
    if(e.target.id==='curve'){
      const a=eqPoint(e)
      e.target.style.cursor=a?'ns-resize':'default'
      e.target.title=a?names[a.key]+' · Drag vertically to adjust gain':'Frequency (Hz) and EQ response (dB)'
    }
    return
  }
  if(t.id===e.pointerId)changeControl(t.el,t.origin+(t.start-e.clientY)*t.dbPerPixel/(e.shiftKey?5:1))
})
window.addEventListener('pointerup',e=>{
  if(curveDrag?.id!==e.pointerId)return
  const {el}=curveDrag;curveDrag=null
  if(liveEdit)changeControl(el,+el.value,true)
})
window.addEventListener('pointercancel',()=>{if(curveDrag||knobDrag){curveDrag=knobDrag=liveEdit=null;sync()}})
