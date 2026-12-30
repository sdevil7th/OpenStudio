export type Range={
  label:string; min:number; max:number; step:number; unit:string; choices?:string[]
}
export const control=(label:string,min=0,max=1,step=.01,unit=''):Range=>({label,min,max,step,unit})
export const choice=(label:string,...choices:string[]):Range=>({...control(label,0,choices.length-1,1),choices})

// The desktop controls have stable IDs. Validate the same set for preset
// files, saved projects, render messages and restored edited clips.
export function readValues<K extends string>(name:string,fields:Record<K,Range>,input:unknown):Record<K,number> {
  const ids=Object.keys(fields) as K[]
  if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).length!==ids.length)
    throw Error('Incomplete '+name+' settings.')
  const output={} as Record<K,number>
  for (const id of ids) {
    const {min,max,label,choices}=fields[id]
    const value=(input as Record<string,unknown>)[id]
    if (!Object.prototype.hasOwnProperty.call(input,id) || typeof value!=='number' ||
      !Number.isFinite(value) || value<min || value>max || (choices && !Number.isInteger(value)))
      throw Error('Invalid '+name+' setting · '+label)
    output[id]=value
  }
  return output
}
