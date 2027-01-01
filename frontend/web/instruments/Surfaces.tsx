import {useClickPreview,type ClickPreview} from './useClickPreview'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { noteKey, position, type Meter } from './grid'
import { studioKitBanks,isStudioKit } from './studioKit'
import { lanes, pads, pitchName, pitches, type Note, type Pattern } from './pattern'

const keys=['KeyA','KeyW','KeyS','KeyE','KeyD','KeyF','KeyT','KeyG','KeyY','KeyH','KeyU','KeyJ']
const digits=pads.map((_,i)=>'Digit'+(i+1))
const expanded=[...digits,'Digit9','Digit0','Minus','Equal']
const padShortcuts='1234567890-='

export function KitBankSelect({index,choose,notes}:{index:number;choose(index:number):void;notes?:Note[]}) {
  return <select className="os-kit-bank" value={index} aria-label="Kit bank"
    onChange={e=>choose(Number(e.target.value))}>
    {studioKitBanks.map(({name,pitches},i)=>{
      const hits=notes?.filter(n=>pitches.includes(n.pitch)).length
      return <option value={i} key={name}>{name}{hits ? ' · '+hits : ''}</option>
    })}
  </select>
}

function KitBanks({index,choose}:{index:number;choose(index:number):void}) {
  return <div className="os-kit-banks">
    <button type="button" aria-label="Previous kit bank" disabled={!index} onClick={()=>choose(index-1)}>‹</button>
    <KitBankSelect {...{index,choose}}/>
    <button type="button" aria-label="Next kit bank" disabled={index===studioKitBanks.length-1} onClick={()=>choose(index+1)}>›</button>
  </div>
}

