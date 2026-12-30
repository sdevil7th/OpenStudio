import { useState, useLayoutEffect, useMemo, useRef } from 'react'
import { MOUSE_BEHAVIOR_PROFILE_OPTIONS } from '../../src/utils/mouseBehaviorProfiles'
import { pointerProfile, mouseKey, gestureGuide } from './pointer'
import { mouseValue, wheelActions, wheelLabels, type WheelChord, type MousePreferences } from './wheelBindings'
import { Check, Search } from 'lucide-react'
import { KEYBOARD_SHORTCUT_PROFILES, isKeyboardShortcutProfileId } from '../../src/utils/shortcutProfiles'
import type { Group } from './Commands'
import { getShortcutPlatform } from '../../src/utils/platform'
import { getCustomShortcutTargetBindings } from '../../src/utils/customShortcutProfiles'
import {
  activeProfile, chooseProfile, copyProfile, keyboardStorageLimit, profileFile, desktopProfileCopy, bindingId,
  profileName, readProfile, readProfileFile, removeProfile, renameProfile, shortcutSheet,
} from './profileTransfer'
import { resolveKeys, updateKey, storageKey, type Preferences } from './shortcuts'

interface Props {
  groups: Group[]
  value: Preferences
  save(value: Preferences): void
  download(file:Blob, name:string):void|Promise<void>
}

interface PointerProps { mouse: MousePreferences; saveMouse(id: MousePreferences): void }

