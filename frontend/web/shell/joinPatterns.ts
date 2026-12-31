import {levelFor} from '../clipLevel'
import {retain} from '../editing'
import {performed} from '../instruments/drumTiming'
import {compare,initial,lanes} from '../instruments/expression'
import {localStep,patternFrames,validatePattern,type Control,type Pattern} from '../instruments/pattern'
import {factoryStudio,starters} from '../instruments/starters'
import type {Snapshot} from '../library'
import {diskCopy,framesOf,isDisk,matchesPatternSource,uid,validate,type Clip,type Source} from '../session'
import {locked,lockMessage} from './clipPolicy'

// Validate and normalize the instrument settings before comparing them. Two
// equal voice names can still have different patches, kits or groove settings.
function sound(p:Pattern){
  // Explicit factory values and a reset tone describe the same sound.
  const studio=p.studio??(p.starter&&starters[p.starter].studio?factoryStudio(p.starter):undefined)
  return JSON.stringify([p.voice,p.starter,p.kit,p.synth,p.acoustic,studio,p.rhythm])
}

function combine(parts:Pattern[]){
  const bars=parts.reduce((n,p)=>n+p.bars,0)
  if(bars!==2&&bars!==4&&bars!==8)throw Error('Select patterns totaling 32, 64 or 128 sixteenth-note steps.')
  parts=parts.map(validatePattern)
  const first=parts[0], settings=sound(first)
  const notes:Pattern['notes']=[],controls:Control[]=[]
  const held={...initial}
  let steps=0
  for(const p of parts){
    if(p.tempo!==first.tempo||sound(p)!==settings)
      throw Error('Use the same tempo, instrument, preset and groove on every pattern.')
    if(p.notes.some(n=>n.hit&&n.hit.chance!==100))
      throw Error('Chance-based drum hits can change after joining. Keep these patterns separate.')
    // Each original clip starts with default controllers unless a point is
    // already present on step zero. Reinstate those values at the seam.
    for(const lane of lanes){
      if(held[lane]!==initial[lane]&&!p.controls?.some(c=>c.lane===lane&&c.step===0)){
        controls.push({step:steps,lane,value:initial[lane]})
        held[lane]=initial[lane]
      }
    }
    for(const point of p.controls??[]){
      controls.push({...point,step:steps+point.step})
      held[point.lane]=point.value
    }
    for(const note of p.notes)notes.push({...note,step:steps+note.step})
    steps+=p.bars*16
  }
  const joined=validatePattern({...first,bars,notes,...(controls.length&&{controls:controls.sort(compare)})})
  // Fractional tempos round absolute grid positions. A visually adjacent
  // duplicate may restart a different fractional phase. Never shift a note,
  // delayed hit, release, expression point or clip boundary to make it fit.
  const rendered=performed(joined)
  let index=0,start=0
  steps=0
  const timing='These pattern grids differ at sample precision. Keep the clips separate.'
  for(const p of parts){
    const sameTime=(before:number,after:number)=>localStep(p,before)+start===localStep(joined,after)
    for(let i=0;i<=p.bars*16;i++)if(!sameTime(i,i+steps))throw Error(timing)
    for(const n of performed(p)){
      const next=rendered[index++]
      if(!next||n.pitch!==next.pitch||!sameTime(n.step,next.step)||
        !sameTime(n.step+n.length,next.step+next.length)||
        n.mpe?.some(g=>!sameTime(n.step+g.at/4,next.step+g.at/4)))throw Error(timing)
    }
    start+=patternFrames(p)
    steps+=p.bars*16
  }
  if(index!==rendered.length)throw Error(timing)
  return joined
}

// Preflight is side-effect free. Delay allocating blobs until the user
// commits. The editor stores each pattern beside its audio print. Concatenating
// those exact samples avoids changing envelopes, tails or limiter decisions
// simply because the user joined the clips. Future note edits render afresh.
export function planPatternJoin({doc,media}:Snapshot,selected:ReadonlySet<string>){
  if(selected.size<2||selected.size>8)throw Error('Choose 2–8 MIDI clips.')
  const rows=doc.tracks.filter(t=>t.clips.some(c=>selected.has(c.id)))
  const track=rows[0]
  if(rows.length!==1||track.id===doc.desktop?.trackId)throw Error('Choose MIDI clips on one editable track.')
  const clips=track.clips.filter(c=>selected.has(c.id)).sort((a,b)=>a.start-b.start)
  if(clips.length!==selected.size)throw Error('The selection changed. Select the clips again.')
  if(clips.some(locked))throw Error(lockMessage)
  if(clips.some(c=>c.groupId))throw Error('Ungroup these clips before joining them.')
  if(doc.pads?.some(p=>p&&selected.has(p.id)))throw Error('Reassign the sample pads using these clips first.')
  if(doc.cues?.some(c=>[c.take,...c.alternates??[]].some(t=>t&&selected.has(t.clip))))
    throw Error('A dialogue take uses one of these clips. Review the approvals first.')
  const first=clips[0],base=levelFor(first)
  let frame=first.start
  const parts=clips.map(c=>{
    if(!c.pattern||c.processing||c.warpSource)throw Error('Select only editable, unprocessed MIDI patterns.')
    const src=media.get(c.asset)
    if(!src||!matchesPatternSource(c.pattern,src))throw Error('A pattern recording is missing or incomplete.')
    if(c.offset||c.length!==framesOf(src)||c.length!==patternFrames(c.pattern))
      throw Error('Choose whole patterns. Use Join split to right on matching slices first.')
    if(c.start!==frame)throw Error('Choose adjacent patterns without gaps or overlaps.')
    frame+=c.length
    const level=levelFor(c)
    if(level.fadeIn||level.fadeOut||level.gain!==base.gain||level.muted!==base.muted)
      throw Error('Remove clip fades and match gain and mute settings before joining.')
    return c.pattern
  })
  if(track.clips.some(c=>!selected.has(c.id)&&c.start<frame&&c.start+c.length>first.start))
    throw Error('Separate overlapping layers before joining these patterns.')
  const pattern=combine(parts)
  const length=frame-first.start
  function finish(){
    const cache=new Map<Source,Blob[]>()
    const chunks=clips.map(c=>{
      const src=media.get(c.asset)!
      let part=cache.get(src)
      if(!part){
        part=(isDisk(src)?src:diskCopy(src)).planes
        cache.set(src,part)
      }
      return part
    })
    // Older prints are mono. Mirror only those sections into the right
    // plane, exactly as the mixer did when they were separate clips.
    const planes=[new Blob(chunks.map(part=>part[0]))]
    if(chunks.some(part=>part.length===2))planes.push(new Blob(chunks.map(part=>part[1]??part[0])))
    const asset=uid()
    const clip:Clip={...first,asset,length,pattern,
      ...(first.level&&{level:{...first.level,span:length,skip:0}})}
    const rest=track.clips.filter(c=>!selected.has(c.id))
    const row={...track,clips:[...rest,clip].sort((a,b)=>a.start-b.start)}
    const next=retain({...doc,tracks:doc.tracks.map(t=>t===track?row:t)},
      new Map(media).set(asset,{kind:'pcm-f32',frames:length,planes}))
    validate(next.doc,next.media)
    return {next,id:clip.id}
  }
  return {steps:pattern.bars*16,count:clips.length,name:first.name,finish}
}
