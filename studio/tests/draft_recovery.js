// Disposable WebView2 profile. The Python driver kills only this test EXE
// after receiving the checkpoint, while the replacement is deliberately held.
(async()=>{
  const phase=TEST_PHASE,owner='ac77e8a0-531f-4035-9df0-b374448267a4'
  const check=(ok,message)=>{if(!ok)throw Error(message)}
  const halt=()=>{
    download(new Blob(['saved']),'checkpoint.txt')
    return new Promise(()=>{})
  }
  const list=async()=> (await engine.request('draftList')).files
  const first=()=>serial(false).files[0]
  try{
    while(!ready||$('#app').inert)await new Promise(r=>setTimeout(r,40))
    check(window.kickfoxDiskDraft&&navigator.locks&&!linkEnabled&&!engine.playing,'Expected isolated disk editor')
    if(phase==='damaged'){
      check(draftProtected&&project.demo,'Silently accepted damaged audio')
      let failed=false
      try{await draft('put',serial(false))}catch{failed=true}
      check(failed&&(await list()).length===1,'Demo overwrote a damaged draft')
      let asked=false
      window.confirm=()=>{asked=true;return false}
      await replaceSession(demo)
      check(asked&&draftProtected&&(await list()).length===1,'Cancel discarded a protected draft')
      window.confirm=()=>true
      await replaceSession(demo)
      check(!draftProtected&&!(await draft('get'))&&!(await list()).length,'Confirmed delete failed')
      dirty=true
      await saveFile()
      check(dirty&&pendingProjectDownload,'Marked a portable project saved before WebView2 finished')
      for(let i=0;i<250&&dirty;i++)await new Promise(r=>setTimeout(r,40))
      check(!dirty&&!pendingProjectDownload,'Missing portable project download confirmation')
      window.chrome.webview.postMessage({test:'ok',download:true})
      return
    }
    if(phase==='partial'){
      // Start from the actual older chunked layout, then fail the first
      // manifest put AFTER clearing the legacy chunks inside that transaction.
      recordingDraftIds.set(project,owner)
      const baseline=serial(false)
      baseline.recordingDraft=owner
      baseline.name='Last committed'
      await databaseDraft('put',baseline)
      const put=IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put=function(){throw Error('Simulated disk failure')}
      let failed=false
      try{await draft('put',baseline)}catch{failed=true}
      finally{IDBObjectStore.prototype.put=put}
      const old=await draft('get')
      check(failed&&old.name==='Last committed'&&sameBytes(first().bytes,old.files[0].bytes),'Lost legacy draft')
      const pending=draft('put',baseline)
      baseline.name='Uncommitted metadata'
      await pending
      const saved=await draft('get')
      check(saved.name==='Last committed'&&saved.recordingDraft===owner,'Saved an edit made during the write')
      check((await list()).length===1,'Duplicate audio after retry')
    }else{
      check(dirty&&project.name==='Last committed'&&recordingDraft()===owner,'Recovered the wrong draft')
      const prior=await draft('get')
      check(sameBytes(first().bytes,prior.files[0].bytes),'Recovered different audio')
      check(prior.recordingDraft===owner&&prior.files.length===1,'Lost recording identity')
    }
    if(phase==='recover'){
      const saved=diskKeys.get(first().bytes)
      await draft('put',serial(false))
      const files=await list()
      check(files.length===1&&files[0].key===saved,'Edit rewrote audio or failed to collect orphans')
      const changed=serial(false)
      changed.files[0].bytes=changed.files[0].bytes.slice(0)
      const bytes=new Uint8Array(changed.files[0].bytes)
      bytes[bytes.length-1]^=1
      await draft('put',changed)
      const replaced=await draft('get'),current=await list()
      check(current.length===1&&current[0].key!==saved&&sameBytes(bytes.buffer,replaced.files[0].bytes),
        'Same source ID with changed bytes did not replace the old file')
      window.chrome.webview.postMessage({test:'ok'})
      return
    }
    const next=serial(false)
    next.name='Uncommitted replacement'
    next.files[0].bytes=new Uint8Array(draftPacket+101).fill(77).buffer
    const request=engine.request.bind(engine)
    engine.request=async(op,args,transfer)=>{
      const result=await request(op,args,transfer)
      if(op==='draftWrite'&&args.offset===(phase==='partial'?0:draftPacket))await halt()
      return result
    }
    await draft('put',next)
    throw Error('Did not interrupt the replacement')
  }catch(e){window.chrome.webview.postMessage({test:phase+' '+String(e)})}
})()
