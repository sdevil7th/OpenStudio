import { deliveryFormat } from '../longfiles/wav'
import { cooperate, readBytes } from '../longfiles/io'
import { storedZip, crc32 } from '../stream/containers'
import { exportSplits, exportSplitsCsv, readSheet, type Sheet } from './splits'

async function cover(file:File,signal:AbortSignal) {
  const problem='Choose a square PNG from 1,400 to 4,000 pixels, up to 12 MiB.'
  if(file.size<33||file.size>12*1024*1024)throw Error(problem)
  const data=await readBytes(file,0,33,signal)
  const view=new DataView(data.buffer)
  const width=view.getUint32(16)
  if(view.getUint32(0)!==0x89504e47||view.getUint32(4)!==0x0d0a1a0a||view.getUint32(8)!==13||
    view.getUint32(12)!==0x49484452||width!==view.getUint32(20)||width<1400||width>4000)throw Error(problem)
  const bitmap=await createImageBitmap(file).catch(()=>{throw Error('Could not read the PNG artwork.')})
  try {
    if(bitmap.width!==width||bitmap.height!==width)throw Error(problem)
  } finally { bitmap.close() }
  return width
}

export async function delivery(sheet:Sheet,wav:File,art:File,advisory:string,permission:boolean,signal:AbortSignal) {
  const copy=readSheet(sheet)
  if(!permission)throw Error('Confirm permission for these files and credits.')
  if(copy.rights!=='Original material'&&copy.rights!=='Licensed material')throw Error('Resolve the source rights before packaging.')
  if(copy.rights==='Licensed material'&&!copy.notes.trim())throw Error('Include the license details in your notes.')
  if(!['Explicit','Clean','No explicit content'].includes(advisory))throw Error('Choose a content rating.')
  const {rate,bits,frames,offset,length}=await deliveryFormat(wav,signal)
  const pixels=await cover(art,signal)
  const zip=storedZip(),pause=cooperate(signal)
  let signalPresent=false
  async function append(name:string,blob:Blob) {
    let crc=0
    for(let at=0;at<blob.size;at+=524288) {
      const bytes=await readBytes(blob,at,Math.min(524288,blob.size-at),signal)
      if(blob===wav&&!signalPresent&&at+bytes.length>offset&&at<offset+length)
        signalPresent=bytes.subarray(Math.max(0,offset-at),offset+length-at).some(v=>v!==0)
      crc=crc32(bytes,crc)
      await pause()
    }
    signal.throwIfAborted()
    zip.append(name,blob,crc)
  }
  await append('master.wav',wav)
  if(!signalPresent)throw Error('The selected master is silent.')
  await append('cover.png',art)
  await append('credits.json',new Blob([exportSplits(copy,true)]))
  await append('credits.csv',new Blob([exportSplitsCsv(copy,true)]))
  const manifest={format:'openstudio-delivery',version:1,artist:copy.artist,title:copy.title,
    advisory,rights:copy.rights,audio:{rate,bits,frames,channels:2},cover:{width:pixels,height:pixels}}
  await append('release.json',new Blob([JSON.stringify(manifest,null,2)+'\n']))
  return zip.finish()
}
