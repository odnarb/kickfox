// Edits live in a local history until Apply creates a new immutable source.
// Playback uses the active Studio engine, including the native JUCE bridge.
function openComposer(create=false){
  canEdit()
  const I=KFInstrument,{bar,beat}=I,source=create?null:media.get(channel()?.media)?.pattern
  const original=source?channel():null,position=engine.position,session=mix
  const previous=mix.tracks.map(t=>media.get(t.media)?.pattern).find(Boolean)
  let p=copy(source||I.blank(previous?.bpm||120)),page=0,selected=-1,step=120,velocity=96
  let lane='volume',point=0,back=[],ahead=[],playing=false,cursor=0,lead=0,frame,dragNote,dragPoint,parts=[]
  const key=id(),seconds=ticks=>ticks*60/(p.bpm*beat)
  const title=n=>p.voice==='drums'?(I.kit[n]||'Drum '+n):['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][n%12]+(Math.floor(n/12)-1)
  const button=(op,glyph,text='',hint=text,cls='')=>'<button type="button" data-compose="'+op+'" title="'+hint+'" aria-label="'+hint+'" class="'+cls+'">'+(glyph?icon(glyph):'')+text+'</button>'
  const numeric=(key,label,min,max,value,inc=1)=>'<label>'+label+'<input id="c-'+key+'" type="number" min="'+min+'" max="'+max+'" value="'+value+'" step="'+inc+'"></label>'
  const check=(key,label,on=false)=>'<label class="pair"><input id="c-'+key+'" type="checkbox" '+(on?'checked':'')+'>'+label+'</label>'
  engine.pause()
  modal('Compose',`
  <section id="composer">
    <div class="c-strip c-main">
      <label>Instrument<select id="c-voice">${Object.entries(I.voices).map(([v,name])=>'<option value="'+v+'">'+name+'</option>').join('')}</select></label>
      ${numeric('bpm','BPM',40,240,p.bpm,.01)}${numeric('bars','Bars',1,64,p.bars)}
      <label>Grid<select id="c-step"><option value="480">1/4</option><option value="240">1/8</option><option value="160">1/8 T</option><option selected value="120">1/16</option><option value="60">1/32</option></select></label>
      <div class="c-controls">${button('rewind','skip-back','','Go to start')}${button('play','play','Play','Play or pause pattern','line')}${check('loop','Loop',true)}${check('click','Click')}${check('count','Count-in')}</div>
      <div class="c-controls">${button('undo','undo-2','','Undo pattern edit')}${button('redo','redo-2','','Redo pattern edit')}</div>
    </div>
    <div class="c-strip c-nav">
      <strong id="c-kind"></strong>
      ${button('prev','arrow-left','','Previous bar')}<select id="c-page" aria-label="Current bar"></select>${button('next','arrow-right','','Next bar')}
      ${button('duplicate','copy','Copy bar','Append a copy of the current bar')}${button('quantize','magnet','Quantize','Snap all note starts to grid')}${button('clear','trash-2','Clear bar','Clear notes starting in this bar')}
      <small id="c-counts"></small><output id="c-clock"></output>
    </div>
    <div id="c-board">
      <div id="c-beats"><span>4 / 4</span><div></div></div>
      <div id="c-rows" tabindex="0" role="group" aria-label="Note editor. Select a note and use arrows to move or Shift plus left and right to resize."></div>
      <i id="c-head"></i>
    </div>
    <div class="c-strip c-inspect" aria-label="Selected note">
      <strong id="c-selected"></strong>
      ${numeric('key','Pitch',0,127,60)}${numeric('at','Start · ticks',0,bar-1,0)}${numeric('len','Length',1,64*bar,step)}${numeric('vel','Velocity',1,127,velocity)}
      ${button('add','plus','Note','Add note from fields')}${button('remove','trash-2','','Delete selected note')}
      <small id="c-hint"></small>
    </div>
    <div class="c-strip c-automation">
      <label>Automation<select id="c-lane"><option value="volume">Volume</option><option value="pan">Pan</option></select></label>
      <svg id="c-curve" viewBox="0 0 1000 128" preserveAspectRatio="none" aria-label="Automation curve"><title>Click to place or select a point</title></svg>
      ${numeric('tick','Tick',0,bar,0)}${numeric('value','Value',0,127,108)}
      ${button('set','plus','','Set automation point')}${button('drop','minus','','Remove automation point')}
    </div>
    <div class="c-strip c-sound">
      ${['tone','attack','depth'].map((k,i)=>'<label><span>'+['Filter','Attack','Vibrato'][i]+'<span aria-hidden="true" id="c-'+k+'Value"></span></span><input id="c-'+k+'" type="range" min="0" max="100"></label>').join('')}
      ${button('audition','headphones','Hear sound')}${button('reset','rotate-ccw','','Reset sound')}
    </div>
    <div id="c-importer" hidden><label>MIDI part<select id="c-part"></select></label><span id="c-message"></span>${button('load',null,'Load part','Replace current pattern with selected MIDI part','line')}</div>
    <div class="c-strip c-actions">
      <input type="file" hidden id="c-file" accept=".mid,.midi,audio/midi">
      ${button('import','upload','Import MIDI')}${button('export','download','Export MIDI')}
      ${source?button('blank','plus','New part','Start a blank part at this tempo'):''}
      <div class="grow"></div>
      ${source?check('new','Add as new track'):check('here','At playhead')}
      ${button('apply','check',source?'Apply pattern':'Add track',source?'Apply pattern':'Add track','primary')}
    </div>
  </section>`,true)
  dialog.classList.add('compose')
  const root=$('#composer'),field=k=>root.querySelector('#c-'+k),op=k=>root.querySelector('[data-compose="'+k+'"]')
  const rows=field('rows'),board=field('board')
  function guard(fn){
    return (...args)=>{
      if(!root.isConnected||!dialog.open)return
      $('#error').hidden=true
      try{fn(...args)}catch(e){draw();error(e)}
    }
  }
  function number(k){
    const el=field(k)
    if(!el.value||!el.checkValidity())throw Error('Enter a value between '+el.min+' and '+el.max+'.')
    return +el.value
  }
  function release(){
    cancelAnimationFrame(frame)
    engine.pause();engine.buffers.delete(key)
    if(engine.native)engine.retainSources()
    playing=false
    op('play').innerHTML=icon('play')+'Play'
    op('play').setAttribute('aria-pressed','false')
  }
  function pause(){
    if(playing)cursor=clamp(engine.position/seconds(1)-lead,0,p.bars*bar)
    release()
    clock()
  }
  function restore(){
    release();engine.update(audible(),live());engine.seek(position)
  }
  dialog.addEventListener('close',restore,{once:true})
  function clock(){
    const at=Math.max(0,cursor),local=at-page*bar
    field('clock').textContent=cursor<0?'Count '+Math.ceil(-cursor/beat):fmt(seconds(at))
    field('head').hidden=local<0||local>bar
    field('head').style.left='calc(var(--key) + (100% - var(--key) - var(--rail)) * '+clamp(local/bar,0,1)+')'
  }
  function follow(){
    if(!playing)return
    cursor=engine.position/seconds(1)-lead
    const current=clamp(Math.floor(cursor/bar),0,p.bars-1)
    if(current!==page&&!dragNote){page=current;point=0;selected=-1;draw()}
    clock()
    if(engine.playing)frame=requestAnimationFrame(follow)
    else{release();cursor=0;clock()}
  }
  function playBuffer(b,start,cycle,onReady){
    release()
    engine.buffers.set(key,b)
    const track=record('Pattern',key,null,0,b.duration,0,0)
    engine.play({tracks:[track],master:0,limit:false},start,cycle).then(()=>{
      if(engine.buffers.get(key)===b)onReady?.()
    }).catch(e=>{if(engine.buffers.get(key)===b){release();error(e)}})
  }
  function preview(){
    if(playing)return pause()
    if(cursor<0||cursor>=p.bars*bar)cursor=0
    const count=field('count').checked&&cursor===0
    lead=count?bar:0
    const b=I.synth(p,engine.ctx,{click:field('click').checked,count})
    // Defer engaging the loop until the count-in finishes. Both engines
    // otherwise seek immediately to the loop start, skipping the count.
    const cycle=field('loop').checked&&!count?[0,b.duration]:null
    playBuffer(b,seconds(cursor),cycle,()=>{
      if(count&&field('loop').checked){
        const watch=()=>{
          if(!playing)return
          if(engine.position>=seconds(bar)){engine.update({tracks:[record('Pattern',key,null,0,b.duration,0,0)],master:0,limit:false},[seconds(bar),b.duration]);follow()}
          else if(engine.playing){cursor=engine.position/seconds(1)-lead;clock();frame=requestAnimationFrame(watch)}
          else pause()
        }
        watch()
      }else follow()
    })
    playing=true
    op('play').innerHTML=icon('pause')+'Pause'
    op('play').setAttribute('aria-pressed','true')
  }
  function hear(note){
    if(playing)return
    const demo={...p,bars:1,bpm:240,notes:[{...note,at:0,len:beat}],volume:[],pan:[]}
    playBuffer(I.synth(demo,engine.ctx),0,null)
  }
  function change(fn,focus=false){
    const resume=playing&&engine.position>=seconds(lead)
    pause()
    const next=copy(p)
    fn(next)
    I.validate(next)
    if(JSON.stringify(next)!==JSON.stringify(p)){
      back.push(p);if(back.length>60)back.shift()
      p=next;ahead=[]
    }
    page=clamp(page,0,p.bars-1)
    cursor=clamp(cursor,0,p.bars*bar)
    draw(focus)
    if(resume)preview()
  }
  function history(prev){
    const from=prev?back:ahead
    if(!from.length)return
    pause();(prev?ahead:back).push(p);p=from.pop()
    page=Math.min(page,p.bars-1);cursor=page*bar;selected=-1;point=0;draw(true)
  }
  function automation(){
    const start=page*bar,end=start+bar
    const points=p[lane].filter(x=>x.at>=start&&x.at<=end)
    const value=I.valueAt(p,lane,start+point)
    field('tick').value=point;field('value').value=Math.round(value)
    op('drop').disabled=!points.some(x=>x.at===point+start)
    const xy=x=>(x.at-start)/bar*1000+','+(127-x.value)
    const path=[{at:start,value:I.valueAt(p,lane,start)},...points,{at:end,value:I.valueAt(p,lane,end)}]
    field('curve').innerHTML='<title>Click to place or select a point</title><polyline points="'+path.map(xy).join(' ')+'"/>'+points.map(x=>'<ellipse data-point="'+(x.at-start)+'" cx="'+(x.at-start)/bar*1000+'" cy="'+(127-x.value)+'" rx="10" ry="13" class="'+(x.at===start+point?'active':'')+'"/>').join('')
    field('value').title=lane==='pan'?'0 left · 64 center · 127 right':'0 silent · 127 full'
  }
  function updatePoint(drop=false,oldTick=null){
    point=number('tick')
    const at=page*bar+point,value=number('value')
    change(next=>{
      next[lane]=next[lane].filter(x=>x.at!==at&&x.at!==oldTick)
      if(!drop)next[lane].push({at,value})
      next[lane].sort((a,b)=>a.at-b.at)
    })
  }
  function inspect(){
    const note=p.notes[selected],drums=p.voice==='drums'
    field('selected').textContent=note?title(note.key):'New note'
    field('key').value=note?.key??(drums?36:p.voice==='bass'?36:60)
    field('at').value=note?note.at-page*bar:clamp(Math.floor(cursor/step)*step-page*bar,0,bar-step)
    field('len').value=note?.len??step
    field('vel').value=note?.vel??velocity
    op('remove').disabled=!note
    field('hint').textContent=drums?'Tap to toggle · Shift for accent · Ctrl to select':'Drag to move or stretch · Right-click to erase'
    rows.querySelectorAll('.c-note').forEach(el=>{
      const chosen=+el.dataset.note===selected
      el.classList.toggle('chosen',chosen)
      el.setAttribute('aria-pressed',String(chosen))
    })
  }
  function showSound(k){
    const f=field(k),s=f.disabled?'Off':f.value+'%'
    field(k+'Value').textContent=s
    f.setAttribute('aria-valuetext',s)
  }
  for(const key of ['tone','attack','depth'])field(key).oninput=()=>showSound(key)
  function draw(center=false){
    const drums=p.voice==='drums',start=page*bar,end=start+bar
    for(const k of ['voice','bpm','bars','tone','attack','depth'])field(k).value=p[k]
    field('depth').disabled=drums
    for(const k of ['tone','attack','depth'])showSound(k)
    field('counts').textContent=p.notes.length+(drums?' hit':' note')+(p.notes.length===1?'':'s')+' · '+fmt(seconds(p.bars*bar))
    field('kind').textContent=drums?'Drum steps':'Piano roll'
    field('page').innerHTML=Array.from({length:p.bars},(_,i)=>'<option value="'+i+'">Bar '+(i+1)+'</option>').join('')
    field('page').value=page
    op('prev').disabled=!page;op('next').disabled=page===p.bars-1
    op('duplicate').disabled=p.bars===64
    op('undo').disabled=!back.length;op('redo').disabled=!ahead.length
    op('apply').disabled=op('export').disabled=!p.notes.length
    const pitches=drums?[...new Set([49,51,46,42,45,39,38,36,...p.notes.map(n=>n.key)])]:Array.from({length:128},(_,i)=>127-i)
    const notes=new Map()
    p.notes.forEach((n,i)=>{
      if(n.at>=end||n.at+n.len<=start)return
      const x=Math.max(n.at,start),w=Math.min(n.at+n.len,end)-x
      const label=title(n.key)+' at tick '+n.at+' velocity '+n.vel
      const content=drums?(n.vel>=115?'•':''):'<span>'+title(n.key)+'</span>'
      const el='<button data-note="'+i+'" aria-label="'+label+'" title="'+label+' · '+n.len+' ticks" class="c-note" style="left:'+(x-start)/bar*100+'%;width:'+w/bar*100+'%;--strength:'+(n.vel/127)+'">'+content+'<i></i></button>'
      notes.set(n.key,(notes.get(n.key)||'')+el)
    })
    board.classList.toggle('drums',drums)
    board.style.setProperty('--cell',step/bar*100+'%')
    field('beats').lastElementChild.innerHTML=Array.from({length:bar/step},(_,i)=>'<button data-seek="'+i*step+'" aria-label="Seek to tick '+i*step+'">'+(i*step%beat===0?1+i*step/beat:'·')+'</button>').join('')
    const old=rows.scrollTop
    const key=p.notes[selected]?.key??p.notes[0]?.key??(p.voice==='bass'||drums?36:60)
    rows.innerHTML=pitches.map(k=>'<div class="c-row '+(!drums&&title(k).includes('♯')?'sharp':'')+'"><button tabindex="'+(key===k?0:-1)+'" data-hear="'+k+'" aria-label="Hear '+title(k)+'">'+title(k)+'</button><div data-pitch="'+k+'">'+(notes.get(k)||'')+'</div></div>').join('')
    board.style.setProperty('--rail',(rows.offsetWidth-rows.clientWidth)+'px')
    rows.scrollTop=center?rows.querySelector('[data-pitch="'+key+'"]').parentNode.offsetTop-rows.clientHeight/2:old
    inspect();automation();clock()
  }
  function setPage(index){
    page=clamp(index,0,p.bars-1);point=0;selected=-1
    jump(0);draw()
  }
  function jump(local){
    cursor=page*bar+local
    if(playing)engine.seek(seconds(lead+cursor))
    clock()
  }
  function add(note){
    note.len=Math.min(note.len,p.bars*bar-note.at)
    selected=p.notes.length
    change(next=>next.notes.push(note))
    hear(note)
  }
  function remove(i){
    selected=-1;change(next=>next.notes.splice(i,1))
  }
  function revise(note,center=false){
    note.at=clamp(note.at,0,p.bars*bar-1)
    note.len=clamp(note.len,1,p.bars*bar-note.at)
    note.key=clamp(note.key,0,127)
    page=Math.floor(note.at/bar)
    change(next=>next.notes[selected]=note,center)
  }
  function readNote(){
    return {key:number('key'),vel:number('vel'),at:page*bar+number('at'),len:number('len')}
  }
  function duplicate(){
    const from=page*bar,at=p.bars*bar
    selected=-1;point=0
    change(next=>{
      next.bars++
      for(const n of p.notes)if(n.at>=from&&n.at<from+bar)next.notes.push({...n,at:n.at-from+at,len:Math.min(n.len,from+bar-n.at)})
      for(const k of Object.keys(I.lanes)){
        if(!next[k].length)continue
        // Anchor the old endpoint before drawing new ramps in the copy.
        if(next[k].at(-1).at!==at)next[k].push({at,value:Math.round(I.valueAt(p,k,at))})
        next[k].push({at:at+1,value:Math.round(I.valueAt(p,k,from))})
        for(const x of p[k])if(x.at>from+1&&x.at<=from+bar)next[k].push({...x,at:x.at-from+at})
      }
    })
    setPage(p.bars-1)
  }
  function load(){
    const next=I.validate(parts[+field('part').value].pattern)
    page=0;cursor=0;selected=-1;point=0
    change(draft=>Object.assign(draft,copy(next)),true)
  }
  field('file').onchange=async e=>{
    const file=e.target.files[0]
    if(!file)return
    e.target.value=''
    try{
      if(file.size>2**21)throw Error('Choose a MIDI file up to 2 MB.')
      const result=I.parseMidi(new Uint8Array(await file.arrayBuffer()))
      if(!root.isConnected||!dialog.open)return
      parts=result.parts
      field('part').innerHTML=parts.map((part,i)=>'<option value="'+i+'">'+part.label+'</option>').join('')
      field('importer').hidden=false
      field('message').textContent=(result.changes?'First tempo only. ':'')+'Load one part in 4/4. Undo restores your notes.'
      if(parts.length===1&&!p.notes.length)load()
    }catch(e){if(root.isConnected&&dialog.open)error(e)}
  }
  async function apply(){
    pause();canEdit()
    const replacement=original&&!field('new').checked
    if(!replacement&&mix.tracks.length>=64)throw Error('Use up to 64 tracks per session.')
    const pattern=copy(p),buffer=I.synth(pattern,engine.ctx),stats=measure(buffer),mId=id()
    const name=I.voices[pattern.voice],next=copy(mix)
    let track
    if(replacement){
      track=next.tracks.find(t=>t.id===original.id)
      const full=Math.abs(track.out-media.get(track.media).buffer.duration)<.0001
      track.out=full?buffer.duration:Math.min(buffer.duration,track.out)
      if(span(track)<.001||track.fadeIn+track.fadeOut>span(track))throw Error('The new pattern is too short for the trim or fades. Add it as a new track.')
      track.media=mId;track.stats=stats
    }else{
      track=record(name,mId,stats,0,buffer.duration,field('here')?.checked?position:0,next.tracks.length)
      next.tracks.push(track)
    }
    if(end(track)>1200)throw Error('Keep the song under 20 minutes.')
    const raw=await engine.wav(buffer).arrayBuffer()
    if(!root.isConnected||!dialog.open)return
    if(session!==mix||JSON.stringify(pattern)!==JSON.stringify(p))throw Error('The pattern or mix changed. Review and apply again.')
    const used=activeMedia(next)
    let bytes=raw.byteLength
    for(const [k,asset] of used)if(k!==mId)bytes+=asset.raw.byteLength
    if(used.size>64||bytes>MEDIA_BUDGET)throw Error('Reduce the pattern length or project media before adding this track.')
    canEdit()
    media.set(mId,{name:name+'.wav',pattern,raw,buffer,stats})
    engine.buffers.set(mId,buffer)
    dialog.removeEventListener('close',restore)
    restore();dialog.close()
    if(!replacement){loop=false;range=[0,Math.max(...next.tracks.map(end))]}
    commit(replacement?'edit pattern':'add instrument',next,track.id)
    if(!replacement)zoomTo(1)
  }
  const actions={
    undo:()=>history(true),redo:()=>history(false),play:preview,rewind:()=>{pause();setPage(0)},
    prev:()=>setPage(page-1),next:()=>setPage(page+1),duplicate,
    quantize:()=>{selected=-1;change(next=>{
      for(const n of next.notes){
        n.at=Math.min(next.bars*bar-step,Math.round(n.at/step)*step)
        n.len=Math.min(n.len,next.bars*bar-n.at)
      }
    })},
    clear:()=>{selected=-1;change(next=>next.notes=next.notes.filter(n=>Math.floor(n.at/bar)!==page))},
    add:()=>add(readNote()),remove:()=>remove(selected),
    set:()=>updatePoint(),drop:()=>updatePoint(true),
    reset:()=>change(next=>{for(const k of ['tone','attack','depth'])next[k]=I.blank()[k]}),
    blank:()=>{
      pause();selected=-1;page=0;point=0;cursor=0
      field('new').checked=true
      op('apply').innerHTML=icon('check')+'Add track'
      op('apply').setAttribute('aria-label','Add track')
      change(next=>Object.assign(next,I.blank(p.bpm)),true)
    },
    audition:()=>{pause();hear(readNote())},
    import:()=>field('file').click(),load,
    export:()=>download(new Blob([I.midi(p)],{type:'audio/midi'}),cleanName(project.name+' '+I.voices[p.voice])+'.mid'),
    apply:()=>apply().catch(error)
  }
  root.onclick=guard(e=>{
    const b=e.target.closest('button')
    if(!b)return
    if(b.dataset.compose)actions[b.dataset.compose]()
    if(b.dataset.seek!=null){jump(+b.dataset.seek);selected=-1;inspect()}
    if(b.dataset.hear!=null){
      const k=+b.dataset.hear
      selected=-1;inspect();field('key').value=k
      hear({key:k,vel:velocity})
    }
    if(b.dataset.note!=null&&e.detail===0){
      selected=+b.dataset.note
      const start=Math.floor(p.notes[selected].at/bar)
      if(page!==start){page=start;draw(true)}
      else inspect()
      hear(p.notes[selected])
    }
  })
  root.onchange=guard(e=>{
    const k=e.target.id.slice(2)
    if(k==='voice'){selected=-1;change(next=>next.voice=e.target.value,true)}
    if(k==='step'){step=number('step');draw()}
    if(k==='page')setPage(number('page'))
    if(k==='lane'){lane=e.target.value;automation()}
    if(k==='tick'){point=number(k);automation()}
    if(['loop','click','count'].includes(k)&&playing){pause();preview()}
    if(['bpm','attack','tone','depth'].includes(k))change(next=>next[k]=number(k))
    if(k==='bars'){
      const bars=number(k),end=bars*bar
      if(bars<p.bars&&(p.notes.some(n=>n.at+n.len>end)||Object.keys(I.lanes).some(l=>p[l].some(x=>x.at>end)))&&!confirm('Remove notes and automation beyond bar '+bars+'? You can undo this edit.'))return draw()
      selected=-1
      change(next=>{
        next.bars=bars;next.notes=next.notes.filter(n=>n.at<end)
        next.notes.forEach(n=>n.len=Math.min(n.len,end-n.at))
        for(const l of Object.keys(I.lanes))next[l]=next[l].filter(x=>x.at<=end)
      })
    }
    if(k==='vel')velocity=number(k)
    if(['key','vel','len','at'].includes(k)&&selected>=0)revise(readNote(),k==='key')
    if(k==='new'){
      const label=e.target.checked?'Add track':'Apply pattern'
      op('apply').innerHTML=icon('check')+label
      op('apply').setAttribute('aria-label',label)
    }
  })
  const curve=field('curve')
  function curvePosition(e){
    const box=curve.getBoundingClientRect()
    return {
      tick:clamp(Math.round((e.clientX-box.left)/box.width*bar/step)*step,0,bar),
      value:clamp(Math.round(127*(1-(e.clientY-box.top)/box.height)),0,127)
    }
  }
  curve.onpointerdown=guard(e=>{
    if(e.button!==0)return
    const {tick,value}=curvePosition(e)
    if(e.target.dataset.point==null){
      field('tick').value=tick;field('value').value=value
      updatePoint()
    }else{
      point=+e.target.dataset.point;automation()
      dragPoint={id:e.pointerId,x:e.clientX,y:e.clientY,at:page*bar+point}
      curve.setPointerCapture(e.pointerId)
    }
  })
  curve.onpointermove=e=>{
    const d=dragPoint
    if(!d||d.id!==e.pointerId||Math.hypot(e.clientX-d.x,e.clientY-d.y)<3)return
    const {tick,value}=curvePosition(e)
    field('tick').value=tick;field('value').value=value
    const el=curve.querySelector('.active')
    if(el){el.setAttribute('cx',1000*tick/bar);el.setAttribute('cy',127-value)}
    d.moved=true
  }
  curve.onpointerup=guard(e=>{
    const d=dragPoint
    if(!d||d.id!==e.pointerId)return
    dragPoint=null
    if(d.moved&&Math.abs(d.at-page*bar-point)<.001)updatePoint(false,d.at)
  })
  curve.onpointercancel=()=>{dragPoint=null;automation()}
  rows.oncontextmenu=guard(e=>{
    e.preventDefault()
    const b=e.target.closest('[data-note]')
    if(b)remove(+b.dataset.note)
  })
  rows.onpointerdown=guard(e=>{
    const row=e.target.closest('[data-pitch]'),b=e.target.closest('[data-note]')
    if(!row||e.button!==0)return
    e.preventDefault()
    rows.focus({preventScroll:true})
    const box=row.getBoundingClientRect(),drums=p.voice==='drums'
    const at=page*bar+clamp(Math.floor((e.clientX-box.left)/box.width*bar/step)*step,0,bar-step)
    const key=+row.dataset.pitch
    if(b){
      selected=+b.dataset.note
      const n=p.notes[selected]
      if(e.shiftKey)return revise({...n,vel:n.vel>=115?90:127})
      if(drums&&!e.ctrlKey)return remove(selected)
      if(n.at<page*bar){setPage(Math.floor(n.at/bar));selected=+b.dataset.note}
      inspect();hear(n)
    }else{
      add({key,at,len:step,vel:e.shiftKey?127:velocity})
    }
    if(drums)return
    const n=p.notes[selected]
    dragNote={id:e.pointerId,x:e.clientX,y:e.clientY,width:box.width,height:box.height,
      resize:!b||e.target.tagName==='I',note:n,el:rows.querySelector('[data-note="'+selected+'"]')}
    rows.setPointerCapture(e.pointerId)
  })
  rows.onpointermove=e=>{
    const d=dragNote
    if(!d||d.id!==e.pointerId)return
    const dx=Math.round((e.clientX-d.x)/d.width*bar/step)*step
    const dy=Math.round((e.clientY-d.y)/d.height)
    const n={...d.note}
    if(d.resize)n.len=clamp(n.len+dx,1,p.bars*bar-n.at)
    else{n.at=clamp(n.at+dx,page*bar,(page+1)*bar-1);n.key=clamp(n.key-dy,0,127)}
    d.el.style.left=(n.at-page*bar)/bar*100+'%'
    d.el.style.width=Math.min(n.len,(page+1)*bar-n.at)/bar*100+'%'
    d.el.style.transform='translateY('+((d.note.key-n.key)*d.height)+'px)'
    d.next=n
  }
  rows.onpointerup=guard(e=>{
    const d=dragNote
    if(!d||d.id!==e.pointerId)return
    dragNote=null
    if(d.next)revise(d.next)
  })
  rows.onpointercancel=()=>{dragNote=null;draw()}
  root.onkeydown=guard(e=>{
    if(e.defaultPrevented||e.isComposing||e.keyCode===229)return
    const k=e.key.toLowerCase(),input=e.target.matches('input,select')
    if(input&&k==='enter'){e.preventDefault();e.stopPropagation();e.target.blur();return}
    if(input)return
    if(e.target.dataset.hear!=null&&['arrowup','arrowdown'].includes(k)){
      e.preventDefault()
      const next=e.target.parentNode[k==='arrowup'?'previousElementSibling':'nextElementSibling']?.firstElementChild
      if(next){
        e.target.tabIndex=-1;next.tabIndex=0
        next.focus();next.click()
      }
    }
    else if((e.ctrlKey||e.metaKey)&&k==='z'){e.preventDefault();history(!e.shiftKey)}
    else if(k===' '&&e.target===rows){e.preventDefault();preview()}
    else if(selected>=0&&['delete','backspace'].includes(k)){e.preventDefault();remove(selected)}
    else if(selected>=0&&k.startsWith('arrow')){
      e.preventDefault()
      const n={...p.notes[selected]}
      if(k==='arrowup'||k==='arrowdown')n.key+=k==='arrowup'?1:-1
      else n[e.shiftKey?'len':'at']+=(k==='arrowleft'?-1:1)*(e.altKey?1:step)
      revise(n,true);rows.focus({preventScroll:true})
    }
  })
  draw(true)
}
