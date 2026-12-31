// Injected only into a disposable test copy. The relay runs the regular
// session protocol with ScriptedEngineer and a grant in a temporary directory.
(async () => {
  const wait = ms=>new Promise(done=>setTimeout(done,ms))
  function check(ok,reason){if(!ok)throw Error(reason)}
  async function until(fn,reason){
    for(let i=0;i<160;i++){if(fn())return;await wait(50)}
    throw Error(reason)
  }
  async function checkpoint(name){
    await document.fonts.ready
    await wait(180)
    const reply=await bridge('window-check',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})})
    check(reply.ok,'Native check failed at '+name)
    await wait(120)
  }
  async function message(prompt){
    $('#request').value=request=prompt
    await sendChat()
    await until(()=>!chatPending,'Chat did not finish')
    check(!$('.chatError'),'Scripted turn failed')
  }
  try{
    await until(()=>ready&&!$('#app').inert,'Project did not open')
    check(!linkEnabled&&!engine.playing,'Started with consent or playback')
    await checkpoint('loaded')
    connectionDialog()
    await enableLink()
    await until(()=>linkEnabled&&!dialog.open,'Private test session unavailable')
    await message('Stage two fades and an optional master cut for comparison.')
    check(incoming&&!proposal&&!engine.playing,'Offer was not silent')
    auditionOffer()
    await until(()=>engine.playing,'Audition did not start')
    engine.pause()
    $('[data-edit="2"]').click()
    await reviewQueue
    $('#match').click()
    seek(16.6)
    const before=JSON.stringify(mix)
    const unchanged=()=>check(JSON.stringify(mix)===before && proposal && !listenA &&
      matchingActive() && reviewCount()===2 && loop && range[0]===14 &&
      range[1]===21 && mix.master===0 && proposal.mix.master===0,'Review state changed')
    await until(()=>$('#toast').hidden,'Toast remained')
    unchanged()
    await play()
    await until(()=>engine.peaks().left>0,'Native meter did not start')
    const playing=engine.session
    seek(16.40)
    await checkpoint('arrange')
    await checkpoint('compact')
    await checkpoint('cancel-close')
    await checkpoint('minimum')
    unchanged()
    check(engine.playing&&engine.session===playing&&engine.position!==16.40,'Playback reset on resize or cancel')
    $('[data-act=askReview]').click()
    await message('Should I keep both fades and leave the master alone?')
    const field=$('#request')
    field.value=request=chatDraft='Why skip the master cut?'
    field.focus()
    await checkpoint('chat')
    unchanged()
    check(document.activeElement===field && field.value===chatDraft,'Focus or draft lost on resize')
    windowAction('toggle')
    await until(()=>!$('#exitFull').hidden,'Missing immersive exit')
    await checkpoint('immersive')
    unchanged()
    $('#exitFull').click()
    await until(()=>$('#exitFull').hidden,'Immersive mode did not exit')
    await checkpoint('restored')
    unchanged()
    check(engine.playing&&engine.session===playing,'Immersive mode replaced playback')
    engine.pause()
    check(field.value===chatDraft && document.activeElement===field,'Immersive draft or focus lost')
    $('[data-act=returnReview]').click()
    const originalName=project.name, writeDraft=draft
    // Hold the real draft write open just long enough for the long-name
    // captures. The temporary profile must only contain the working mix.
    let resume
    const pending=new Promise(resolve=>resume=resolve)
    draft=async(...args)=>{await pending;return writeDraft(...args)}
    project.name='Foxfire — Mountains at Midnight · Extended instrumental mix · Revision 12'
    saveSoon()
    drawTop()
    check(window.kickfoxCloseState()===2,'Saving did not prevent exit')
    await checkpoint('saving')
    await checkpoint('more')
    await until(()=>!moreMenu.hidden,'Native More did not open')
    check(moreMenu.querySelector('strong').textContent===project.name,'More lost the full title')
    check(moreMenu.querySelector('[data-command=save]').disabled,'More enabled save during preview')
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
    check(moreMenu.hidden,'Escape did not close More')
    resume()
    await until(()=>saveTimer==null,'Saving remained blocked')
    draft=writeDraft
    check(JSON.stringify((await draft('get')).mix)===before,'Unapproved edits reached the draft')
    check(window.kickfoxCloseState()===1,'Missing warning after save')
    project.name=originalName
    drawTop()
    await checkpoint('caption-focus')
    await until(()=>!$('#exitFull').hidden,'F11 from the caption did not work')
    $('#exitFull').click()
    await until(()=>$('#exitFull').hidden,'Could not restore caption')
    await checkpoint('caption-restored')
    unchanged()
    proposalFinish(false)
    await revokeLink()
    await window.studyMixer()
    await checkpoint('switch')
    await until(()=>workspace==='mix','Native Mixer did not switch')
    await until(()=>$('#toast').hidden,'Mixer toast remained')
    await play()
    await until(()=>engine.peaks().left>0,'No mixer callback')
    await checkpoint('mixer')
    windowAction('toggle')
    await until(()=>!$('#exitFull').hidden,'No immersive exit from maximized')
    await checkpoint('fullscreen')
    document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
    await until(()=>$('#exitFull').hidden,'Escape failed from maximized')
    await checkpoint('end')
    check(engine.playing,'Mixer stopped during maximize')
    engine.pause()
    check(!linkEnabled&&!proposal,'Session survived fixture switch')
    window.chrome.webview.postMessage({test:'ok'})
  }catch(e){window.chrome.webview.postMessage({test:String(e)+'\n'+e.stack})}
})()
