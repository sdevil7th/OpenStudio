import { CUSTOM_ACTION_STEP_IDS, customActionProblem, parseCustomActions, type CustomAction } from '../../src/utils/customActions'
import { levelFor } from '../clipLevel'
import { type Snapshot } from '../library'
import { validate } from '../session'
import type { Span } from '../stream/range'
import { locked, members, setClipOption, lockMessage } from './clipPolicy'
import { editClips } from './selection'
import { editTime } from './timeSelection'
import { gridFrame, type Grid } from './grid'

export type { CustomAction }
export interface Tools {actions:CustomAction[]; toolbar:string[]; show:boolean}
export const settingsKey='openstudio.portable.tools.v1'
export function readTools(store?:Pick<Storage,'getItem'>):Tools {
  const empty={actions:[],toolbar:[],show:true}
  try {
    const raw=(store??localStorage).getItem(settingsKey)
    if (!raw || raw.length>524288) return empty
    const v=JSON.parse(raw)
    const actions=parseCustomActions(v?.actions)
    const toolbar=Array.isArray(v?.toolbar)?Array.from(new Set<string>(v.toolbar.filter((id:unknown)=>
      typeof id==='string' && /^[a-z]+\.[\w.-]{1,128}$/.test(id)).slice(0,24))):[]
    return {actions,toolbar,show:v?.show!==false}
  } catch {return empty}
}
export const labels:Record<string,string>={
  'edit.duplicateClips':'Duplicate clips','edit.splitAtCursor':'Split at playhead',
  'edit.splitAtSelection':'Split at time selection','edit.groupClips':'Group selected clips',
  'edit.ungroupClips':'Ungroup selected clips','edit.muteClips':'Toggle clip mute',
  'edit.muteSelectedClips':'Mute selected clips','edit.unmuteSelectedClips':'Unmute selected clips',
  'edit.nudgeLeft':'Nudge earlier','edit.nudgeRight':'Nudge later',
  'edit.nudgeLeftFine':'Nudge earlier by 10 ms','edit.nudgeRightFine':'Nudge later by 10 ms',
  'edit.quantizeToGrid':'Quantize clips to grid',
}
export const steps=Array.from(CUSTOM_ACTION_STEP_IDS).filter(id=>labels[id])
export function problem(action:Pick<CustomAction,'name'|'steps'>) {
  return customActionProblem(action) || (action.steps.some(id=>!steps.includes(id))?'Remove unsupported steps before saving.':'')
}

// Run only the desktop allowlist, against immutable snapshots. Neither the
// editor nor its history sees any intermediate document, even on failure.
export function sequence(initial:Snapshot, selected:ReadonlySet<string>, action:CustomAction,
  frame:number, grid:Grid, range?:Span, linked=true) {
  const issue=problem(action)
  if(issue) throw Error(issue)
  let state=initial, ids=[...selected]
  for (const [i,step] of action.steps.entries()) {
    try {
      const {doc,media}=state
      const clips=members(doc,ids,linked)
      const selection=new Set(clips.map(c=>c.id))
      if(!clips.length || ids.some(id=>!selection.has(id))) throw Error('Select clips in this project.')
      if (clips.some(locked) || doc.desktop && doc.tracks[0].clips.some(c=>selection.has(c.id))) throw Error(lockMessage)
      if (step==='edit.splitAtSelection') {
        if(!range) throw Error('Select a time range.')
        const result=editTime(state,range,'split',selection)
        state=result.next
        ids=result.ids
      } else if (step==='edit.groupClips' || step==='edit.ungroupClips') {
        state={doc:setClipOption(doc,selection,step==='edit.groupClips'?'group':'ungroup'),media}
        ids=[...selection]
      } else if (['edit.quantizeToGrid','edit.muteClips','edit.muteSelectedClips','edit.unmuteSelectedClips'].includes(step)) {
        const tracks=doc.tracks.map(t=>{
          if (!t.clips.some(c=>selection.has(c.id))) return t
          return {...t,clips:t.clips.map(c=>{
            if(!selection.has(c.id)) return c
            if(step==='edit.quantizeToGrid') return {...c,start:gridFrame(c.start,{...grid,snap:true})}
            const level=levelFor(c)
            const muted=step==='edit.muteClips'?!level.muted:step==='edit.muteSelectedClips'
            return level.muted===muted?c:{...c,level:{...level,muted}}
          }).sort((a,b)=>a.start-b.start)}
        })
        state={doc:{...doc,tracks},media}
        ids=[...selection]
      } else {
        const command=step==='edit.duplicateClips'?'duplicate':step==='edit.splitAtCursor'?'split':
          step.startsWith('edit.nudgeLeft')?'earlier':'later'
        const result=editClips(state,selection,command,frame,step.endsWith('Fine')?{...grid,snap:false}:grid)
        state=result.state
        ids=result.ids
      }
      validate(state.doc,state.media)
    } catch(error) {throw Error('Step '+(i+1)+' · '+(error as Error).message)}
  }
  return {state,ids}
}