export function Performance({ clickPreview, drums, kit, fullKit=false, padBank=0, chooseBank, base, play, active, release, second, dynamic=false, pressure }: {
  padBank?:number; chooseBank?(index:number):void
  clickPreview?:ClickPreview
  pressure?(pitch:number,value:number):void
  second?:boolean; dynamic?:boolean; fullKit?:boolean; kit?:Pattern['kit']; drums: boolean; base: number; play(pitch: number, velocity?:number): void; active: number[]; release?(pitch:number):void
}) {
  // Map each press to its original pitch. A second finger or a physical
  // key sharing a note must not release another player's held take early.
  const accessible=useClickPreview(clickPreview)
  const presses=useRef(new Map<string|number,number>())
  const [held,update]=useState<number[]>([])
  // Strike position controls velocity. Movement from that position adds
  // pressure to this key alone. Cache the distance once per pointer and
  // update only the held key's meter, outside the React render loop.
  const touches=useRef(new Map<number,{key:HTMLButtonElement;y:number;travel:number;value:number}>())
  function showTouch(key:HTMLButtonElement,value:number) {
    if(value)key.style.setProperty('--key-pressure',value*100/127+'%')
    else key.style.removeProperty('--key-pressure')
  }
  // The same buttons are reused across octave changes. A captured finger
  // still sounds its original key, but must not paint over the new one.
  useLayoutEffect(()=>{
    const values=new Map<HTMLButtonElement,number>()
    for(const [owner,t] of touches.current){
      const visible=Number(t.key.dataset.pitch)===presses.current.get(owner)
      values.set(t.key,Math.max(values.get(t.key)??0,visible?t.value:0))
    }
    for(const [key,value] of values)showTouch(key,value)
  },[base])
  function aftertouch(id:number,y?:number) {
    const touch=touches.current.get(id),pitch=presses.current.get(id)
    if(!touch||pitch===undefined)return
    const value=y===undefined?0:Math.round(127*Math.min(1,Math.max(0,(Math.abs(y-touch.y)-6)/touch.travel)))
    const previous=touch.value
    if(y===undefined)touches.current.delete(id)
    if(previous===value)return
    touch.value=value
    // Two fingers sharing a pitch own a single note. When one lifts
    // the other finger keeps its own pressure and gate.
    let other=0
    for(const [owner,t] of touches.current) if(owner!==id && presses.current.get(owner)===pitch)
      other=Math.max(other,t.value)
    const next=Math.max(other,value)
    if(next===Math.max(other,previous))return
    if(Number(touch.key.dataset.pitch)===pitch)showTouch(touch.key,next)
    if(y!==undefined || [...presses.current].some(([owner,n])=>owner!==id && n===pitch))
      pressure?.(pitch,next)
  }
  const full=drums&&(fullKit||kit?.pieces.length===lanes.length)
  const pieces=fullKit?studioKitBanks[padBank].pitches:full?lanes:pads
  const bindings=drums?(full?expanded:digits):keys
  function start(id:string|number,pitch:number,velocity?:number) {
    const down=presses.current
    if(down.has(id)) return
    if(id!=='activate' && down.get('activate')===pitch)accessible.end()
    const first=![...down.values()].includes(pitch)
    down.set(id,pitch)
    update([...down.values()])
    if(first) play(pitch,velocity)
  }
  function lift(id:string|number) {
    const down=presses.current
    const pitch=down.get(id)
    if(pitch===undefined) return
    if(typeof id==='number')aftertouch(id)
    down.delete(id)
    update([...down.values()])
    if(![...down.values()].includes(pitch)) release?.(pitch)
  }
  function reset(){
    accessible.end()
    for(const id of presses.current.keys()) lift(id)
  }
  const clearHeld=useEffectEvent(reset)
  useEffect(()=>{
    function hidden(){if(document.hidden)clearHeld()}
    window.addEventListener('blur',clearHeld)
    document.addEventListener('visibilitychange',hidden)
    return ()=>{
      window.removeEventListener('blur',clearHeld)
      document.removeEventListener('visibilitychange',hidden)
    }
  },[])
  // A bank switch can remove a button before its captured pointer lifts.
  useLayoutEffect(()=>() => clearHeld(),[pieces])
  const surface={
    tabIndex:0,
    title:drums&&full?'Focus here and use '+padShortcuts.slice(0,pieces.length).split('').join(' '):drums?'Focus here and use 1–8':'Focus here and use A W S E D F T G Y H U J',
    onBlur(e:React.FocusEvent<HTMLDivElement>){
      // A second finger can move focus to the other octave or a wheel.
      // Captured pointers still own their notes until up, cancel or capture loss.
      if(!e.currentTarget.contains(e.relatedTarget)){
        accessible.end()
        for(const id of presses.current.keys()) if(typeof id==='string')lift(id)
      }
    },
    onKeyDown(e:React.KeyboardEvent<HTMLDivElement>){
      const index=bindings.indexOf(e.code)
      if(index<0||(drums&&index>=pieces.length)||e.altKey||e.ctrlKey||e.metaKey||e.nativeEvent.isComposing||e.currentTarget.closest('fieldset:disabled'))return
      e.preventDefault()
      e.stopPropagation()
      if(!e.repeat)start(e.code,drums?pieces[index]:base+index)
    },
    onKeyUp(e:React.KeyboardEvent<HTMLDivElement>){lift(e.code)},
  }
  function hit(pitch:number){
    return {
      'aria-keyshortcuts':drums?padShortcuts[pieces.indexOf(pitch)]:keys[pitch-base].slice(3),
      onPointerDown(e:React.PointerEvent<HTMLButtonElement>){
        if(e.button!==0)return
        e.preventDefault()
        e.currentTarget.focus({preventScroll:true})
        e.currentTarget.setPointerCapture(e.pointerId)
        const r=dynamic||pressure?e.currentTarget.getBoundingClientRect():undefined
        if(pressure && r)touches.current.set(e.pointerId,{key:e.currentTarget,y:e.clientY,
          travel:Math.max(42,Math.min(110,r.height*.48)),value:0})
        const position=r?Math.min(1,Math.max(0,(e.clientY-r.top)/Math.max(1,r.height))):0
        start(e.pointerId,pitch,dynamic?Math.round(32+95*position):undefined)
      },
      onPointerMove:pressure?(e:React.PointerEvent)=>aftertouch(e.pointerId,e.clientY):undefined,
      onPointerUp(e:React.PointerEvent){lift(e.pointerId)},
      onPointerCancel(e:React.PointerEvent){lift(e.pointerId)},
      onLostPointerCapture(e:React.PointerEvent){lift(e.pointerId)},
      onClick(e:React.MouseEvent){
        if(!e.detail)accessible.activate(()=>start('activate',pitch),()=>lift('activate'))
      },
    }
  }
  if (drums) return <>
    {fullKit && chooseBank && <KitBanks index={padBank} choose={chooseBank}/>}
    <div data-bank={fullKit?padBank:undefined} className={full?'os-pads expanded':'os-pads'} {...surface} role="group" aria-label={second?"Soft drum pads":"Drum pads"}>
    {pieces.map((pitch, i) => <button type="button" key={pitch} {...hit(pitch)}
      data-active={active.includes(pitch)||held.includes(pitch)} aria-label={(second?'Soft ':'Play ') + pitchName(pitch, true)}>
      <small>{full?padShortcuts[i]:String(i + 1).padStart(2, '0')}</small>{pitchName(pitch, true)}
    </button>)}
    </div>
  </>
  let natural = 0
  return <div className="os-keys" {...surface} role="group" aria-label={second?"Upper piano keyboard":"Piano keyboard"}>
    {pitches.map((label, i) => {
      const pitch = base + i, black = label.endsWith('♯'), left = natural / 7 * 100
      if (!black) natural++
      return <button type="button" key={i} {...hit(pitch)} data-pitch={pitch} className={black ? 'black' : 'white'}
        data-active={active.includes(pitch)||held.includes(pitch)} aria-label={'Play ' + pitchName(pitch, false)}
        style={black ? { left: left + '%' } : undefined}>
        {black ? '' : pitchName(pitch, false)}
      </button>
    })}
  </div>
}

