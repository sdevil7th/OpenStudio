import { useEffect, useRef, useState } from 'react'
import { defaultStrum, type StrumOptions } from '../../src/utils/strum'
import { X } from 'lucide-react'
import { noteKeys, type Meter } from './grid'
import { starters } from './starters'
import { performed, tripletHits } from './drumTiming'
import { validatePattern, pitchName, type Note, type Pattern } from './pattern'
import { applyDrumStrokes, DrumRollEditor, strokes } from './DrumRollEditor'
import { transform, type Transform } from './transform'

export function NoteTools({ pattern, chosen, meter, close, apply }: {
  pattern: Pattern; chosen:Note[]; meter:Meter; close(): void; apply(changes: ReturnType<typeof transform>): void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, warn] = useState('')
  const selected=chosen[0]
  const [hits,changeHits]=useState(()=>selected?strokes(selected):[])
  const [operation, action] = useState<NonNullable<Transform['operation']>|'rhythm'|'triplets'|'roll'>(
    chosen.length===1 && selected.roll ? 'roll' : 'move')
  const [whole, all] = useState(!selected)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const drums = pattern.voice === 'drums'
  const oneDrum=drums&&!whole&&chosen.length===1
  const unchanged=operation==='roll' && oneDrum && hits.length===(selected.roll?.length??0)+1 &&
    strokes(selected).every((h,i)=>hits[i].tick===h.tick && hits[i].velocity===h.velocity)
  const steps = 16 * pattern.bars
  const number = (title:string, name:string, min:number, max:number, value = 0) =>
    <label key={name}>{title}<input type="number" name={name} required min={min} max={max} step={1} defaultValue={value}/></label>
  return <dialog ref={dialog} className="os-note-tools" aria-label="Edit notes"
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); close() }}>
    <div className="os-title"><h2>Edit notes</h2><button aria-label="Close note tools" onClick={close}><X size={17}/></button></div>
    <form onChange={()=>warn('')} onSubmit={e => {
      e.preventDefault()
      const form = new FormData(e.currentTarget)
      try {
        if(operation==='roll'){
          if(!oneDrum)throw Error('Select one drum hit to edit its timing.')
          if(!unchanged)apply(applyDrumStrokes(pattern,selected,hits))
          return
        }
        if(operation==='triplets'){
          const first=Number(form.get('first'))-1,last=Number(form.get('last'))-1
          const targets=new Set(whole?pattern.notes.filter(n=>n.step>=first&&n.step<=last):chosen)
          const result=tripletHits(pattern,targets)
          const next=validatePattern({...pattern,notes:result.notes})
          const changed=next.notes.filter(n=>result.changed.has(n.pitch*128+n.step))
          return apply({next,focus:changed[0],changed,count:changed.length})
        }
        if(operation==='rhythm'){
          const first=Number(form.get('first'))-1,last=Number(form.get('last'))-1
          const chance=form.get('chance'), gate=form.get('gate')
          const targets=new Set(whole?pattern.notes.filter(n=>n.step>=first&&n.step<=last):chosen)
          if(!targets.size) throw Error('Choose a range with drum hits.')
          const notes=pattern.notes.map(n=>targets.has(n)?{...n,hit:{
            chance:chance===''?n.hit?.chance??100:Number(chance),
            gate:gate===''?n.hit?.gate??0:Number(gate),
          }}:n)
          const next=validatePattern({...pattern,notes,rhythm:{swing:Number(form.get('swing')),seed:Number(form.get('seed'))}})
          const changed=next.notes.filter((_,i)=>targets.has(pattern.notes[i]))
          if(!performed(next).length) throw Error('This seed skips every hit. Change the seed or raise the chance.')
          return apply({next,focus:changed[0],changed,count:changed.length})
        }
        apply(transform(pattern, {
          first: whole ? Number(form.get('first'))-1 : selected!.step,
          last: whole ? Number(form.get('last'))-1 : Math.max(...chosen.map(n=>n.step+n.length-1)),
          selection:whole ? undefined : noteKeys(chosen),
          meter, steps:Number(form.get('move')),
          strum:operation==='strum'?{direction:form.get('direction') as StrumOptions['direction'],
            spreadMs:Number(form.get('spread')),velocityDrop:Number(form.get('drop'))}:undefined,
          ramp:operation==='ramp' ? {from:Number(form.get('from')),to:Number(form.get('to'))} : undefined,
          semitones:Number(form.get('transpose')), velocity:Number(form.get('velocity')),
          copy:form.has('copy'), operation, length:Number(form.get('length')),
        }))
      } catch (reason) { warn(reason instanceof Error ? reason.message : 'Invalid edit.') }
    }}>
      {selected && <div className="flex gap-2">
        <button type="button" aria-pressed={!whole} onClick={() => { all(false);warn('') }}>{chosen.length>1 ? chosen.length+' selected' : pitchName(selected.pitch, drums)+' · step '+(selected.step+1)}</button>
        <button type="button" aria-pressed={whole} onClick={() => { if(operation==='roll')action('move');all(true);warn('') }}>Step range</button>
      </div>}
      {whole && <>
        <p>Changes all notes starting in this range, including hidden octaves.</p>
        {number('First step','first',1,steps,1)}
        {number('Last step','last',1,steps,steps)}
      </>}
      <label>Operation<select aria-label="Operation" value={operation} onChange={event =>{
        warn('')
        action(event.currentTarget.value as typeof operation)
      }}>
        <option value="move">Move or adjust</option>
        <option value="reverse">Reverse range</option>
        <option value="accent">Accent beats</option>
        <option value="ramp">Velocity ramp</option>
        {drums && <option value="roll" disabled={!oneDrum}>Flam, drag or roll{!oneDrum?' · select one hit':''}</option>}
        {drums && <option value="triplets">Eighth-note triplets</option>}
        {drums && <option value="rhythm">Swing, chance and gate</option>}
        {!drums && <>
          <option value="strum">Strum chords</option>
          <option value="legato">Legato</option><option value="length">Set length</option>
          <option value="invert">Invert pitches</option>
          <option value="major">Major chord</option><option value="minor">Minor chord</option>
          <option value="fifth">Add fifth</option>
        </>}
      </select></label>
      {operation==='roll' && oneDrum ?
        <DrumRollEditor {...{pattern,selected,hits}} change={next=>{warn('');changeHits(next)}}/>
      :operation==='strum'?<>
        <p>Choose notes starting together. The first pitch stays on the beat. The others enter later and release at their original times.</p>
        <label>Direction<select name="direction" defaultValue={defaultStrum.direction}>
          <option value="down">Down · low to high</option>
          <option value="up">Up · high to low</option>
          <option value="alternate">Alternate · start down</option>
        </select></label>
        {number('Stroke time (ms)','spread',1,120,defaultStrum.spreadMs)}
        {number('Velocity drop','drop',0,40,defaultStrum.velocityDrop)}
        <p>Stroke time spans the whole chord. Set the drop to 0 to keep all velocities.{!drums && pattern.starter && starters[pattern.starter]?.studio && ' For ringing chords, set Glide to 0 in Tone.'}</p>
      </>:operation==='triplets'?<p>Expand each chosen hit into three evenly spaced attacks over a quarter note. Use an on-grid hit with two empty steps after it. This adds two editable hits per selection.</p>:operation==='rhythm'?<>
        <p>Swing and seed apply to the pattern. Repeating a saved loop repeats the same hits.</p>
        {number('Swing (%)','swing',0,100,pattern.rhythm?.swing??0)}
        {number('Chance seed','seed',1,2147483647,pattern.rhythm?.seed??1)}
        <p>Chance and gate affect the chosen hits. Leave blank to keep existing values. A gate of 0 lets a sample ring out.</p>
        <label>Chance (%)<input key={'chance'+whole} name="chance" type="number" min="0" max="100" step="1"
          defaultValue={!whole&&chosen.length===1?selected.hit?.chance??100:''}/></label>
        <label>Gate (%)<input key={'gate'+whole} name="gate" type="number" min="0" max="100" step="1"
          defaultValue={!whole&&chosen.length===1?selected.hit?.gate??0:''}/></label>
      </>:<>
      {operation==='length' && number('Length in steps','length',1,steps,selected?.length ?? 1)}
      {number('Move by steps','move',1-steps,steps-1)}
      {!drums && number('Transpose by semitones','transpose',-71,71)}
      {operation==='ramp' ? <>
        {number('Starting velocity','from',1,127,64)}
        {number('Ending velocity','to',1,127,112)}
      </> : number('Adjust velocity','velocity',-126,126)}
      <label>Keep originals<input type="checkbox" name="copy"/></label>
      </>}
      {error && <p role="alert" className="text-amber-200">{error}</p>}
      <button className="primary w-full" disabled={unchanged}>Apply note changes</button>
    </form>
  </dialog>
}
