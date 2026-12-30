#!/usr/bin/env node
// Node 26 LTS. Interactive one-shot receipt. Only the local operator supplies
// paths, authorizes the model and chooses the installed interpreter.
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline/promises'
import { constants, openAsBlob, createWriteStream } from 'node:fs'
import { copyFile, link, open, realpath, stat, lstat, statfs, mkdtemp, rm } from 'node:fs/promises'
import { join, relative, isAbsolute, sep } from 'node:path'
import { spawn } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { issue, models, pairing, REQUEST_MS } from '../../frontend/web/pair.ts'

const helper = join(import.meta.dirname,'separate.py')
const notice = 'DeFormer by Meta · Noncommercial use only · CC BY-NC 4.0 · https://creativecommons.org/licenses/by-nc/4.0/'
const options = Object.fromEntries(['exchange','scratch','model','models-dir','runtime-python','runtime-root','deformer-adapter']
  .map(name => [name,{type:'string'}]))
for (const flag of ['model-rights','noncommercial','individual','help']) options[flag] = {type:'boolean'}
const usage = 'node tools/platform/pair.mjs --exchange DIR --scratch PRIVATE_DIR --model bs-roformer-sw --model-rights\n' +
  'Options: --models-dir DIR and --runtime-python PATH or --runtime-root DIR. For deformer-s or deformer-m use --noncommercial and optionally --individual for all twelve tracks. Optional adapter override --deformer-adapter PATH.'
export async function folders(values) {
  const {exchange,scratch,model} = values
  if (!exchange || !scratch || !models.includes(model)) throw Error(usage)
  if ((values.individual && model===models[0]) || (values['runtime-root'] && values['runtime-python'])) throw Error(usage)
  if (model === models[0] ? !values['model-rights'] : !values.noncommercial)
    throw Error('Check model permission flags. ' + usage)
  const [home,base] = await Promise.all([realpath(exchange),realpath(scratch)])
  const path = relative(home,base)
  if (!path || !(path === '..' || path.startsWith('..'+sep) || isAbsolute(path)) ||
      !(await stat(home)).isDirectory() || !(await stat(base)).isDirectory())
    throw Error('Choose an existing private scratch directory outside the exchange folder.')
  return {home,base}
}

async function request(path,limit) {
  const file = await open(path,constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const meta = await file.stat()
    if (!meta.isFile() || meta.size > limit || !meta.size) throw Error('Invalid job file.')
    const bytes = Buffer.alloc(meta.size)
    for (let at = 0; at < bytes.length;) {
      const {bytesRead} = await file.read(bytes,at,bytes.length-at,at)
      if (!bytesRead) throw Error('Incomplete job file.')
      at += bytesRead
    }
    return new Blob([bytes])
  } finally { await file.close() }
}

// A matching token grants one bounded, preselected operation. The receiver
// still has to approve the decrypted duration and channel count in person.
function description(bytes,size) {
  const frames = bytes.readUInt32LE(40)
  const channels = bytes.readUInt16LE(22)
  const align = channels*2
  if (bytes.toString('latin1',0,4) !== 'RIFF' || bytes.readUInt32LE(4) !== size-8 ||
      bytes.toString('latin1',8,16) !== 'WAVEfmt ' || bytes.readUInt32LE(16) !== 16 ||
      bytes.readUInt16LE(20) !== 1 || ![1,2].includes(channels) || bytes.readUInt32LE(24) !== 48000 ||
      bytes.readUInt32LE(28) !== 48000*align || bytes.readUInt16LE(32) !== align ||
      bytes.readUInt16LE(34) !== 16 || bytes.toString('latin1',36,40) !== 'data' || frames !== size-44 ||
      frames % align || frames/align > 180*48000) throw Error('Invalid Studio PCM request.')
  return {frames:frames/align,label:(frames/align/48000).toFixed(3)+' s · '+channels+' channel(s)'}
}

// A separate exchange drive may be much smaller than the scratch volume.
// Allow a MiB for the bounded manifest and envelope overhead.
export async function checkReplySpace(home,frames,individual,measure=statfs) {
  const bytes=frames*(individual?96:48)+1024**2
  const {bavail,bsize}=await measure(home,{bigint:true})
  if(bavail*bsize<BigInt(bytes)) throw Error('Insufficient space for the reply in the exchange folder.')
  return Math.ceil(bytes/1024**2)
}

function runLocal(values,input,output,signal) {
  return invoke(values,['--input',input,'--output',output,
    values.model === models[0] ? '--model-rights' : '--noncommercial'],signal)
}

function invoke(values,options,signal) {
  signal.throwIfAborted()
  const args = ['-I','-B',helper,'--model',values.model,...options]
  if (values.individual) args.push('--individual')
  for (const name of ['models-dir','runtime-python','runtime-root','deformer-adapter'])
    if (values[name]) args.push('--'+name,values[name])
  return new Promise((resolve,reject) => {
    const child = spawn(process.platform === 'win32' ? 'python' : 'python3',args,{stdio:['ignore','inherit','inherit']})
    const abort = () => child.kill('SIGINT')
    signal.addEventListener('abort',abort,{once:true})
    child.once('error',reject)
    child.once('close',code=>{
      signal.removeEventListener('abort',abort)
      if (code === 0) resolve()
      else reject(Error(options.includes('--check')
        ? 'Local separator unavailable. No pairing code was issued.'
        : 'The installed separator did not return a result.'))
    })
  })
}

