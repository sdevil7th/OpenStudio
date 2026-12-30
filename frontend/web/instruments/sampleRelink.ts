import type {Snapshot} from '../library'
import {framesOf,validate,type Source} from '../session'
import {checkBank,sources} from './padBank'
import {importPad,padLimit,type CapturePad} from './padSources'
import {repairPad} from './sampleInput'

// A pad follows the identity of a trimmed clip, not the shared PCM asset.
// Stage a file just once even if every key in the instrument uses it.
export function planRelink(state:Snapshot,{bank,index}:CapturePad,replacement:string|Source){
  checkBank(bank)
  const selected=bank[index]
  if(!selected) throw Error('Select an assigned pad first.')
  const imported=typeof replacement!=='string'
  if(imported && framesOf(replacement)>padLimit) throw Error('Choose a sample up to 30 seconds.')
  const staged=imported?importPad(state,replacement,{bank,index}):state
  const clip=imported?staged.doc.tracks.at(-1)?.clips[0]:sources(state.doc).find(c=>c.id===replacement)
  if(!clip || !staged.media.has(clip.asset)) throw Error('Choose an available project sample.')
  if(clip.id===selected.id) throw Error('Choose a different clip.')
  if(clip.length>padLimit) throw Error('Choose a sample up to 30 seconds.')
  const numbers:number[]=[],resets:number[]=[]
  const pads=bank.map((pad,i)=>{
    if(pad?.id!==selected.id) return pad
    const next=repairPad(pad,clip)
    numbers.push(i+1)
    if(pad.cycle && !next.cycle) resets.push(i+1)
    return next
  })
  const next={doc:{...staged.doc,pads},media:staged.media}
  validate(next.doc,next.media)
  return {next,bank,state,index,clip,numbers,resets,imported}
}

export function acceptRelink(plan:ReturnType<typeof planRelink>,state:Snapshot,{bank,index}:CapturePad,reset:boolean){
  if(state!==plan.state || bank!==plan.bank || index!==plan.index) throw Error('The project or pads changed. Choose the replacement again.')
  if(plan.resets.length && !reset) throw Error('Review the loop markers first.')
  return plan.next
}
