import type { Grant } from '../folder'
import { createMirror, listMirror } from '../mirror'
import { CloudFiles, type Link } from './files'
import { projectKey } from './defaults'
import { Pause, Reconnect, type ProviderAPI } from './transport'

// Persist each reservation before creating the remote object. If the process
// dies after a provider accepts a create, retry with the exact same identifier.
export async function provision(grant: Grant, provider: ProviderAPI, persist: (value: Partial<Grant>) => Promise<void>) {
  let step = grant.enroll
  const manual=grant.recoveryKind==='project'
  if (!step || grant.direct || grant.mirror || !provider.reserve || step.auth.provider !== grant.provider ||
      grant.key.algorithm.name !== (manual?'AES-GCM':'HKDF') || grant.key.extractable || !grant.project)
    throw new Pause('Cannot verify the automatic connection. This session is local.')
  if ((manual && !step.owner) || (step.cleanup && step.auth.provider!=='google') ||
      (step.destination && !step.reserved)) throw new Pause('Cannot verify this cloud destination.')
  const matchOwner=(owner:string)=>{
    if (step?.owner && step.owner!==owner) throw new Reconnect('Choose the original storage account to continue.')
  }
  if (!step.reserved) {
    step = { ...step, reserved: await provider.reserve() }
    matchOwner(step.reserved!.owner)
    await persist({ enroll: step })
  }
  const reserved = step.reserved!
  matchOwner(reserved.owner)
  if (!step.destination) {
    const destination = await provider.create(reserved)
    if (destination.owner !== reserved.owner) throw new Pause('Cloud account changed. Keeping this project local.')
    step = { ...step, destination }
    await persist({ enroll: step })
  }
  const { auth, cleanup } = step
  const destination = step.destination!
  if (destination.owner !== reserved.owner || (cleanup && auth.provider !== 'google'))
    throw new Pause('Cannot verify this cloud destination.')
  const key = manual ? grant.key : await projectKey(grant.key, auth.provider, destination)
  const direct: Link = { auth, destination, pins: new Map() }
  const where = { directory:new CloudFiles(provider.open(destination), direct), key }
  await where.directory.refresh()
  let mirror: Grant['mirror']
  if (!direct.pins.size) mirror = await createMirror(where, grant.project, cleanup)
  else {
    if (direct.pins.size !== 1 || !direct.pins.has('OpenStudio.osmirror'))
      throw new Pause('This location already contains files. Keep the original and review cloud storage.')
    const index = await listMirror(where)
    if (index.project !== grant.project || !!index.cleanup !== cleanup || index.rows.length || index.incomplete)
      throw new Pause('Cloud project changed during setup. Local audio kept.')
    mirror = { space:index.space, base:null, cleanup }
  }
  // Replace the library root with the per-project key before any media upload.
  const connected = { direct, key, mirror, enroll:undefined, recoveryKind:manual?'project' as const:'library' as const }
  await persist(connected)
  return { ...grant, ...connected }
}
