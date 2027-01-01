import type {Provider} from '../companion'
import {mirrorLimits,type MirrorIndex} from '../mirror'

const MiB=1048576
const number=(value:number)=>value.toLocaleString('en-US')

// Never round a few remaining bytes up to an extra MiB of apparent capacity.
function size(bytes:number) {
  if(bytes===0)return '0 B'
  if(bytes<1024)return number(bytes)+' B'
  if(bytes<MiB)return number(Math.floor(bytes/1024))+' KiB'
  return number(Math.floor(bytes*10/MiB)/10)+' MiB'
}

const labels={bytes:'Project storage',objects:'Objects',versions:'Version files',metadata:'History metadata'}
const dimensions=['bytes','objects','versions','metadata'] as const
const cap=mirrorLimits
export const limitText=[size(cap.bytes),number(cap.objects)+' objects',number(cap.versions)+' versions',
  size(cap.metadata)+' of history metadata'].join(' · ')

export function capacity(index:MirrorIndex,provider:Provider) {
  const usage=index.usage
  // Older workers can only supply visible rows and payload bytes. Shared
  // chunks, cleanup receipts and retired revisions preclude summing the rows.
  const known=usage && dimensions.every(key=>Number.isSafeInteger(usage[key])&&usage[key]>=0)
    && usage.objects>usage.versions && usage.versions>=index.rows.length
    && usage.bytes>=index.used && usage.metadata<=index.used
  const items=known?dimensions.map(key=>{
    const value=usage[key],max=cap[key],left=Math.max(0,max-value)
    const format=key==='bytes'||key==='metadata'?size:number
    return {label:labels[key],used:format(value),max:format(max),left:format(left),
      full:value>=max,near:value>=max*.9}
  }):[]
  const concern=items.find(item=>item.full)??items.find(item=>item.near)
  const warning=concern?concern.label+(concern.full?' limit reached. Further saves may pause.':
    ' at 90% or more. The next save may not fit.'):undefined
  const history=provider==='huggingface'?'Studio never deletes older files from this private bucket.':
    index.cleanup?'Studio protects the newest 20 versions. Cleanup waits during conflicts. Eligible older files from this device may move to Drive trash. Space recovery is uncertain and can take time.':
    'Automatic Drive cleanup is off. Studio keeps earlier versions.'
  return {items,warning,history,full:items.some(item=>item.full)}
}
