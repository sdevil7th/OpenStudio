import { services } from './companion'
import type { Grant } from './folder'
import type { MirrorIndex } from './mirror'
import { cloudWait } from './direct/retry'

// Return only display text and timestamps, never the grant, destination label,
// account identifiers, keys, branch IDs or provider-supplied error text.
export function syncDisclosure(grant:Grant, revision:number|undefined, index?:MirrorIndex,
    uploaded?:number, checked?:number, reconnect=false, now=Date.now(), wait=cloudWait(grant.hold,now)) {
  const provider=grant.direct?.auth.provider ?? grant.enroll?.auth.provider
  const queued=!!grant.enroll
  const kind=grant.recoveryKind ?? (queued?'library':undefined)
  const connection=provider ? services[provider] : grant.mirror?'Synced folder':'Folder backup'
  const recovery=!provider || kind==='project'?'Project recovery code':
    kind==='library'?'Library recovery code':'Recovery code type unknown · older connection'
  const pending=queued || revision===undefined || revision!==grant.latest || !!grant.pending || !!grant.mirror?.pending
  const same=index && grant.mirror && index.space===grant.mirror.space && index.project===grant.project
  const heads=same?index.rows.filter(row=>row.head):[]
  const other=heads.length===1 && !!grant.mirror?.base && heads[0].id!==grant.mirror.base
  const remote=heads.length>1?'Choose between independent copies':same&&index.incomplete?'Incomplete versions in storage':
    other?'New remote version available':undefined
  const access=reconnect || grant.hold?.kind==='access'
  const retryAt=wait>0 && Number.isFinite(wait)?now+wait:undefined
  const state=access?'Sign-in required':wait===Infinity?'Sync paused':pending?(provider?'Waiting for upload':'Waiting for folder backup'):undefined
  const switchHelp=queued?'Other connections are unavailable during setup. To switch, stop syncing this project. Your local copy stays here.':
    provider?'To switch storage, finish syncing and stop sync for this project.':
    'Direct cloud sync is hidden while this folder is connected. Finish backup, then disconnect the folder to switch.'
  let action:string|undefined
  if (access) action='Open cloud storage and reconnect the original account.'
  else if (wait===Infinity) action='Check storage and use Retry when ready.'
  else if (queued) action='Automatic sync is waiting for this session’s first upload.'
  else if (remote && !pending) action=provider?'Review versions in cloud storage before switching devices.':
    'Review the synced folder versions before switching devices.'
  else if (pending && !retryAt) action='Keep Studio open until this save finishes.'
  const date=(t?:number)=>t!==undefined && Number.isSafeInteger(t) && t>0 && t<=now?t:undefined
  return {connection,recovery,state,remote,action,switchHelp,retryAt,
    uploaded:!pending && !grant.hold?date(uploaded):undefined,checked:date(checked),
    remoteSaved:other?date(heads[0].saved):undefined}
}
