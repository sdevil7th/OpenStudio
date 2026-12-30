// Shared by the terminal helper and the installed Mac Debug inbox.
// One request per process. Locations are selected by the receiving host.
import {promisify} from 'node:util'
import {execFile,spawn} from 'node:child_process'
import {mkdtemp,chmod,rm,lstat,stat,readFile,writeFile} from 'node:fs/promises'
import {dirname,join,isAbsolute,resolve} from 'node:path'
import {voiceFor} from './system-voice.mjs'
import {respond} from '../../frontend/web/textJob.ts'

export function offlineEnvironment(work){
  const env={...process.env,HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1',PYTHONDONTWRITEBYTECODE:'1'}
  delete env.HF_TOKEN
  delete env.HUGGING_FACE_HUB_TOKEN
  delete env.HF_HUB_CACHE
  delete env.HUGGINGFACE_HUB_CACHE
  delete env.TRANSFORMERS_CACHE
  return Object.assign(env,{HOME:work,XDG_CACHE_HOME:work,HF_HOME:work,TORCH_HOME:work,NUMBA_CACHE_DIR:work,
    TMPDIR:work,TMP:work,TEMP:work,OPENSTUDIO_AI_TRACE_ROOT:work})
}

// Check one complete, local snapshot without loading the model into memory.
export function musicProbe(scripts,models){
  const code=[
    'import sys',
    'sys.path[0] = sys.argv[1]',
    'from pathlib import Path',
    'from importlib.metadata import version',
    'from ai_runtime_probe import resolve_music_gen_snapshot, _is_music_generation_python_compatible',
    'if not _is_music_generation_python_compatible() or not resolve_music_gen_snapshot(Path(sys.argv[2])): sys.exit(1)',
    'for package in ("torch","diffusers","transformers"): version(package)',
    'print("ready")',
  ].join('\n')
  return ['-B','-c',code,scripts,models]
}

export async function renderOffline({brief,code,output,signal,scripts,deliverReply,scratch,expectedVoice}){
  // Wait for the process to close before deleting its private scratch folder.
  // Child stdio never echoes private text, timing or project information.
  async function execute(program,args,input){
    signal.throwIfAborted()
    await new Promise((resolve,reject)=>{
      const child=spawn(program,args,{env,stdio:['pipe','ignore','ignore'],windowsHide:true})
      let killTimer
      let failed=false
      function stop(){
        if(killTimer) return
        failed=true
        child.kill('SIGTERM')
        killTimer=setTimeout(()=>child.kill('SIGKILL'),3000)
      }
      const timeout=setTimeout(stop,30*60*1000)
      signal.addEventListener('abort',stop,{once:true})
      child.on('error',()=>{failed=true})
      child.stdin.on('error',()=>{failed=true})
      child.once('close',status=>{
        signal.removeEventListener('abort',stop)
        clearTimeout(timeout)
        clearTimeout(killTimer)
        if(!failed && status===0 && !signal.aborted) resolve()
        else reject(Error('Local engine failed. Check the installed runtime, model and available memory.'))
      })
      child.stdin.end(input)
    })
  }
  try {
    await lstat(output)
    throw Error('A reply already exists. Choose a new file.')
  } catch(error){if(error.code!=='ENOENT') throw error}
  const work=await mkdtemp(join(scratch??dirname(resolve(output)),'.studio-render-'))
  const env=offlineEnvironment(work)
  try{
    const {kind}=brief
    signal.throwIfAborted()
    await chmod(work,0o700)
    const result=join(work,'result.wav')
    const text=join(work,'input.txt')
    const python=env.OPENSTUDIO_TEXT_PYTHON
    const {source:sourceLanguage='en',target:targetLanguage='es'}=brief
    const multilingual=sourceLanguage!=='en'||targetLanguage!=='es'
    const models=kind==='music'?env.OPENSTUDIO_ACE_ROOT:multilingual?env.OPENSTUDIO_M2M100_ROOT:env.OPENSTUDIO_TRANSLATION_ROOT
    if(kind!=='speech' && (!python||!isAbsolute(python)||!models||!isAbsolute(models)||!(await stat(models)).isDirectory()))
      throw Error('Set absolute local runtime and model paths first.')
    let data
    if(kind==='speech'){
      if(/<[^>]*>|[\u202a-\u202e\u2066-\u2069]/u.test(brief.text))throw Error('Use plain text.')
      if(process.platform!=='darwin') throw Error('This stock speech renderer requires macOS.')
      const voice=[]
      if(brief.source){
        const {stdout}=await promisify(execFile)('/usr/bin/say',['-v','?'],{env,signal,timeout:10000})
        const name=voiceFor(stdout,brief.source)
        if(expectedVoice&&expectedVoice!==name)throw Error('Voice changed.')
        voice.push('-v',name)
      }
      await writeFile(text,brief.text,{mode:0o600})
      await execute('/usr/bin/say',[...voice,'-f',text,'-o',result,'--file-format=WAVE','--data-format=LEI16@48000'])
    }else if(kind==='translation'){
      const reply=join(work,'translation.json')
      await writeFile(text,JSON.stringify({sourceLanguage,targetLanguage,text:brief.text}),{mode:0o600})
      const provider=multilingual?'m2m100':'opus'
      const script=multilingual && process.platform!=='win32'?'platform/multilingual.py':'cue_translation.py'
      await execute(python,['-B',join(scripts,script),'--provider',provider,'--model-dir',models,'--input',text,'--result',reply])
      if((await stat(reply)).size>16384)throw Error('Oversized translation.')
      const parsed=JSON.parse(await readFile(reply,'utf8'))
      if(parsed.sourceLanguage!==sourceLanguage||parsed.targetLanguage!==targetLanguage)throw Error('Unexpected language pair.')
      if(!parsed.success||typeof parsed.text!=='string'||!parsed.text.trim()) throw Error('The translator returned no text.')
      data=new Blob([parsed.text])
    }else{
      // Check the local instance before starting the existing desktop worker.
      await execute(python,musicProbe(scripts,models))
      await execute(python,['-B',join(scripts,'generate_music.py'),'--workflow','text-to-music','--params-stdin',
        '--cache-root',models,'--output',result],JSON.stringify({prompt:brief.text,lyrics:'[Instrumental]',bpm:brief.tempo,duration:brief.seconds,seed:brief.seed}))
    }
    if(!data){
      if((await stat(result)).size>32*1024*1024) throw Error('Audio exceeds 32 MiB.')
      const wav=await readFile(result)
      if(wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE') throw Error('Expected WAV audio.')
      data=new Blob([wav])
    }
    const encrypted=await respond(brief,data,code)
    await deliverReply(work,resolve(output),encrypted,signal)
    return {bytes:encrypted.size}
  }finally{
    await rm(work,{recursive:true,force:true})
  }
}
