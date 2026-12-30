import { gather, localSignal, pairingCode, parseSignal, signalLimit } from './signals'
import { ReviewChannel, type RoomStatus } from './reviewChannel'
import type { ReviewLog } from './review'

const marker=(rounds:boolean)=>rounds?'Review2.':'Review.'
export const reviewSignalLimit=marker(true).length+signalLimit
export const supportsRounds=(invitation:string)=>invitation.trim().startsWith(marker(true))
type Role='offer'|'answer'
// A role-specific SDP extension travels inside the existing, paired review
// text. Older clients ignore unknown attributes and can still exchange notes.
// Strip the attribute before giving the description to our own WebRTC stack.
const capability=(role:Role)=>'a=x-openstudio-mix-routes:1-'+role
export function reviewSignal(type:Role,description:RTCSessionDescriptionInit,rounds:boolean) {
  const sdp=description.sdp
  if(!sdp) throw Error('Missing local connection information.')
  return marker(rounds)+localSignal(type,{type,sdp:sdp.trimEnd()+'\r\n'+capability(type)+'\r\n'})
}
export function parseReviewSignal(role:Role,value:string,rounds:boolean) {
  const prefix=marker(rounds)
  if(!value.startsWith(prefix)) throw Error('Paste the review '+role+' from the other device.')
  const description=parseSignal(role,value.slice(prefix.length))
  const lines=description.sdp!.split('\r\n')
  const capable=lines.includes(capability(role))
  if(capable) description.sdp=lines.filter(line=>line!==capability(role)).join('\r\n')
  return {description,capable}
}

export class ReviewPeer {
  private readonly abort=new AbortController()
  private readonly connection=new RTCPeerConnection({iceServers:[],iceCandidatePoolSize:0})
  readonly room:ReviewChannel
  private offer=''
  constructor(log:ReviewLog,publish:(status:RoomStatus)=>void,routing:string,private readonly rounds=false) {
    const peer=this.connection
    try {
      this.room=new ReviewChannel(peer.createDataChannel('OpenStudio live review',
        {ordered:true,negotiated:true,id:2}),log,status=>{
          if(status.phase==='closed') {
            this.abort.abort()
            peer.onconnectionstatechange=null
            peer.close()
          }
          publish(status)
        },rounds,routing)
      peer.onconnectionstatechange=()=>{
        if(peer.connectionState==='failed' || peer.connectionState==='disconnected')
          this.room.close('Local connection lost. Reconnect to retry unconfirmed notes.')
      }
    } catch (e) {peer.close();throw e}
  }
  private async local(type:'offer'|'answer') {
    const peer=this.connection,{signal}=this.abort
    signal.throwIfAborted()
    await peer.setLocalDescription(type==='offer'?await peer.createOffer():await peer.createAnswer())
    await gather(peer,signal)
    signal.throwIfAborted()
    if(!peer.localDescription) throw Error('Local connection information is unavailable.')
    return reviewSignal(type,peer.localDescription,this.rounds)
  }
  async invite() {
    this.offer=await this.local('offer')
    return this.offer
  }
  async answer(input:string) {
    const offer=input.trim()
    const remote=parseReviewSignal('offer',offer,this.rounds)
    this.room.setMixerSupport(remote.capable)
    await this.connection.setRemoteDescription(remote.description)
    const answer=await this.local('answer')
    return {answer,code:await pairingCode(offer,answer)}
  }
  async connect(input:string) {
    const answer=input.trim()
    const remote=parseReviewSignal('answer',answer,this.rounds)
    this.room.setMixerSupport(remote.capable)
    const code=await pairingCode(this.offer,answer)
    this.abort.signal.throwIfAborted()
    await this.connection.setRemoteDescription(remote.description)
    return code
  }
}
