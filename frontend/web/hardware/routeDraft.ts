import type {Session} from '../session'
import {routeLimit} from './routing'
import {channels,width,type ScoreSettings} from './score'
import type {Connection} from './transport'

// Store no ownership object, native handle or device ID. Even a reconnected
// device with a matching name must be explicitly discovered and selected.
export interface OutputDraft extends ScoreSettings {project:string;name:string}
export function disconnected(previous:readonly OutputDraft[],project:string,route:Connection) {
  const draft:OutputDraft={
    project,name:route.port.name,offset:route.offset,clock:route.clock,
    tracks:new Map([...route.tracks].map(([id,a])=>[id,{...a}])),
  }
  return [draft,...previous.filter(d=>d.project===project)].slice(0,routeLimit)
}

export function routeIssue(doc:Session,settings:ScoreSettings) {
  try{channels(doc,settings)}catch(reason){return (reason as Error).message}
  if(doc.tracks.some(t=>settings.tracks.get(t.id)?.externalOnly && t.clips.some(c=>!c.pattern)))
    return 'MIDI only would silence audio clips. Use a separate track for audio.'
  return ''
}

export function draftIssue(doc:Session,draft:OutputDraft) {
  if(draft.project!==doc.id)return 'This routing belongs to another project.'
  return routeIssue(doc,draft)
}

export function describeRoute(doc:Session,settings:ScoreSettings) {
  const lines=[settings.clock==='off'?'Sync off':settings.clock==='clock'?'Clock only':'Clock, position & transport']
  lines[0]+=' · '+settings.offset+' ms'
  for(const [id,a] of settings.tracks){
    const track=doc.tracks.find(t=>t.id===id)
    const count=track&&!a.zone?width(track):1
    const voice=a.zone?'MPE '+a.zone+' · '+(a.members??15)+' members':
      'Ch '+a.channel+(count>1?'–'+(a.channel+count-1):'')
    lines.push((track?.name??'Missing track')+' · '+voice+
      (a.monoRange?' · Single voice ±'+a.monoRange+' st · Pressure and CC74':'')+
      (a.program?' · Program '+a.program:'')+(a.transpose?' · '+a.transpose+' st':'')+
      (a.externalOnly?' · MIDI only':' · Also local'))
  }
  return lines
}
