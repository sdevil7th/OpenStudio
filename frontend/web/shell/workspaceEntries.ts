import {clock,type Session,type Clip,type Track} from '../session'
import {clipLanes} from '../clipLanes'
import {locked} from './clipPolicy'

export type WorkspaceRegion='Timeline'|'Transport'|'Commands'
export type WorkspaceTarget={region:WorkspaceRegion}|{trackId:string}
export type WorkspaceEntry={
  track:Track;clip?:Clip;number:number;label:string;detail:string;text:string
  edit?:'properties'|'track'|'edit-pattern'
}
const normalize=(text:string)=>text.normalize('NFC').toLocaleLowerCase()

// Retain object identities only for the lifetime of the sheet. The portable
// timeline interleaves instrument patterns and audio in the same track.
export function workspaceEntries(doc:Session,linked:boolean) {
  const entries:WorkspaceEntry[]=[]
  const groups=new Map<string,number>()
  if(linked)for(const track of doc.tracks)for(const clip of track.clips)
    if(clip.groupId)groups.set(clip.groupId,(groups.get(clip.groupId)??0)+1)
  function add(item:Omit<WorkspaceEntry,'text'>) {
    entries.push({...item,text:normalize(item.label+' '+item.detail)})
  }
  doc.tracks.forEach((track,index)=>{
    const number=index+1
    const desktop=doc.desktop?.trackId===track.id
    const label='Track '+number+' · '+track.name
    const info=[track.folderPath?.join(' › '),desktop&&'Locked desktop mix',track.muted&&'Track muted',
      track.soloed&&'Solo',track.soloSafe&&'Solo Safe',track.recordSafe&&'Record-safe']
    const count=track.clips.length
    add({track,number,label,detail:[count?count+(count===1?' clip':' clips'):'Empty',...info].filter(Boolean).join(' · '),edit:'track'})
    const layout=track.layers?clipLanes(track.clips):undefined
    track.clips.forEach((clip,i)=>{
      const kind=clip.pattern?'MIDI':'Audio'
      const group=clip.groupId&&groups.get(clip.groupId)
      const blocked=desktop||locked(clip)||!!group&&group>1
      add({track,clip,number,
        label:kind+' '+(i+1)+' · '+clip.name+' on '+label+' at '+clock(clip.start),
        detail:['Duration '+clock(clip.length),layout&&layout.count>1&&'Lane '+(layout.lanes[i]+1),
          clip.pattern?.voice,clip.level?.muted&&'Clip muted',!desktop&&locked(clip)&&'Locked',
          group&&group>1?'Selects '+group+' linked clips':clip.groupId&&'Grouped',...info].filter(Boolean).join(' · '),
        edit:blocked?undefined:clip.pattern?'edit-pattern':'properties'})
    })
  })
  return entries
}

export function findEntries(entries:WorkspaceEntry[],query:string){
  const words=normalize(query.trim().slice(0,120)).split(/\s+/).filter(Boolean)
  return words.length?entries.filter(entry=>words.every(word=>entry.text.includes(word))):entries
}

export function currentEntry(doc:Session,item:WorkspaceEntry){
  const track=doc.tracks[item.number-1]
  return track===item.track && (!item.clip||track.clips.includes(item.clip))
}
