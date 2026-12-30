import {createHash,randomUUID} from 'node:crypto'
import {openAsBlob,type BigIntStats} from 'node:fs'
import {link as publish,lstat,open,mkdir,mkdtemp,readFile,rename,realpath,rm,unlink} from 'node:fs/promises'
import {join,basename,dirname,isAbsolute} from 'node:path'
import {fileURLToPath} from 'node:url'
import {desktopReference,desktopReturn} from '../web/archive'
import {renderWav} from '../web/stream/render'
import {decodeWav} from '../web/longfiles/wav'
import {addTake,blank,validate,type Media} from '../web/session'
import {collectedMediaPaths} from '../web/desktopCheck'
import {desktopGrid} from '../web/arrangementTransfer'
import {Pause} from '../web/sync/direct/transport'
import type {Snapshot} from '../web/library'
import type {Binding,Print,MediaReceipt} from './vault'

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
export function requireSafe(ok:unknown,message:string):asserts ok {
  if(!ok)throw new Pause(message)
}
export async function saved(path:string,project:string){
  requireSafe(typeof path==='string' && isAbsolute(path) && /\.osproj$/i.test(path) && uuid.test(project),'Save a native project first.')
  const meta=await lstat(path)
  requireSafe(meta.isFile() && meta.size>0 && meta.size<=64*1024*1024,'Choose a saved project under 64 MiB.')
  const data=await readFile(path)
  const json=JSON.parse(data.toString())
  requireSafe(json?.projectPersistentId===project,'The saved project identity changed. Link this copy separately.')
  return {stamp:createHash('sha256').update(data).digest('hex'), json}
}

export async function reservePrint(link:Binding,frames:number,title:string){
  requireSafe(Number.isSafeInteger(frames)&&frames>0&&frames<=1800*48000,'Choose a mix up to 30 minutes including its tail.')
  const {stamp}=await saved(link.path,link.project)
  const id=randomUUID()
  const path=join(dirname(link.path),'.OpenStudioMix-'+id+'.wav')
  return {path,stamp,id,frames,started:Date.now(),title:title.slice(0,100)||'Desktop mix'}
}
export async function printSnapshot(link:Binding,print:Print){
  if(!print.digest || !print.timing) {
    const {stamp,json}=await saved(link.path,link.project)
    requireSafe(stamp===print.stamp,'The desktop file changed. Save again before syncing.')
    print.timing={tempo:json.tempo,timeSignature:json.timeSignature,tempoMarkers:json.tempoMarkers}
  }
  const {path,id}=print
  requireSafe(path===join(dirname(link.path),'.OpenStudioMix-'+id+'.wav') && uuid.test(id),'Invalid staging location.')
  const meta=await lstat(path)
  requireSafe(meta.isFile()&&meta.nlink===1&&meta.size<=print.frames*8+65536,'Invalid mix file. Save again.')
  const file=await openAsBlob(path)
  const hash=createHash('sha256')
  for await(const chunk of file.stream())hash.update(chunk)
  const digest=hash.digest('hex')
  requireSafe(!print.digest||print.digest===digest,'The pending render changed. No data was sent.')
  const source=await decodeWav(file,undefined,true).catch(()=>null)
  requireSafe(source && Math.abs(source.frames-print.frames)<=1,'The full mix must be audible 48 kHz stereo below clipping. Check the master and save again.')
  // Keep IDs stable on interrupted uploads. Never serialize the native file,
  // its media paths, account information, undo stack or plug-in metadata.
  const track='Desktop print (locked)'
  const doc=addTake(blank(),id,track,0,source.frames)
  doc.id=link.project
  doc.name=print.title
  doc.tracks[0].id=id
  doc.tracks[0].clips[0].id='print-'+id
  doc.desktop={trackId:id,projectHash:print.stamp,version:1}
  try {Object.assign(doc,desktopGrid(print.timing as Parameters<typeof desktopGrid>[0],false))}
  catch {throw new Pause('This tempo or meter map is outside the phone range. The local project is intact.')}
  const media:Media=new Map([[id,source]])
  validate(doc,media)
  return {snapshot:{doc,media},digest}
}

// Keep identity through provider waits without hashing every long WAV twice.
async function unchanged(path:string,before:BigIntStats){
  const after=await lstat(path,{bigint:true})
  return after.dev===before.dev && after.ino===before.ino && after.ctimeNs===before.ctimeNs &&
    after.mtimeNs===before.mtimeNs && after.size===before.size && after.nlink===before.nlink
}

