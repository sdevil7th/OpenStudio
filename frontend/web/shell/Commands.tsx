import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Check, Menu, Search, X } from 'lucide-react'
import { Button } from '../../src/components/ui/Button'
import { shouldPreserveNonTextControlShortcut } from '../../src/utils/shortcutContext'
import { retainTrackButton } from './trackFocus'
import { placePopup } from '../../src/utils/popupPlacement'

import { loadKeys, ownsEditorKey, resolveKeys, type Preferences } from './shortcuts'

interface Command {
  id: string
  name: string
  run(): void
  disabled?: boolean
  checked?: boolean
  shortcut?: string
}

export interface Group { title: string; items: Command[] }

type TrackCommand = (command:string,trackId:string)=>Promise<void>

export function useCommands(groups: Group[], blocked: boolean, runTrack:TrackCommand) {
  const [preferences, setPreferences] = useState<Preferences>(() => loadKeys())
  const ids = groups.flatMap(g=>g.items.map(c=>c.id)).join('|')
  // Resolve desktop maps only when commands, a profile or its assignments
  // change. Never cache the command callbacks that own the active session.
  const keys = useMemo(()=>resolveKeys(ids.split('|'),preferences),[ids,preferences])
  for(const group of groups) for(const command of group.items) {
    command.shortcut=keys.display(command.id)
  }
  const pending=useRef<ReturnType<typeof retainTrackButton>>(undefined)
  useLayoutEffect(()=>()=>pending.current?.retire(),[])
  useLayoutEffect(()=>{
    pending.current?.restore()
    if(pending.current?.retired)pending.current=undefined
  })
  // A linked mixer lives in another Window. Do not use the owner's Element
  // constructor to classify its controls or dispatch unrelated global actions.
  function trackKey(event:globalThis.KeyboardEvent) {
    const target=event.target as HTMLElement|null
    if(!target?.closest || target.closest('input,select,textarea,[contenteditable]'))return false
    if(target.closest('button') && shouldPreserveNonTextControlShortcut(event))return false
    const strip=target.closest<HTMLElement>('.mix-strip')
    const header=target.closest('.track-head')?.closest<HTMLElement>('[data-wave-track]')
    if(!strip && !header)return false
    const command=keys.match(event,true)
    if(!command)return false
    const id=strip?.dataset.mixTrack ?? header?.dataset.waveTrack
    if(keys.isTrackKey(command)){
      event.preventDefault()
      if(!blocked && id && !event.repeat && !event.isComposing && event.keyCode!==229){
        pending.current?.retire()
        const request=retainTrackButton(target)
        pending.current=request
        void runTrack(command,id).finally(()=>request?.finish())
      }
      return true
    }
    // Removing a scoped binding must not uncover a destructive clip action.
    if(command==='insert.marker' || command.startsWith('edit.') && command!=='edit.undo' && command!=='edit.redo' && command!=='edit.deselectAll'){
      event.preventDefault()
      return true
    }
    return false
  }
  // Keep shortcuts in step with the committed controls. A passive effect can
  // leave the previous (busy or unblocked) commands active for one more key.
  useLayoutEffect(()=>{
    if (blocked) return
    function dispatch(event:globalThis.KeyboardEvent) {
      if (!ownsEditorKey(event) || trackKey(event)) return
      const id = keys.match(event)
      if (!id) return
      if(event.target instanceof HTMLInputElement && event.target.type==='range' &&
          id!=='portable.focusNext' && id!=='portable.focusPrevious')return
      for (const group of groups) {
        const item = group.items.find(c=>c.id===id)
        if (!item) continue
        event.preventDefault()
        if (!event.repeat && !item.disabled) item.run()
        return
      }
    }
    window.addEventListener('keydown',dispatch)
    return ()=>window.removeEventListener('keydown',dispatch)
  })
  return { keys, preferences, setPreferences, trackKey }
}

function rows(element: HTMLElement) {
  return Array.from(element.querySelectorAll<HTMLButtonElement>('button[data-entry]:enabled'))
}
function navigate(event: KeyboardEvent, element: HTMLElement) {
  const entries = rows(element)
  const current = entries.indexOf(event.target as HTMLButtonElement)
  const index = { Home: 0, End: entries.length - 1, ArrowDown: current + 1,
    ArrowUp: current < 0 ? entries.length - 1 : current - 1 }[event.key]
  if (index === undefined || !entries.length) return
  event.preventDefault()
  entries[(entries.length + index) % entries.length].focus()
}

function Entry({ item, choose, menu }: { item: Command; choose(): void; menu?: boolean }) {
  const role = item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'
  return <button type="button" data-entry role={menu ? role : undefined} aria-label={item.name}
    aria-checked={menu ? item.checked : undefined} aria-pressed={!menu ? item.checked : undefined}
    tabIndex={menu ? -1 : 0} disabled={item.disabled}
    className="flex min-h-(--touch) w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-[13px] text-neutral-200 enabled:hover:bg-blue-600 enabled:hover:text-white focus-visible:bg-blue-900"
    onClick={choose}>
    <span className="w-4 shrink-0">{item.checked && <Check size={15}/>}</span>
    <span>{item.name}</span>
    {item.shortcut && <kbd className="ml-auto max-w-[45%] shrink-0 text-right text-xs wrap-anywhere opacity-75">{item.shortcut}</kbd>}
  </button>
}

