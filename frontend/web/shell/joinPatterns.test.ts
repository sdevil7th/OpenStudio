import {expect,it} from 'vitest'
import {archiveAsync,unpack} from '../archive'
import {levelFor} from '../clipLevel'
import {factoryKit} from '../instruments/kit'
import {emptyBank} from '../instruments/padSchema'
import {emptyPattern,patternFrames,type Pattern} from '../instruments/pattern'
import {factoryStudio} from '../instruments/starters'
import {addTake,blank,diskCopy,readFrames,validate,type Clip,type Source} from '../session'
import {reviewTake} from './cues'
import {planPatternJoin} from './joinPatterns'

const note={pitch:60,step:1,length:2,velocity:94,delay:11,releaseTrim:15}
function fixture(tempo=120){
  const first:Pattern={...emptyPattern(),tempo,notes:[note],
    controls:[{lane:'expression',step:2,value:80},{lane:'bend',step:5,value:400}]}
  const second:Pattern={...emptyPattern(),tempo,origin:16,
    notes:[{...note,mpe:[{at:2,pressure:59,bend:25,slide:12}]}],
    controls:[{lane:'bend',step:0,value:-35},{lane:'expression',step:4,value:51}]}
  const length=patternFrames(first),start=3721
  const doc=addTake(blank(),'a','Piano',start,length)
  const track=doc.tracks[0]
  track.volume=.74
  track.automation=[{frame:0,gain:.5},{frame:start+length,gain:.8}]
  const left=track.clips[0]
  left.pattern=first
  const right:Clip={...left,id:'other',pattern:second,asset:'b',length:patternFrames(second),start:start+length}
  track.clips.push(right)
  const media=new Map<string,Source>([['a',[new Float32Array(length).fill(.125)]],
    ['b',diskCopy([new Float32Array(right.length).fill(.75)])]])
  const ids=new Set([right.id,left.id])
  validate(doc,media)
  return {doc,media,left,right,track,ids,plan:()=>planPatternJoin({doc,media},ids)}
}

it.each([[2,2],[1,2],[2,1],[1,1]])('joins %i and %i channel prints without changing either side of the seam',async(a,b)=>{
  const {plan,doc,media,left,right}=fixture(117.3)
  left.pattern!.starter=right.pattern!.starter='Concert grand'
  if(a===2)media.set('a',[new Float32Array(left.length).fill(.125),new Float32Array(left.length).fill(-.25)])
  if(b===2)media.set('b',diskCopy([new Float32Array(right.length).fill(.75),new Float32Array(right.length).fill(-.5)]))
  validate(doc,media)
  const {next}=plan().finish()
  const reopened=await unpack(await archiveAsync(next.doc,next.media))
  const clip=reopened.doc.tracks[0].clips[0]
  const planes=await readFrames(reopened.media.get(clip.asset)!,left.length-1,2)
  expect(planes).toHaveLength(Math.max(a,b))
  expect([...planes[0]]).toEqual([.125,.75])
  if(planes[1])expect([...planes[1]]).toEqual([a===1 ? .125 : -.25,b===1 ? .75 : -.5])
  expect(clip.pattern?.starter).toBe('Concert grand')
  validate(doc,media)
})

it('keeps printed samples, fractional source phase, MPE and CC resets without touching originals',async()=>{
  const {plan,doc,media,left,right,track}=fixture(117.3)
  left.level={...levelFor(left),gain:.7}
  right.level={...levelFor(right),gain:.7}
  const before=JSON.stringify(doc)
  const preview=plan()
  expect(preview.steps).toBe(32)
  expect(JSON.stringify(doc)).toBe(before)
  const {next,id}=preview.finish()
  expect(id).toBe(left.id)
  expect(JSON.stringify(doc)).toBe(before)
  expect([...media.keys()]).toEqual(['a','b'])
  expect(next.doc.tracks[0].automation).toBe(track.automation)
  expect(next.media.size).toBe(1)
  const clip=next.doc.tracks[0].clips[0]
  expect(clip).toMatchObject({start:left.start,length:left.length+right.length,level:{gain:.7,span:left.length+right.length}})
  expect(clip.pattern?.notes[1]).toEqual({...right.pattern!.notes[0],step:17})
  expect(clip.pattern?.controls).toEqual([...left.pattern!.controls!,
    {lane:'bend',step:16,value:-35},{lane:'expression',step:16,value:127},{lane:'expression',step:20,value:51}])
  const samples=await readFrames(next.media.get(clip.asset)!,left.length-2,4)
  expect([...samples[0]]).toEqual([.125,.125,.75,.75])
  const restored=await unpack(await archiveAsync(next.doc,next.media))
  expect(restored.doc.tracks[0].clips[0].pattern).toEqual(clip.pattern)
})

