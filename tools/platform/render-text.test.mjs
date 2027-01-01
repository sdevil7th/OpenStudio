import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,readFile,writeFile,readdir,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'
import {voiceFor} from './system-voice.mjs'
import { requestJob,reviewReply } from '../../frontend/web/textJob.ts'

const runner=join(import.meta.dirname,'render-text.mjs')
const brief={kind:'music',text:'Local synthetic transport check',project:'test',seconds:10,tempo:111,seed:0,start:48000}
const options={skip:process.platform==='win32'?'POSIX executable fixture':false,timeout:15000}
async function fixture(t,request=brief) {
  const work=await mkdtemp(join(tmpdir(),'os-render-check-'))
  t.after(()=>rm(work,{recursive:true,force:true}))
  const {file,code}=await requestJob(request)
  const input=join(work,'request.osjob'),output=join(work,'result.osjob')
  const runtime=join(work,'engine')
  await writeFile(input,new Uint8Array(await file.arrayBuffer()))
  // Stub only the external renderer. No Python install, model, account or
  // audio device is used. The host handles real encrypted files and cleanup.
  await writeFile(runtime,`#!/usr/bin/env node
const fs=require('node:fs')
const env=process.env
if(env.HF_HUB_OFFLINE!=='1' || env.TRANSFORMERS_OFFLINE!=='1' || env.HF_TOKEN) process.exit(1)
if(process.argv.includes('-c')) process.exit(env.TEST_MODE==='missing'?1:0)
if(process.argv.includes('--provider')){
  const arg=name=>process.argv[process.argv.indexOf(name)+1]
  const p=JSON.parse(fs.readFileSync(arg('--input'),'utf8'))
  if(arg('--provider')!=='m2m100'||p.sourceLanguage!=='bn'||p.targetLanguage!=='hi'||process.argv.includes('--setup'))process.exit(1)
  fs.writeFileSync(arg('--result'),JSON.stringify({...p,text:'fixture',success:true,targetLanguage:env.TEST_MODE==='wrong'?'es':'hi'}))
  process.exit(0)
}
const p=JSON.parse(fs.readFileSync(0,'utf8'))
if(p.seed!==0 || p.duration!==10 || p.bpm!==111)process.exit(1)
fs.writeFileSync(env.TEST_MARK,'entered')
if(env.TEST_MODE==='delay')setTimeout(()=>{},30000)
else {
  const b=Buffer.alloc(44+48000*2*10)
  b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8)
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22)
  b.writeUInt32LE(48000,24);b.writeUInt32LE(96000,28)
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34)
  b.write('data',36);b.writeUInt32LE(b.length-44,40);b.writeInt16LE(10,44)
  fs.writeFileSync(process.argv[process.argv.indexOf('--output')+1],b)
}
`,{mode:0o700})
  const launch=(mode='')=>{
    const child=spawn(process.execPath,[runner,request.kind,input,output],{
      env:{...process.env,HF_TOKEN:'fixture',OPENSTUDIO_TEXT_PYTHON:runtime,OPENSTUDIO_ACE_ROOT:work,OPENSTUDIO_M2M100_ROOT:mode==='absent'?'':work,TEST_MODE:mode,TEST_MARK:join(work,'marker')},
      stdio:['pipe','ignore','pipe'],
    })
    const done=new Promise((resolve,reject)=>{
      child.on('error',reject)
      child.on('close',status=>resolve(status))
    })
    child.stderr.resume()
    child.stdin.end(code+'\n')
    return {child,done}
  }
  return {launch,work,output,code}
}

test('private instrumental transport pins seed zero, refuses an existing reply and leaves no scratch',options,async t=>{
  const {launch,work,output,code}=await fixture(t)
  assert.equal(await launch().done,0)
  const bytes=await readFile(output)
  const result=await reviewReply(new Blob([bytes]),code,brief.project)
  assert.deepEqual(result.brief,brief)
  assert.equal(result.audio.size,960044)
  assert.equal(await launch().done,1)
  assert.deepEqual(await readFile(output),bytes)
  assert.ok(!(await readdir(work)).some(n=>n.startsWith('.studio-render-')))
})
test('a missing model or interrupted render cannot publish a reply',options,async t=>{
  const {launch,work}=await fixture(t)
  assert.equal(await launch('missing').done,1)
  assert.ok(!(await readdir(work)).includes('marker'))
  const {child,done}=launch('delay')
  for(let retry=0;retry<200 && !(await readdir(work)).includes('marker');retry++) await pause(20)
  child.kill('SIGINT')
  assert.equal(await done,130)
  assert.ok((await readdir(work)).includes('marker'))
  assert.ok(!(await readdir(work)).some(n=>n.startsWith('.studio-render-') || n==='result.osjob'))
})
test('requested speech languages are restricted to matching local voices',()=>{
  const listing='Maria               es_ES  # Hola\nVoice (Hindi)       hi_IN  # Example\n'
  assert.equal(voiceFor(listing,'hi'),'Voice (Hindi)')
  assert.throws(()=>voiceFor(listing,'bn'),/local voice/)
  assert.equal(voiceFor('Maged     ar_001    # Example','ar'),'Maged')
  assert.throws(()=>voiceFor('Unknown  ar_01   # Example','ar'),/local voice/)
})
test('translation refuses an absent local model and mismatched returned language',options,async t=>{
  const job={...brief,kind:'translation',source:'bn',target:'hi'}
  delete job.seed
  const {launch,code,output}=await fixture(t,job)
  assert.equal(await launch('absent').done,1)
  assert.equal(await launch('wrong').done,1)
  assert.equal(await launch().done,0)
  const reply=await reviewReply(new Blob([await readFile(output)]),code,job.project)
  assert.deepEqual(reply.brief,job)
  assert.equal(reply.text,'fixture')
})
