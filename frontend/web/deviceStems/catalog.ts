import type { Model } from '../pair'

export const catalog:Record<Model,{name:string;file:string;bytes:number}> = {
  'bs-roformer-sw':{name:'BS-RoFormer SW',file:'BS-Roformer-SW.ckpt',bytes:699412152},
  'deformer-s':{name:'DeFormer S',file:'deformer_s.pt',bytes:184163829},
  'deformer-m':{name:'DeFormer M',file:'deformer_m.pt',bytes:610106807},
}
export type Choice={model:Model;individual:boolean;approved:boolean;outputs?:number[]}
export function confirm(choice:Choice,size:number) {
  if (!Object.hasOwn(catalog,choice.model)) throw Error('Choose a supported model.')
  const {file,bytes}=catalog[choice.model]
  if (bytes!==size) throw Error('Choose the original '+file+' file.')
  if (choice.model==='bs-roformer-sw' && choice.individual) throw Error('BS-RoFormer returns six groups.')
  outputNames(choice)
  if (choice.approved!==true) throw Error('Confirm the model terms first.')
}

export const groups=['vocals','drums','bass','guitar','piano','other']
export const separate=['vocals','drums','bass','piano','acoustic guitar','electric guitar',
  'wind','pitched percussion','keys','sitar','sound effects','strings']
// Keep a canonical source order across the controls, worker and checkpoint.
function keep<T>({outputs}:Choice,list:T[]){
  if(outputs===undefined) return list
  if(!Array.isArray(outputs)||!outputs.length||outputs.length>list.length||
     !Array.from(outputs).every((n,i)=>Number.isInteger(n)&&n>=0&&n<list.length&&(!i||n>outputs[i-1])))
    throw Error('Choose one or more distinct stem outputs in model order.')
  return outputs.map(i=>list[i])
}
export const outputNames=(choice:Choice)=>keep(choice,choice.individual?separate:groups)

// Explicit map to the pinned models' native output order.
export function channels(choice:Choice) {
  if(choice.model==='bs-roformer-sw') return keep(choice,[[3],[1],[0],[4],[5],[2]])
  return keep(choice,choice.individual?[[2],[0],[1],[3],[4],[5],[6],[7],[8],[9],[10],[11]]:
    [[2],[0],[1],[4,5],[3],[6,7,8,9,10,11]])
}