export function MenuBar({ groups, search, disabled }: { groups: Group[]; search(): void; disabled: boolean }) {
  const root = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState<number>()
  const [focus, setFocus] = useState(0)
  const trigger = (i: number) => root.current!.querySelectorAll<HTMLButtonElement>('[role=menubar] button')[i]
  function close() {
    if (open !== undefined) trigger(open)?.focus()
    setOpen(undefined)
  }
  function change(i: number) {
    setFocus(i)
    setOpen(i)
  }
  function arrow(event: KeyboardEvent, current: number) {
    const dir = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    if (!dir) return
    event.preventDefault()
    const next = (current + dir + groups.length) % groups.length
    trigger(next).focus()
    if (open !== undefined) change(next)
  }
  useLayoutEffect(() => {
    if (open === undefined) return
    const panel = menu.current!
    const rect = trigger(open).getBoundingClientRect()
    const pos = placePopup({ width: window.innerWidth, height: window.innerHeight },
      panel.getBoundingClientRect(), { x: rect.left, y: rect.bottom + 2 })
    panel.style.setProperty('--popup-x', pos.left + 'px')
    panel.style.setProperty('--popup-y', pos.top + 'px')
    ;(rows(panel)[0] ?? panel).focus({ preventScroll: true })
    const dismiss = () => setOpen(undefined)
    const outside = (e: Event) => { if (!root.current?.contains(e.target as Node)) dismiss() }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [open])
  return <div className="flex items-center" ref={root}>
    <button type="button" aria-label="Command palette" aria-haspopup="dialog" title={['Command palette', groups.flatMap(g=>g.items).find(c=>c.id==='view.commandPalette')?.shortcut].filter(Boolean).join(' · ')}
      className="flex size-(--touch) items-center justify-center rounded-sm hover:bg-neutral-700"
      disabled={disabled} onClick={() => { setOpen(undefined); search() }}>
      <img className="hidden size-5 lg:block" src="/icon-32x32.png" alt="OpenStudio"/>
      <Menu className="lg:hidden" size={20}/>
    </button>
    <div role="menubar" aria-label="Main menu" className="hidden lg:flex">
      {groups.map(({ title }, i) => <button type="button" key={title} role="menuitem" aria-haspopup="menu"
        aria-expanded={open === i} tabIndex={focus === i ? 0 : -1}
        className="min-h-(--touch) rounded-sm px-2 text-[13px] text-neutral-200 hover:bg-neutral-700 any-pointer-coarse:min-w-11 aria-expanded:bg-neutral-700"
        onFocus={() => setFocus(i)} onPointerEnter={e => { if (e.pointerType === 'mouse' && open !== undefined) change(i) }}
        onClick={() => open === i ? close() : change(i)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown') { event.preventDefault(); change(i) }
          else arrow(event, i)
        }}>{title}</button>)}
    </div>
    {open !== undefined && <div ref={menu} role="menu" tabIndex={-1} aria-label={groups[open].title}
      className="fixed top-(--popup-y) left-(--popup-x) z-50 max-h-[calc(100dvh-16px)] w-72 overflow-y-auto rounded-md border border-neutral-700 bg-neutral-900 p-1 shadow-2xl"
      onKeyDown={event => {
        if (event.key === 'Escape' || event.key === 'Tab') {
          event.stopPropagation()
          close()
          return
        }
        arrow(event, open)
        navigate(event, event.currentTarget)
      }}>
      {groups[open].items.map(item => <Entry key={item.id} menu item={item} choose={() => { close(); item.run() }}/>)}
    </div>}
  </div>
}

export function Palette({ groups, close }: { groups: Group[]; close(): void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  useLayoutEffect(() => {
    const modal = ref.current!
    modal.showModal()
    return () => modal.close()
  }, [])
  const words = query.trim().toLocaleLowerCase().split(/\s+/)
  const filtered = groups.map(({ title, items }) => ({ title, items: items.filter(item =>
    words.every(word => (title + ' ' + item.name + ' ' + item.shortcut).toLocaleLowerCase().includes(word))) })).filter(g => g.items.length)
  return <dialog ref={ref} aria-label="Command palette" className="sheet m-auto rounded-lg border border-neutral-700 bg-neutral-900 text-white"
    onCancel={e => { e.preventDefault(); close() }}
    onKeyDown={e => {
      // Some search inputs consume Escape by clearing only the query.
      if (e.nativeEvent.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
        return
      }
      if (e.target === e.currentTarget.querySelector('input')) {
        if (e.key === 'Enter' && query.trim()) {
          // Chromium and WebKit can send the default click to the first
          // focused control in the sheet synchronously opened by this command.
          e.preventDefault()
          e.stopPropagation()
          if (!e.repeat) rows(results.current!)[0]?.click()
          return
        }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      }
      navigate(e, results.current!)
    }}>
    <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-neutral-700 bg-neutral-900 p-2">
      <Search size={17} className="text-neutral-400"/>
      <input type="search" aria-label="Find a command" placeholder="Find a command" autoComplete="off"
        className="min-h-(--touch) min-w-0 flex-1 rounded bg-neutral-950 px-2 text-sm select-text"
        value={query} onChange={e => { setQuery(e.target.value); ref.current!.scrollTop = 0 }}/>
      <Button variant="ghost" size="icon-lg" className="shell-button" aria-label="Close" onClick={close}><X size={18}/></Button>
    </div>
    <div ref={results} className="p-2">
      {filtered.length === 0 && <p className="p-2 text-sm text-neutral-400">No matching command.</p>}
      {filtered.map(({ title, items }) => <section key={title}>
        <h3 className="px-2 py-1 text-[11px] font-semibold tracking-wide text-neutral-400 uppercase">{title}</h3>
        {items.map(item => <Entry key={item.id} item={item} choose={() => { close(); item.run() }}/>)}
      </section>)}
    </div>
  </dialog>
}
