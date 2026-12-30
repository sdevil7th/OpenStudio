// Indices match the desktop matrix's destinations. The offline mono voice
// has no pan. Sources 2–4 use the portable controls instead of pressure/MPE.
export const matrixSources=[
  'Velocity','Expression (CC11)','Pitch bend','Key position','Amp envelope','Filter envelope','LFO',
  'Macro 1','Macro 2','Macro 3','Macro 4',
] as const
export const sourceSlots=[1,2,3,4,5,6,7,9,10,11,12] as const
export const matrixTargets=[
  'Cutoff','Pitch','Level','A / B blend','Detune','Sub','Air','Resonance',null,'Brightness',
  'Amp attack','Amp decay','Amp sustain','Amp release','Filter attack','Filter decay','Filter sustain',
  'Filter release','Envelope depth','Key track','LFO rate','LFO depth','Osc A pitch','Osc B pitch',
  'Osc A shape','Osc B shape','Pulse width A','Pulse width B',
] as const
export interface Route {source:number;target:number;amount:number;enabled:boolean}
export interface Matrix {macros:number[];routes:Route[]}
export const emptyMatrix=():Matrix=>({macros:[0,0,0,0],routes:[]})
export const maxRoutes=8
export const matrixFloats=4+3*maxRoutes

function valid(condition:unknown):asserts condition {
  if (!condition) throw Error('Invalid Basic Synth matrix. Check each route and macro.')
}
function fields(input:unknown,count:number) {
  valid(input && typeof input==='object' && !Array.isArray(input) && Object.keys(input).length===count)
  return input as Record<string,unknown>
}
function bounded(value:unknown,low:number):number {
  valid(typeof value==='number' && Number.isFinite(value) && value>=low && value<=1)
  return value
}
export function readMatrix(input:unknown):Matrix {
  const {macros,routes}=fields(input,2)
  valid(Array.isArray(macros) && macros.length===4 && Array.isArray(routes) && routes.length<=maxRoutes)
  return {
    macros:Array.from(macros,v=>bounded(v,0)),
    routes:Array.from(routes,item=>{
      const {source,target,amount,enabled}=fields(item,4)
      valid(typeof source==='number' && sourceSlots.some(slot=>slot===source) &&
        typeof target==='number' && Number.isInteger(target) && !!matrixTargets[target] &&
        typeof enabled==='boolean')
      return {source,target,amount:bounded(amount,-1),enabled}
    }),
  }
}

// The amp envelope advances 2^(-4 x amount) times as fast. Reserve the
// maximum release for this patch, even for opposing or changing sources.
// This bound covers rounding of the WASM float exponent and stage length.
export function releaseFrames(patch:{releaseMs:number;matrix?:Matrix}) {
  const length=Math.round(patch.releaseMs*48)
  const amount=patch.matrix?.routes.reduce((sum,r)=>
    sum+(r.enabled && r.target===13 ? Math.abs(r.amount):0),0) ?? 0
  return amount ? Math.ceil((length+1)*2**(4*Math.min(1,amount)))+1 : length
}

export function writeMatrix(buffer:Float32Array,matrix:Matrix) {
  buffer.fill(0)
  buffer.set(matrix.macros)
  matrix.routes.forEach((r,index)=>{
    if (r.enabled) buffer.set([r.source,r.target,r.amount],4+3*index)
  })
}