function MouseSettings({mouse,saveMouse}:PointerProps) {
  const [draft,change]=useState(mouse)
  const [unavailable,failed]=useState(false)
  const profile = pointerProfile(draft.id,undefined,draft.bindings)
  const rows = gestureGuide(profile)
  const primary = profile.platform === 'macos' ? 'Cmd' : 'Ctrl'
  function save() {
    try { localStorage.setItem(mouseKey, mouseValue(draft)) }
    catch { failed(true); return }
    saveMouse(draft)
  }
  return <section className="flex min-w-0 flex-col gap-3 text-sm" aria-label="Mouse and trackpad settings">
    <label className="flex flex-col gap-1">Mouse profile
      <select className="h-11 w-full min-w-0 rounded border border-neutral-700 bg-neutral-950 px-2 text-sm"
        value={draft.id} onChange={e=>{ if (isKeyboardShortcutProfileId(e.target.value)) change({id:e.target.value,bindings:{}}) }}>
        {MOUSE_BEHAVIOR_PROFILE_OPTIONS.map(p=><option key={p.value} value={p.value}>{p.label}</option>)}
      </select>
    </label>
    <p className="text-xs text-neutral-400">This choice applies to the arrangement on this device. Keyboard shortcuts and touchscreen gestures stay independent.</p>
    <details>
      <summary className="min-h-11 cursor-pointer">Customize wheel gestures</summary>
      <p className="text-xs text-neutral-400">These bindings apply over the timeline. Choosing a different profile resets them. Pinch and horizontal trackpad scrolling keep their usual behavior.</p>
      {Object.entries(wheelLabels(profile.platform==='macos')).map(([name,label])=>{
        const chord=name as WheelChord
        return <label key={name} className="my-2 block">{label}
          <select className="choice w-full" aria-label={label} value={draft.bindings[chord]??''}
            onChange={e=>{
              const bindings={...draft.bindings}
              const value=e.target.value
              if(!value) delete bindings[chord]
              else if(Object.hasOwn(wheelActions,value)) bindings[chord]=value as keyof typeof wheelActions
              change({...draft,bindings})
            }}>
            <option value="">Profile default</option>
            {Object.entries(wheelActions).map(([id,title])=><option key={id} value={id}>{title}</option>)}
          </select>
        </label>
      })}
      <button className="choice" disabled={!Object.keys(draft.bindings).length}
        onClick={()=>change({...draft,bindings:{}})}>Reset wheel gestures</button>
    </details>
    <dl className="space-y-2 rounded bg-neutral-950 p-3 text-xs">
      {rows.map(([gesture,operation])=><div className="flex justify-between gap-2" key={gesture}>
        <dt className="text-neutral-400">{operation}</dt><dd className="text-right font-mono">{gesture}</dd>
      </div>)}
    </dl>
    <p className="text-xs text-neutral-400">Drag the middle of a clip along its track or onto another track. Shift or {primary} + click toggles selection. Scroll sideways with a trackpad. Browser and system gestures can take priority.</p>
    {unavailable && <p role="alert" className="text-xs text-amber-300">Device storage is unavailable. Apply this profile until Studio closes.</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <button className="action secondary" disabled={draft.id==='openstudio'&&!Object.keys(draft.bindings).length} onClick={()=>change({id:'openstudio',bindings:{}})}>Use OpenStudio</button>
      {unavailable ? <button className="action primary" onClick={()=>saveMouse(draft)}>Use for this session</button>
        : <button className="action primary" onClick={save}><Check size={14}/>Save mouse profile</button>}
    </div>
  </section>
}

export function KeyboardSettings(props: Props & PointerProps) {
  const [showMouse,show]=useState(false)
  return <div className="space-y-3">
    <div className="flex gap-1" role="group" aria-label="Input settings">
      <button className="action secondary flex-1 aria-pressed:bg-sky-900" aria-pressed={!showMouse} onClick={()=>show(false)}>Keyboard</button>
      <button className="action secondary flex-1 aria-pressed:bg-sky-900" aria-pressed={showMouse} onClick={()=>show(true)}>Mouse &amp; trackpad</button>
    </div>
    <div hidden={!showMouse}><MouseSettings mouse={props.mouse} saveMouse={props.saveMouse}/></div>
    <div hidden={showMouse}><KeySettings {...props}/></div>
  </div>
}

type ShortcutItem={id:string;title:string;name:string;disabled?:boolean}
const action='action secondary min-h-11 min-w-0 justify-center px-2 text-xs'
const field='h-11 w-full min-w-0 rounded border border-neutral-700 bg-neutral-950 px-2 text-sm'

function Conflicts({commands,keys}:{commands:ShortcutItem[];keys:ReturnType<typeof resolveKeys>}) {
  if(!keys.warnings.length) return null
  const names=new Map(commands.map(c=>[c.id,c.name]))
  return <details className="text-xs text-amber-200">
    <summary className="flex min-h-11 cursor-pointer items-center">Review unavailable bindings ({keys.warnings.length})</summary>
    <ul tabIndex={0} aria-label="Unavailable shortcuts" className="max-h-36 overflow-auto">
      {keys.warnings.map(({id,key,owner},i)=><li key={i} className="mb-2 wrap-anywhere">
        {names.get(id)} · <kbd>{key}</kbd> · {owner ? 'Assigned to '+names.get(owner) : 'Reserved or unavailable on this device'}
      </li>)}
    </ul>
  </details>
}

function DesktopCopy({draft,commands,save}:{draft:Preferences;commands:ShortcutItem[];save(file:Blob):void}){
  const [open,show]=useState(false)
  const result=useMemo(()=>{
    if(!open)return
    try{return desktopProfileCopy(draft)}
    catch(reason){return reason instanceof Error?reason:new Error('Cannot prepare this profile.')}
  },[draft,open])
  const names=new Map(commands.map(c=>[c.id,c.name]))
  return <details className="min-w-0 rounded bg-neutral-950 px-2 text-xs" onToggle={e=>show(e.currentTarget.open)}>
    <summary className="min-h-11 cursor-pointer py-3">Review desktop copy</summary>
    {result instanceof Error?<p role="alert" className="wrap-anywhere">{result.message}</p>:result&&<>
      <p role="status">{result.count} shared commands · {result.omitted.length} omitted. Desktop checks its own shortcuts and conflicts.</p>
      <p className="my-1">Export profile keeps every command. This separate copy includes only commands verified in both editors.</p>
      {result.mapped.length+result.omitted.length>0&&<ul tabIndex={0} aria-label="Desktop copy changes" className="max-h-36 overflow-auto wrap-anywhere">
        {result.mapped.map(({id,target})=><li key={id} className="mb-1">{names.get(id)??id} → {target}</li>)}
        {result.omitted.map(id=><li key={id} className="mb-1 text-amber-200">Omit · {names.get(id)??id}</li>)}
      </ul>}
      <button className={action+' my-2'} disabled={!result.count&&!!result.omitted.length} onClick={()=>save(result.file)}>Export desktop copy</button>
    </>}
  </details>
}

function ProfileTools({draft,commands,keys,download,choose}:{
  draft:Preferences;commands:ShortcutItem[];keys:ReturnType<typeof resolveKeys>
  download:Props['download'];choose(next:Preferences):void
}) {
  const active=activeProfile(draft)
  const [name,title]=useState('')
  const [candidate,review]=useState<ReturnType<typeof readProfile>>()
  const [busy,wait]=useState(false)
  const [error,warn]=useState('')
  const [deleting,confirm]=useState(false)
  const [accepted,accept]=useState(false)
  const nameField=useRef<HTMLInputElement>(null)
  useLayoutEffect(()=>{if(candidate&&!busy)nameField.current?.focus()},[candidate,busy])
  const file=useRef<HTMLInputElement>(null)
  const ids=commands.map(c=>c.id).join('|')
  const preview=useMemo(()=>candidate && resolveKeys(ids.split('|'),{
    profile:candidate.baseProfileId,changes:{},saved:{schemaVersion:2,activeProfileId:candidate.id,profiles:[candidate]},
  }),[candidate,ids])
  const all=Object.keys(candidate?.bindings??active?.bindings??draft.changes[draft.profile]??{})
  const portable=all.some(id=>id.startsWith('portable.')||id.startsWith('custom.'))
  function apply(next:()=>Preferences) {
    try {
      choose(next())
      confirm(false);review(undefined);title('');warn('')
    } catch(e){ warn(e instanceof Error?e.message:'Could not change this profile.') }
  }
  async function run(operation:()=>void|Promise<void>) {
    wait(true);warn('');confirm(false)
    try { await operation() }
    catch(e) { warn(e instanceof Error ? e.message : 'Could not transfer shortcuts.') }
    finally { wait(false) }
  }
  return <details className="rounded border border-neutral-700 px-2">
    <summary className="cursor-pointer py-3">Manage profiles &amp; print shortcuts</summary>
    <fieldset disabled={busy} className="grid min-w-0 gap-2 pb-3">
      <p className="text-xs text-neutral-300">Copies stay separate. Save shortcuts to keep changes. Closing discards this draft.</p>
      {candidate && preview && <div className="rounded bg-neutral-950 p-2 text-xs">
        <p role="status" className="wrap-anywhere">Review {candidate.name} · {preview.customIds.size} commands on this device.
          {' '}{all.length-preview.customIds.size} other commands or platform settings stay in the file.</p>
        <ul tabIndex={0} aria-label="Imported shortcuts" className="max-h-40 overflow-auto">
          {commands.filter(c=>preview.customIds.has(c.id)).map(c=><li key={c.id} className="py-1 wrap-anywhere">
            {c.name} · {preview.display(c.id)||'Unassigned here'}
            {bindingId(candidate.bindings,c.id)!==c.id&&<span className="block text-neutral-400">From {bindingId(candidate.bindings,c.id)}</span>}
          </li>)}
        </ul>
        <Conflicts commands={commands} keys={preview}/>
        {!!preview.warnings.length&&<label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={accepted} onChange={e=>accept(e.target.checked)}/>
          Use the available keys with these conflicts
        </label>}
      </div>}
      <label className="grid min-w-0 gap-1">Profile name
        <input ref={nameField} className={field} maxLength={64} value={name} autoComplete="off" placeholder="My shortcuts"
          onChange={e=>{title(e.currentTarget.value);confirm(false);warn('')}}/>
      </label>
      {candidate ? <>
        <button className={action} disabled={!!preview?.warnings.length&&!accepted} onClick={()=>apply(()=>copyProfile(draft,name,candidate))}>Use imported copy</button>
        <button className={action} onClick={()=>{review(undefined);title('');warn('')}}>Cancel import</button>
      </> : <>
        <button className={action} onClick={()=>apply(()=>copyProfile(draft,name))}>Copy current profile</button>
        {active && <div className="grid grid-cols-2 gap-1">
          <button className={action} onClick={()=>apply(()=>renameProfile(draft,name))}>Rename profile</button>
          <button className={action} onClick={()=>deleting?apply(()=>removeProfile(draft)):confirm(true)}>
            {deleting?'Confirm delete':'Delete profile'}
          </button>
        </div>}
        <input hidden ref={file} type="file" aria-label="Shortcut JSON file" accept=".json,application/json"
          onChange={event=>{
            const input=event.currentTarget, chosen=input.files?.[0]
            input.value=''
            if(chosen) void run(async()=>{
              const parsed=await readProfileFile(chosen)
              accept(false)
              title(parsed.name)
              review(parsed)
            })
          }}/>
        <button className={action} onClick={()=>file.current?.click()}>Import profile</button>
        <button className={action} onClick={()=>void run(()=>download(profileFile(draft),'OpenStudio-keyboard.json'))}>Export profile</button>
        <DesktopCopy draft={draft} commands={commands} save={blob=>void run(()=>download(blob,'OpenStudio-desktop-keyboard.json'))}/>
        <button className={action} onClick={()=>void run(()=>download(shortcutSheet(profileName(draft),
          commands.map(c=>({title:c.title,name:c.name,key:keys.display(c.id)}))),'OpenStudio-shortcuts.html'))}>Save printable reference</button>
      </>}
      {portable && !candidate && <p className="text-xs text-amber-200">This profile includes mobile or web commands. Choose Review desktop copy to check which commands transfer.</p>}
      {busy && <p role="status">Transferring shortcuts…</p>}
      {error && <p className="text-amber-300 wrap-anywhere" role="alert">{error}</p>}
    </fieldset>
  </details>
}

function KeySettings({groups, value, save, download}:Props) {
  const [draft, setDraft] = useState(value)
  const [query, filter] = useState('')
  const [chosen, select] = useState('')
  const [error, warn] = useState('')
  const [capturing, record] = useState(false)
  const [resetting, reset] = useState(false)
  const [unavailable, cannotStore] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLSelectElement>(null)
  const binding = useRef<HTMLButtonElement>(null)
  const changedKey = useRef(false)
  useLayoutEffect(()=>{
    if(!changedKey.current)return
    changedKey.current=false
    // A changed binding may no longer match the user's search. Keep
    // keyboard focus and the highlighted command together after the edit.
    binding.current?.focus()
    const box=list.current
    const row=box?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
    if(box&&row) {
      const bounds=box.getBoundingClientRect(), item=row.getBoundingClientRect()
      if(item.top<bounds.top || item.bottom>bounds.bottom)box.scrollTop+=item.top-bounds.top-2
    }
  },[draft])
  const commands = groups.flatMap(({title,items})=>items.map(item=>({ ...item, title })))
  const ids = commands.map(item=>item.id).join('|')
  const keys = useMemo(()=>resolveKeys(ids.split('|'),draft),[ids,draft])
  const terms = query.toLowerCase().trim().split(/\s+/)
  const results = commands.filter(item=>terms.every(q=>
    [item.title,item.name,keys.display(item.id)].join(' ').toLowerCase().includes(q)))
  const selected = results.find(item=>item.id===chosen) ?? results[0]
  const overrides = draft.changes[draft.profile] ?? {}
  const active=activeProfile(draft)
  const canReset=!!selected && (active ? getCustomShortcutTargetBindings(active.bindings[bindingId(active.bindings,selected.id)],getShortcutPlatform())!==undefined
    : overrides[selected.id]!==undefined)

  function choose(next:Preferences) {
    change(next);filter('');select('')
    picker.current?.focus()
    if(list.current) list.current.scrollTop=0
  }
  function navigate(index:number){
    const item=results[index]
    if(!item) return
    select(item.id);warn('');record(false)
    list.current?.querySelectorAll('button')[index]?.focus()
  }
  function change(next:Preferences) {
    setDraft(next)
    record(false)
    reset(false)
    warn('')
  }
  function assign(value: string | undefined) {
    if(!selected) return
    try {
      const next=updateKey(draft,selected.id,value)
      select(selected.id)
      const title=(selected.title+' '+selected.name).toLowerCase()
      if(terms.some(term=>!title.includes(term)))filter('')
      changedKey.current=true
      change(next)
    }
    catch(e){ warn(e instanceof Error ? e.message : 'Could not save this key.');record(false) }
  }
  function confirm() {
    const serialized=JSON.stringify(draft)
    if(serialized.length>keyboardStorageLimit) {
      warn('This shortcut collection is too large. Export and remove an unused profile first.')
      return
    }
    try { localStorage.setItem(storageKey,serialized) }
    catch {
      cannotStore(true)
      warn('Device storage unavailable. You can use these shortcuts until Studio closes.')
      return
    }
    save(draft)
  }

  return <div className="flex min-w-0 flex-col gap-3 text-sm">
    <label className="flex min-w-0 items-center gap-2">Profile
      <select ref={picker} aria-label="Keyboard profile" className={field+' truncate'} value={active?'custom:'+active.id:draft.profile} onChange={event=>{
        const profile=event.currentTarget.value
        try {
          if(isKeyboardShortcutProfileId(profile)) choose(chooseProfile(draft,profile))
          else if(profile.startsWith('custom:')) choose(chooseProfile(draft,draft.profile,profile.slice(7)))
        } catch(e){warn(e instanceof Error?e.message:'Could not switch profiles.')}
      }}>
        {KEYBOARD_SHORTCUT_PROFILES.map(item=><option value={item.id} key={item.id}>{item.name}</option>)}
        {!!draft.saved?.profiles.length && <optgroup label="My profiles">
          {draft.saved.profiles.map(item=><option value={'custom:'+item.id} key={item.id}>{item.name}</option>)}
        </optgroup>}
      </select>
    </label>
    <ProfileTools key={active?.id??draft.profile} draft={draft} commands={commands} keys={keys} choose={choose} download={download}/>
    {active && <p role="status" className="text-xs text-neutral-300 wrap-anywhere">{active.name} · Based on {KEYBOARD_SHORTCUT_PROFILES.find(item=>item.id===draft.profile)?.name}.
      Reassigning replaces the selected command’s keys for this platform only.</p>}
    <Conflicts commands={commands} keys={keys}/>
    <label className="flex items-center gap-2"><Search size={17}/>
      <input className={field} aria-label="Filter shortcuts" type="search" autoComplete="off"
        placeholder="Command or key" value={query} aria-describedby="command-search-hint"
        onKeyDown={event=>{
          if(event.nativeEvent.isComposing || !results.length) return
          if(event.key==='ArrowDown' || event.key==='ArrowUp'){
            event.preventDefault();navigate(event.key==='ArrowUp'?results.length-1:0)
          }
        }}
        onChange={event=>{
          filter(event.target.value); select(''); warn(''); record(false)
          if (list.current) list.current.scrollTop=0
        }}/>
    </label>
    <p id="command-search-hint" className="text-xs text-neutral-300" role="status">
      {results.length} {results.length===1?'command':'commands'} · Arrows browse. Tab to set a shortcut.
    </p>
    <div className="h-[clamp(132px,29dvh,258px)] overflow-auto rounded border border-neutral-700 bg-neutral-950"
      ref={list} role="group" aria-label="Shortcut assignments">
      {results.map((item,index)=><button key={item.id} type="button" aria-label={'Configure '+item.name}
        tabIndex={item===selected?0:-1}
        aria-description={[item.title,keys.display(item.id)||'Unassigned',item.disabled?'Unavailable in the current workspace':'', (index+1)+' of '+results.length].filter(Boolean).join(' · ')}
        onKeyDown={event=>{
          if(event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
          // Some WebKit configurations skip buttons on Tab. Route just this
          // step explicitly, leaving Tab out of the editor and back to search native.
          if(event.key==='Tab' && !event.shiftKey && binding.current){
            event.preventDefault()
            binding.current.focus()
            return
          }
          const next=event.key==='ArrowDown'?index+1:event.key==='ArrowUp'?index-1:
            event.key==='Home'?0:event.key==='End'?results.length-1:undefined
          if(next!==undefined){event.preventDefault();navigate(next)}
        }}
        className="flex min-h-11 w-full items-center gap-2 border-b border-neutral-800 px-2 py-1 text-left hover:bg-neutral-800 aria-pressed:bg-sky-900"
        aria-pressed={item===selected} onClick={()=>{select(item.id);warn('');record(false)}}>
        <span className="min-w-0 flex-1 wrap-anywhere">
          <span className="block text-[10px] uppercase tracking-wide text-neutral-400">{item.title}{keys.customIds.has(item.id) ? ' · Custom' : ''}</span>
          {item.name}
        </span>
        <kbd className="max-w-[45%] text-right text-xs wrap-anywhere">{keys.display(item.id)||'—'}</kbd>
      </button>)}
      {!results.length && <p className="p-3 text-neutral-400">No matching commands.</p>}
    </div>
    {selected && <div className="flex flex-col gap-1">
      <div role="status" aria-atomic="true" className="flex items-center justify-between gap-2">
        <strong className="min-w-0 wrap-anywhere">{selected.name}</strong>
        <kbd className="text-right text-xs wrap-anywhere">{keys.display(selected.id)||'Unassigned'}</kbd>
      </div>
      {selected.disabled && <p className="text-xs text-neutral-300">This command is unavailable in the current workspace. Its binding can still be changed.</p>}
      <button type="button" ref={binding} className={action} aria-pressed={capturing}
        aria-description={selected.name+' · '+(keys.display(selected.id)||'Unassigned')}
        onClick={e=>{record(!capturing);warn('');e.currentTarget.focus()}}
        onBlur={()=>record(false)}
        onKeyDown={event=>{
          if (event.key==='Tab' && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey &&
              !event.nativeEvent.isComposing){
            event.preventDefault()
            navigate(results.indexOf(selected))
            return
          }
          if (!capturing || event.key==='Tab') return
          event.stopPropagation()
          event.preventDefault()
          if (event.key==='Escape') { record(false); warn(''); return }
          if (event.repeat || event.nativeEvent.isComposing || ['Shift','Control','Alt','Meta'].includes(event.key)) return
          const result=keys.capture(event.nativeEvent,keys.isTrackKey(selected.id))
          if (!result) { warn('This key is reserved or unavailable. Try a different key.'); return }
          const other=commands.find(c=>c.id===result.id && c.id!==selected.id)
          if (other) {warn(result.label+' is assigned to '+other.name+'. Clear that assignment first.');return}
          assign(result.key)
        }}>
        {capturing?'Press keys now · Escape cancels':'Set shortcut'}
      </button>
      <div className="grid grid-cols-2 gap-1">
        <button className={action} disabled={!keys.display(selected.id)} onClick={()=>assign('')}>Clear binding</button>
        <button className={action} disabled={!canReset} onClick={()=>assign(undefined)}>{active?'Use shared keys':'Use default'}</button>
      </div>
    </div>}
    <p className="text-xs text-neutral-400">Track mute, solo and delete apply when a track header or mixer strip button has focus. Use a hardware keyboard to assign a shortcut. Browser and system shortcuts can take priority. Changes stay on this device.</p>
    {error && <p className="text-amber-300" role="alert">{error}</p>}
    <div className="flex flex-wrap justify-between gap-2">
      {!active && <button className={action} disabled={!Object.keys(overrides).length} onClick={()=>{
        if (!resetting) return reset(true)
        change({...draft,changes:{...draft.changes,[draft.profile]:{}}})
      }}>{resetting?'Confirm reset':'Reset profile'}</button>}
      <button className="action primary" onClick={confirm}><Check size={14}/>Save shortcuts</button>
      {unavailable && <button className={action} onClick={()=>save(draft)}>Use for this session</button>}
    </div>
  </div>
}