// Never follow a substituted link, remove another hard link or trust only a filename.
export async function verifyPrint(link:Binding,print:Print) {
  if(!print.digest || !uuid.test(print.id) || print.path!==join(dirname(link.path),'.OpenStudioMix-'+print.id+'.wav'))return
  const before=await lstat(print.path,{bigint:true})
  if(!before.isFile() || before.nlink!==1n || before.size>print.frames*8+65536)return
  if(await fingerprint(print.path)!==print.digest)return
  return ()=>unchanged(print.path,before)
}

export async function discardPrint(link:Binding,print:Print) {
  try {
    const recheck=await verifyPrint(link,print)
    if(!recheck || !await recheck())return false
    await rm(print.path)
    return true
  }catch(error){return (error as NodeJS.ErrnoException).code==='ENOENT'}
}

async function fingerprint(path:string) {
  const hash=createHash('sha256')
  for await(const chunk of (await openAsBlob(path)).stream())hash.update(chunk)
  return hash.digest('hex')
}

export async function verifyMedia(path:string,media?:MediaReceipt[]) {
  const message='Downloaded audio changed or is missing. Restore a separate copy from your cloud library.'
  requireSafe(media?.length,message)
  const root=dirname(path)
  const files=new Map<string,BigIntStats>()
  const folders=[root,join(root,'media')]
  try {
    for(const folder of folders)requireSafe((await lstat(folder)).isDirectory(),message)
    for(const receipt of media){
      requireSafe(mediaName.test(receipt.name),message)
      const file=join(root,receipt.name)
      const meta=await lstat(file,{bigint:true})
      requireSafe(meta.isFile() && meta.size===BigInt(receipt.bytes) && await fingerprint(file)===receipt.digest,message)
      files.set(file,meta)
    }
  }catch{throw new Pause(message)}
  return async()=>{
    try {
      for(const folder of folders)requireSafe((await lstat(folder)).isDirectory(),message)
      for(const [file,meta] of files) requireSafe(await unchanged(file,meta),message)
    }catch{throw new Pause(message)}
  }
}
const mediaName=/^media\/(studio-reference|take-[a-zA-Z0-9_-]{1,128})\.wav$/

// Only locally generated archives from desktopReference or desktopReturn.
// The caller owns a new, private directory. Never unpack a provider ZIP.
async function extract(folder:string,zip:Blob,overdub?:string){
  const receipts:MediaReceipt[]=[]
  let at=0, count=0
  const descriptor=overdub?'OpenStudio-'+overdub+'.osproj':'OpenStudio-reference.osproj'
  const temporary=join(folder,'.project')
  if(!overdub)await mkdir(join(folder,'media'),{mode:0o700})
  for(;;){
    const view=new DataView(await zip.slice(at,at+30).arrayBuffer())
    if(view.getUint32(0,true)===0x02014b50)break
    requireSafe(++count<=1027 && view.getUint32(0,true)===0x04034b50&&view.getUint16(8,true)===0,'Unexpected archive format.')
    const length=view.getUint32(18,true), n=view.getUint16(26,true)
    requireSafe(n>0&&n<=160 && view.getUint16(28,true)===0 && length>0 && at+30+n+length<=zip.size,'Incomplete desktop copy.')
    const path=await zip.slice(at+30,at+30+n).text()
    const relative=overdub?path.slice(overdub.length+1):path
    const allowed=overdub?path.startsWith(overdub+'/') && /^take-[a-zA-Z0-9_-]{1,128}\.wav$/.test(relative):mediaName.test(path)
    requireSafe(count===1 ? path===descriptor : allowed,'Unexpected media path.')
    at+=30+n
    const handle=await open(count===1?temporary:join(folder,relative),'wx',0o600)
    try {
      const hash=createHash('sha256')
      for await (const part of zip.slice(at,at+length).stream()){
        hash.update(part)
        await handle.writeFile(part)
      }
      if(count>1)receipts.push({name:path,bytes:length,digest:hash.digest('hex')})
      await handle.sync()
    } finally {await handle.close()}
    at+=length
  }
  requireSafe(count>=2,'Incomplete desktop copy.')
  if(overdub)return {path:temporary,receipts}
  const path=join(folder,descriptor)
  await rename(temporary,path)
  return {path,receipts}
}