// Stage only in the job's private directory, where runtime preflight has
// checked hard links. A same-volume exchange sees the complete reply in one
// step. A removable drive may need a cross-volume, exclusive copy instead.
export async function deliverReply(temp,target,sealed,signal,publish=link) {
  const staged=join(temp,'sealed.osreply')
  await pipeline(sealed.stream(),createWriteStream(staged,{flags:'wx',mode:0o600,flush:true}),{signal})
  signal.throwIfAborted()
  try {
    await publish(staged,target)
  } catch(error) {
    if (!['EXDEV','ENOSYS','ENOTSUP','EOPNOTSUPP','EPERM','EMLINK'].includes(error.code)) throw error
    signal.throwIfAborted()
    await copyFile(staged,target,constants.COPYFILE_EXCL)
  }
}

export async function receive({home,base},values,pair,ask,signal,run=runLocal,deadline=Date.now()+REQUEST_MS) {
  if (pair.model !== values.model) throw Error('Wrong model.')
  function active() {
    signal.throwIfAborted()
    if (Date.now() > deadline) throw Error('Pairing expired.')
  }
  active()
  const file = await request(join(home,pair.request),pair.limit('request'))
  const audio = await pair.unpack('request',file,signal)
  const detail = description(Buffer.from(await audio.slice(0,44).arrayBuffer()),audio.size)
  active()
  const target = join(home,pair.result)
  // Refuse duplicate jobs before inference. Exclusive creation still protects
  // the final write if another process publishes in the meantime.
  try {
    await lstat(target)
    throw Error('EEXIST: a reply for this job already exists.')
  } catch(error) { if(error.code!=='ENOENT') throw error }
  const mib=await checkReplySpace(home,detail.frames,values.individual)
  const layout=values.individual?' · 12 tracks':' · 6 groups'
  const warning=pair.model===models[0]?'':' · CPU processing may take minutes or hours'
  active()
  if (await ask(pair.model+layout+' · '+detail.label+' · Allow '+mib+' MiB for the reply'+warning+' · Type PROCESS to approve this job and return the encrypted result. ') !== 'PROCESS')
    throw Error('Declined. No result written.')
  active()
  const temp = await mkdtemp(join(base,'studio-job-'))
  try {
    const input = join(temp,'input.wav')
    const output = join(temp,'result.osstems')
    await pipeline(audio.stream(),createWriteStream(input,{flags:'wx',mode:0o600}),{signal})
    signal.throwIfAborted()
    await run(values,input,output,signal)
    signal.throwIfAborted()
    await checkReplySpace(home,detail.frames,values.individual)
    const sealed = await pair.pack('result',await openAsBlob(output),signal)
    await deliverReply(temp,target,sealed,signal)
    return pair.result
  } finally { await rm(temp,{force:true,recursive:true}) }
}

// Inspect only the operator-selected installation before asking another
// device for audio. The actual job checks its precise duration and space.
export async function prepare(values,check=invoke) {
  const dirs=await folders(values)
  await check(values,['--check','--seconds','1','--scratch-dir',dirs.base,'--verify-runtime'],AbortSignal.timeout(120000))
  return {dirs,code:issue(values.model)}
}

async function main() {
  const {values} = parseArgs({options})
  if (values.help) { console.log(usage); return }
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Use a private interactive terminal. Do not log pairing codes.')
  if (values.model !== models[0]) console.log(notice)
  const {dirs,code} = await prepare(values)
  const pair = await pairing(code)
  const session = new AbortController()
  const revoke = () => session.abort(Error('Pairing closed.'))
  const rl = createInterface({input:process.stdin,output:process.stdout})
  process.once('SIGINT',revoke)
  rl.once('SIGINT',revoke)
  const ask = prompt => rl.question(prompt,{signal:session.signal})
  const deadline = Date.now()+REQUEST_MS
  const timeout = setTimeout(revoke,REQUEST_MS)
  try {
    console.log('One job · approve within 15 minutes · Ctrl+C to stop. Keep this code separate from the files.\n'+code)
    await ask('Put '+pair.request+' in the exchange folder. Press Enter once the copy is complete. ')
    const approved = async prompt => {
      const answer = await ask(prompt)
      clearTimeout(timeout)
      return answer
    }
    const result = await receive(dirs,values,pair,approved,session.signal,runLocal,deadline)
    console.log('Return '+result+' to Studio. Remove both encrypted files when finished. Clear your terminal history.')
  } catch (error) {
    if (!session.signal.aborted) throw error
    console.log('Pairing closed. Check the exchange folder before retrying. Clear your terminal history.')
  } finally {
    clearTimeout(timeout)
    process.off('SIGINT',revoke)
    rl.close()
  }
}
if (import.meta.main) main().catch(error=>{ console.error(error.message); process.exitCode=1 })
