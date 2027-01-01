import {retain} from '../editing'
import type {Snapshot} from '../library'
import {FRAME_LIMIT,validate,type Clip} from '../session'
import type {Span} from '../stream/range'
import {locked,members,pinnedTimeSources,protectSource} from './clipPolicy'
import {copyClips,moveClipsTo,type PasteTargets} from './selection'

export const rippleModes=[
  ['off','Off','options.rippleOff'],
  ['per_track','Per track','options.ripplePerTrack'],
  ['all_tracks','All tracks','options.rippleAllTracks'],
] as const
export type RippleMode=typeof rippleModes[number][0]
export type RippleIntent={action:'delete'|'cut'}|{action:'move';delta:number;targets?:PasteTargets}
type RowChange={
  number:number;name:string
  items:{id:string;name:string;from:number;to:number;delta:number|null}[]
}

// Desktop rippleDeletion.ts uses the original half-open windows. Count
// simultaneous selections only once. Adjacent windows keep a real boundary
// for an unselected item that starts exactly between them.
function windows(clips:Clip[]) {
  const result:Span[]=[]
  for(const c of clips.slice().sort((a,b)=>a.start-b.start)) {
    const tail=result.at(-1),to=c.start+c.length
    if(tail && c.start<tail.to) tail.to=Math.max(tail.to,to)
    else result.push({from:c.start,to})
  }
  return result
}

// Preserve a pre-existing stack when moving the whole stack together.
// Do not silently split one on exit or create one on arrival, even on
// tracks that permit layering in ordinary (non-ripple) placement.
function checkLayers(clips:Clip[],selection:Set<string>) {
  let selectedEnd=0,otherEnd=0
  for(const clip of clips) {
    const moving=selection.has(clip.id)
    if(clip.start<(moving?otherEnd:selectedEnd))
      throw Error('Changing tracks would change an overlap. Move the whole stack or choose a clear destination.')
    if(moving) selectedEnd=Math.max(selectedEnd,clip.start+clip.length)
    else otherEnd=Math.max(otherEnd,clip.start+clip.length)
  }
}

