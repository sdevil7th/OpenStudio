// One private Mac Debug request over a bounded socket. No account or cloud state.
import {readFileSync,constants} from 'node:fs'
import {mkdtemp,rm,statfs,stat,lstat,access} from 'node:fs/promises'
import {publisher} from './publish-job.mjs'
import {createHash} from 'node:crypto'
import {join,isAbsolute,resolve} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {languages,openRequest,modelName} from '../../frontend/web/textJob.ts'
import {voiceFor} from './system-voice.mjs'
import {renderOffline,musicProbe,offlineEnvironment} from './offline-render.mjs'

const scripts=resolve(import.meta.dirname,'../scripts')
const controller=new AbortController()
const {signal}=controller
for(const event of ['SIGTERM','SIGINT'])process.once(event,()=>controller.abort())

async function localFile(name,executable=false){
  if(!name||!isAbsolute(name))return false
  try{
    await access(name,executable?constants.X_OK:constants.R_OK)
    return (await stat(name)).isFile()
  }catch{return false}
}
function translationProbe(opus){
  const common=['import sys','sys.path[0] = sys.argv[1]','import numpy, onnxruntime']
  const specific=opus
    ? ['from cue_translation import _opus_model_proto','_opus_model_proto()','from tokenizers import Tokenizer, models, normalizers, pre_tokenizers']
    : ['from importlib.metadata import version','from sentencepiece import SentencePieceProcessor',
      'if version("sentencepiece") != "0.2.1": sys.exit(1)']
  return ['-B','-c',[...common,...specific,'print("ready")'].join('\n'),scripts]
}

async function capability(brief,scratch){
  const {kind,source,target}=brief
  const model=modelName(brief)
  if(kind==='speech'){
    if(/<[^>]*>|[\u202a-\u202e\u2066-\u2069]/u.test(brief.text))
      return {model,issue:'Use plain text without voice commands, markup or direction overrides.'}
    if(!source)return {model,voice:'System default'}
    const {stdout}=await promisify(execFile)('/usr/bin/say',['-v','?'],{signal,timeout:10000})
    try{return {model,voice:voiceFor(stdout,source)}}
    catch{return {model,issue:'No matching local '+languages[source]+' voice. Choose another installed language.'}}
  }
  const env=process.env
  if(!await localFile(env.OPENSTUDIO_TEXT_PYTHON,true))return {model,issue:'No local Python interpreter configured for this app.'}
  const music=kind==='music'
  const opus=(source??'en')==='en'&&(target??'es')==='es'
  const folder=music?env.OPENSTUDIO_ACE_ROOT:opus?env.OPENSTUDIO_TRANSLATION_ROOT:env.OPENSTUDIO_M2M100_ROOT
  if(!folder||!isAbsolute(folder)||!await stat(folder).then(s=>s.isDirectory(),()=>false))
    return {model,issue:'This Mac has no configured model folder for '+model+'. No download will start.'}
  const script=music?'generate_music.py':opus?'cue_translation.py':'platform/multilingual.py'
  if(!await localFile(join(scripts,script)))return {model,issue:'This build is missing the installed engine adapter.'}
  if(!music){
    const files=['encoder_model_quantized.onnx','decoder_model_quantized.onnx','tokenizer.json',opus?'source.spm':'sentencepiece.bpe.model']
    for(const filename of files)if(!await localFile(join(folder,filename)))
      return {model,issue:'Missing local translation files for this language pair.'}
  }
  // Never send the text, code or destination to a capability probe. A zero
  // exit status by itself does not establish that the interpreter ran it.
  const args=music?musicProbe(scripts,folder):translationProbe(opus)
  const work=await mkdtemp(join(scratch,'.studio-probe-'))
  try{
    const {stdout}=await promisify(execFile)(env.OPENSTUDIO_TEXT_PYTHON,args,{
      signal,env:offlineEnvironment(work),timeout:10000,killSignal:'SIGKILL',maxBuffer:8192,
    })
    if(stdout.trim()!=='ready')throw Error()
  }catch{
    signal.throwIfAborted()
    return {model,issue:music?'Check the local ACE-Step runtime and model files. No download will start.':
      'Check the local Python runtime and translation packages for this language pair.'}
  }finally{
    await rm(work,{recursive:true,force:true})
  }
  return {model}
}

async function main(){
  const raw=readFileSync(0)
  if(raw.length>24576)throw Error()
  const {op,data,code,directory,review}=JSON.parse(raw.toString('utf8'))
  if(!['review','render'].includes(op)||typeof data!=='string'||data.length>12288||
      typeof code!=='string'||typeof directory!=='string'||!isAbsolute(directory)||directory!==resolve(directory))throw Error()
  const bytes=Buffer.from(data,'base64')
  if(bytes.toString('base64')!==data)throw Error()
  const brief=await openRequest(new Blob([bytes]),code)
  const {kind,text,start,cue,seconds,tempo,seed}=brief
  const folder=await lstat(directory,{bigint:true})
  if(!folder.isDirectory())throw Error()
  const id=createHash('sha256').update(bytes).digest('hex').slice(0,24)
  const name='Studio-'+kind+'-'+id+'.osjob'
  const output=join(directory,name)
  const scratch=process.env.OPENSTUDIO_JOB_SCRATCH||process.env.TMPDIR
  if(!scratch||!isAbsolute(scratch))throw Error()
  const details=await capability(brief,scratch)
  const capacity=async path=>{
    const disk=await statfs(path)
    return Math.floor(disk.bavail*disk.bsize/1048576)
  }
  const freeMiB=Math.min(await capacity(directory),await capacity(scratch))
  const reserveMiB=kind==='music'?1024:128
  const used=await lstat(output).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error})
  const issue=details.issue || (used?'Reply already exists here. Choose another folder.':
    freeMiB<reserveMiB?'Insufficient space for output or temporary work.':'')
  const token=createHash('sha256').update(JSON.stringify([id,directory,String(folder.dev),String(folder.ino),details])).digest('hex')
  if(op==='review')return {version:1,kind,text,start,end:cue?.to,seconds,tempo,seed,name,...details,issue,freeMiB,reserveMiB,token}
  if(issue||review!==token)throw Error()
  signal.throwIfAborted()
  const result=await renderOffline({brief,code,output,signal,scripts,deliverReply:publisher(folder),scratch,expectedVoice:details.voice})
  return {version:1,name,bytes:result.bytes}
}
try{
  process.stdout.write(JSON.stringify({ok:true,...await main()}))
}catch{
  process.stdout.write(JSON.stringify({ok:false,error:'Check the request, code, local engine and writable destination. Existing replies are kept.'}))
}