it('keeps the original asset still in use elsewhere and copies no unselected clips',()=>{
  const {plan,track,left,media,right}=fixture()
  const clone={...left,id:'third',start:right.start+right.length}
  track.clips.push(clone)
  const {next}=plan().finish()
  expect(next.doc.tracks[0].clips[1]).toBe(clone)
  expect(next.media.get('a')).toBe(media.get('a'))
  expect(next.media.has('b')).toBe(false)
})

it('preserves deterministic drum gate and kit details but refuses chance-dependent performances',()=>{
  const {left,right,plan}=fixture()
  const kit=factoryKit('Studio kit')
  kit.pieces[0].pieceGain=-6
  const drum:Pattern={...emptyPattern(),voice:'drums',starter:'Studio kit',kit,rhythm:{swing:55,seed:31},
    notes:[{pitch:36,step:3,length:1,velocity:100,hit:{chance:100,gate:63}}]}
  left.pattern=drum
  right.pattern=structuredClone(drum)
  const joined=plan().finish().next.doc.tracks[0].clips[0].pattern!
  expect(joined.kit).toEqual(kit)
  expect(joined.notes[1]).toEqual({...drum.notes[0],step:19})
  right.pattern.notes[0].hit!.chance=70
  expect(plan).toThrow(/Chance/)
})

it('rejects different Studio tones before creating a join and preserves matching edits after reload',async()=>{
  const {left,right,plan,doc}=fixture()
  const starter='Concert grand'
  const studio={...factoryStudio(starter),release:700,colour:.68,gain:-9}
  left.pattern={...left.pattern!,starter,studio}
  right.pattern={...right.pattern!,starter,studio:{...studio,colour:.69}}
  const before=JSON.stringify(doc)
  expect(plan).toThrow(/preset/)
  expect(JSON.stringify(doc)).toBe(before)
  delete right.pattern.studio
  expect(plan).toThrow(/preset/)
  right.pattern.studio={...studio}
  const {next}=plan().finish()
  const restored=await unpack(await archiveAsync(next.doc,next.media))
  expect(restored.doc.tracks[0].clips[0].pattern).toMatchObject({starter,studio,bars:2})
})

it('joins a reset Studio voice with the same explicit factory settings',()=>{
  const {left,right,plan}=fixture()
  const starter='Concert grand'
  left.pattern={...left.pattern!,starter}
  right.pattern={...right.pattern!,starter,studio:factoryStudio(starter)}
  expect(plan().finish().next.doc.tracks[0].clips[0].pattern?.starter).toBe(starter)
})

it('rejects a mismatched fractional origin even if total frame count matches',()=>{
  const {right,plan}=fixture(137.5)
  delete right.pattern!.origin
  expect(plan).toThrow(/sample precision/)
})

it('refuses ambiguous and destructive combinations with no partial publication',()=>{
  const cases:[(s:ReturnType<typeof fixture>)=>void,RegExp][]=[
    [({left})=>{left.locked=true},/Unlock/],
    [({right})=>{right.groupId='g'},/Ungroup/],
    [({right})=>{right.length--},/whole/],
    [({right})=>{right.start+=1},/adjacent/],
    [({right})=>{right.start-=1},/adjacent/],
    [({right})=>{right.pattern!.voice='organ'},/instrument/],
    [({right})=>{delete right.pattern},/editable/],
    [({right})=>{right.level={...levelFor(right),fadeIn:100}},/fades/],
    [({right})=>{right.level={...levelFor(right),muted:true}},/mute/],
    [({doc,left})=>{doc.pads=emptyBank();doc.pads[3]={id:left.id,gain:1,loop:false,shift:0}},/sample pads/],
    [({right,doc})=>{
      const cue={id:'cue',text:'Review',from:right.start,to:right.start+100}
      doc.cues=[{...cue,take:reviewTake(cue,right)}]
    },/dialogue/],
    [({track,right})=>{track.layers=true;track.clips.push({...right,id:'extra'})},/layers/],
    [({doc,track,right})=>{track.clips.pop();doc.tracks.push({...track,id:'elsewhere',clips:[right]})},/one editable/],
    [({track,right,ids})=>{
      track.clips.push({...right,id:'third',start:right.start+right.length})
      ids.add('third')
    },/32, 64 or 128/],
  ]
  for(const [change,reason] of cases){
    const s=fixture()
    change(s)
    const before=JSON.stringify(s.doc)
    expect(s.plan).toThrow(reason)
    expect(JSON.stringify(s.doc)).toBe(before)
  }
})
