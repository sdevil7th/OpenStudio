import assert from 'node:assert/strict'
import {test} from 'node:test'
import {spawn} from 'node:child_process'
import {mkdtemp,readFile,readdir,rm,mkdir,lstat,rename,symlink,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {publisher} from './publish-job.mjs'
import {requestJob,reviewReply} from '../../frontend/web/textJob.ts'

// Opt in to the installed Debug worker. No tokens, paid engines, microphone,
// network services or untrusted project files are required.
const contents=process.env.OPENSTUDIO_TEST_CONTENTS
const options={skip:!contents,timeout:90000}
const base={project:'local',start:48000,seconds:10,tempo:120,text:'Hello, how are you?'}
async function fixture(t,brief){
  const root=await mkdtemp(join(tmpdir(),'local-inbox-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const directory=join(root,'encrypted'),scratch=join(root,'temporary')
  await mkdir(directory)
  await mkdir(scratch)
  const {file,code}=await requestJob(brief)
  const data=Buffer.from(await file.arrayBuffer()).toString('base64')
  const run=(args={},overrides={})=>new Promise((resolve,reject)=>{
    const child=spawn(join(contents,'Helpers/OpenStudioSyncNode'),['--no-addons',join(contents,'Resources/StudioSync/inbox.mjs')],{
      env:{PATH:'/usr/bin:/bin',TMPDIR:scratch,OPENSTUDIO_TEXT_PYTHON:process.env.OPENSTUDIO_TEXT_PYTHON,
        OPENSTUDIO_TRANSLATION_ROOT:process.env.OPENSTUDIO_TRANSLATION_ROOT,...overrides},
      timeout:60000,stdio:['pipe','pipe','pipe']})
    let output='',error=''
    child.on('error',reject)
    child.stdout.on('data',d=>{output+=d})
    child.stderr.on('data',d=>{error+=d})
    child.on('close',status=>{
      try{
        assert.equal(status,0)
        assert.equal(error.length,0)
        assert.ok(!output.includes(code))
        resolve(JSON.parse(output))
      }catch(e){reject(e)}
    })
    child.stdin.end(JSON.stringify({data,code,directory,op:'review',...args}))
  })
  return {directory,scratch,run,code}
}
const requests=[
  {...base,kind:'speech',source:'en'},
  {...base,kind:'translation',source:'en',target:'es'},
]
if(process.env.OPENSTUDIO_CHECK_ALL_VOICES==='1')
  requests.push({...base,kind:'speech',source:'ar',text:'الصوت جاهز.'})
for(const brief of requests)test('installed worker reviews and returns '+brief.kind+' ('+brief.source+') without writing plaintext in the destination',options,async t=>{
  const {kind}=brief
  const {directory,scratch,run,code}=await fixture(t,brief)
  const preview=await run()
  assert.equal(preview.ok,true)
  assert.equal(preview.text,brief.text)
  assert.equal(preview.issue,'')
  assert.equal((await run({code:'invalid'})).ok,false)
  assert.equal((await run({op:'render',review:'stale'})).ok,false)
  assert.deepEqual(await readdir(directory),[])
  const render={op:'render',review:preview.token}
  const receipt=await run(render)
  assert.equal(receipt.ok,true)
  assert.equal(receipt.name,preview.name)
  assert.equal(receipt.version,1)
  const saved=await readFile(join(directory,receipt.name))
  assert.equal(saved.length,receipt.bytes)
  const reply=await reviewReply(new Blob([saved]),code,brief.project)
  assert.deepEqual(reply.brief,brief)
  if(kind==='speech'){
    assert.ok(reply.audio.size>1000)
    assert.equal(await reply.audio.slice(0,4).text(),'RIFF')
  }else assert.match(reply.text,/hola/i)
  assert.equal((await run(render)).ok,false)
  assert.deepEqual(await readdir(directory),[receipt.name])
  assert.deepEqual(await readdir(scratch),[])
  assert.deepEqual(await readFile(join(directory,receipt.name)),saved)
})
test('unavailable models and speech controls fail before launch',options,async t=>{
  for(const brief of [{...base,kind:'music',seed:0},{...base,kind:'translation',source:'fr',target:'es'},
    {...base,kind:'speech',text:'<voice>test</voice>'}]){
    const {directory,scratch,run}=await fixture(t,brief)
    const preview=await run()
    assert.ok(preview.issue)
    assert.equal((await run({op:'render',review:preview.token})).ok,false)
    assert.deepEqual(await readdir(directory),[])
    assert.deepEqual(await readdir(scratch),[])
  }
})

test('installed worker detects an unusable runtime before confirming a private job',options,async t=>{
  for(const brief of [{...base,kind:'music',seed:0},{...base,kind:'translation',source:'en',target:'es'},
    {...base,kind:'translation',source:'fr',target:'es'}]){
    const {directory,scratch,run}=await fixture(t,brief)
    const models=join(scratch,'models')
    await mkdir(models)
    for(const filename of ['encoder_model_quantized.onnx','decoder_model_quantized.onnx','tokenizer.json','source.spm','sentencepiece.bpe.model'])
      await writeFile(join(models,filename),'fixture')
    // A successful command exit alone is insufficient proof of a working engine.
    const env={OPENSTUDIO_TEXT_PYTHON:'/usr/bin/true',OPENSTUDIO_ACE_ROOT:models,
      OPENSTUDIO_TRANSLATION_ROOT:models,OPENSTUDIO_M2M100_ROOT:models}
    const preview=await run({},env)
    assert.equal(preview.ok,true)
    assert.match(preview.issue,/runtime/i)
    assert.equal((await run({op:'render',review:preview.token},env)).ok,false)
    assert.deepEqual(await readdir(directory),[])
    assert.deepEqual(await readdir(scratch),['models'])
  }
})

test('installed capability review uses private render paths and clears temporary files',options,async t=>{
  const {directory,scratch,run}=await fixture(t,{...base,kind:'music',seed:0})
  const python=join(scratch,'engine')
  await writeFile(python,`#!/bin/sh
set -eu
test "$HOME" = "$HF_HOME"
test "$TMPDIR" = "$HOME"
test "$XDG_CACHE_HOME" = "$HOME"
test "$HF_HOME" != "$OPENSTUDIO_ACE_ROOT"
if printenv HF_HUB_CACHE || printenv HUGGINGFACE_HUB_CACHE || printenv HF_TOKEN; then exit 1; fi
test "$HF_HUB_OFFLINE" = "1"
touch "$HOME/temporary"
echo ready
`,{mode:0o700})
  const preview=await run({},{OPENSTUDIO_TEXT_PYTHON:python,OPENSTUDIO_ACE_ROOT:scratch,
    HF_HOME:scratch,HOME:scratch,HF_HUB_CACHE:scratch,HUGGINGFACE_HUB_CACHE:scratch,HF_TOKEN:'fixture'})
  assert.equal(preview.issue,'')
  assert.deepEqual(await readdir(directory),[])
  assert.deepEqual(await readdir(scratch),['engine'])
})

test('replacing an open destination cannot redirect publication or cleanup', {skip:process.platform==='win32'},async()=>{
  const home=process.cwd()
  const root=await mkdtemp(join(tmpdir(),'job-rename-'))
  try{
    const chosen=join(root,'chosen'),moved=join(root,'moved'),replacement=join(root,'replacement')
    await mkdir(chosen)
    await mkdir(replacement)
    const publish=publisher(await lstat(chosen,{bigint:true}))
    const stage={stream:()=>new ReadableStream({async start(control){
      const [temp]=await readdir(chosen)
      await rename(chosen,moved)
      await symlink(replacement,chosen)
      await writeFile(join(replacement,temp),'unrelated')
      control.enqueue(new Uint8Array([1,2]))
      control.close()
    }})}
    const target=join(chosen,'reply.osjob')
    const signal=new AbortController().signal
    await assert.rejects(publish(null,target,stage,signal),/Destination changed/)
    await assert.rejects(publish(null,target,new Blob(['abc']),signal),/Destination changed/)
    assert.deepEqual(await readdir(moved),[])
    const files=await readdir(replacement)
    assert.equal(files.length,1)
    assert.equal(await readFile(join(replacement,files[0]),'utf8'),'unrelated')
  }finally{
    process.chdir(home)
    await rm(root,{recursive:true,force:true})
  }
})
