// A save briefly disables the whole fieldset. Recover keyboard ownership only
// when the browser dropped it and the user has not navigated in the meantime.
export function retainTrackButton(button:HTMLElement) {
  const doc=button.ownerDocument
  const view=doc.defaultView
  const strip=button.closest('.mix-strip')
  const bank=button.closest('.mix-rail,.arrangement')
  if(!view || !bank || doc.activeElement!==button)return
  const rows=()=>Array.from(bank.querySelectorAll(strip?'[data-mix-track]':'[data-wave-track]'))
  const index=rows().indexOf(button.closest('[data-mix-track],[data-wave-track]')!)
  let retired=false
  let finished=false
  let timer:ReturnType<typeof setTimeout>|undefined

  function retire(){
    retired=true
    clearTimeout(timer)
    for(const event of ['focusin','pointerdown','visibilitychange'])doc.removeEventListener(event,retire,true)
    doc.removeEventListener('keydown',guard,true)
    view?.removeEventListener('blur',retire)
  }
  function guard(event:KeyboardEvent){
    if(event.key==='Tab' || event.key==='Escape' || event.key==='F6')retire()
    else if(event.target===doc.body && !event.isComposing) {
      // Do not reinterpret a second key as an edit on the previous clip.
      event.preventDefault()
    }
  }
  function restore(){
    if(retired || !finished)return
    if(doc.hidden || !bank?.isConnected || doc.activeElement!==doc.body && doc.activeElement!==button){
      retire()
      return
    }
    let next:HTMLElement|undefined=button
    if(!button.isConnected){
      const items=rows()
      if(!items.length){retire();return}
      const row=items[Math.min(index,items.length-1)]
      const selector=strip?'.strip-title':'.track-identity button'
      next=row && Array.from(row.querySelectorAll<HTMLElement>(selector)).find(el=>el.getClientRects().length)
    }
    if(!next || next.matches(':disabled') || !next.getClientRects().length)return
    retire()
    if(doc.activeElement!==next)next.focus({preventScroll:next===button})
  }
  for(const event of ['focusin','pointerdown','visibilitychange'])doc.addEventListener(event,retire,true)
  doc.addEventListener('keydown',guard,true)
  view.addEventListener('blur',retire)
  return {
    retire,restore,
    get retired(){return retired},
    finish(){
      if(retired)return
      finished=true
      // The confirmation and durable write can take arbitrarily long. Limit
      // only the time spent waiting for the settled view to become focusable.
      timer=setTimeout(retire,5000)
      view.requestAnimationFrame(restore)
    },
  }
}