export async function checkout(parent:string,snapshot:Snapshot){
  requireSafe(typeof parent==='string'&&isAbsolute(parent)&&(await lstat(parent)).isDirectory(),'Choose a local parent folder.')
  const wasm=await WebAssembly.compile(await readFile(fileURLToPath(new URL(import.meta.env?.MODE==='test'?'../web/mixer.wasm':'./mixer.wasm',import.meta.url))))
  const {doc,media}=snapshot
  // A subsequent phone overdub can itself be used for a fresh desktop take.
  // Never apply the original desktop FX a second time to a printed master.
  const zip=await desktopReference({...doc,desktop:undefined},media,{
    render:(state,_signal,progress,range,options)=>renderWav(wasm,state,progress,range,options),
  }).catch(()=>{throw new Pause('Cannot prepare the reference mix. Check for silence, clipping or an oversized project.')})
  const folder=await mkdtemp(join(await realpath(parent),'OpenStudio-'+basename(doc.name).replace(/[^a-zA-Z0-9 _-]/g,'').slice(0,60)+'-'))
  try {
    const {path,receipts}=await extract(folder,zip)
    return {path,media:receipts,stamp:(await saved(path,doc.id)).stamp}
  } catch(error) {
    await rm(folder,{recursive:true,force:true}).catch(()=>{})
    throw error
  }
}

// The native document never leaves the desktop. A project hash is only a
// match against this particular saved file, never permission to open a path.
export async function eligibleOverdub(link:Binding,{doc}:Snapshot) {
  if(!link.uploaded || doc.id!==link.project || doc.desktop?.projectHash!==link.stamp ||
      doc.tracks.length<2 || !doc.tracks.slice(1).every(track=>track.clips.length))return
  try {
    const {json,stamp}=await saved(link.path,link.project)
    if(stamp===link.stamp && json.mediaPathMode==='project-relative-v1' && json.tracks?.length &&
      (await lstat(link.path)).size<=8*1024*1024)return doc.tracks.length-1
  }catch{/* The separate reference remains available even if the original moved. */}
}

// Only resolve dependencies from the explicit, local collected file. A
// symbolic path or missing file must never move sync to a broken sibling.
async function checkLocalSources(binding:Binding,parent:string){
  const {stamp,json}=await saved(binding.path,binding.project)
  requireSafe(stamp===binding.stamp,'The desktop project changed. No takes were imported.')
  const directories=new Set<string>()
  try {
    for(const name of collectedMediaPaths(json)){
      const parts=name.split(/[\\/]/)
      let path=parent
      for(let i=0;i<parts.length;i++){
        path=join(path,parts[i])
        if(i===parts.length-1){
          const media=await lstat(path)
          if(!media.isFile() || !media.size)throw Error()
        }else if(!directories.has(path)){
          if(!(await lstat(path)).isDirectory())throw Error()
          directories.add(path)
        }
      }
    }
  } catch {throw new Pause('A collected source is missing or linked outside this folder. Relink it or open the phone mix.')}
}

// The new sibling shares the collected project's relative media. New takes
// have their own directory. The original descriptor and WAVs are never edited.
export async function checkoutOverdub(binding:Binding,snapshot:Snapshot){
  const {doc,media}=snapshot
  const original=await openAsBlob(binding.path)
  const tracks=doc.tracks.map((track,i)=>i?{...track,muted:true,soloed:false}:track)
  const zip=await desktopReturn({...doc,tracks},media,original).catch(()=>{
    throw new Pause('Cannot add these takes to the collected project. Check its tracks, media and routing or open the phone mix.')
  })
  // The first entry is the descriptor created by desktopReturn. Accept only
  // its random, single-component name. Reject separators and existing paths.
  const header=new DataView(await zip.slice(0,30).arrayBuffer())
  const name=await zip.slice(30,30+header.getUint16(26,true)).text()
  const id=name.slice('OpenStudio-overdub-'.length,-'.osproj'.length)
  requireSafe(uuid.test(id) && name==='OpenStudio-overdub-'+id+'.osproj','Invalid return filename.')
  const prefix='overdub-'+id
  const parent=await realpath(dirname(binding.path))
  const folder=join(parent,prefix),path=join(parent,name)
  await mkdir(folder,{mode:0o700})
  let installed=false
  try {
    const {path:temporary}=await extract(folder,zip,prefix)
    const bytes=await readFile(temporary)
    requireSafe(bytes.length<=64*1024*1024 && JSON.parse(bytes.toString()).projectPersistentId===binding.project,
      'The returned document has a different project identity.')
    const stamp=createHash('sha256').update(bytes).digest('hex')
    await checkLocalSources(binding,parent)
    requireSafe((await saved(binding.path,binding.project)).stamp===binding.stamp,
      'The desktop project changed during media review. No takes were imported.')
    // Publish without replacing any pre-existing file, even on collision.
    await publish(temporary,path)
    installed=true
    await unlink(temporary).catch(()=>{})
    return {path,stamp}
  } finally {
    if(!installed)await rm(folder,{recursive:true,force:true}).catch(()=>{})
  }
}