// Item ripple is separate from a splice in project time. No unselected
// source is cut, channels survive even if emptied and timeline data stays put.
export function clipRipple(state:Snapshot,selection:Set<string>,mode:RippleMode,intent:RippleIntent,linked:boolean) {
  const {doc,media}=state
  if(mode!=='per_track' && mode!=='all_tracks') throw Error('Choose a clip ripple mode first.')
  const all=mode==='all_tracks'
  if(all && doc.desktop) throw Error('The desktop reference is fixed. Choose Per track or turn off clip ripple.')
  const selected=doc.tracks.flatMap(t=>t.clips.filter(c=>selection.has(c.id)))
  if(!selected.length || selected.length!==selection.size) throw Error('Select clips in the current project.')
  const targets=intent.action==='move'?intent.targets:undefined
  const crossing=new Set<string>()
  if(targets) {
    const picked=copyClips(state,selection)
    if(targets.length!==picked.rows.length) throw Error('Choose a destination for each track.')
    if(linked && members(doc,[...selection],true).length!==selection.size)
      throw Error('Include all linked clips before changing tracks.')
    picked.rows.forEach(({index,track},i)=>{
      const target=targets[i]
      if(target===track.id)return
      if(track.takeGroup || doc.tracks.find(t=>t.id===target)?.takeGroup)
        throw Error('Keep alternate takes on their own tracks. Choose a different destination or turn off clip ripple.')
      checkLayers(doc.tracks[index].clips,selection)
      crossing.add(track.id)
    })
  }
  if(intent.action==='move' && (!Number.isSafeInteger(intent.delta) || !intent.delta && !crossing.size))
    throw Error('Choose a different position for the selected clips.')
  const pins=pinnedTimeSources(doc),combined=all?windows(selected):undefined
  const groups=new Map<string,number|null>(),takes=new Map<string,string>()
  const rows:RowChange[]=[]
  let shifted=0,removed=0,independent=false
  const tracks=doc.tracks.map((track,index)=>{
    const local=windows(track.clips.filter(c=>selection.has(c.id)))
    const spans=combined??local
    const anchor=spans[0]?.from
    if(track.takeGroup) {
      // Every alternate must follow the same movement or deletion map.
      const shape=intent.action==='move'?String(anchor):JSON.stringify(local)
      const prior=takes.get(track.takeGroup)
      if(prior!==undefined && prior!==shape)
        throw Error('Keep alternate takes aligned. Select the same time on every take or use a Range edit.')
      takes.set(track.takeGroup,shape)
    }
    const clips:Clip[]=[],items:RowChange['items']=[]
    let cursor=0,skip=0,beforeEnd=0,afterEnd=0,previous=0
    for(const c of track.clips) {
      while(cursor<spans.length && spans[cursor].to<=c.start) {
        skip+=spans[cursor].to-spans[cursor].from
        cursor++
      }
      const delta=intent.action==='move' ? (anchor!==undefined && c.start>=anchor?intent.delta:0)
        : selection.has(c.id)?null:-skip
      if(linked && c.groupId) {
        if(groups.has(c.groupId) && groups.get(c.groupId)!==delta)
          throw Error('These clips would move apart. Include all linked clips or turn off clip ripple.')
        groups.set(c.groupId,delta)
      }
      if(delta!==0 || crossing.has(track.id) && selection.has(c.id)) {
        if(locked(c) || track.id===doc.desktop?.trackId)
          throw Error('Clip ripple would change a locked clip on track '+(index+1)+'. Unlock it or turn off clip ripple.')
        if(delta!==null && pins.has(c.id))
          throw Error('A pad or reviewed dialogue take uses a moving clip on track '+(index+1)+'. Turn off clip ripple to move a single source.')
        protectSource(doc,c.id,pins)
        if(c.groupId && !linked) independent=true
        items.push({id:c.id,name:c.name,from:c.start,to:c.start+c.length,delta})
        if(delta===null) {removed++;continue}
        shifted++
      }
      const start=c.start+delta
      if(start<0 || start+c.length>FRAME_LIMIT) throw Error('The ripple must fit inside the 30-minute timeline.')
      // Equal deltas preserve intentional layering. A change of displacement
      // must not create a new overlap or pull one layer out of an existing one.
      if(previous!==delta && (c.start<beforeEnd || start<afterEnd))
        throw Error('Clip ripple would change an overlap on track '+(index+1)+'. Leave a gap or use a Range edit.')
      previous=delta
      beforeEnd=Math.max(beforeEnd,c.start+c.length)
      afterEnd=Math.max(afterEnd,start+c.length)
      clips.push(delta?{...c,start}:c)
    }
    if(!items.length) return track
    rows.push({number:index+1,name:track.name,items})
    return {...track,clips}
  })
  // Time changes follow the ORIGINAL rows. Place only the selected clips
  // into the final gaps, in a single checked move, never the followers.
  let next=retain({...doc,tracks},media)
  const affected=new Set(rows.map(row=>row.number-1))
  const moves:{from:number;to:number;name:string;count:number;created:boolean;muted:boolean}[]=[]
  let focus:string[]|undefined
  if(targets && crossing.size) {
    const picked=copyClips(next,selection)
    next=moveClipsTo(next,picked,picked.start,targets).state
    const placed=next.doc.tracks
    let added=doc.tracks.length
    focus=picked.rows.map(({index,track},i)=>{
      const to=targets[i]===null?added++:placed.findIndex(t=>t.id===targets[i])
      const dest=placed[to]
      if(index!==to) {
        checkLayers(dest.clips,selection)
        moves.push({from:index+1,to:to+1,name:dest.name,count:track.clips.length,created:targets[i]===null,muted:!!dest.muted})
        affected.add(to)
      }
      return dest.id
    })
  } else validate(next.doc,next.media)
  const automation=next.doc.tracks.filter((track,i)=>affected.has(i) &&
    (track.automation?.length || track.panLine?.length || track.sendLines?.some(s=>s.automation?.length || s.panLine?.length))).length
  const anchors=[
    ...(automation?['mixer automation on '+automation+(automation===1?' track':' tracks')]:[]),
    ...(doc.markers?.length?['markers and regions']:[]),
    ...(doc.tempoMarkers?.length?['tempo changes']:[]),
    ...(doc.meterMarkers?.length?['meter changes']:[]),
    ...(doc.cues?.length?['lyrics and dialogue']:[]),
    ...(doc.chords?['chord track']:[]),
    ...(doc.desktop?['desktop reference']:[]),
  ]
  const cut=intent.action==='cut'?copyClips(state,selection):undefined
  return {next,rows,shifted,removed,moves,focus,affected:affected.size,anchors,independent,cut,ids:removed?[]:[...selection],mode,intent}
}
