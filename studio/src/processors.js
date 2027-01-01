// The mixer overview and detailed controls share one live edit and one undo stack.
function forgetControls(item,keys){for(const k of keys)delete item[k]}
function resetProcessing(t){
  forgetControls(t,eqParams);forgetControls(t,compParams)
  Object.assign(t,{low:0,mid:0,high:0,compress:0,space:0})
}
function guardLabel(m){
  return m.ceiling==null?'Soft clip · −1 dBFS ceiling':'True peak · '+m.ceiling.toFixed(1)+' dBTP'
}
function bandLabel(t,k){
  const hz=t[k+'Hz']??fxDefaults[k+'Hz']
  return hz>=1000?rnd(hz/1000)+' kHz':hz+' Hz'
}

// Magnitude of the same three 48 kHz biquads as JUCE. Web Audio shelves
// ignore Q. Evaluate the bilinear frequency ratio to include resonance.
function eqResponse(track){
  const warped=hz=>Math.tan(Math.PI*hz/48000)
  const bands=axes.filter(([k])=>track[k]).map(([k])=>{
    const center=warped(track[k+'Hz']??fxDefaults[k+'Hz'])
    const A=10**(track[k]/40),q=track[k+'Q']??fxDefaults[k+'Q']
    return f=>{
      const s=(k==='high'?center/f:f/center)**2
      const damping=s/(q*q)
      if(k==='mid')return ((1-s)**2+damping*A*A)/((1-s)**2+damping/(A*A))
      return A*A*((A-s)**2+damping*A)/((1-A*s)**2+damping*A)
    }
  })
  return hz=>{
    const f=warped(hz)
    return 10*Math.log10(bands.reduce((gain,band)=>gain*band(f),1))
  }
}

