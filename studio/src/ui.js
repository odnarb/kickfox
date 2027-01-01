function clipSave(){
  const t=copy(channel()),title=getField('clip')
  if(!title)throw Error('Enter a clip name.')
  for(let k of ['start','in','out','fadeIn','fadeOut']){
    const value=getField(k)
    if(!value||!Number.isFinite(+value)||+value<0)throw Error('Clip times must be positive or zero.')
    if(rnd(t[k])!==+value)t[k]=+value
  }
  const total=engine.buffers.get(t.media).duration
  if(t.in+.01>t.out||t.out>total||end(t)>1200)throw Error('Source out must follow source in and stay within '+rnd(total)+' s. Keep the song under 20 minutes.')
  if(t.fadeIn+t.fadeOut>span(t)+.000001)throw Error('Fades must fit inside the clip.')
  t.name=title;edit('clip settings',(_,x)=>Object.assign(x,t))
}
function split(){
  const p=engine.position,t=channel()
  if(!t||p<t.start+.01||p>end(t)-.01)throw Error('Place the playhead inside the selected clip.')
  if(mix.tracks.length>=64)throw Error('Use up to 64 clips per song.')
  if(p<t.start+t.fadeIn||p>end(t)-t.fadeOut)throw Error('Move outside the fade before splitting.')
  const key=id()
  edit('split '+t.name,(n,a)=>{
    const b={...a,start:p,in:a.in+p-a.start,id:key,fadeIn:0,name:(a.name.slice(0,500)+' · 2')}
    a.out=b.in;a.fadeOut=0;n.tracks.splice(n.tracks.indexOf(a)+1,0,b)
  },key)
}
function help(){
  modal('Studio shortcuts','<div class="keys">'+[['1 / 2','Arrange or Mixer'],['Space','Play or pause'],['L','Toggle loop'],['S','Split selected clip'],['A / B','Reference or working mix'],['← / →','Seek by one second'],['Shift + drag','Move without snapping'],['+ / − / F','Zoom in, out or fit'],['Ctrl D / Delete','Duplicate or remove a clip'],['Ctrl Z / Ctrl Shift Z','Undo or redo'],['Ctrl S','Download project'],...(hasCaption?[['F11','Enter or leave immersive mode'],['Alt + Space','Windows system menu']]:[]),['Esc','Close a menu or dialog, cancel a drag, leave immersive mode or hide the assistant']].map(([k,d])=>'<div><kbd>'+k+'</kbd>'+d+'</div>').join('')+'</div><p>Drag the ruler to loop a range. Drag the clip body to move it, the side grips to trim it, or the top dots to fade. Use the Clip timing tab for exact values. Drag a knob vertically or use arrow keys. Double-click to reset.</p><p>Quick tools use rules. Choose Codex and enable the current song to ask for a mix. You decide which changes to keep. A stereo mix has one set of controls. Import separate stems to adjust instruments independently.</p><p>Demo excerpts from Foxfire by Arc Relay, a Kickfox original. No source is overwritten. Save a project to keep audio with your edits.</p><details><summary>License notices</summary><pre>'+esc($('#licenses').textContent)+'</pre></details>')
}
function fixOrder(idx){
  const rows=$$('#dialog .listrow')
  if(!idx)return
  const [item]=importBatch.splice(idx,1);importBatch.splice(idx-1,0,item)
  rows[idx-1].before(rows[idx])
  $$('#dialog .listrow').forEach((r,i)=>r.querySelectorAll('[data-index]').forEach(b=>{
    b.dataset.index=i
    if(b.dataset.act==='orderUp')b.disabled=i===0
  }))
}
function toggleDock(){
  const hidden=$('#app').classList.toggle('hiddenPanel')
  if(proposal)$('#reviewCount').hidden=!hidden
  if(hidden)(hasCaption?$('.reopen'):$('#connect')).focus({preventScroll:true})
  else{
    const log=$('.chatLog')
    if(log)log.onscroll()
    $('#aside [data-page][aria-pressed=true]')?.focus({preventScroll:true})
  }
}
function switchDock(page){
  if(page==='quick'||page==='ai'){
    if(proposal||incoming)return
    if(asidePage==='chat')request=''
    agentMode=page;assistantError=''
    if(linkEnabled&&page==='ai')page='chat'
  }
  asidePage=page;drawAside()
  $('#aside [data-page="'+page+'"]')?.focus({preventScroll:true})
}
async function act(b,op=b.dataset.act){
  const i=+b.dataset.index,k=b.closest('[data-track]')?.dataset.track
  if(!ready&&!['recover','originalDemo','close'].includes(op))return
  switch(op){
    case 'close':dialog.close();break
    case 'project':projectMenu();break
    case 'more':toggleMore();break
    case 'leaveImmersive':windowAction('exit');break
    case 'inspector':$('#desk').classList.toggle('compactDesk');drawTop();break
    case 'joinFocus':if(zoom>1)zoomTo(1);else if(focusJoin(transitionPair()||overlapPair()))redraw();break
    case 'compose':openComposer();break
    case 'record':await openRecording();break
    case 'recoverTakes':await recoverTakes();break
    case 'produce':openProduction();break
    case 'rename':if(!getField('title'))throw Error('Give the song a name.');project.name=getField('title');project.artist=getField('artist');dialog.close();redraw();saveSoon();break
    case 'open':$('#openFile').click();break
    case 'new':await replaceSession(()=>install(freshSession('Untitled','',[]),new Map()));break
    case 'demo':await replaceSession(demo);break
    case 'save':await saveFile();break
    case 'resetChannel':edit('channel processing',n=>resetProcessing(n.tracks.find(t=>t.id===mixerTrack)));break
    case 'limiter':openProcessor('limiter');break
    case 'workspace':setWorkspace(b.dataset.view);break
    case 'connect':
      if(b.id==='connect'&&$('#app').classList.contains('hiddenPanel'))toggleDock()
      else connectionDialog()
      break
    case 'enableLink':await enableLink();break
    case 'disableLink':await revokeLink();connectionDialog();break
    case 'auditionOffer':auditionOffer();break
    case 'dismissOffer':dismissOffer();break
    case 'soloClear':edit('clear solos',m=>m.tracks.forEach(t=>t.solo=false));break
    case 'allUnmute':edit('unmute all',m=>m.tracks.forEach(t=>t.mute=false));break
    case 'openChannel':selectMixer(k);break
    case 'overlapListen':auditionOverlap();break
    case 'addTrack':importAsTrack=true;$('#importFiles').click();break
    case 'import':
      if(window.kickfoxCaption&&!navigator.userActivation.isActive&&!dialog.open){
        modal('Import audio','<div class="actions">'+btn('import','plus','Choose audio files','primary')+'</div>');break
      }
      if(dialog.open)dialog.close()
      importAsTrack=false;$('#importFiles').click();break
    case 'auditionFile':{
      stopFile()
      const buffer=importBatch[i].buffer
      auditionSource=engine.audition(buffer)
      tip('Auditioning the first six seconds');break
    }
    case 'orderUp':fixOrder(i);break
    case 'place':place();break
    case 'export':exportDialog();break
    case 'render':await renderFile();break
    case 'phone':phone(i);break
    case 'playlist':{
      const x=project.exports[i],key='studio-'+id()
      const content={format:'personal-music-library',version:1,exportedAt:new Date().toISOString(),tracks:[{id:key,title:x.title,artist:x.artist}],playlists:[{name:(project.name+' · Studio').slice(0,50).trim(),ids:[key]}],favorites:[]}
      download(new Blob([JSON.stringify(content)],{type:'application/json'}),'Kickfox-Playlist.json');break
    }
    case 'confirmPhone':project.exports[i].checked=true;saveSoon();dialog.close();tip('Listening check recorded for this export.');break
    case 'versions':versions();break
    case 'decisions':revisit();break
    case 'viewPass':{
      const t=chatTurns.find(t=>t.id===b.dataset.turnId)
      revisit(project.passes?.indexOf(t?.pass)??-1);break
    }
    case 'viewTurn':{
      switchDock('chat')
      const row=$$('.chatTurn').find(el=>el.dataset.turn===b.dataset.turnId)
      row?.scrollIntoView({block:'center'});row?.querySelector('[data-act=viewPass]')?.focus({preventScroll:true})
      break
    }
    case 'dockTab':switchDock(b.dataset.page);break
    case 'askReview':switchDock('chat');$('.chatComposer textarea')?.focus({preventScroll:true});break
    case 'meterScope':toggleMeterScope();break
    case 'returnReview':switchDock('review');break
    case 'latest':chatScroll();$('#request')?.focus({preventScroll:true});break
    case 'toggleOne':toggleOne(i);break
    case 'versionSave':saveVersion();break
    case 'useRef':reference=i;dialog.close();listenA=true;sync();break
    case 'resume':{
      const v=project.versions[i];dialog.close();listenA=false;sync();commit('restore '+v.name,copy(v.mix));break
    }
    case 'help':help();break
    case 'settings':await openAudioSettings();break
    case 'play':await play();break
    case 'start':seek(0);break
    case 'stop':engine.pause();seek(live()?.[0]||0);break
    case 'time':modal('Go to time',field('Minutes and seconds','time',fmt(engine.position),false,'autofocus')+'<p>End of song · '+fmt(dur())+'</p><div class="actions">'+btn('seek','','Go','primary')+'</div>');$('#f-time').select();break
    case 'seek':seek(readTime(getField('time')));dialog.close();break
    case 'range':modal('Loop selection','<div class="two">'+field('Start','from',fmt(range[0]),false,'autofocus')+field('End','to',fmt(range[1]))+'</div><p>Enter seconds or a time like 0:17.50. Drag across the ruler to set a range.</p><div class="actions">'+btn('whole','','Full song','line')+btn('rangeSet','repeat-2','Loop selection','primary')+'</div>');break
    case 'whole':range=[0,dur()];loop=false;sync();dialog.close();break
    case 'rangeSet':{
      const start=readTime(getField('from')),stop=readTime(getField('to'))
      if(stop<=start+.009||stop>dur()+.005||start>=dur())throw Error('Choose a range inside the song.')
      range=[start,Math.min(stop,dur())];loop=true;sync();engine.seek(start);dialog.close();break
    }
    case 'loop':toggleLoop();break
    case 'zoomout':zoomTo(zoom/2);break
    case 'zoomin':zoomTo(zoom*2);break
    case 'fit':zoomTo(1);break
    case 'snap':snap=!snap;drawTop();tip(snap?'Snap to 100 ms':'Free movement');break
    case 'undo':historyMove(true);break
    case 'redo':historyMove(false);break
    case 'select':selectTrack(k);break
    case 'mute':case 'solo':edit(op+' track',n=>{const track=n.tracks.find(t=>t.id===k);track[op]=!track[op]});break
    case 'split':split();break
    case 'dup':{
      if(mix.tracks.length>=64||end(channel())+span(channel())>1200)throw Error('Use up to 64 clips and 20 minutes.')
      const key=id();edit('duplicate clip',(n,t)=>n.tracks.splice(n.tracks.indexOf(t)+1,0,{...t,name:(t.name+' copy').slice(0,512),id:key,start:end(t)}),key);break
    }
    case 'delete':edit('remove '+channel().name,n=>n.tracks=n.tracks.filter(t=>t.id!==selection));break
    case 'panel':toggleDock();break
    case 'tab':inspector=b.dataset.tab;drawInspector();break
    case 'clipSave':clipSave();break
    case 'reset':edit('reset '+inspector,(n,t)=>{
      if(inspector==='master'){n.master=0;n.limit=false;forgetControls(n,limitParams)}
      else if(inspector==='clip'){t.fadeIn=t.fadeOut=0}
      else {resetProcessing(t);t.pan=t.gain=0}
    });break
    case 'analyze':{
      const panel=$('#analysis');panel.textContent='Measuring…';b.disabled=true
      try{const stats=KFMeter.loudness(await engine.render(copy(audible())));panel.textContent=(stats.lufs==null?'No loudness reading':stats.lufs.toFixed(1)+' LUFS')+' · '+stats.peak.toFixed(1)+' dBFS peak'}
      finally{b.disabled=false}break
    }
    case 'a':compare(true);break
    case 'b':compare(false);break
    case 'quick':case 'ai':switchDock(op);break
    case 'demoPass':foxfirePass();break
    case 'fineTune':fineTune(i);break
    case 'resetValue':$('#f-adjust').value=proposal.edits[i].suggested;break
    case 'tuneValue':setTune(i);break
    case 'reviewScope':{
      if(loop){loop=false;sync();engine.seek(0)}
      else {if(proposal.focus)range=proposal.focus.slice();loop=true;sync();engine.seek(range[0])}
      if(!engine.playing)await play();break
    }
    case 'automix':localPlan('Mix the session');break
    case 'suggest':localPlan(b.dataset.q);break
    case 'keep':proposalFinish(true);break
    case 'reject':proposalFinish(false);break
    case 'measureAB':await measureAB();break
    case 'stopChat':await stopChat();break
    case 'fillMeasure':
      request='Measure the current mix. Report integrated LUFS, sample peak, estimated true peak and tonal balance. Leave the mix unchanged.'
      $('#request').value=request;$('#request').focus();break
    case 'fillRegion':
      request='Inspect the passage from '+range[0]+' to '+Math.min(range[0]+60,range[1])+' seconds. Check peaks, dynamics and mono compatibility. If clips overlap, compare their bass and possible cancellation. Leave the mix unchanged.'
      $('#request').value=request;$('#request').focus();break
    case 'copyCodex':$('#chatMenu').open=false;$('#chatMenu summary').focus();await copyCodexPrompt();break
    case 'mastering':await openMastering();break
    case 'send':await sendRequest();break
    case 'cancelAI':agentAbort?.abort();agentAbort=null;drawAside();break
    case 'fillJoin':case 'fillSession':
      request=op==='fillJoin'?'Blend the first join. Set fadeOut and fadeIn to the overlap in seconds. Leave all other settings alone.':
        'Mix and master the whole session. Balance levels, blend the joins and adjust EQ, compression and stereo space where needed. Preserve dynamics.'
      $('#request').value=request;$('#request').focus();break
    case 'parse':{
      if(pasteContext!==JSON.stringify(mix))throw Error('Mix changed. Copy a new request before previewing edits.')
      proposalStart({...KFGuide.parse(typedReply,mix,selection),source:'Pasted AI edits'});break
    }
  }
}
document.addEventListener('click',e=>{
  if(!e.target.closest('#chatMenu')&&$('#chatMenu')?.open)$('#chatMenu').open=false
  const b=e.target.closest('button[data-act]')
  if(!b||b.disabled)return
  e.preventDefault()
  const owner=b.closest('#aside,#compare,#inspect,#console,#bar,#timeline')
  const hadFocus=b===document.activeElement,track=b.closest('[data-track]')?.dataset.track
  const attrs=['act','page','tab','index','q'].filter(k=>b.dataset[k]!=null).map(k=>'[data-'+k+'="'+CSS.escape(b.dataset[k])+'"]').join('')
  act(b).then(()=>{
    if(!owner||!hadFocus||b.isConnected||dialog.open||document.activeElement!==document.body)return
    const scope=track?owner.querySelector('[data-track="'+CSS.escape(track)+'"]'):owner
    const target=scope?.querySelector('button'+attrs)
    if(target)target.focus({preventScroll:true})
    else if(owner.id==='aside'){
      const next=$('#aside .chatComposer textarea')||$('#aside [data-page][aria-pressed=true]')
      next?.focus({preventScroll:true})
    }
  }).catch(error)
})
document.addEventListener('submit',e=>e.preventDefault())
document.addEventListener('input',e=>{
  if(e.target.id==='request'){request=e.target.value;if(e.target.closest('.chatComposer'))chatDraft=request}
  if(e.target.id==='reply')typedReply=e.target.value
  if(e.target.id==='aiModel')aiModel=e.target.value
})
document.addEventListener('change',e=>{
  if(e.target.id==='passPick'){revisit(+e.target.value);$('#passPick')?.focus()}
  if(e.target.dataset.edit!=null){
    const i=+e.target.dataset.edit
    revise(i,e.target.checked)
    $('#aside [data-edit="'+i+'"]')?.focus({preventScroll:true})
  }
  if(e.target.id==='match'){proposal.match=e.target.checked;sync();$('#match')?.focus({preventScroll:true})}
})
function press(action){
  const b=$('button[data-act="'+action+'"]:not([disabled])')
  if(b)b.click()
}
window.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||!moreMenu.hidden)return
  const meta=e.ctrlKey||e.metaKey,k=e.key.toLowerCase()
  if(dialog.open){
    if(k==='enter'&&e.target.matches('input[type=text],input[type=number],input:not([type])')){e.preventDefault();dialog.querySelector('.primary,button[data-act="rename"]')?.click()}
    return
  }
  if(!ready||e.target.isContentEditable)return
  if(k==='escape'){
    if(drag)endDrag(true)
    else if(knobDrag||curveDrag){knobDrag=curveDrag=liveEdit=null;sync()}
    else if($('#chatMenu')?.open){$('#chatMenu').open=false;$('#chatMenu summary').focus()}
    else if(document.body.classList.contains('immersive'))windowAction('exit')
    else if(!$('#app').classList.contains('hiddenPanel')&&(!e.target.matches('input,select,textarea')||e.target.closest('#aside')))toggleDock()
    return
  }
  const control=e.target.matches('input[type=range],input[type=checkbox]')
  if(!control&&e.target.matches('input,select,textarea')){
    if(k==='enter'&&e.target.id==='request'&&!e.shiftKey&&!e.repeat){e.preventDefault();press('send')}
    if(k==='enter'&&e.target.closest('.clipFields'))press('clipSave')
    return
  }

  // A dial or fader keeps focus after a drag. Workspace shortcuts should
  // still work there, while text and numeric editors keep ordinary typing.
  if(!meta&&!e.altKey&&['1','2'].includes(k)){
    setWorkspace(k==='1'?'arrange':'mix');return
  }
  if(meta&&['z','y','s'].includes(k)&&control){
    e.preventDefault();if(!e.repeat)press(k==='s'?'save':k==='y'||e.shiftKey?'redo':'undo');return
  }
  if(!meta&&!e.altKey&&proposal&&['a','b'].includes(k)){
    e.preventDefault()
    if(!e.repeat){
      const controls=$$('#aside input,#aside button')
      const index=controls.indexOf(e.target)
      compare(k==='a')
      if(index>=0)$$('#aside input,#aside button')[index]?.focus({preventScroll:true})
    }
    return
  }
  if(control||e.target.closest('summary,a[href]'))return
  if(e.key==='Enter'&&e.target.classList.contains('clip')&&!frozen()){selectTrack(e.target.dataset.track);return}
  if(e.altKey)return
  if((k==='delete'||k==='backspace')&&!e.target.closest('#timeline .clip.selected,#timeline .lane.selected [data-act=select]'))return
  if(!meta&&(e.target.closest('#aside')||k===' '&&e.target.closest('button')))return
  const action=meta?({s:'save',z:e.shiftKey?'redo':'undo',y:'redo',d:'dup'}[k]):({' ':'play',home:'start',l:'loop',s:'split',delete:'delete',backspace:'delete',f:'fit','=':'zoomin','+':'zoomin','-':'zoomout',a:'a',b:'b'}[k])
  if(action){e.preventDefault();if(!e.repeat)press(action)}
  else if(!meta&&['arrowleft','arrowright'].includes(k)){e.preventDefault();seek(engine.position+(k==='arrowleft'?-1:1))}
})
$('#importFiles').onchange=e=>{const files=[...e.target.files];e.target.value='';if(files.length)prepareImports(files).catch(error)}
$('#openFile').onchange=async e=>{
  const f=e.target.files[0];e.target.value=''
  if(!f)return
  let progress
  try{
    if(f.size>460*1024**2)throw Error('This preview supports project files up to 460 MiB.')
    if(!replaceDraft('Replace this draft with the saved project?'))return
    modal('Opening project','<progress id="opening"></progress><p>Checking the project and its audio…</p>'+btn('close','','Cancel','line'))
    progress=$('#opening')
    const revision=mixRevision
    function checkOpen(){
      if(!dialog.open||!progress.isConnected||revision!==mixRevision)throw Error('Opening canceled.')
    }
    await openSnapshot(await readProject(f,checkOpen),checkOpen)
    draftProtected=false
    saveSoon();tip('Project reopened.')
  }catch(e){
    if(!progress)error(e)
    else if(dialog.open&&progress.isConnected){
      const message=['NotReadableError','NotFoundError'].includes(e.name)?
        'Studio lost access to the project file. Check the drive and try again. Your current song is intact.':e.message
      modal('Could not open project','<p role="alert">'+esc(message)+'</p>'+btn('open','folder-open','Choose another file','line'))
    }
  }
}
let dragLevels=0
window.addEventListener('dragenter',e=>{if(e.dataTransfer.types.includes('Files')&&!dialog.open){dragLevels++;$('#dragCover').hidden=false}})
window.addEventListener('dragleave',()=>{if(--dragLevels<=0){dragLevels=0;$('#dragCover').hidden=true}})
window.addEventListener('dragover',e=>e.preventDefault())
window.addEventListener('drop',e=>{
  e.preventDefault();dragLevels=0;$('#dragCover').hidden=true
  if(ready&&e.dataTransfer.files.length&&!dialog.open){importAsTrack=false;prepareImports(e.dataTransfer.files).catch(error)}
})
async function boot(){
  $('#productionActions [data-act=record]').hidden=!engine.native
  $$('[data-i]').forEach(b=>b.insertAdjacentHTML('afterbegin',icon(b.dataset.i)))
  $('#app').inert=true
  try{
    try{
      const o=await draft('get')
      if(o){
        const localId=o.recordingDraft
        await openSnapshot(o)
        if(typeof localId==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(localId))
          recordingDraftIds.set(project,localId)
      }
    }catch{draftProtected=true}
    if(!ready)await demo()
    if(draftProtected){
      statusText('Previous draft protected')
      tip('Could not open the last draft. Autosave is paused. Reopen Studio or open a saved project.')
    }
    if(window.kickfoxRecovery)try{await recoverTakes(true)}catch{tip('Could not check unfinished recordings. Retry from Project.')}
  }finally{$('#app').inert=false}
  initLink();requestAnimationFrame(animate)
  if(window.kickfoxHelperUnavailable)tip('Studio opened offline. Check the application folder to restore Codex and local tools.')
  else if(window.kickfoxTemporaryDraft)tip('This window has separate autosaves. Use Ctrl+S to keep a project file.')
  if(token)try{api=await (await bridge('status')).json();if(!proposal&&agentMode==='ai')drawAside()}catch{tip('Desktop helper unavailable. Local editing is still available.')}
}
boot().catch(e=>{statusText('Could not open audio');error(e)})
