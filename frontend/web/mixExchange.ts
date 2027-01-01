import { checkSnapshots, recallMix, type MixSnapshot } from './mixSnapshots'
import type {Session} from './session'

export const mixSize=128*1024
const slot=(n:number)=>'strip-'+(n+1)

// A snapshot may outlive its original tracks. Strip the local identities
// and require an explicit one-to-one assignment in the receiving project.
export function exportMixPreset(mix:MixSnapshot) {
  checkSnapshots([mix])
  const tracks=mix.tracks.map((track,i)=>({...track,id:slot(i)}))
  const file=new Blob([JSON.stringify({format:'openstudio-mix',version:1,mix:{...mix,tracks}})],{type:'application/json'})
  if(file.size>mixSize) throw Error('Mixer preset exceeds 128 KiB.')
  return file
}

export async function importMixPreset(file:Blob) {
  if(!file.size || file.size>mixSize) throw Error('Choose a mixer preset up to 128 KiB.')
  const data=JSON.parse(await file.text())
  if(data?.format!=='openstudio-mix'||data.version!==1||Object.keys(data).length!==3)
    throw Error('Choose a version 1 OpenStudio mixer preset.')
  const list:unknown=[data.mix]
  checkSnapshots(list)
  const [mix]=list
  if (!mix.tracks.length || mix.tracks.some((t,i)=>t.id!==slot(i))) throw Error('Invalid mixer strip order.')
  return mix
}

export function mapMixPreset(doc:Session,mix:MixSnapshot,targets:string[]) {
  const ids=new Set(doc.tracks.map(t=>t.id))
  if (targets.length!==mix.tracks.length || targets.length!==ids.size ||
      new Set(targets).size!==ids.size || targets.some(id=>!ids.has(id)))
    throw Error('Assign each strip to one different track. The track counts must match.')
  return recallMix(doc,{...mix,tracks:mix.tracks.map((t,i)=>({...t,id:targets[i]}))})
}
