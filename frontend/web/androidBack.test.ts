import {afterEach,expect,it,vi} from 'vitest'

class Sheet extends EventTarget {
  saving=false
  nested=false
  matches(){return this.saving}
  querySelector(selector:string){return selector==='dialog[open]'?this.nested:false}
}

async function start(origin='https://appassets.androidplatform.net',frame=false){
  vi.useFakeTimers()
  const web=Object.assign(new EventTarget(),{OpenStudioFiles:{},top:{}})
  if(!frame)web.top=web
  const page={hidden:false,dialogs:[] as Sheet[],focused:undefined as Sheet|undefined,busy:false,
    activeElement:{closest:():Sheet|undefined=>page.focused},querySelectorAll:():Sheet[]=>page.dialogs,
    querySelector:():boolean=>page.busy}
  vi.stubGlobal('window',web)
  vi.stubGlobal('location',{origin,pathname:'/'})
  vi.stubGlobal('document',page)
  await import('./android')
  vi.advanceTimersByTime(5)
  return page
}

afterEach(()=>{
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('installs no Android Back command on the website',async()=>{
  await start('https://studio.openstudio.org.in')
  expect(window.OpenStudioBack).toBeUndefined()
})
it('installs no Android Back command on a child frame',async()=>{
  await start(undefined,true)
  expect(window.OpenStudioBack).toBeUndefined()
})
it('requires a currently visible, idle document and a fresh request before allowing background',async()=>{
  const page=await start()
  const back=window.OpenStudioBack!
  expect(back(Date.now()-1500)).toBe('busy')
  expect(back(Date.now()+10000)).toBe('busy')
  expect(back(NaN)).toBe('busy')
  page.hidden=true
  expect(back(Date.now())).toBe('busy')
  page.hidden=false
  page.busy=true
  expect(back(Date.now())).toBe('busy')
  page.busy=false
  expect(back(Date.now())).toBe('root')
  delete window.OpenStudioFiles
  expect(back(Date.now())).toBe('busy')
})
it('routes only to the focused nested sheet, never to a saving or ambiguous sheet',async()=>{
  const page=await start()
  const back=()=>window.OpenStudioBack!(Date.now())
  const parent=new Sheet(),child=new Sheet()
  page.dialogs=[child,parent]
  parent.nested=true
  const dismiss=vi.fn()
  parent.addEventListener('cancel',dismiss)
  const keep=vi.fn((e:Event)=>e.preventDefault())
  child.addEventListener('cancel',keep)
  expect(back()).toBe('busy')
  page.focused=parent
  expect(back()).toBe('busy')
  page.focused=child
  child.saving=true
  expect(back()).toBe('busy')
  expect(keep).not.toHaveBeenCalled()
  child.saving=false
  expect(back()).toBe('dialog')
  expect(keep).toHaveBeenCalledTimes(1)
  expect(dismiss).not.toHaveBeenCalled()
  page.dialogs=[parent]
  parent.nested=false
  page.focused=undefined
  // A dialog without a cancel handler must not fall through to task exit.
  expect(back()).toBe('busy')
  expect(dismiss).toHaveBeenCalledTimes(1)
})

it('retires queued Back before cancelling a sheet opened after an interaction or wake',async()=>{
  const page=await start()
  const sheet=new Sheet(),cancel=vi.fn((event:Event)=>event.preventDefault())
  sheet.addEventListener('cancel',cancel)
  for (const type of ['pointerdown','click','keydown','visibilitychange','pagehide','pageshow']){
    const issued=Date.now()
    vi.advanceTimersByTime(2)
    window.dispatchEvent(new Event(type))
    page.dialogs=[sheet]
    expect(window.OpenStudioBack!(issued)).toBe('busy')
    expect(window.OpenStudioBack!(Date.now())).toBe('busy')
  }
  expect(cancel).not.toHaveBeenCalled()
  vi.advanceTimersByTime(2)
  const issued=Date.now()
  window.dispatchEvent(Object.assign(new Event('keydown'),{key:'BrowserBack'}))
  expect(window.OpenStudioBack!(issued)).toBe('dialog')
  expect(cancel).toHaveBeenCalledTimes(1)
})
