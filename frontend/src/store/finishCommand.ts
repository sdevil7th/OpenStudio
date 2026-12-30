import {nativeBridge} from '../services/NativeBridge'
import {beforeBalanceName,proposal,type Suggestion} from '../utils/mixProposal'
import {sameStrip,stripParameters,withoutStrip,type AssistedMix} from '../utils/assistedStrip'
import {finishParameters,type Finish} from '../utils/masterFinish'
import {getProjectActivation,getProjectEpoch} from '../utils/projectLifetime'
import {commandManager} from './commands'
import {useDAWStore,type MixerSnapshot,type Track} from './useDAWStore'

export function balancePredicate() {
  const {trackGroups,tracks}=useDAWStore.getState()
  const protectedIds=new Set<string>()
  for(const g of trackGroups)if(g.linkedParams.some(p=>p==='volume'||p==='pan'))
    for(const id of g.memberTrackIds)protectedIds.add(id)
  for(const t of tracks)for(const send of t.sends)protectedIds.add(send.destTrackId)
  return (t:Track)=>!protectedIds.has(t.id) && t.type==='audio' && !t.armed && !t.muted && !t.soloed && !t.sends.length && t.masterSendEnabled &&
    !t.frozen && !t.isFolder && !t.monitorEnabled && !t.recordSafe && !t.trimVolumeDB && !t.isVCALeader && !t.vcaGroupId &&
    !t.automationWriteEnabled && !t.automationLanes.some(l=>l.points.length) && !t.trackFxCount &&
    !t.midiClips.length && t.volumeDB>-60 && t.clips.length>0 &&
    t.clips.every(c=>!c.locked&&!c.muted&&c.duration>0&&(!c.importStatus||c.importStatus==='ready'))
}

interface ChannelState {id:string;db:number;pan:number;assistedMix?:AssistedMix}
interface Change {before:ChannelState;after:ChannelState}

async function install(epoch:number, changes:Change[], snapshot:MixerSnapshot|undefined,
    before:Finish|undefined, next:Finish|undefined,forward:boolean){
  if(getProjectEpoch()!==epoch)return false
  const live=useDAWStore.getState()
  const activation=getProjectActivation()
  const ownsDocument=()=>getProjectEpoch()===epoch&&getProjectActivation()===activation
  const valid=()=>{
    const s=useDAWStore.getState()
    return ownsDocument()&&!s.isProjectLoading&&!s.projectTabBusy&&!s.transport.isRecording&&!s.isPreparingToRecord&&
      !s.globalLocked&&!s.renderQueueBusy&&s.tracks===live.tracks&&s.masterFinish===live.masterFinish&&
      s.transport.tempo===live.transport.tempo&&s.trackGroups===live.trackGroups
  }
  if(!valid())return false
  const settings=before===next?live.masterFinish:forward?next:before
  const selected=new Map(changes.map(c=>[c.before.id,c]))
  const originals=new Map(live.tracks.map(t=>[t.id,t]))
  for(const id of selected.keys())if(!originals.has(id))return false
  // Restore only writes actually attempted. If a concurrent fader edit has
  // landed, restore its latest value instead of blindly replaying the old one.
  const undoWrites:Array<()=>Promise<boolean>>=[]
  async function send(write:()=>Promise<boolean>,undo:()=>Promise<boolean>){
    if(!valid())return false
    undoWrites.push(undo)
    return await write()&&valid()
  }
  function latest(id:string){
    const tracks=useDAWStore.getState().tracks
    return tracks===live.tracks?originals.get(id):tracks.find(t=>t.id===id)
  }
  async function publish(){
    for(const {before:a,after:b} of changes){
      const r=forward?b:a
      if(a.db!==b.db&&!await send(()=>nativeBridge.setTrackVolume(r.id,r.db),async()=>{
        const t=latest(r.id);return !t||nativeBridge.setTrackVolume(t.id,t.volumeDB)
      }))return false
      if(a.pan!==b.pan&&!await send(()=>nativeBridge.setTrackPan(r.id,r.pan),async()=>{
        const t=latest(r.id);return !t||nativeBridge.setTrackPan(t.id,t.pan)
      }))return false
      if(!sameStrip(a.assistedMix?.strip,b.assistedMix?.strip)&&!await send(
        ()=>nativeBridge.setAssistedStrip(r.id,stripParameters(r.assistedMix?.strip)),async()=>{
          const t=latest(r.id);return !t||nativeBridge.setAssistedStrip(t.id,stripParameters(t.assistedMix?.strip))
        }))return false
    }
    if(before===next)return valid()
    return send(()=>nativeBridge.setStudioFinish(finishParameters(settings,live.transport.tempo)),()=>{
      const s=useDAWStore.getState()
      return nativeBridge.setStudioFinish(finishParameters(s.masterFinish,s.transport.tempo))
    })
  }
  if(!await publish().catch(()=>false)||!valid()){
    let restored=true
    for(const undo of undoWrites.reverse()){
      if(!ownsDocument())return false
      if(!await undo().catch(()=>false))restored=false
    }
    if(!restored&&ownsDocument())live.showToast('The engine could not restore the previous mix. Check playback before continuing.','error')
    return false
  }
  useDAWStore.setState(s=>({masterFinish:settings,isModified:true,
    mixerSnapshots:!snapshot?s.mixerSnapshots:forward?[...s.mixerSnapshots,snapshot]:s.mixerSnapshots.filter(row=>row!==snapshot),
    tracks:!selected.size?s.tracks:s.tracks.map(t=>{
      const change=selected.get(t.id)
      if(!change)return t
      const {before:a,after:b}=change
      const r=forward?b:a
      const volume=a.db===b.db?t.volume:r.db<=-60?0:Math.min(1,10**(r.db/20))
      return {...t,volumeDB:a.db===b.db?t.volumeDB:r.db,volume,pan:a.pan===b.pan?t.pan:r.pan,assistedMix:r.assistedMix}
    })}))
  return true
}

