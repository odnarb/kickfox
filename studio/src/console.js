// Both workspaces share the same transport, history, mix, track IDs and JUCE engine.
let workspace='arrange',mixerTrack=null,curveDrag=null,cachedResponse=null
// DOM trees are rebuilt on a workspace switch; store only viewport offsets per song.
const views=new WeakMap()
function viewport(){
  if(!views.has(project))views.set(project,{timeline:0,bank:0,rack:0})
  return views.get(project)
}
const axes=[['low','Low'],['mid','Mid'],['high','High']]
function setWorkspace(view){
  if(!['arrange','mix'].includes(view)||workspace===view)return
  if(knobDrag||liveEdit||curveDrag||drag)return tip('Finish the current edit first.')
  const app=$('#app'),state=viewport()
  if(workspace==='arrange'){
    state.timeline=$('.lanes')?.scrollTop||0
    state.arrangeDockHidden=app.classList.contains('hiddenPanel')
    app.classList.add('hiddenPanel')
  }else {
    // A review started in Mixer must remain available when returning to Arrange.
    app.classList.toggle('hiddenPanel',!!state.arrangeDockHidden&&!proposal&&!incoming)
    viewport().bank=$('.channelBank')?.scrollLeft||0
    viewport().rack=$('.rack')?.scrollTop||0
  }
  workspace=view
  mixerTrack=selection
  redraw()
  const mode=$('#workspaceModes [data-view="'+view+'"]')
  if(mode?.getClientRects().length)mode.focus({preventScroll:true})
  else if(document.activeElement===document.body)(view==='mix'?$('.channelToggle'):$('.clip.selected'))?.focus({preventScroll:true})
}
function updateWorkspace(){
  const mixer=workspace==='mix'
  $('#app').dataset.view=workspace
  $('#workspaceTitle').textContent=mixer?'Channels':'Arrangement'
  for(let el of $$('#workspaceModes button'))el.setAttribute('aria-pressed',el.dataset.view===workspace)
  for(let q of ['#editActions','#zoomActions','#songRail','#timeline','#inspect'])$(q).hidden=mixer
  $('#console').hidden=$('#mixerActions').hidden=!mixer
  if(mixer){
    $('#inspect').replaceChildren();$('#timeline').replaceChildren()
    const n=audible().tracks.length,locked=frozen()?'disabled':''
    $('#mixerActions').innerHTML='<small class="bankCount">'+n+' track'+(n===1?'':'s')+' + master</small>'+
      '<button type="button" class="channelToggle mini" aria-label="Channel processing" aria-pressed="false" title="Show or hide channel processing" '+(n?'':'disabled')+'>'+icon('sliders-horizontal',16)+'<span>Processing</span></button>'+
      (mix.tracks.some(t=>t.solo)?btn('soloClear','','Clear solos','mini','Clear all solos',locked):'')+
      (mix.tracks.some(t=>t.mute)?btn('allUnmute','','Unmute all','mini','Unmute all',locked):'')+
      btn('addTrack','plus','','mini','Add track',locked)
  }else {meterNodes=[];$('#console').replaceChildren()}
}
function selectMixer(k){
  if(viewport().processor==='limiter')viewport().processor=''
  mixerTrack=k
  if(!frozen()){selection=k;drawAside()}
  viewport().rackHidden=false
  $('#console').classList.remove('collapsed')
  // At compact widths the assistant and the processor share the same space.
  if(!$('.rack')?.clientWidth)$('#app').classList.add('hiddenPanel')
  drawConsole()
}
$('#mixerActions').addEventListener('click',e=>{
  if(!e.target.closest('.channelToggle'))return
  if(!$('.rack')?.clientWidth)return selectMixer(mixerTrack)
  viewport().rackHidden=true
  $('#console').classList.add('collapsed')
  mixerLayout()
})
function strip(track,i,locked,solo){
  const master=!track,field=master?'master':'gain',gain=master?audible().master:track.gain
  const title=master?'Master':track.name,tone=master?'var(--ink)':trackColor(track),key=master?'master':track.id
  const status=master?'':track.mute?'Muted':solo&&!track.solo?'Solo off':''
  const parts=master?
    '<div class="busHeader">'+icon('headphones',17)+'<b>Master</b></div><div class="guard" title="'+guardLabel(audible())+'"><input id="limit" aria-label="Master peak guard" type="checkbox" '+(audible().limit?'checked ':'')+locked+'><label for="limit">'+icon('shield-check',16)+'Guard</label></div>':
    '<button class="stripSelect" data-act="openChannel" aria-pressed="'+(mixerTrack===key)+'" title="Edit '+esc(title)+'"><small>'+z(i+1)+'</small>'+icon(channelIcon(track),17)+'<b>'+esc(title)+'</b></button>'+
    '<div class="row switches">'+btn('mute','','M','',track.mute?'Unmute '+title:'Mute '+title,'aria-pressed="'+track.mute+'" '+locked)+btn('solo','','S','',track.solo?'Unsolo '+title:'Solo '+title,'aria-pressed="'+track.solo+'" '+locked)+'</div>'
  const [min,max,step]=bounds[field]
  const scale=[12,6,0,-6,-12,-18,-24,-36,-48,-60].map(v=>'<span style="top:'+(max-v)*100/(max-min)+'%">'+(v>0?'+':'')+v+'</span>').join('')
  return '<section class="strip '+(master?'bus':mixerTrack===key?'lit':'')+'" data-track="'+esc(key)+'" aria-label="'+esc(title)+'" style="--tone:'+tone+'">'+parts+
    '<div class="trimSpace">'+(master?'<button class="stereoStatus" data-act="limiter" title="Master limiter settings" aria-label="Master limiter settings">'+icon('sliders-horizontal',19)+'<small>Limiter</small></button>':dial('pan',track.pan,locked))+'</div>'+

    '<div class="faderArea"><div class="scale" aria-hidden="true">'+scale+'</div><div class="fader"><input type="range" orient="vertical" aria-orientation="vertical" min="'+min+'" max="'+max+'" step="'+step+'" data-param="'+field+'" value="'+gain+'" aria-valuetext="'+pretty(field,gain)+'" aria-label="'+esc(title)+' gain" '+locked+'></div>'+
    '<div class="VU"><div><i></i></div>'+(master?'<div><i></i></div>':'')+'</div></div>'+
    '<output class="faderLabel">'+pretty(field,gain)+'</output>'+
    '<div class="channelPeak" data-status="'+status+'" title="Peak · dBFS">'+(status||'−∞ dBFS')+'</div></section>'
}
function processor(track,index,locked){
  if(viewport().processor)return detailedProcessor(viewport().processor,track,locked)
  function slider(key,title,detail=''){
    const [min,max,step]=bounds[key],val=track[key],formatted=pretty(key,val)
    return '<label class="rackField"><span>'+title+'</span>'+(detail?'<small>'+detail+'</small>':'')+
      '<input type="range" data-param="'+key+'" aria-label="'+esc(title+' '+detail).trim()+'" aria-valuetext="'+formatted+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+val+'" '+locked+'>'+
      '<output>'+formatted+'</output></label>'
  }
  const bands=axes.map(([key,name])=>slider(key,name,bandLabel(track,key))).join('')
  return '<div class="rack" data-track="'+esc(track.id)+'" style="--tone:'+trackColor(track)+'">'+
    '<div class="rackTitle">'+icon(channelIcon(track),20)+'<h2 title="'+esc(track.name)+'">'+esc(track.name)+'</h2><small>/ &nbsp;Channel '+z(index+1)+'</small><div class="grow"></div>'+
    btn('resetChannel','rotate-ccw','Reset','line','Reset EQ, compression and room',locked)+'</div>'+
    '<div class="rackSection">'+eqDisplay(locked,false)+
    '<small class="curveCaption">EQ response · dB / Hz</small><div class="rackDials">'+bands+'</div></div>'+
    '<div class="rackFloor"><div class="row">'+processorButton('compressor','Compressor')+reductionReadout()+'</div><div class="rackDials">'+slider('compress','Blend')+slider('space','Room send')+'</div></div></div>'
}
$('#console').addEventListener('click',e=>{
  const toggle=e.target.closest('.plotLabel')
  if(toggle){
    viewport().spectrum=!viewport().spectrum
    toggle.setAttribute('aria-pressed',viewport().spectrum)
    drawCurve(audible().tracks.find(t=>t.id===mixerTrack))
  }
  if(!frozen()&&e.target.closest('.flatEQ')){
    edit('flatten EQ',m=>Object.assign(m.tracks.find(t=>t.id===mixerTrack),{low:0,mid:0,high:0}))
    $('.flatEQ')?.focus({preventScroll:true})
  }
})
let meterNodes=[]
function drawConsole(){
  const el=$('#console'),m=audible(),locked=frozen()?'disabled':''
  meterNodes=[]
  if(!m.tracks.length){el.innerHTML='<div class="blank">'+icon('sliders-vertical',36)+'<h2>No channels yet</h2>'+btn('import','plus','Import audio','line')+'</div>';return}
  if(!m.tracks.find(t=>t.id===mixerTrack))mixerTrack=m.tracks.find(t=>t.id===selection)?.id||m.tracks[0].id
  const focused=document.activeElement?.closest('.channelBank .strip')?.dataset.track
  const index=m.tracks.findIndex(t=>t.id===mixerTrack),solo=m.tracks.some(t=>t.solo)
  const last=$('.channelBank')?.scrollLeft??viewport().bank,ys=$('.rack')?.scrollTop??viewport().rack
  el.classList.toggle('collapsed',!!viewport().rackHidden)
  el.innerHTML='<div class="bankWrap"><div class="channelBank">'+m.tracks.map((t,i)=>strip(t,i,locked,solo)).join('')+'</div>'+strip(null,-1,locked)+
    '<div class="bankNav" hidden><button type="button" data-step="-1" aria-label="Previous channels">'+icon('arrow-left',16)+'</button><span></span>'+
    '<button type="button" data-step="1" aria-label="Next channels">'+icon('arrow-right',16)+'</button></div></div>'+processor(m.tracks[index],index,locked)
  const bank=$('.channelBank')
  bank.scrollLeft=last;$('.rack').scrollTop=ys
  bank.onscroll=updateBank
  $('.bankNav').onclick=e=>{
    const b=e.target.closest('button')
    if(b)bank.scrollLeft+=Number(b.dataset.step)*bank.clientWidth
  }
  meterNodes=$$('#console .strip').map(s=>({key:s.dataset.track,bus:s.classList.contains('bus'),info:s.querySelector('.channelPeak'),bars:s.querySelectorAll('.VU i')}))
  mixerLayout(focused)
}
function updateBank(){
  const bank=$('.channelBank'),nav=$('.bankNav')
  if(!bank||!nav)return
  const end=bank.scrollWidth-bank.clientWidth
  nav.hidden=end<=1
  if(nav.hidden)return
  const width=bank.firstElementChild.getBoundingClientRect().width
  const a=Math.floor((bank.scrollLeft+1)/width)+1,b=Math.ceil((bank.scrollLeft+bank.clientWidth-1)/width)
  nav.querySelector('span').textContent='Channels '+a+'–'+b+' of '+bank.childElementCount
  nav.firstElementChild.disabled=bank.scrollLeft<1
  nav.lastElementChild.disabled=bank.scrollLeft>=end-1
}
function mixerLayout(focused){
  // A keyboard edit to a visible off-selection strip must not move it out of view.
  const bank=$('.channelBank')
  const strip=(focused&&bank?.querySelector('[data-track="'+CSS.escape(focused)+'"]'))||$('.channelBank .lit')
  if(!bank||!strip)return
  $('.channelToggle')?.setAttribute('aria-pressed',!!$('.rack')?.clientWidth)
  const row=bank.getBoundingClientRect(),box=strip.getBoundingClientRect()
  if(box.left<row.left)bank.scrollLeft+=box.left-row.left
  else if(box.right>row.right)bank.scrollLeft+=box.right-row.right
  updateBank()
  drawCurve(audible().tracks.find(t=>t.id===mixerTrack))
}
function animateConsole(peaks,now){
  updateReduction(peaks,now)
  // Use the JUCE amplitudes and the same linear dB scale as the fader.
  for(const {key,bus,info,bars} of meterNodes){
    const [min,max]=bounds[bus?'master':'gain']
    const left=bus?peaks.left:peaks.tracks[key]||0
    const peak=db(bus?Math.max(left,peaks.right):left)
    const idle=bus?'Stereo':'To master'
    const label=info.dataset.status||(peak<=-90?(engine.playing?'−∞ dBFS':idle):peak>0?'CLIP':peak.toFixed(1)+' dBFS')
    if(info.textContent!==label){
      info.textContent=label
      info.classList.toggle('hot',peak>0)
    }
    bars.forEach((bar,i)=>{
      const amount=clamp((db(i?peaks.right:left)-min)/(max-min),0,1)
      const inset=Math.round((1-amount)*1000)/10
      if(bar.inset===inset)return
      bar.inset=inset
      bar.style.clipPath='inset('+inset+'% 0 0)'
    })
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
    const read=KFMeter.channelReader(b,ch)
    for(let s=0;s<12;s++){
      const pos=first+Math.floor(Math.max(0,last-first-N)*s/11)
      for(let i=0;i<N;i++){
        real[i]=(pos+i<last?(read(pos+i)||0):0)*(.5-.5*Math.cos(2*Math.PI*i/N));imag[i]=0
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
  const left=w<365?32:42,right=w-24,top=19,bottom=h-36
  const n=360,freq=Float32Array.from({length:n+1},(_,j)=>20*1000**(j/n)),response=eqResponse(t)
  const g=freq.map(response)
  // Resonant shelves and overlapping bands can exceed a single gain control.
  const extent=6*Math.max(2,Math.ceil((Math.max(...g.map(Math.abs))-.01)/6))
  const x=f=>Math.log10(f/20)/3*(right-left)+left,y=v=>top+(extent-v)/(2*extent)*(bottom-top)
  function rule(x1,y1,x2,y2){ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke()}
  ctx.fillStyle='#b1bdc9';ctx.font=(w<365?'11px ':'12px ')+getComputedStyle(canvas).getPropertyValue('--mono').trim()
  ctx.strokeStyle='#1d2630'
  for(const base of [10,100,1000])for(let i=2;i<10;i++)rule(x(base*i),top,x(base*i),bottom)
  for(let a of [extent,extent/2,0,-extent/2,-extent]){
    ctx.strokeStyle=a===0?'#566371':'#2d373f'
    ctx.textAlign='right';ctx.fillText((a>0?'+':'')+a,left-8,y(a)+3);rule(left,y(a),right,y(a))
  }
  ctx.strokeStyle='#2d373f'
  for(let f of [20,50,100,200,500,1000,2000,5000,10000,20000]){
    rule(x(f),top,x(f),bottom)
    if(w<400&&[20,100,500,2000,10000].includes(f))continue
    ctx.textAlign='center';ctx.fillText(f<1000?f:f/1000+'k',x(f),bottom+16)
  }
  const tone=trackColor(t)
  if(viewport().spectrum){
    const data=spectrum(t)
    ctx.beginPath();ctx.moveTo(left,bottom)
    data.forEach((v,i)=>ctx.lineTo(x(20*1000**(i/(data.length-1))),y(extent*(v*1.75-1))))
    ctx.lineTo(right,bottom);ctx.fillStyle='#aab6c435';ctx.fill()
  }
  ctx.save();ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip()
  ctx.beginPath();ctx.lineWidth=2;ctx.strokeStyle=tone
  for(let i=0;i<=n;i++)ctx.lineTo(x(freq[i]),y(g[i]))
  ctx.stroke()
  ctx.lineTo(right,y(0));ctx.lineTo(left,y(0));ctx.fillStyle=tone+'26';ctx.fill()
  ctx.restore()
  ctx.strokeStyle=tone;ctx.lineWidth=2
  canvas.dbPerPixel=2*extent/(bottom-top)
  canvas.octavesPerPixel=Math.log2(1000)/(right-left)
  canvas.anchors=[]
  axes.forEach(([k])=>{
    const f=t[k+'Hz']??fxDefaults[k+'Hz']
    const xx=x(f),yy=y(response(f))
    canvas.anchors.push({x:xx,y:yy,key:k,ratio:k==='mid'?1:.5})
    ctx.beginPath();ctx.arc(xx,yy,5,0,Math.PI*2);ctx.fillStyle='#101418';ctx.fill();ctx.stroke()
  })
}
new ResizeObserver(()=>{if(ready){drawOverview();if(workspace==='mix')mixerLayout()}}).observe($('#desk'))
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
  range=[Math.max(0,b.start-3),Math.min(end(a)+3,dur())];loop=true;focusJoin()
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
  const key=a.key+'Hz',track=mix.tracks.find(t=>t.id===mixerTrack)
  curveDrag={el,id:e.pointerId,start:e.clientY,origin:+el.value,dbPerPixel:e.target.dbPerPixel/a.ratio,
    key,hz:track[key]??fxDefaults[key],x:e.clientX,scale:e.target.octavesPerPixel}
})
$('#console').addEventListener('pointermove',e=>{
  const t=curveDrag
  if(!t){
    if(e.target.id==='curve'){
      const a=eqPoint(e)
      e.target.style.cursor=a?'move':'default'
      e.target.title=a?names[a.key]+' · Drag for frequency and gain. Shift for precision.':'Frequency (Hz) and EQ response (dB)'
    }
    return
  }
  if(t.id!==e.pointerId||frozen())return
  const dx=e.clientX-t.x,fine=e.shiftKey?5:1
  if(Math.abs(dx)>2||t.moved){
    t.moved=true
    liveEdit??=copy(mix)
    const item=liveEdit.tracks.find(o=>o.id===mixerTrack)
    item[t.key]=clamp(Math.round(t.hz*2**(dx*t.scale/fine)),...bounds[t.key])
    reflectControl(t.key,item[t.key])
    const label=t.el.closest('.rackField')?.querySelector('small')
    if(label)label.textContent=bandLabel(item,t.el.dataset.param)
  }
  changeControl(t.el,t.origin+(t.start-e.clientY)*t.dbPerPixel/fine)
})
window.addEventListener('pointerup',e=>{
  if(curveDrag?.id!==e.pointerId)return
  const {el}=curveDrag;curveDrag=null
  if(liveEdit)changeControl(el,+el.value,true)
})
window.addEventListener('pointercancel',()=>{if(curveDrag||knobDrag){curveDrag=knobDrag=liveEdit=null;sync()}})
