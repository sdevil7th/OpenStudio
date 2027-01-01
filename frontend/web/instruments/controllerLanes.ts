// Only these performance controls can travel through a pattern. Never accept
// arbitrary CC numbers from archives, including channel mode, RPN or SysEx.
export const controlLanes=['bend','damper','expression','hat','modulation','pressure','soft','timbre'] as const
export type Lane=typeof controlLanes[number]
export const defaults:Record<Lane,number>={bend:0,damper:0,expression:127,hat:0,modulation:0,pressure:0,soft:0,timbre:64}
export const cc={damper:64,expression:11,hat:4,modulation:1,soft:67,timbre:74} as const
export function laneForCC(n:number) {
  switch(n){
    case 1:return 'modulation'
    case 4:return 'hat'
    case 11:return 'expression'
    case 64:return 'damper'
    case 67:return 'soft'
    case 74:return 'timbre'
  }
}
export function isLane(key:unknown):key is Lane{
  return typeof key==='string' && controlLanes.some(name=>name===key)
}
export const pointLimit=256
export function pointId(step:number,lane:Lane) {
  return step*controlLanes.length+controlLanes.indexOf(lane)
}
