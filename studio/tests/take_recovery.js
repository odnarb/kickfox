// Injected only into the disposable WebView2 package by take_recovery.py.
(async()=>{
  const phase=TEST_PHASE,source=TEST_DRAFT
  const check=(ok,message)=>{if(!ok)throw Error(message)}
  const until=async fn=>{
    for(let n=0;n<250;n++){
      if(fn())return
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    throw Error('Timed out: '+fn+' '+dialog.textContent.slice(-200))
  }
  const list=async()=>(await engine.request('takeList')).takes
  function verify(){
    check(mix.tracks.length===2,'Wrong number of restored tracks')
    for(const [i,t] of mix.tracks.entries()){
      const b=media.get(t.media).buffer
      check(t.name.startsWith('Input '+[1,3][i]+' ')&&t.start===1&&t.in===0&&t.out===.5,
        'Input number or position changed')
      check(b.length===24000&&b.sampleRate===48000&&b.numberOfChannels===1&&
        b.getChannelData(0).every(x=>x===(i?-.5:.25)),'Recorded PCM changed')
    }
  }

  async function restore(){
    check(!mix.tracks.length&&$('#restoreTake').textContent==='Restore tracks','Missing draft match')
    const id=(await list())[0].id
    $('#takeRecovery [data-act=close]').click()
    check(!dialog.open&&(await list())[0].id===id,'Later removed a take')
    $('#project').click()
    $('#dialog [data-act=recoverTakes]').click()
    await until(()=>dialog.open&&$('#takeRecovery'))

    // Observe the transaction boundary. A claimed take is hidden from list()
    // even while its files still exist, so also check native request ordering.
    const save=draft,request=engine.request.bind(engine)
    let committed=false,attempted=false,erased=false
    draft=async(action,value)=>{
      if(action!=='put')return save(action,value)
      attempted=true
      if(phase==='checkpoint_failure')throw Error('Simulated unavailable draft')
      await save(action,value)
      committed=true
    }
    engine.request=(op,...args)=>{
      if(op==='takeErase'){
        erased=true
        check(committed,'Deleted files before draft checkpoint')
      }
      return request(op,...args)
    }
    $('#restoreTake').click()
    await until(()=>!takeActive)
    verify()
    check(attempted,'Missing draft checkpoint')
    const snapshot=await save('get'),takes=await list()
    if(phase==='checkpoint_failure'){
      check(!erased&&takes.length===1&&takes[0].id===id&&!snapshot.mix.tracks.length,
        'Lost recovery copy or replaced the previous draft on failure')
      check(dialog.open&&$('#restoreTake').disabled,'Duplicate restore available after save failure')
      return
    }
    check(committed&&erased&&!dialog.open&&!takes.length&&snapshot.mix.tracks.length===2,
      'Recording was not checkpointed and retired')
    historyMove(true)
    check(!mix.tracks.length,'Undo left one or more inputs')
    historyMove(false)
    verify()
    await until(()=>saveTimer==null)
  }

  async function run(){
    await until(()=>ready&&!$('#app').inert)
    check(window.kickfoxRecovery&&engine.native&&!engine.playing&&!linkEnabled,'Expected offline native Studio')
    if(phase==='save'){
      check(!dialog.open&&!(await list()).length,'Unexpected pre-existing take')
      install(freshSession('Recording test','',[]),new Map())
      recordingDraftIds.set(project,source)
      await checkpointTake()
      check((await draft('get')).recordingDraft===source&&!('recordingDraft' in serial(true)),
        'Wrong local draft identity or exposed in portable project')
      return
    }
    check(project.name==='Recording test'&&recordingDraftIds.get(project)===source,'Wrong draft after restart')
    if(phase==='persisted'){
      check(!dialog.open&&!(await list()).length,'Completed take offered again')
      verify()
      return
    }
    check(dialog.open&&$('#takeRecovery'),'Missing recovery offer on startup')
    if(phase!=='discard'&&phase!=='duplicate')return restore()
    if(phase==='duplicate'){
      check($('#restoreTake').disabled,'A committed take was offered twice')
      verify()
    }else check(!$('#restoreTake').disabled&&$('#restoreTake').textContent==='Add to this song',
      'Unrelated take matched draft')
    let prompts=0
    window.confirm=()=>++prompts===2
    $('#eraseTake').click()
    check(prompts===1&&dialog.open&&(await list()).length===1,'Discard ignored cancellation')
    $('#eraseTake').click()
    await until(()=>!takeActive)
    check(prompts===2&&!dialog.open&&!(await list()).length,'Discard did not remove the take')
    verify()
  }
  try{
    await run()
    window.chrome.webview.postMessage({test:'ok'})
  }catch(e){window.chrome.webview.postMessage({test:String(e)+' '+e.stack})}
})()
