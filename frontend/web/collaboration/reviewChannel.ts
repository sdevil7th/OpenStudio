import { checkChanges, type Change } from './reviewMix'
import { uid } from '../session'
import { checkNote, validId, type Proposal, type ReviewLog } from './review'

type Phase='opening'|'pair'|'waiting'|'matching'|'live'|'closed'
type Incoming={id:string;stage:'ask'|'allowed'}|{id:string;stage:'received';changes:Change[]}
type Outgoing={id:string;stage:'asking'|'allowed'|'sent'}
export type RoomStatus={phase:Phase;message:string;cue?:number;incoming?:Incoming;outgoing?:Outgoing}
const invitationExpiry='Review invitation expired. Create a fresh invitation.'
const reviewExpiry='This two-hour session ended. Start a new connection to continue.'
const receiptExpiry='No receipt yet. Reconnect to retry saved notes.'
// Browser timers can be deferred while suspended. Check both clocks before
// resuming, since a phone may also stop advancing performance.now in sleep.
function deadline(ms:number,message:string,close:(message:string)=>void){
  const wall=Date.now()+ms,monotonic=performance.now()+ms
  const timer=setTimeout(()=>close(message),ms)
  return {message,expired:()=>Date.now()>=wall||performance.now()>=monotonic,clear:()=>clearTimeout(timer)}
}
const unexpected='Unexpected review message. The connection closed.'
const version=(rounds:boolean)=>rounds?'OpenStudio live review 2':'OpenStudio live review 1'
function check(ok:unknown,message=unexpected):asserts ok {
  if(!ok) throw Error(message)
}

