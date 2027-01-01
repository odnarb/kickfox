// Master level preview. The native engine is authoritative on both sides
// of the proposed gain change, including when Peak guard is nonlinear.
;(() => {
  'use strict'
  const level = (v, digits=2) => Number.isFinite(v) ? v.toFixed(digits).replace('-', '−') : '—'
  const hz = f => f>=1000 ? f/1000+' kHz' : f+' Hz'

  function plot(container, bands){
    const best=bands.reduce((a,b,i)=> (b.db??-Infinity)>(bands[a].db??-Infinity)?i:a,0)
    const floor=-72
    container.innerHTML='<div class="kfSpectrumHead"><h3>Frequency spectrum</h3><output id="bandLevel"></output></div>'+
      '<div class="kfScope"><div class="kfAxis"><span>0</span><span>−24</span><span>−48</span><span>−72</span></div>'+
      '<div id="kfBands" role="slider" tabindex="0" aria-label="Inspect spectrum band" aria-valuemin="1" aria-valuemax="'+bands.length+'">'+
      bands.map(({db})=>'<i style="--height:'+clamp(((db??floor)-floor)/-floor*100,0,100)+'%"></i>').join('')+
      '</div><div class="kfFreq">'+bands.filter((_,i)=>i%5===0).map(({hz:f})=>'<span>'+(f>=1000?f/1000+'k':f)+'</span>').join('')+
      '</div></div><small>Sampled one-third octave bands · RMS dBFS</small>'
    const plot=container.querySelector('#kfBands'), out=container.querySelector('#bandLevel')
    let index
    function inspect(next){
      next=clamp(next,0,bands.length-1)
      if(index===next)return
      if(index!=null)plot.children[index].classList.remove('selected')
      index=next
      const band=bands[index]
      plot.children[index].classList.add('selected')
      out.textContent=hz(band.hz)+' · '+level(band.db,1)+' dBFS'
      plot.setAttribute('aria-valuenow',index+1)
      plot.setAttribute('aria-valuetext',out.textContent)
    }
    plot.onpointerdown=plot.onpointermove=e=>{
      const r=plot.getBoundingClientRect()
      inspect(Math.floor((e.clientX-r.left)/r.width*bands.length))
    }
    plot.onkeydown=e=>{
      const next={ArrowLeft:index-1,ArrowRight:index+1,ArrowUp:index+1,ArrowDown:index-1,Home:0,End:bands.length-1}[e.key]
      if(next!=null){e.preventDefault();inspect(next)}
    }
    inspect(best)
  }

  function control(id, label, unit, value, min, max){
    const attributes=' min="'+min+'" max="'+max+'" step=".1" value="'+value.toFixed(1)+'"'
    return '<div><div class="kfTarget"><label for="'+id+'">'+label+'</label>'+
      '<input id="'+id+'" type="number" required'+attributes+' aria-describedby="'+id+'Unit">'+
      '<small id="'+id+'Unit">'+unit+'</small></div>'+
      '<input aria-label="'+label+' in '+unit+'" type="range"'+attributes+'></div>'
  }

  function levelPanel(panel, before, initial){
    const reading=(name,value,unit,id)=>'<div><small>'+name+'</small><div><b id="'+id+'">'+level(value)+'</b> '+unit+'</div></div>'
    const solos=initial.tracks.filter(t=>t.solo).length, muted=initial.tracks.filter(t=>t.mute).length
    const heard=initial.tracks.filter(t=>!t.mute&&(!solos||t.solo))
    panel.innerHTML='<div class="kfSource"><b>Working mix · '+fmt(dur(initial))+'</b>'+
      '<span>'+heard.length+' audible · '+solos+' solo · '+muted+' muted</span>'+
      '<span>'+(initial.limit?guardLabel(initial):'Peak guard off')+'</span></div>'+
      '<div class="kfReadings">'+
      reading('Integrated loudness',before.lufs,'LUFS','masterLUFS')+
      reading('Sample peak',before.peak<=-120?null:before.peak,'dBFS','masterSample')+
      reading('True peak · 4× estimate',before.truePeak,'dBTP','masterTrue')+'</div>'+
      '<div class="kfSpectrum"></div>'+
      '<div class="kfControls">'+control('targetLUFS','Loudness target','LUFS',-14,-36,-5)+
      control('targetTP','Peak ceiling','dBTP',-1,-12,0)+'</div>'+
      '<div class="kfAction"><div><b id="gainChoice"></b><p id="gainReason" role="status"></p></div>'+
      '<button id="masterPreview" class="primary">Preview gain</button></div>'+
      '<small>Full song · Measured before encoding. Preview checks the rendered gain against both targets.</small>'
    plot(panel.querySelector('.kfSpectrum'),before.spectrum)
  }

  function target(initial, before, goal, ceiling){
    const desired=initial.master+goal-before.lufs
    // Round to the fader's 0.1 dB step, always down at the ceiling.
    const safe=Math.floor((initial.master+ceiling-before.truePeak)*10)/10
    const gain=clamp(Math.min(Math.round(desired*10)/10,safe),-60,12)
    const reason=safe< -60?'Raise the ceiling or reduce track levels.':
      desired>safe+.05?'The ceiling limits the gain.':
      Math.abs(desired-gain)>.051?'The master fader limits the gain.':''
    return {gain,safe,reason}
  }

  window.openMastering=async function openMastering(){
    canEdit()
    if(incoming||liveEdit||agentAbort||chatPending||drag||knobDrag)throw Error('Finish the current edit or mix request first.')
    if(!mix.tracks.length)throw Error('Add audio to analyze the master.')
    const revision=mixRevision,initial=copy(mix)
    modal('Mastering','<div id="kfMaster"><p role="status">Measuring the full working mix…</p><progress></progress></div>')
    dialog.classList.add('kfMasterDialog')
    const panel=$('#kfMaster')
    const active=()=>dialog.open&&panel.isConnected
    function current(){
      if(!active())return false
      if(revision!==mixRevision||incoming||frozen()||liveEdit||agentAbort||chatPending){
        panel.innerHTML='<p role="alert">The mix changed. Reopen Mastering to measure this revision.</p>'
        return false
      }
      return true
    }
    async function measure(settings,includeSpectrum){
      const buffer=await engine.render(settings)
      if(!current())return null
      const extra=await KFMeter.masteringAsync(buffer,active,includeSpectrum)
      return extra&&current()?{...KFMeter.loudness(buffer),...extra}:null
    }
    try{
      const before=await measure(initial,true)
      if(!before)return
      levelPanel(panel,before,initial)
      const loud=$('#targetLUFS'),peak=$('#targetTP'),button=$('#masterPreview')
      const hint=$('#gainReason'),choice=$('#gainChoice')
      function refresh(){
        button.disabled=true
        $('#error').hidden=true
        const over=peak.validity.valid&&Number.isFinite(before.truePeak)&&before.truePeak>peak.valueAsNumber
        $('#masterTrue').classList.toggle('kfHigh',over)
        $('#masterTrue').parentElement.previousElementSibling.textContent=over?'True peak est. · Over ceiling':'True peak · 4× estimate'
        choice.textContent='Master gain unchanged'
        if(!Number.isFinite(before.lufs)||!Number.isFinite(before.truePeak)){
          hint.textContent=!Number.isFinite(before.lufs)?'Use at least 0.4 seconds of audible material to target loudness.':
            'True peak unavailable. A reading is required to check the ceiling.'
          return
        }
        if(!loud.validity.valid||!peak.validity.valid){
          hint.textContent='Choose −36 to −5 LUFS and −12 to 0 dBTP in steps of 0.1.'
          return
        }
        const goal=loud.valueAsNumber,ceiling=peak.valueAsNumber
        const {gain,safe,reason}=target(initial,before,goal,ceiling)
        if(safe< -60||gain===initial.master){
          hint.textContent=reason||'The master is already at this target.'
          return
        }
        button.disabled=false
        choice.textContent='Master gain '+dbText(initial.master)+' → '+dbText(gain)
        hint.textContent='Target '+level(goal,1)+' LUFS · Estimate '+level(before.lufs+gain-initial.master,1)+' LUFS. '+reason
        return {goal,ceiling,gain}
      }
      for(const field of [loud,peak]){
        const slider=field.parentElement.nextElementSibling
        field.oninput=()=>{if(field.validity.valid)slider.value=field.value;refresh()}
        slider.oninput=()=>{field.value=slider.valueAsNumber.toFixed(1);refresh()}
      }
      refresh()
      button.onclick=async()=>{
        if(!current())return
        const plan=refresh()
        if(!plan)return
        const next={...initial,master:plan.gain}
        button.disabled=true
        panel.querySelectorAll('input').forEach(el=>el.disabled=true)
        try{
          // A soft clipper can change both the loudness and the peak by a
          // different amount than the requested gain. Check the actual PCM.
          for(let pass=0;pass<3;pass++){
            hint.textContent='Checking the rendered preview at '+dbText(next.master)+'…'
            const after=await measure(next,false)
            if(!after)return
            if(!Number.isFinite(after.truePeak)||!Number.isFinite(after.lufs))
              throw Error('The preview is too quiet to measure reliably.')
            if(after.truePeak<=plan.ceiling){
              const missed=Math.abs(after.lufs-plan.goal)>.1
              const note='Target '+level(plan.goal,1)+' LUFS · Initial preview '+level(after.lufs)+' LUFS. '+
                'Ceiling '+level(plan.ceiling,1)+' dBTP · Measured '+level(after.truePeak)+' dBTP. '+
                (missed?'Loudness was limited by headroom, processing or gain range.':'Only master gain changes.')
              dialog.close()
              proposalStart({mix:next,source:'Mastering',title:'Master gain',note,measurement:{a:before,b:after}},false)
              return
            }
            next.master=Math.floor(10*(next.master+plan.ceiling-after.truePeak))/10
            if(next.master < -60 || next.master===initial.master)break
          }
          throw Error('Could not meet this ceiling with master gain alone. Try a lower loudness target or reduce track levels.')
        }catch(e){
          if(current()){
            panel.querySelectorAll('input').forEach(el=>el.disabled=false)
            refresh();error(e)
          }
        }
      }
    }catch(e){
      if(current()){panel.replaceChildren();error(e)}
    }
  }
})()
