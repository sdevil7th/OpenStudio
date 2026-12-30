import { SCALE_DEFINITIONS } from '../../src/utils/pianoRollPitch'

// Relative frames in the printed asset. Each curve sample represents up to
// 20 ms of the detected pitch, in integer cents from that note's center.
export const pitchHop = 960
export const noteLimit = 4096
export interface Note {
  start:number
  stop:number
  midi:number
  target:number
  curve?:number[]
  bend?:number[]
  // Position of the first frame within its detection bin after a split or trim.
  phase?:number
  drift?:number
  vibrato?:number
  blend?:number
  bypass?:boolean
}

export interface PitchRecipe {
  version:1
  frames:number
  notes: Note[]
  root:number
  scale:string
  strength:number
}

function check(value: unknown): asserts value {
  if (!value) throw Error('Invalid or unsupported pitch edits.')
}
function fields(value:unknown, names:string[]):asserts value is Record<string,unknown> {
  check(value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).every(k=>names.includes(k)))
}
const integer = (n:unknown,low:number,high:number):n is number=>
  typeof n==='number' && Number.isSafeInteger(n) && n>=low && n<=high

export function checkNotes(notes:unknown, frames:number): asserts notes is Note[] {
  check(Array.isArray(notes) && notes.length<=noteLimit)
  let end = 0
  for (const n of notes) {
    fields(n,['start','stop','midi','target','curve','bend','phase','drift','vibrato','blend','bypass'])
    check(integer(n.start,end,frames) && integer(n.stop,n.start+1,frames) &&
      typeof n.midi==='number' && n.midi>=30 && n.midi<=86 &&
      typeof n.target==='number' && Math.abs(n.target-n.midi)<=6+1e-10)
    const phase = 'phase' in n ? n.phase : 0
    check(integer(phase,0,pitchHop-1) && (!('phase' in n) || n.curve))
    if ('curve' in n) {
      check(Array.isArray(n.curve) && n.curve.length===Math.ceil((n.stop-n.start+phase)/pitchHop))
      for (const cents of n.curve) check(integer(cents,-1200,1200))
    }
    if ('bend' in n) {
      check(Array.isArray(n.curve) && Array.isArray(n.bend) && n.bend.length===n.curve.length)
      for (const cents of n.bend) check(integer(cents,-600,600))
    }
    if ('drift' in n) check(n.curve && integer(n.drift,0,100))
    if ('vibrato' in n) check(n.curve && integer(n.vibrato,0,200))
    if ('blend' in n) check(integer(n.blend,0,100))
    if ('bypass' in n) check(typeof n.bypass==='boolean')
    end = n.stop
  }
}

export function readPitch(raw: unknown): PitchRecipe {
  fields(raw,['version','frames','notes','root','scale','strength'])
  check(raw.version===1 && integer(raw.frames,1,120*48000) && integer(raw.strength,0,100) &&
    integer(raw.root,0,11) && typeof raw.scale==='string' && Object.prototype.hasOwnProperty.call(SCALE_DEFINITIONS,raw.scale))
  checkNotes(raw.notes,raw.frames)
  check(raw.notes.length>0 && raw.notes.every(note=>!!note.curve))
  return raw as unknown as PitchRecipe
}

export function changesPitch(n: Note) {
  return !n.bypass && (Math.abs(n.target-n.midi)>=0.001 || !!n.bend?.some(Boolean) || !!n.drift || (n.vibrato??100)!==100)
}

function cut(n:Note,start:number,stop:number,offset:number) {
  const piece = {...n,start:start-offset,stop:stop-offset}
  if (n.curve) {
    const delta = start-n.start+(n.phase??0)
    const phase = delta%pitchHop
    if (phase) piece.phase=phase
    else delete piece.phase
    const first = Math.floor(delta/pitchHop)
    piece.curve=n.curve.slice(first,first+Math.ceil((stop-start+phase)/pitchHop))
    if (n.bend) piece.bend=n.bend.slice(first,first+piece.curve.length)
  }
  return piece
}

export function recallNotes(pitch: PitchRecipe, offset:number, length:number) {
  readPitch(pitch)
  check(integer(offset,0,pitch.frames) && integer(length,1,pitch.frames-offset))
  return pitch.notes.flatMap(n=>{
    const start=Math.max(offset,n.start), stop=Math.min(offset+length,n.stop)
    return start<stop ? [cut(n,start,stop,offset)] : []
  })
}

export function splitNote(notes:Note[], index:number, frame:number) {
  const n = notes[index]
  if (notes.length>=noteLimit) throw Error('Too many segments. Join adjacent notes before splitting.')
  if (!n || !integer(frame,n.start+pitchHop*2,n.stop-pitchHop*2))
    throw Error('Leave at least 40 ms on either side of the split.')
  const next = notes.slice()
  next.splice(index,1,cut(n,n.start,frame,0),cut(n,frame,n.stop,0))
  return next
}

// Store the attack as an ordinary bypassed segment. Both halves retain
// their original contour phase and edits, including off-grid cuts. Neither
// the fixed-target nor the moving-contour renderer sees the attack samples.
export function separateAttack(notes:Note[],index:number,frames:number) {
  const note=notes[index]
  if(!note || note.bypass) throw Error('Choose a note with correction enabled.')
  const result=splitNote(notes,index,note.start+frames)
  result[index].bypass=true
  return result
}

export function joinNote(notes:Note[], index:number) {
  const a = notes[index], b = notes[index+1]
  if (!a || !b || a.stop!==b.start || Math.abs(a.midi-b.midi)>2)
    throw Error('Join only adjoining segments up to two semitones apart.')
  const merged = {...a,stop:b.stop}
  if (a.curve && b.curve) {
    const phase=a.phase??0
    if (a.bend || b.bend) merged.bend=[]
    merged.curve=Array.from({length:Math.ceil((b.stop-a.start+phase)/pitchHop)},(_,i)=>{
      const frame=a.start+Math.max(0,i*pitchHop-phase)
      const item = frame<b.start ? a : b
      const index=Math.floor((frame-item.start+(item.phase??0))/pitchHop)
      merged.bend?.push(item.bend?.[index]??0)
      const n = item.curve![index]
      const cents = n+Math.round(100*(item.midi-a.midi))
      if (Math.abs(cents)>1200) throw Error('These pitch contours are too far apart.')
      return cents
    })
  } else if (a.curve || b.curve) throw Error('Both segments need a detected pitch contour.')
  const next = notes.slice()
  next.splice(index,2,merged)
  return next
}