interface GridProps {
  padBank?:number
  pattern: Pattern
  snap:boolean
  toggleSnap():void
  base: number
  count: number
  first: number
  playing: number
  cursor: number
  selection:ReadonlySet<string>
  meter:Meter
  multi:boolean
  audition(pitch: number): void
  place(pitch: number, step: number, note?: Note, extend?:boolean,gain?:number,delay?:number): void
  seek(step: number): void
}
export function Roll({ pattern, padBank=0, snap, toggleSnap, base, count, first, playing, cursor, selection, meter, multi, audition, place, seek }: GridProps) {
  const drums = pattern.voice === 'drums'
  const rows = drums ? (isStudioKit(pattern.starter)?studioKitBanks[padBank].pitches:lanes) : pitches.map((_, i) => base + 11 - i)
  const columns = Array.from({ length: count }, (_, i) => ({step:first+i,...position(first+i,meter)}))
  const roll = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // A newly mounted dialog is still closed in child effects. Wait until
    // showModal has established its scrollport, then reveal an actual note.
    // Don't recenter on every edit or steal a player's manual scroll.
    const frame=requestAnimationFrame(()=>{
      const node=roll.current
      if(!node)return
      const note=node.querySelector<HTMLElement>('.os-row:not(.os-steps) [aria-pressed="true"]')
      if(!note){node.scrollTop=drums?0:node.scrollHeight;return}
      const head=node.querySelector<HTMLElement>('.os-steps')?.offsetHeight??0
      const box=note.getBoundingClientRect()
      node.scrollTop+=box.top-node.getBoundingClientRect().top-(head+node.clientHeight-box.height)/2
    })
    return ()=>cancelAnimationFrame(frame)
  }, [base, drums, padBank])
  return <div className="os-roll" data-expanded={isStudioKit(pattern.starter)&&padBank!==0} ref={roll} style={{ '--columns': count } as CSSProperties}
    role="group" aria-label={drums ? 'Drum sequencer' : 'Piano roll'}>
    <div className="os-row os-steps">
      <button aria-label="Snap notes to grid" aria-pressed={snap} onClick={toggleSnap}
        title={'Snap to sixteenths · '+meter.numerator+'/'+meter.denominator}>{snap?'1/16':'Free'}<small>{meter.numerator}/{meter.denominator}</small></button>
      {columns.map(({step,bar,beat,onBeat,downbeat,accent}) => <button key={step}
        aria-label={'Start entry at step ' + (step + 1)} title={'Bar '+bar+' · Beat '+beat+' · Step '+(step+1)}
        data-beat={onBeat} data-bar={downbeat} data-accent={accent} data-cursor={cursor === step}
        data-playing={step === playing} onClick={() => seek(step)}>
        {step + 1}{downbeat && <small>B{bar}</small>}
      </button>)}
    </div>
    {rows.map(pitch => {
      const name = pitchName(pitch, drums)
      const notes = pattern.notes.filter(note => note.pitch === pitch)
      return <div key={pitch} className="os-row" data-sharp={name.includes('♯')}>
        <button className="os-pitch" onClick={() => audition(pitch)} aria-label={'Audition ' + name}>{name}</button>
        {columns.map(({step,onBeat,downbeat}) => {
          const note = notes.find(n => step >= n.step && step < n.step + n.length)
          return <button key={step} aria-label={name + ' step ' + (step + 1)}
            aria-pressed={!!note}
            aria-description={note ? (multi && selection.has(noteKey(note))?'Selected · ':'')+
              'Velocity '+note.velocity+' · '+Number((note.length-((note.releaseTrim??0)+(note.delay??0))/120).toFixed(3))+' steps'+
              (note.roll?' · '+(note.roll.length+1)+' hits · Ticks '+[note.delay??0,...note.roll.map(h=>h.tick)].join(', '):'')+
              (note.delay?' · Starts '+Number((note.delay/(pattern.tempo*8)*1000).toFixed(1))+' ms after the grid':'') : 'Empty'}
            data-playing={step === playing} data-beat={onBeat} data-bar={downbeat}
            data-selected={!!note && selection.has(noteKey(note))}
            onClick={e=>{
              const box=e.currentTarget.getBoundingClientRect()
              const delay=snap||!e.detail?0:Math.max(0,Math.min(119,Math.round(120*(e.clientX-box.left)/box.width)))
              place(pitch,step,note,e.shiftKey || e.ctrlKey || e.metaKey,undefined,delay)
            }}>
            {note && <span data-start={note.step === step} data-end={note.step + note.length === step + 1}
              style={{ right:note.step+note.length===step+1&&note.releaseTrim?'min(calc(100% - 6px), '+note.releaseTrim/1.2+'%)':undefined,
                left:note.step===step&&note.delay?'min(calc(100% - 6px), '+note.delay/1.2+'%)':undefined, '--note-level': 0.45 + 0.55 * note.velocity / 127 } as CSSProperties}/> }
            {note?.roll && note.step===step && <b aria-hidden="true" className="os-stroke-count">×{note.roll.length+1}</b>}
          </button>
        })}
      </div>
    })}
  </div>
}
