import {android} from './android'

export interface RenderPort {
  postMessage(value:string):void
  onmessage:((event:{data:string})=>void)|null
}
export function renderPort(){
  return android?(window as Window & {OpenStudioRender?:RenderPort}).OpenStudioRender:undefined
}
export const deviceTitle=renderPort()?'On-device & desktop renders':'Desktop render jobs'
export const deviceModel='ACE-Step 1.5 Turbo · Q4'
export type Pack='partial'|'inactive'|'missing'|'installed'|'unsupported'
export type DeviceVoice={name:string;engine:string;tag:string}
export type Response={audio?:Blob;pack?:Pack;installed?:boolean;voices?:DeviceVoice[]}

function validVoices(value:unknown):value is DeviceVoice[]{
  const named=(v:unknown)=>typeof v==='string'&&!!v.trim()&&v.length<=160&&!/[\x00-\x1f]/.test(v)
  return Array.isArray(value)&&value.length<=512&&value.every(v=>v&&named(v.name)&&named(v.engine)&&named(v.tag))&&
    new Set(value.map(v=>v.name)).size===value.length
}

const reasons:Record<string,string>={
  storage:'Insufficient space for speech. Shorten the text or free up storage.',
  voice:'The selected Android voice is unavailable. Reload voices or choose a different one.',
  voices:'Android speech is unavailable. Check your installed text-to-speech engine.',
  remove:'Could not remove all model files. Check storage and try again.',
  background:'Keep Studio visible during rendering. Your project is unchanged.',
  busy:'Another local job is running. Wait for it to finish.',
  picker:'Could not open Android Files. Check available file providers.',
  selection:'Select the three model files together in Android Files.',
  installation:'Check all three model versions and leave 3 GB free. Review the installation status before retrying.',
  extra:'Unexpected files in the private model folder. Check your installation.',
  file:'A model file is missing or linked. Reinstall from the original files.',
  digest:'Model verification failed. Choose the matching Turbo files.',
  engine:'The local music engine stopped. Close other apps or try a shorter request.',
  models:'Install the matching model files again. No tracks changed.',
  memory:'Low memory. Close other apps or try the desktop.',
  heat:'Phone too warm. Let it cool down before retrying.',
  timeout:'Local render timed out. Try a shorter request.',
  text:'Use up to 600 characters of plain text.',
  unsupported:'This build does not have the local renderer.',
}
const failed='Could not render on this device. Check the model and available memory.'
const limit=32*1024**2

// One request per visible sheet. Do not forward project identifiers, cues,
// encryption keys or track data. Pull one bounded audio chunk at a time.
export function nativeJob(port:RenderPort,op:string,fields:Record<string,unknown>,signal:AbortSignal){
  return new Promise<Response>((resolve,reject)=>{
    signal.throwIfAborted()
    if(port.onmessage)throw Error(reasons.busy)
    const id=crypto.randomUUID()
    const send=(op:string,data:object={})=>port.postMessage(JSON.stringify({...data,op,id}))
    let offset=0
    const parts:Uint8Array<ArrayBuffer>[]=[]
    const stop=()=>fail('Local render cancelled. No track was added.')
    const timeout=op==='status'?6000:op==='voices'?15000:op==='speech'?110000:16*60*1000
    const timer=setTimeout(()=>fail(reasons.timeout),timeout)
    function release(){
      clearTimeout(timer)
      signal.removeEventListener('abort',stop)
      port.onmessage=null
    }
    function fail(reason:string){
      release()
      try{send('cancel')}catch{/* Retired WebView. */}
      reject(Error(reason))
    }
    signal.addEventListener('abort',stop,{once:true})
    port.onmessage=({data})=>{
      try{
        const msg=JSON.parse(data)
        if(msg.id!==id)return
        if(msg.error)return fail(Object.hasOwn(reasons,msg.error)?reasons[msg.error]:failed)
        if((op==='status'||op==='remove')&&['missing','installed','unsupported','partial','inactive'].includes(msg.pack)){
          release();resolve({pack:msg.pack});return
        }
        if(op==='install'&&msg.installed===true){release();resolve({installed:true});return}
        if(op==='voices'){
          if(!validVoices(msg.voices))return fail(reasons.voices)
          release();resolve({voices:msg.voices});return
        }
        if(op!=='music'&&op!=='speech')throw Error()
        const encoded=msg.last??msg.chunk
        if(typeof encoded!=='string'||!encoded||encoded.length>131072)throw Error()
        const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
        offset+=bytes.length
        if(offset>limit)throw Error()
        parts.push(bytes)
        if(msg.last){release();resolve({audio:new Blob(parts,{type:'audio/wav'})});return}
        send('next',{offset})
      }catch{fail(failed)}
    }
    try{send(op,fields)}catch{fail(failed)}
  })
}