// Each review uses a fresh ordered, negotiated channel. Both participants
// must confirm the pairing code before exchanging timeline comparisons.
// Opening a new connection never sends older notes or invites automatically.
export class ReviewChannel {
  private peerMixer=false
  get canMix() {return this.peerMixer && !!this.routing}
  setMixerSupport(supported:boolean) {
    check(this.phase==='opening')
    this.peerMixer=supported
  }
  private agreed=false
  private remote=false
  private phase:Phase='opening'
  private session:ReturnType<typeof deadline>
  private readonly pending=new Map<string,ReturnType<typeof deadline>>()
  private messages=0
  private cue?:number
  private sentCues=0
  private incoming?:Incoming
  private outgoing?:Outgoing
  private readonly requests=new Set<string>()
  private sentRequests=0
  // Ordered delivery on each side cannot prevent opposite-direction
  // messages crossing. Retire each consent token for this room only.
  private readonly withdrawn=new Set<string>()
  private readonly declined=new Set<string>()
  constructor(private readonly channel:RTCDataChannel,private readonly log:ReviewLog,
    private readonly publish:(status:RoomStatus)=>void,readonly rounds=false,readonly routing?:string) {
    channel.onopen=()=>{if(this.valid()) this.move('pair','Compare the pairing check before sharing anything.')}
    channel.onerror=()=>this.close('Local channel interrupted. Earlier saved notes are available below.')
    channel.onclose=()=>this.close('Peer disconnected. Earlier saved notes remain on this device.')
    channel.onmessage=event=>{
      try {this.receive(event.data)}
      catch(e) {this.close(e instanceof Error && !(e instanceof SyntaxError)?e.message:unexpected)}
    }
    this.session=deadline(180000,invitationExpiry,message=>this.close(message))
  }
  valid(){
    if(this.phase==='closed')return false
    if(this.session.expired()){this.close(this.session.message);return false}
    for(const receipt of this.pending.values())if(receipt.expired()){
      this.close(receipt.message)
      return false
    }
    if(this.phase==='live'&&this.channel.readyState!=='open'){
      this.close('Connection interrupted. Any unconfirmed notes stay on this device.')
      return false
    }
    return true
  }
  private move(phase:Phase,message:string) {
    if(this.phase==='closed') return
    this.phase=phase
    this.publish({phase,message,...(phase==='live' && {cue:this.cue,incoming:this.incoming,outgoing:this.outgoing})})
  }
  private post(packet:object) {
    check(this.valid() && this.channel.readyState==='open' && this.channel.bufferedAmount<32768,
      'Connection interrupted. Any unconfirmed notes stay on this device.')
    this.channel.send(JSON.stringify(packet))
  }
  confirm() {
    if(this.phase!=='pair' || this.agreed) return
    try {
      this.agreed=true
      this.post({confirm:version(this.rounds)})
      this.match()
    } catch {this.close('The peer is unavailable. Start a fresh review.')}
  }
  private match() {
    if(!this.agreed) return
    if(!this.remote) return this.move('waiting','Waiting for the other person to confirm.')
    this.move('matching','Checking the project and timeline…')
    this.post({timeline:this.log.timeline})
  }
  share(frame:number) {
    check(this.phase==='live' && Number.isSafeInteger(frame) && frame>=0 && frame<=this.log.limit,
      'Choose a position in the project.')
    check(this.sentCues<100,'The 100 shared positions for this connection have been used.')
    try {
      this.post({cue:frame})
      this.sentCues++
      this.move('live','Shared one position. The other person controls playback.')
    } catch {this.close('Could not deliver the position. Reconnect to try again.')}
  }
  private receive(raw:unknown) {
    if(!this.valid())return
    check(typeof raw==='string' && raw.length<=1024 && ++this.messages<=400)
    const packet=JSON.parse(raw)
    check(packet && typeof packet==='object' && !Array.isArray(packet) && Object.keys(packet).length===1)
    if(packet.confirm===version(this.rounds) && !this.remote && (this.phase==='pair' || this.phase==='waiting')) {
      this.remote=true
      return this.match()
    }
    if(this.phase==='matching' && typeof packet.timeline==='string') {
      check(packet.timeline===this.log.timeline,'Project or timing mismatch. Open the same editable ZIP on both devices.')
      this.session.clear()
      this.session=deadline(7200000,reviewExpiry,message=>this.close(message))
      return this.move('live','Connected locally. Each device plays its own audio.')
    }
    check(this.phase==='live')
    if(validId(packet.mixRequest)) {
      check(!this.incoming && this.requests.size<8 && !this.requests.has(packet.mixRequest))
      this.requests.add(packet.mixRequest)
      this.incoming={id:packet.mixRequest,stage:'ask'}
      if(!this.canMix) return this.declineMix(packet.mixRequest,'Update both editors to share mixer proposals. Notes still work.')
      return this.move('live','Your peer wants to send mixer changes. Choose whether to receive them.')
    }
    if(validId(packet.mixWithdraw)) {
      if(this.declined.has(packet.mixWithdraw)) return
      check(this.incoming?.id===packet.mixWithdraw && this.incoming?.stage!=='received')
      this.incoming=undefined
      return this.move('live','Your peer withdrew the request.')
    }
    if(validId(packet.mixAllow)) {
      if(this.withdrawn.has(packet.mixAllow)) return
      check(this.outgoing?.id===packet.mixAllow && this.outgoing?.stage==='asking')
      this.outgoing={id:packet.mixAllow,stage:'allowed'}
      return this.move('live','Your peer agreed to receive a proposal. Check the values and choose Send.')
    }
    if(this.rounds && validId(packet.mixReviewed)) {
      check(this.outgoing?.stage==='sent' && this.outgoing.id===packet.mixReviewed)
      this.outgoing=undefined
      return this.move('live','Review complete. Ask permission again to share another draft.')
    }
    if(validId(packet.mixDecline)) {
      if(this.withdrawn.has(packet.mixDecline)) return
      check(this.outgoing?.id===packet.mixDecline)
      this.outgoing=undefined
      return this.move('live','The other person declined this mix proposal.')
    }
    if('mix' in packet) {
      const m=packet.mix
      if(this.declined.has(m?.id)) return
      check(m && typeof m==='object' && this.incoming?.stage==='allowed' && m.id===this.incoming.id)
      checkChanges(m.changes)
      const legacy=Object.keys(m).length===2
      check(legacy || (Object.keys(m).length===3 && typeof m.routing==='string' && /^[a-f0-9]{64}$/.test(m.routing)))
      if(legacy || !this.routing || m.routing!==this.routing) {
        this.declineMix(m.id,legacy?'Update both editors to compare mixer routing. Notes still work.':
          'Mixer routing differs. Use matching groups and sends before sharing mix changes. Notes still work.')
        return
      }
      this.incoming={id:m.id,stage:'received',changes:m.changes}
      return this.move('live','Mix proposal received. Nothing has been applied.')
    }
    if('cue' in packet) {
      check(Number.isSafeInteger(packet.cue) && packet.cue>=0 && packet.cue<=this.log.limit)
      this.cue=packet.cue
      return this.move('live','Peer shared a position. Choose it below to set your start time.')
    }
    if(validId(packet.saved)) {
      check(this.pending.has(packet.saved))
      this.pending.get(packet.saved)!.clear()
      this.pending.delete(packet.saved)
      this.log.acknowledge(packet.saved)
      return this.move('live','Peer saved the note on their device.')
    }
    checkNote(packet.note,this.log.limit)
    this.log.add(packet.note,true)
    this.post({saved:packet.note.id})
    this.move('live','New note saved locally. Review it below.')
  }
  send(item:Proposal,retry=false) {
    check(this.phase==='live' && !this.pending.has(item.id),'Wait for the current delivery before sending again.')
    check(this.valid(),'Review expired. Reconnect before sending.')
    if(retry){
      this.log.assertCurrent()
      check(this.log.rows.some(r=>r.state==='pending' && r.item===item))
    }else this.log.add(item,false)
    try {
      this.post({note:item})
      this.pending.set(item.id,deadline(20000,receiptExpiry,message=>this.close(message)))
      this.move('live','Saved locally. Waiting for a receipt…')
    } catch {this.close('The note was saved locally. Reconnect to retry.')}
  }
  // Both directions can run independently. Neither the initial request
  // nor the permission reply contains a mixer value, label or track ID.
  requestMix() {
    check(this.canMix,'Update both editors to share mixer proposals.')
    check(this.phase==='live' && !this.outgoing && this.sentRequests<8,'Up to eight requests per connection.')
    const id='review_'+uid()
    this.post({mixRequest:id})
    this.sentRequests++
    this.outgoing={id,stage:'asking'}
    this.move('live','Requested permission. Your mixer values are still private.')
  }
  withdrawMix(id:string) {
    check(this.phase==='live' && this.outgoing?.id===id && this.outgoing.stage!=='sent')
    this.post({mixWithdraw:id})
    this.withdrawn.add(id)
    this.outgoing=undefined
    this.move('live','Request withdrawn. No mixer values were sent.')
  }
  allowMix(id:string) {
    check(this.phase==='live' && this.incoming?.stage==='ask' && this.incoming.id===id)
    this.post({mixAllow:id})
    this.incoming={id,stage:'allowed'}
    this.move('live','Waiting for the proposal. You can still decline.')
  }
  declineMix(id:string,message='Declined. Your project was kept unchanged.') {
    check(this.phase==='live' && this.incoming?.id===id)
    this.post({mixDecline:id})
    this.declined.add(id)
    this.incoming=undefined
    this.move('live',message)
  }
  sendMix(id:string,changes:Change[]) {
    check(this.phase==='live' && this.outgoing?.stage==='allowed' && this.outgoing.id===id)
    checkChanges(changes)
    check(this.canMix && this.routing && /^[a-f0-9]{64}$/.test(this.routing),'Cannot verify mixer routing.')
    this.post({mix:{id,changes,routing:this.routing}})
    this.outgoing={id,stage:'sent'}
    this.move('live','Sent for review. Application is up to the other person.')
  }
  finishRound(proposal:Change[]) {
    check(this.rounds && this.incoming && this.currentMix()===proposal)
    // The local edit has already been saved. Never transmit the choice of
    // controls or their current values. Failed delivery must not retry Apply.
    const id=this.incoming.id
    this.incoming=undefined
    try {
      this.post({mixReviewed:id})
      this.move('live','Saved one mix edit. You can continue reviewing.')
    } catch { this.close('Mix saved here. Connection closed before the receipt arrived.') }
  }
  currentMix() {
    return this.phase==='live' && this.valid() && this.incoming?.stage==='received'?this.incoming.changes:undefined
  }
  sending(id:string) {return this.pending.has(id)}
  close(message='Disconnected. Saved notes are still available here.') {
    if(this.phase==='closed') return
    this.session.clear()
    for(const timer of this.pending.values()) timer.clear()
    this.pending.clear()
    this.incoming=undefined
    this.outgoing=undefined
    this.channel.onopen=this.channel.onclose=this.channel.onerror=this.channel.onmessage=null
    this.channel.close()
    this.move('closed',message)
  }
}
