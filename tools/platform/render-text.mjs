// One-shot terminal entry point. Never pass private text or codes in argv.
import {tmpdir} from 'node:os'
import {stat,readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline/promises'
import {deliverReply} from './pair.mjs'
import {openRequest} from '../../frontend/web/textJob.ts'
import {renderOffline} from './offline-render.mjs'

const scripts=fileURLToPath(new URL('../',import.meta.url))
const controller=new AbortController()
const {signal}=controller
async function codeFromInput(){
  const terminal=process.stdin.isTTY
  if(terminal) process.stderr.write('One-time job code (hidden): ')
  const reader=createInterface({input:process.stdin,terminal:!!terminal,historySize:0})
  try{
    for await (const line of reader) return line.trim()
    throw Error('Missing code.')
  }finally{reader.close();if(terminal)process.stderr.write('\n')}
}
async function main(){
  const [kind,input,output]=process.argv.slice(2)
  if(process.argv.length!==5||!['speech','translation','music'].includes(kind)||!input||!output||
    !output.endsWith('.osjob')||(await stat(input)).size>9216) throw Error('Expected job type, request and new .osjob reply path.')
  const code=await codeFromInput()
  const brief=await openRequest(new Blob([await readFile(input)]),code)
  if(brief.kind!==kind) throw Error('Wrong job type. No engine started.')
  const cancel=()=>controller.abort()
  process.on('SIGINT',cancel)
  process.on('SIGTERM',cancel)
  try{
    await renderOffline({brief,code,output,signal,scripts,deliverReply,scratch:process.env.OPENSTUDIO_JOB_SCRATCH||tmpdir()})
  }finally{
    process.off('SIGINT',cancel)
    process.off('SIGTERM',cancel)
  }
}
main().then(()=>console.log('Encrypted reply ready.')).catch(()=>{
  console.error(signal.aborted?'Cancelled. Check the reply folder before retrying.':'Job failed. Check the code, job type, new output path and installed offline engine. No automatic download or cloud fallback.')
  process.exitCode=signal.aborted?130:1
})