// A previously balanced channel may now have inserts or automation. Allow
// removal of our processing independently, without analyzing or touching them.
export async function removeAssistedStrip(id:string){
  const state=useDAWStore.getState()
  const t=state.tracks.find(track=>track.id===id)
  if(!t?.assistedMix?.strip||commandManager.isBusy())return false
  const before={id,db:t.volumeDB,pan:t.pan,assistedMix:t.assistedMix}
  const changes=[{before,after:{...before,assistedMix:withoutStrip(t.assistedMix)}}]
  const epoch=getProjectEpoch()
  const write=(forward:boolean)=>install(epoch,changes,undefined,undefined,undefined,forward)
  const ok=await commandManager.execute({type:'MIX_MASTER',timestamp:Date.now(),description:'Remove channel strip · '+t.name,
    execute:()=>write(true),undo:()=>write(false)})
  useDAWStore.setState({canUndo:commandManager.canUndo(),canRedo:commandManager.canRedo()})
  return ok
}

export async function applyFinish(next:Finish|undefined, rows:Suggestion[],clarity=next?.style==='Clarity'){
  const state=useDAWStore.getState()
  if(state.globalLocked||state.transport.isRecording||state.isProjectLoading||commandManager.isBusy()) return false
  const before=state.masterFinish
  const epoch=getProjectEpoch()
  const changes:Change[]=[]
  const byId=new Map(state.tracks.map(t=>[t.id,t]))
  const eligible=balancePredicate()
  for(const [i,row] of rows.entries()){
    if(row.pin) continue
    const t=byId.get(row.id)
    if(!t||!eligible(t)||t.volumeDB!==row.db||t.pan!==row.pan||t.assistedMix!==row.previous||
      (row.source&&t.clips!==row.source)) return false
    const result=proposal(row,clarity,i)
    if(result.changed) changes.push({before:{id:row.id,db:row.db,pan:row.pan,assistedMix:t.assistedMix},after:result})
  }
  if(changes.length && state.tracks.some(t=>t.soloed)) return false
  if(!changes.length && JSON.stringify(before)===JSON.stringify(next))return true
  const snapshot:MixerSnapshot|undefined=changes.length?{
    name:beforeBalanceName(state.mixerSnapshots),timestamp:Date.now(),masterFinish:before??null,
    tracks:state.tracks.map(t=>({id:t.id,volume:t.volumeDB,pan:t.pan,mute:t.muted,solo:t.soloed,assistedMix:t.assistedMix??null}))
  }:undefined
  const ok=await commandManager.execute({type:'MIX_MASTER',timestamp:Date.now(),description:next===before&&changes.length?'Balance tracks':next?'Master · '+next.style:'Remove mastering',
    execute:()=>install(epoch,changes,snapshot,before,next,true),undo:()=>install(epoch,changes,snapshot,before,next,false)})
  useDAWStore.setState({canUndo:commandManager.canUndo(),canRedo:commandManager.canRedo()})
  return ok
}
