import { choice, control, readValues } from './parameters'
import { starters } from './starters'

export const pads=[36,38,42,46,41,45,49,51]
// Extra GM lanes inherit the parent's mix and tuning unless the user expands
// to twelve pieces. Legacy kits retain the original eight-entry trigger table.
const articulations = new Map([
  [37,{name:'Stick', parent:38, style:1}],
  [44,{name:'Pedal', parent:42, style:1}],
  [50,{name:'High tom', parent:45, style:0}],
  [53,{name:'Bell', parent:51, style:1}],
])
export const lanes=[...pads,...articulations.keys()]
export const articulation=(pitch:number)=>articulations.get(pitch)
export const kitPresets=Object.keys(starters).filter(key=>!starters[key].studio && starters[key].family==='Drums')
export const kitParameters={
  tuning:control('Tuning',-12,12,.1,'st'),
  ambience:control('Room'),
  hihatTightness:control('Hat Tightness'),
  punch:control('Punch'),
  velocityCurve:control('Velocity Curve',-1,1),
  outputGain:control('Output',-36,0,.1,'dB'),
}
const styles=[
  ['Kick'],
  ['Centre','Side stick','Rimshot','Rim only','Edge'],
  ['Closed tip','Closed edge'],
  ['Open tip','Open edge'],
  ['Centre','Rimshot','Rim only'],
  ['Centre','Rimshot','Rim only'],
  ['Crash','Muted crash'],
  ['Bow','Bell','Edge','Muted ride'],
]
export const pieceParameters=lanes.map(pitch=>({
  style:choice('Articulation',...styles[pads.indexOf(articulation(pitch)?.parent??pitch)]),
  pieceGain:control('Piece level',-60,12,.1,'dB'),
  pieceTuning:control('Piece tuning',-12,12,.1,'st'),
  pieceDecay:control('Piece decay',.1,4,.01,'×'),
}))
export type Piece=Record<keyof (typeof pieceParameters)[number],number>
export type Kit=Record<keyof typeof kitParameters,number> & {pieces:Piece[]; triggers?:number[]}
export type KitPatch={starter:string;kit:Kit}

export function factoryKit(starter:string):Kit {
  if (!kitPresets.includes(starter)) throw Error('Choose a drum preset.')
  const [,tuning,ambience,hihatTightness,punch,,velocityCurve]=starters[starter].controls
  const pieces=pads.map(()=>({style:0,pieceGain:0,pieceTuning:0,pieceDecay:1}))
  return {tuning,ambience,hihatTightness,punch,velocityCurve,outputGain:-16,pieces}
}

// Resolve once per preview or pattern. Stay implicit in the saved recipe
// until the user edits Kit, and leave anonymous drum voices unpatched.
export function effectiveKit(starter:string|undefined,kit?:Kit):Kit|undefined {
  if (kit || !starter || !kitPresets.includes(starter)) return kit
  return factoryKit(starter)
}

// Copy the four shared articulations only on explicit opt-in. Legacy kits
// continue following parent edits. Preserve every existing trigger, even when
// one of the new pitches was already assigned to a different piece.
export function independentKit(kit:Kit):Kit {
  if(kit.pieces.length===lanes.length)return kit
  const triggers=[...(kit.triggers??pads)]
  const pieces=kit.pieces.slice()
  for(const pitch of lanes.slice(pads.length)){
    const alias=articulation(pitch)!
    const parent=kit.pieces[pads.indexOf(alias.parent)]
    pieces.push({...parent,style:alias.style,
      pieceDecay:pitch===44?Math.max(.1,parent.pieceDecay/2):parent.pieceDecay,
      pieceTuning:pitch===50?Math.min(12,parent.pieceTuning+5):parent.pieceTuning})
    const spare=pads.find(n=>!triggers.includes(n))
    triggers.push(triggers.includes(pitch)?spare!:pitch)
  }
  return readKit({...kit,pieces,...(kit.triggers&&{triggers})})
}

export function readKit(input:unknown):Kit {
  if (!input || typeof input!=='object' || Array.isArray(input))
    throw Error('Incomplete drum kit.')
  const {pieces,triggers,...main}=input as Record<string,unknown>
  if (!Array.isArray(pieces) || ![pads.length,lanes.length].includes(pieces.length)) throw Error('Expected eight or twelve pieces in the drum kit.')
  if (triggers!==undefined && (!Array.isArray(triggers) || triggers.length!==pieces.length ||
      new Set(triggers).size!==pieces.length || !Array.from(triggers).every(n=>Number.isInteger(n)&&n>=0&&n<=127)))
    throw Error('Assign each drum piece a unique MIDI input note.')
  return {...readValues('drum kit',kitParameters,main),
    ...(Array.isArray(triggers) && {triggers:[...triggers]}),
    pieces:Array.from(pieces,(item,i)=>readValues('drum pad',pieceParameters[i],item))}
}

export function kitFile({starter,kit}:KitPatch) {
  if (!kitPresets.includes(starter)) throw Error('Unknown drum kit.')
  return new Blob([JSON.stringify({format:'openstudio-drum-kit',version:1,starter,kit:readKit(kit)},null,2)],
    {type:'application/json'})
}
export async function loadKit(file:Blob):Promise<KitPatch> {
  if (file.size>8192) throw Error('Choose a drum kit JSON file up to 8 KiB.')
  try {
    const data=JSON.parse(await file.text())
    if (data?.format!=='openstudio-drum-kit' || data.version!==1 || Object.keys(data).length!==4 ||
        !kitPresets.includes(data.starter)) throw Error()
    return {starter:data.starter,kit:readKit(data.kit)}
  } catch { throw Error('Choose a valid OpenStudio drum kit JSON file.') }
}

// Remap the hardware input only. Pattern storage, synthesis and MIDI export
// all keep the same canonical drum pitches. Selecting a used note swaps it.
export function assignTrigger(kit:Kit,pad:number,pitch:number):Kit {
  if (!Number.isInteger(pad) || pad<0 || pad>=kit.pieces.length || !Number.isInteger(pitch) || pitch<0 || pitch>127)
    throw Error('Choose an input note from 0 to 127.')
  const defaults=kit.pieces.length===lanes.length?lanes:pads
  const triggers=[...(kit.triggers??defaults)]
  const other=triggers.indexOf(pitch)
  if (other>=0) triggers[other]=triggers[pad]
  triggers[pad]=pitch
  const next={...kit,triggers} as Kit
  if (triggers.every((n,i)=>n===defaults[i])) delete next.triggers
  return next
}

export function triggerMessage(data:Uint8Array|null,kit?:Kit) {
  if (!kit?.triggers || data?.length!==3 || ![8,9,10].includes(data[0]>>4)) return data
  const i=kit.triggers.indexOf(data[1])
  // Explicit hardware assignments take precedence over fixed GM lanes.
  if(i===-1) return kit.triggers.length===pads.length && articulation(data[1])?data:null
  return Uint8Array.of(data[0],lanes[i],data[2])
}