function processorButton(mode,label){
  return '<button class="fxLink" data-processor="'+mode+'">'+label+icon('chevron-right',16)+'</button>'
}
function eqDisplay(locked,detail){
  return '<div class="row">'+(detail?'<h3>Equalizer</h3>':processorButton('eq','Equalizer'))+'<div class="grow"></div>'+
    '<button class="plotLabel" type="button" title="Show relative source energy behind the EQ curve" aria-pressed="'+!!viewport().spectrum+'">'+icon('chart-no-axes-combined',15)+'Spectrum</button>'+
    '<button class="flatEQ" title="Set all three EQ bands to 0 dB" type="button" '+locked+'>Flat EQ</button></div>'+
    '<div class="response"><canvas id="curve" aria-label="Equalizer response. Use the band controls for frequency, gain and Q." role="img"></canvas></div>'
}
function openProcessor(mode){
  if(liveEdit||curveDrag||knobDrag)return
  if(workspace!=='mix')setWorkspace('mix')
  const previous=viewport().processor
  viewport().processor=mode
  viewport().rackHidden=false
  $('#console').classList.remove('collapsed')
  if(!$('.rack')?.clientWidth)$('#app').classList.add('hiddenPanel')
  drawConsole()
  $('.rack').scrollTop=0
  const target=mode?'.fxBack':previous==='limiter'?'.stereoStatus':'[data-processor="'+previous+'"]'
  $(target)?.focus({preventScroll:true})
}
function reductionReadout(){
  return '<div class="reduction" title="Live gain reduction" role="meter" aria-label="Gain reduction" aria-valuemin="0" aria-valuemax="24" aria-valuenow="0">'+
    '<div><i></i></div><output>0.0 dB</output></div>'
}
// Keep the last few seconds of actual meter readings. Rebuilding the rack
// on an edit or channel switch starts a clean trace for that mix.
function drawReduction(canvas,now,db){
  if(!canvas.clientWidth)return
  const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(2,devicePixelRatio||1)
  const points=canvas.points??=[]
  if(engine.playing){
    while(points.length&&now-points[0][0]>5000)points.shift()
    points.push([now,db])
  }
  const width=Math.round(w*dpr),height=Math.round(h*dpr)
  if(canvas.sized&&canvas.width===width&&canvas.height===height&&!engine.playing)return
  canvas.sized=true
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height}
  const ctx=canvas.getContext('2d')
  ctx.setTransform(dpr,0,0,dpr,0,0)
  ctx.clearRect(0,0,w,h)
  const y=value=>7+(h-15)*Math.min(1,value/24)
  ctx.font='11px '+getComputedStyle(canvas).getPropertyValue('--mono')
  ctx.strokeStyle='#343e48';ctx.fillStyle='#a4aebb'
  ctx.beginPath()
  for(let i=0;i<=24;i+=6){
    ctx.fillText(i?'−'+i:'0',0,y(i)+4)
    ctx.moveTo(30,y(i));ctx.lineTo(w,y(i))
  }
  for(let i=0;i<5;i++){
    const x=30+(w-30)*i/5
    ctx.moveTo(x,7);ctx.lineTo(x,h-8)
  }
  ctx.stroke()
  if(!points.length)return
  now=points.at(-1)[0]
  ctx.beginPath()
  for(const [time,value] of points)ctx.lineTo(w-(w-30)*(now-time)/5000,y(value))
  ctx.lineWidth=1.75;ctx.strokeStyle='#f9c46c';ctx.stroke()
  ctx.lineTo(w,7);ctx.lineTo(w-(w-30)*(now-points[0][0])/5000,7)
  ctx.fillStyle='#f9c46c28';ctx.fill()
}
function updateReduction(peaks,now){
  const meter=$('.reduction')
  if(!meter)return
  const amount=viewport().processor==='limiter'?peaks.limiterReduction:peaks.reduction?.[mixerTrack]
  const db=rnd(Math.max(0,Number.isFinite(amount)?amount:0))
  const plot=$('.fxHistory')
  if(plot)drawReduction(plot,now,db)
  if(meter.value===db)return
  meter.value=db
  meter.setAttribute('aria-valuenow',Math.min(db,24))
  meter.querySelector('i').style.transform='scaleX('+Math.min(db/24,1)+')'
  meter.querySelector('output').textContent=db.toFixed(1)+' dB'
}
function fxField(item,key,title,unit,locked){
  const [min,max,step]=bounds[key],v=item[key]??fxDefaults[key]
  const label=esc(names[key]+' ('+unit+')')
  const attrs=' min="'+min+'" max="'+max+'" step="'+step+'" value="'+rnd(v)+'" '+locked
  return '<div class="fxField"><label><span>'+title+'</span><input type="number" data-fx="'+key+'" aria-label="'+label+'"'+attrs+'><small>'+unit+'</small></label>'+
    '<input type="range" aria-label="'+label+'" aria-valuetext="'+pretty(key,v)+'" data-param="'+key+'"'+attrs+'></div>'
}
function reflectControl(key,value){
  const field=$('.rack [data-fx="'+key+'"]')
  if(!field)return
  field.value=rnd(value)
  const slider=$('.rack [data-param="'+key+'"]')
  slider.value=value
  slider.setAttribute('aria-valuetext',pretty(key,value))
}
function eqControls(t,locked){
  return '<div class="rackSection eqControls">'+eqDisplay(locked,true)+
    '<div class="fxBands">'+axes.map(([k,name])=>'<div><h4>'+name+(k==='mid'?' bell':' shelf')+'</h4>'+
      fxField(t,k+'Hz','Frequency','Hz',locked)+fxField(t,k,'Gain','dB',locked)+fxField(t,k+'Q','Width','Q',locked)+'</div>').join('')+'</div></div>'
}
function dynamicsControls(item,bus,locked){
  const custom=bus?item.ceiling!=null:usesCompressor(item)
  const mode=(name,label,on)=>'<button data-algorithm="'+name+'" aria-pressed="'+on+'" '+locked+'>'+label+'</button>'
  const field=(k,label,unit)=>fxField(item,k,label,unit,locked)
  const toggle=bus?'<label class="pair"><input type="checkbox" id="fxEnabled" '+(item.limit?'checked ':'')+locked+'>Enabled</label>':''
  const controls=bus?
    field('ceiling','Ceiling','dBTP')+field('limiterRelease','Release','ms'):
    field('threshold','Threshold','dB')+field('ratio','Ratio',':1')+field('attack','Attack','ms')+field('release','Release','ms')
  const description=bus?'Soft clip rolls off peaks above −3 dBFS toward a −1 dBFS sample ceiling.':'Classic uses a fixed −18 dB threshold, a 4:1 ratio and a soft knee.'
  return '<div class="fxDynamics"><div class="row"><h3>'+(bus?'Master limiter':'Compressor')+'</h3><div class="grow"></div>'+toggle+'</div>'+
    '<div class="fxModes" role="group" aria-label="Processing mode">'+mode('classic',bus?'Soft clip':'Classic',!custom)+mode('custom',bus?'True peak':'Adjustable',custom)+'</div>'+
    '<div class="fxReduction"><div class="row"><h4>Gain reduction</h4><div class="grow"></div><small>5 s · dB</small></div>'+
      '<canvas class="fxHistory" aria-label="Gain reduction over the last five seconds" role="img"></canvas>'+reductionReadout()+'</div>'+
    (custom?'<div class="fxGrid">'+controls+'</div>':'<p>'+description+'</p>')+
    (bus?'<p class="fxHint">'+(item.limit?custom?'Stereo linked · True peak before encoding.':'':'Guard is off. Enable it to hear the limiter.')+'</p>':
      field('compress',item.compress?'Blend':'Blend · Raise to hear compression','%'))+'</div>'
}
function detailedProcessor(mode,t,locked){
  const bus=mode==='limiter',item=bus?audible():t
  return '<div class="rack fxRack" data-track="'+(bus?'master':esc(t.id))+'" style="--tone:'+(bus?'var(--aqua)':trackColor(t))+'">'+
    '<div class="rackTitle"><button class="fxBack" data-processor="" aria-label="Back to channel overview" title="Back to channel overview">'+icon('arrow-left')+'</button>'+
    icon(bus?'headphones':channelIcon(t),18)+'<h2>'+esc(bus?'Master':t.name)+'</h2><div class="grow"></div>'+
    '<button class="line" data-fx-reset aria-label="Reset processor" '+locked+'>'+icon('rotate-ccw',15)+'Reset</button></div>'+
    (mode==='eq'?eqControls(t,locked):dynamicsControls(item,bus,locked))+'</div>'
}

