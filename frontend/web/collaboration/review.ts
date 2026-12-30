import { end, FRAME_LIMIT, uid, type Session } from '../session'
import { checkMarkers, MARKER_LIMIT, type Marker } from '../shell/markers'

export type Proposal={id:string;from:number;to?:number;text:string}
export type ReviewRow={item:Proposal;state:'pending'|'delivered'|'received'}
export const maxNotes=96

function check(value:unknown,message='Invalid review note.'):asserts value {
  if (!value) throw Error(message)
}
export function validId(id:unknown):id is string {
  return typeof id==='string' && /^review_[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
}
export function checkNote(value:unknown,limit:number):asserts value is Proposal {
  const n=value as Proposal
  check(n && typeof n==='object' && !Array.isArray(n) && validId(n.id) &&
    Object.keys(n).length===('to' in n?4:3))
  check(typeof n.text==='string' && n.text.trim()===n.text && n.text.length>0 && n.text.length<=80 &&
    !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(n.text),'Use one line of 1–80 characters.')
  check(Number.isSafeInteger(n.from) && n.from>=0 && n.from<=limit &&
    (!('to' in n) || Number.isSafeInteger(n.to) && n.to!>n.from && n.to!<=limit),
    'Choose a position in the project. A region must end after its start.')
}
export function note(from:number,text:string,to?:number):Proposal {
  return {id:'review_'+uid(),from,text:text.trim(),...(to!==undefined && {to})}
}

// The disclosed comparison concerns project identity and timeline alignment.
// No source reads, media digest, notes, marker names, device or artist identity.
export async function timelineId(doc:Session) {
  const clock=[doc.id,doc.tempo??120,doc.metronome?.numerator??4,doc.metronome?.denominator??4,
    (doc.tempoMarkers??[]).map(m=>[m.frame,m.tempo]),
    ...(doc.meterMarkers?.length ? [doc.meterMarkers.map(m=>[m.frame,m.numerator,m.denominator])] : []),
    doc.tracks.map(t=>[t.id,t.clips.map(c=>[c.id,c.start,c.offset,c.length])])]
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(clock)))
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
}

function same(a:Proposal,b:Proposal) {
  return a.from===b.from && a.to===b.to && a.text===b.text
}

// Never persist signaling, pairing values, channel objects or project media.
// Acknowledgements follow a successful durable write on the receiving device.
type Store=Pick<Storage,'getItem'|'setItem'|'removeItem'>
export class ReviewLog {
  private current:ReviewRow[]=[]
  private readonly key:string
  private baseline:string|null
  constructor(readonly timeline:string,readonly limit:number,private readonly storage:Store) {
    this.key='openstudio.local-review.v1.'+timeline
    const data=this.baseline=storage.getItem(this.key)
    if(data===null) return
    check(data.length<=65536)
    const rows=JSON.parse(data)
    check(Array.isArray(rows) && rows.length<=maxNotes)
    const ids=new Set<string>()
    for(const r of rows) {
      check(r && Object.keys(r).length===2 && ['received','pending','delivered'].includes(r.state))
      checkNote(r.item,limit)
      check(!ids.has(r.item.id))
      ids.add(r.item.id)
    }
    this.current=rows
  }
  get rows():readonly ReviewRow[] { return this.current }
  // The workspace lock is still the writer lock. Refuse an older snapshot
  // after site data is cleared, changed externally, or becomes inaccessible.
  assertCurrent(){
    let value:string|null
    try{value=this.storage.getItem(this.key)}
    catch{throw Error('Review storage unavailable. Reopen review after checking site storage.')}
    check(value===this.baseline,'Saved review notes changed or were deleted. Reopen review before continuing.')
  }
  private write(rows:ReviewRow[]) {
    check(rows.length<=maxNotes,'This local review is full. Finish reviewing your notes and clear the list to start again.')
    const value=rows.length?JSON.stringify(rows):null
    this.assertCurrent()
    try {
      if(value!==null) this.storage.setItem(this.key,value)
      else this.storage.removeItem(this.key)
    } catch { throw Error('Could not save the review on this device. Check site storage.') }
    this.baseline=value
    this.current=rows
  }
  clear() {this.write([])}
  add(item:Proposal,received:boolean) {
    checkNote(item,this.limit)
    const old=this.current.find(r=>r.item.id===item.id)
    if(old) {
      this.assertCurrent()
      check(received && old.state==='received' && same(item,old.item),'Conflicting note. Disconnect and check the project.')
      return
    }
    this.write([...this.current,{item,state:received?'received':'pending'}])
  }
  acknowledge(id:string) {
    const row=this.current.find(r=>r.item.id===id)
    check(row && row.state==='pending','Unexpected review receipt.')
    this.write(this.current.map(r=>r===row?{item:row.item,state:'delivered'}:r))
  }
}

export async function reviewed(doc:Session,log:ReviewLog,chosen:ReadonlySet<string>) {
  check(log.timeline===await timelineId(doc),'The timeline changed. Reopen the matching project copy.')
  log.assertCurrent()
  return addReviewNotes(doc,log.rows,chosen)
}

export function addReviewNotes(doc:Session,available:readonly ReviewRow[],chosen:ReadonlySet<string>) {
  const rows=available.filter(r=>chosen.has(r.item.id))
  check(rows.length && rows.length===chosen.size,'Select available notes to add.')
  const existing=doc.markers??[]
  check(existing.length+rows.length<=MARKER_LIMIT,'The project allows up to 256 markers and regions.')
  const added:Marker[]=rows.map(({item,state})=>{
    checkNote(item,end(doc))
    check(!existing.some(m=>m.id===item.id),'One or more review notes are already in this project.')
    const {id,from,to,text}=item
    return {id,from,name:text,color:state==='received'?'#47d7ba':'#60a5fa',...(to!==undefined && {to})}
  })
  const markers=existing.concat(added).sort((a,b)=>a.from-b.from)
  checkMarkers(markers,FRAME_LIMIT)
  return {...doc,markers}
}
