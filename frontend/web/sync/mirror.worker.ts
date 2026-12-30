import type { Snapshot } from '../library'
import type { Grant } from './folder'
import { readReceipt, revisionsChanged, type Provider } from './companion'
import { resolveMirror, openSuccessor, saveMirror, restoreMirror, listMirror, MirrorFull, type MirrorLocation, type Mirror } from './mirror'

function persist(mirror: Mirror, latest?: number) {
  return new Promise<void>((resolve, reject) => {
    self.onmessage = event => event.data === 'committed' ? resolve() : reject(Error())
    self.postMessage({ persist: latest === undefined ? { mirror } : { mirror, latest } })
  })
}

type Task = { mode:'list'; where:MirrorLocation } |
  { mode:'check'; where:MirrorLocation; space:string; ids?:string[] } |
  { mode:'resolve'; where:MirrorLocation; space:string; base:string; heads:string[] } |
  { mode:'open'; where:MirrorLocation; space:string; id:string; reviewed?:import('./mirror').ReviewedHeads } |
  { mode:'advance'; where:MirrorLocation; space:string; base:string; provider:Provider } |
  { mode:'save'; grant:Grant; snapshot:Snapshot; revision:number }

async function run(task: Task) {
  if (task.mode === 'advance') {
    const receipt = await readReceipt(task.where,task.space)
    if (!receipt || receipt === 'invalid' || receipt.provider !== task.provider || receipt.state !== 'verified' ||
        Date.now() < receipt.time || Date.now()-receipt.time > 300000 || !receipt.bytes || !receipt.files ||
        receipt.heads.length !== 1 || receipt.heads[0] === task.base) return {}
    const id = receipt.heads[0]
    const snapshot = await openSuccessor(task.where,task.space,task.base,id)
    if (!snapshot) return {}
    const latest = await readReceipt(task.where,task.space)
    if (!latest || latest === 'invalid' || latest.provider !== task.provider || latest.state !== 'verified' ||
        latest.heads.length !== 1 || latest.heads[0] !== id || latest.time < receipt.time) return {}
    return { snapshot,id }
  }
  if (task.mode === 'list') {
    const index = await listMirror(task.where)
    return { index, delivery:await readReceipt(task.where,index.space) }
  }
  if (task.mode === 'check') {
    const changed = !task.ids || await revisionsChanged(task.where.directory,task.ids)
    const index = changed ? await listMirror(task.where) : undefined
    if (index && index.space !== task.space) throw Error('The folder identity changed. Reconnect before opening it.')
    return { index, delivery:await readReceipt(task.where,task.space) }
  }
  if (task.mode === 'resolve') return resolveMirror(task.where,task.space,task.base,task.heads)
  if (task.mode === 'open') return { snapshot:await restoreMirror(task.where,task.space,task.id,task.reviewed) }
  const { directory, key, mirror, latest } = task.grant
  if (!mirror || !directory || typeof directory === 'string') throw Error('Wrong directory type.')
  const index = await saveMirror({ directory,key },mirror,task.snapshot,task.revision,latest,persist)
  return { index, done:true, delivery:await readReceipt({ directory,key },index.space) }
}
self.onmessage = event => {
  void run(event.data).then(value => self.postMessage(value)).catch(error => {
    const access = error instanceof DOMException && error.name === 'NotAllowedError'
    const message = access ? 'Folder needs access · use Retry' : error instanceof DOMException ?
      'Folder unavailable. Check disk space and access.' : error instanceof Error ? error.message : 'Unable to open this Studio folder.'
    self.postMessage({ error:message, blocked:access || error instanceof MirrorFull })
  })
}