$('#console').addEventListener('click',e=>{
  const b=e.target.closest('button')
  if(!b||b.disabled)return
  if(b.hasAttribute('data-processor'))return openProcessor(b.dataset.processor)
  const reset=b.hasAttribute('data-fx-reset'),algorithm=b.dataset.algorithm
  if(frozen()||!reset&&!algorithm)return
  const mode=viewport().processor,custom=algorithm==='custom'
  edit(mode+' settings',m=>{
    const t=m.tracks.find(t=>t.id===mixerTrack)
    if(mode==='eq'){
      forgetControls(t,eqParams)
      t.low=t.mid=t.high=0
    }else if(mode==='compressor'){
      if(custom){if(!usesCompressor(t))t.threshold=fxDefaults.threshold}
      else forgetControls(t,compParams)
      if(reset)t.compress=0
    }else if(mode==='limiter'){
      if(custom)m.ceiling??=fxDefaults.ceiling
      else forgetControls(m,limitParams)
      if(reset)m.limit=false
    }
  })
  $(reset?'[data-fx-reset]':'[data-algorithm="'+algorithm+'"]')?.focus({preventScroll:true})
})
$('#console').addEventListener('change',e=>{
  if(frozen())return
  const input=e.target,key=input.dataset.fx
  if(input.id==='fxEnabled'){
    edit('peak guard',m=>m.limit=input.checked)
    $('#fxEnabled').focus({preventScroll:true})
  }else if(key){
    if(!Number.isFinite(input.valueAsNumber)){input.value=input.defaultValue;return}
    changeControl($('.rack [data-param="'+key+'"]'),input.valueAsNumber,true)
  }
})
$('#console').addEventListener('keydown',e=>{
  if(!e.target.dataset.fx)return
  if(e.key==='Escape')e.target.value=e.target.defaultValue
  if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();e.target.blur()}
})
