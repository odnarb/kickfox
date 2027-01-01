// The host owns system commands. File and session operations always go
// through the same live controls as the standard-frame editor.
const hasCaption=window.kickfoxCaption===true
function windowAction(caption){
  if(hasCaption)window.chrome.webview.postMessage({caption})
}
function transitionPair(){
  if(!proposal)return null
  const out=proposal.edits.find(e=>e.key==='fadeOut')
  const into=proposal.edits.find(e=>e.key==='fadeIn')
  if(!out||!into||!reviewContext(proposal).join)return null
  const a=mix.tracks[out.i],b=mix.tracks[into.i]
  return {a,b,len:end(a)-b.start}
}

window.kickfoxCloseState=()=>{
  if(saveTimer!=null||savingProject||exportJob||takeActive)return 2
  return dirty||proposal||incoming||chatPending||dialog.open||chatDraft?1:0
}
const moreMenu=$('#moreMenu')
function closeMore(restore=false){
  if(moreMenu.hidden)return
  moreMenu.hidden=true
  moreMenu.replaceChildren()
  $('#more').setAttribute('aria-expanded','false')
  if(restore){
    if(hasCaption)windowAction('focusMore')
    else $('#more').focus()
  }
}
function toggleMore(){
  if(!moreMenu.hidden)return closeMore(true)
  const actions=[
    ['save','Save project','save','Ctrl+S'],['import','Import audio','import'],['export','Export mix','download'],
    ['undo','Undo','undo-2','Ctrl+Z'],['redo','Redo','redo-2','Ctrl+Y'],['mastering','Master analysis','chart-spline'],
    ['produce','Production','blocks'],['versions','Versions and exports','history'],['settings','Audio settings','headphones'],
    ['help','Shortcuts and setup','keyboard'],...(hasCaption?[['immersive','Immersive mode','maximize','F11']]:[])
  ]
  moreMenu.innerHTML='<strong>'+esc(project.name)+'</strong>'+actions.map(([key,label,glyph,shortcut])=>{
    const control=$('header [data-act="'+key+'"]')
    const disabled=control?.disabled||(key==='produce'&&!!incoming)||
      (['produce','mastering','versions'].includes(key)&&frozen())
    const name=key==='undo'||key==='redo'?control.title:label
    return '<button data-command="'+key+'" '+(disabled?'disabled':'')+'>'+icon(glyph,16)+'<span>'+esc(name)+'</span>'+
      (shortcut?'<kbd>'+shortcut+'</kbd>':'')+'</button>'
  }).join('')
  moreMenu.hidden=false
  $('#more').setAttribute('aria-expanded','true')
  moreMenu.querySelector('button:enabled')?.focus()
}
moreMenu.addEventListener('click',e=>{
  const b=e.target.closest('[data-command]')
  if(!b||b.disabled)return
  const key=b.dataset.command
  closeMore()
  if(dialog.open||!ready)return
  if(key==='immersive')return windowAction('toggle')
  const control=$('header [data-act="'+key+'"]')
  if(control)return control.click()
  if(key==='produce'&&incoming||frozen()&&!['help','settings'].includes(key))return
  act(b,key).catch(error)
})
document.addEventListener('pointerdown',e=>{
  if(!e.target.closest('#moreMenu,#more'))closeMore()
},true)
document.addEventListener('keydown',e=>{
  if(moreMenu.hidden||e.isComposing)return
  if(e.key==='Escape'){e.preventDefault();closeMore(true);return}
  if(['ArrowDown','ArrowUp','Tab','Home','End'].includes(e.key)){
    e.preventDefault()
    const list=$$('#moreMenu button:enabled'),i=list.indexOf(document.activeElement)
    const step=e.key==='ArrowUp'||e.shiftKey?-1:1
    list[e.key==='Home'?0:e.key==='End'?list.length-1:(i+step+list.length)%list.length]?.focus()
  }
},true)
if(hasCaption){
  document.body.classList.add('hasCaption')
  // These IDs and their order mirror caption::Control, excluding host-only commands.
  const actions=['project','arrange','mix','connect','save','import','export','more']
  const control=key=>$('header [data-view="'+key+'"]')||$('header [data-act="'+key+'"]')
  let lastSent=''
  const publish=()=>{
    const state={caption:'state',title:project?.name||'Kickfox Studio',status:$('#status').textContent,
      mixer:workspace==='mix',connected:!!linkEnabled,
      disabled:actions.reduce((mask,key,i)=>mask|((dialog.open||!ready||$('#app').inert||control(key).disabled)?1<<(i+1):0),0)}
    const signature=JSON.stringify(state)
    if(signature===lastSent)return
    lastSent=signature
    window.chrome.webview.postMessage(state)
  }
  const observer=new MutationObserver(publish)
  observer.observe($('header'),{attributes:true,childList:true,subtree:true})
  observer.observe(dialog,{attributeFilter:['open']})
  observer.observe($('#app'),{attributeFilter:['inert']})
  window.chrome.webview.addEventListener('message',({data})=>{
    if(typeof data!=='string')return
    if(data==='entered'||data==='exited'){
      closeMore()
      document.body.classList.toggle('immersive',data==='entered')
      $('#exitFull').hidden=data!=='entered'
      return
    }
    if(!ready||dialog.open||!actions.includes(data))return
    if(data!=='more')closeMore()
    control(data).click()
  })
}
