import { tuningMask, type Tuning } from './vocal'

const key='openstudio.vocalTuning.v1'
export const responses=[1,5,25,50,100,200]
export const defaultTuning:Tuning={scale:'chromatic',root:0,amount:.8}

// Only the musical controls. Never store recording consent, route IDs,
// headphones confirmation, a timing result or an armed monitoring state.
export function parseTuning(text:string):Tuning {
  if(text.length>512) throw Error('Invalid tuning preference.')
  const data=JSON.parse(text)
  if (!data || data.version!==1 || typeof data.scale!=='string' ||
      Object.keys(data).some(k=>!['version','root','scale','amount','mask','responseMs','mix'].includes(k)))
    throw Error('Invalid tuning preference.')
  const {scale,root,amount,mask,responseMs,mix}=data
  const settings={scale,root,amount,mask,responseMs,mix}
  tuningMask(settings)
  const percent=(n:number)=>n===Math.round(n*100)/100
  if (!percent(amount) || amount<.01 || (mix!==undefined && !percent(mix)) ||
      (responseMs!==undefined && !responses.includes(responseMs))) throw Error('Invalid tuning preference.')
  return settings
}

export function recallTuning() {
  try {
    const text=localStorage.getItem(key)
    if (text!==null) return {tuning:parseTuning(text),message:'Saved tuning loaded. Confirm headphones for this take.'}
  } catch {
    return {tuning:defaultTuning,message:'Saved tuning unavailable. Using defaults.'}
  }
  return {tuning:defaultTuning,message:''}
}

export function rememberTuning(settings?:Tuning) {
  if (!settings) {localStorage.removeItem(key);return}
  const text=JSON.stringify({version:1,...settings})
  parseTuning(text)
  localStorage.setItem(key,text)
}
