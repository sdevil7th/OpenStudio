import {useCallback,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {MixerEditOwner,MixerStrips,type LiveStrips,type StripEffects} from '../MixerStrips'
import type {Session} from '../session'
import type {useAppearance} from './WorkspaceTheme'
import './mixerDock.css'

type Child={win:Window;root:HTMLElement;active:boolean;visible:boolean}
function connected(child:Child){
  try{return child.active&&!child.win.closed&&child.win.document===child.root.ownerDocument&&child.root.isConnected}
  catch{return false}
}

// This blank same-origin document never bootstraps Studio. The parent owns
// media, Web Locks, transport, history and all persistence. No message bus,
// shared auth data, serialized project or second audio context is involved.
export function useLinkedMixer(report:(text:string)=>void){
  const [child,set]=useState<Child>()
  const owner=useRef<Child|undefined>(undefined)
  const close=useCallback(()=>{
    const current=owner.current
    if(!current)return
    owner.current=undefined
    const attached=connected(current)
    current.active=false
    set(undefined)
    if(attached)current.win.close()
  },[])
  useLayoutEffect(()=>{
    if(!child)return
    const {win,root}=child
    const retire=()=>{
      if(owner.current!==child)return
      child.active=false
      owner.current=undefined
      set(undefined)
    }
    // A closed or navigated window may not deliver pagehide.
    const check=()=>{if(!connected(child))retire()}
    const timer=window.setInterval(check,1000)
    const prevent=(e:DragEvent)=>e.preventDefault()
    root.ownerDocument.addEventListener('dragover',prevent)
    root.ownerDocument.addEventListener('drop',prevent)
    win.addEventListener('pagehide',retire)
    window.addEventListener('pagehide',close)
    return ()=>{
      clearInterval(timer)
      root.ownerDocument.removeEventListener('dragover',prevent)
      root.ownerDocument.removeEventListener('drop',prevent)
      window.removeEventListener('pagehide',close)
      if(connected(child))win.removeEventListener('pagehide',retire)
      if(owner.current===child)close()
    }
  },[child,close])

  function open(){
    if(owner.current&&connected(owner.current)){owner.current.win.focus();return true}
    let win:Window|null=null
    try{
      win=window.open('about:blank','_blank','popup,width=860,height=480')
      if(!win||win===window)throw Error()
      win.opener=null
      const page=win.document
      page.title='Mixer · OpenStudio'
      page.documentElement.lang=document.documentElement.lang||'en'
      const viewport=page.createElement('meta')
      viewport.name='viewport'
      viewport.content='width=device-width, initial-scale=1'
      page.head.append(viewport)
      // Only the app's own local stylesheet links and development CSS.
      for(const item of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')){
        if(new URL(item.href).origin!==location.origin)continue
        const style=page.createElement('link')
        style.rel='stylesheet'
        style.href=item.href
        page.head.append(style)
      }
      for(const style of document.querySelectorAll('style[data-vite-dev-id]'))page.head.append(style.cloneNode(true))
      const root=page.createElement('div')
      root.id='root'
      page.body.append(root)
      const next={win,root,active:true,visible:true}
      owner.current=next
      set(next)
      return true
    }catch{
      if(win&&win!==window)win.close()
      report('The mixer window could not open. Allow pop-ups for Studio or use the mixer here.')
      return false
    }
  }
  return {child,open,close}
}

export function LinkedMixer({child,close,theme,doc,channel,choose,effects,trackKey,update,live,blocked,valid}:{
  trackKey(event:KeyboardEvent):void
  child:Child;close():void;theme:ReturnType<typeof useAppearance>['props']
  doc:Session;channel?:string;choose(id:string):void;update(next:Session,reason:string):void
  effects:StripEffects;live?:LiveStrips;blocked:boolean;valid():boolean
}){
  const [hidden,hide]=useState(false)
  const [away,pause]=useState(false)
  const {root}=child
  useLayoutEffect(()=>{
    const changed=()=>{
      child.visible=!document.hidden&&!root.ownerDocument.hidden
      hide(root.ownerDocument.hidden)
      pause(document.hidden)
    }
    changed()
    document.addEventListener('visibilitychange',changed)
    root.ownerDocument.addEventListener('visibilitychange',changed)
    return ()=>{
      document.removeEventListener('visibilitychange',changed)
      root.ownerDocument.removeEventListener('visibilitychange',changed)
    }
  },[child,root])
  const dirty=useRef(false)
  const preview=live?.preview
  const playing=!!preview
  useLayoutEffect(()=>{
    if(!blocked&&!hidden&&!away&&playing)return ()=>{
      if(dirty.current&&valid())preview?.(doc)
      dirty.current=false
    }
  },[doc,blocked,hidden,away,playing])
  if(!connected(child)||hidden)return null
  const locked=away||blocked
  const allowed=()=>!locked&&child.visible&&connected(child)&&valid()
  const commit=(next:Session,reason:string)=>{
    if(allowed()){
      dirty.current=false
      const publish=live?.commit??update
      publish(next,reason)
    }
  }
  const levels=live&&!locked?{...live,commit,preview:(next:Session)=>{
    if(allowed()){dirty.current=true;live.preview(next)}
  }}:undefined
  return createPortal(<main {...theme} className="studio min-w-0 flex-1 overflow-y-auto text-zinc-100">
    <header className="flex min-h-12 items-center gap-2 border-b border-neutral-700 px-2 text-sm">
      <strong className="min-w-0 flex-1 truncate">{doc.name}</strong>
      <button className="text-choice min-h-11" onClick={close}>Return mixer</button>
    </header>
    {locked&&<p className="p-2 text-sm" role="status">{away?'Keep Studio visible beside this window.':'Finish the current action in Studio to mix.'}</p>}
    <section className="mixer-dock linked-mixer" aria-label="Linked mixer"
      onKeyDown={event=>{if(!event.defaultPrevented && allowed())trackKey(event.nativeEvent)}}>
      <fieldset disabled={locked}>
        <MixerEditOwner.Provider value={locked?null:doc}>
        <MixerStrips key={doc.id} doc={doc} channel={channel} choose={id=>{if(allowed())choose(id)}} live={levels}
          effects={(id,button)=>{
            if(!allowed())return
            window.focus()
            effects(id,button)
          }} update={commit} docked/>
        </MixerEditOwner.Provider>
      </fieldset>
    </section>
  </main>,root)
}
