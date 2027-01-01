// Only the application process supplies this key, over a private pipe. Store
// accounts, folder identities, recovery codes and journals in one commit.
import { randomUUID } from 'node:crypto'
import { readFile, mkdir, open, rename, lstat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { seal, unseal, importCode } from '../web/sync/private'
import { Pause } from '../web/sync/direct/transport'
import type { Destination,Entry } from '../web/sync/direct/transport'
import type { Mirror } from '../web/sync/mirror'

export type Provider = 'google'|'huggingface'
export interface Login {
  id:string
  session:string
  pending?:{url:string; code:string; until:number}
  bearer?:string
  expires?:number
  reconnect?:boolean
  verifying?:boolean
  owner?:string
}
export type MediaReceipt={name:string; bytes:number; digest:string}
export interface Print {
  path:string
  stamp:string
  id:string
  frames:number
  title:string
  digest?:string
  started?:number
  timing?:{tempo?:number;timeSignature?:unknown;tempoMarkers?:unknown}
}
export interface Binding {
  provider:Provider
  account:string
  project:string
  path:string
  parent?:string
  destination:Destination
  code:string
  pins:[string,Entry & {hash?:string}][]
  mirror:Mirror
  manageHistory?:boolean
  historyDeferred?:boolean
  // Persistent local source fingerprint, distinct from the provider head.
  stamp:string
  uploaded?:string
  queued?:string
  incoming?:{path:string; stamp:string; head:string; downloadId?:string; resolvedElsewhere?:boolean; media?:MediaReceipt[]; additions?:number; savedAt?:number}
  draft?:Print
  next?:Print
  sequence:number
}
type Writes = { name:string; digest:string; file:string; earlier?:string[] }
export interface State {
  version:1
  accounts:Partial<Record<Provider,Login>>
  links:Binding[]
  writes:Record<string,Writes[]>
  setup?:{id:string;managed?:boolean;provider:Provider;account:string;code:string;destination?:Destination;reserved?:Destination;path:string;project:string}
}
const max=32*1024*1024
export async function vault(root:string, secret:string) {
  await mkdir(root,{recursive:true,mode:0o700})
  const owner=await lstat(root)
  if (!owner.isDirectory() || owner.uid!==process.getuid?.() || (owner.mode&0o077)!==0)
    throw new Pause('The private Studio sync directory is not secure.')
  const key=await importCode(secret)
  const file=join(root,'connections.bin')
  let state:State={version:1,accounts:{},links:[],writes:{}}
  try {
    const meta=await lstat(file)
    if(!meta.isFile() || meta.size>max+2048) throw new Error()
    const bytes=await readFile(file)
    state=JSON.parse(await (await unseal(new Blob([bytes]),key)).text())
    if(state.version!==1 || !state.accounts || !Array.isArray(state.links)) throw new Error()
  } catch(error) {
    if((error as NodeJS.ErrnoException).code!=='ENOENT')throw new Pause('Cannot open saved cloud connections. Check Keychain access. No settings were replaced.')
  }
  let writes=Promise.resolve()
  async function persist(){
    const plain=new Blob([JSON.stringify(state)])
    if(plain.size>max)throw new Pause('The local cloud index is full. Disconnect an unused project.')
    const bytes=await seal(plain,key)
    const stage=join(root,randomUUID()+'.pending')
    const stream=await open(stage,'wx',0o600)
    try {
      try { await stream.writeFile(new Uint8Array(await bytes.arrayBuffer())); await stream.sync() }
      finally { await stream.close() }
      await rename(stage,file)
      const directory=await open(root,'r')
      try {await directory.sync()} finally {await directory.close()}
    } finally {await unlink(stage).catch(()=>{})}
  }
  return { state, commit(){
    // Multiple Drive callbacks may finish together. Never race two renames.
    writes=writes.then(persist)
    return writes
  }}
}
export type Vault=Awaited<ReturnType<typeof vault>>
