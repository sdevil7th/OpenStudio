// End-to-end check of the packaged command-line process. A fresh child reads
// each authenticated local state. Only the HTTP boundary is replaced (IPC).
// Invoke the Debug bundle's OpenStudioSyncNode --no-addons with this file,
// the absolute path of StudioSync/sync.mjs, and a disposable QA parent.
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {randomUUID,randomBytes} from 'node:crypto'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {join,resolve,dirname} from 'node:path'
import {driveFixture} from './direct_drive_fixture.mjs'
import {hfFixture} from './direct_hf_fixture.mjs'

const gateway='https://auth.openstudio.org.in'
if(process.send){
  const pending=new Map()
  let serial=0
  process.on('message',({id,reply})=>{
    const finish=pending.get(id)
    pending.delete(id)
    finish(new Response(reply.body,reply))
  })
  globalThis.fetch=async(input,init)=>{
    const request=new Request(input,init)
    const body=Buffer.from(await request.arrayBuffer())
    const headers=Object.fromEntries(request.headers)
    const id=++serial
    return new Promise(resolve=>{
      pending.set(id,resolve)
      process.send({id,body,headers,url:request.url,method:request.method})
    })
  }
} else {
  const worker=resolve(process.argv[2])
  const folder=await mkdtemp(join(resolve(process.argv[3]),'offline-cloud-'))
  try{
    for(const provider of ['google','huggingface'])await check(worker,folder,provider)
  }finally{await rm(folder,{recursive:true,force:true})}
}

async function check(worker,parent,provider){
  const serve=provider==='google'?driveFixture():hfFixture()
  const key=randomBytes(32).toString('base64url')
  const project=randomUUID(), path=join(parent,provider+'.osproj')
  const frames=12037
  const native=JSON.stringify({projectPersistentId:project,tempo:131.5,timeSignature:{numerator:4,denominator:4},pluginState:'kept-local'})
  await writeFile(path,native)
  async function intercept({url,headers,body,method}){
    if(new URL(url).origin===gateway){
      assert.equal(method,'POST')
      assert.equal(headers.origin,'https://desktop.openstudio.invalid')
      assert.equal(headers['x-openstudio-client'],'desktop-v1')
      assert.equal(JSON.parse(body).provider,provider)
      if(url.endsWith('/disconnect'))return {status:204,body:null}
      const ticket={code:'12345678',url:gateway+'/connect/'+'x'.repeat(43)}
      const token={accessToken:'offline-fixture-token',expiresIn:3600}
      assert([gateway+'/v1/start',gateway+'/v1/token'].includes(url))
      return {status:200,body:JSON.stringify(url.endsWith('/start')?ticket:token)}
    }
    return serve({headers:()=>headers,allHeaders:async()=>headers,url:()=>url,method:()=>method,
      postData:()=>body.toString(),postDataBuffer:()=>body,postDataJSON:()=>JSON.parse(body)})
  }
  async function run(op,params={}){
    const root=join(parent,provider)
    const command={op,project,path,provider,title:'Two channels',frames,parent,...params}
    const child=fork(worker,[],{stdio:['pipe','pipe','inherit','ipc'],serialization:'advanced',
      execArgv:['--no-addons','--import',import.meta.url],timeout:45000})
    let output=''
    child.stdout.setEncoding('utf8').on('data',part=>output+=part)
    child.on('message',async request=>{
      try {child.send({id:request.id,reply:await intercept(request)})}
      catch(error){child.kill();throw error}
    })
    const completed=new Promise((finish,fail)=>{child.on('close',finish);child.on('error',fail)})
    child.stdin.end(JSON.stringify({key,root,command}))
    assert.equal(await completed,0)
    const result=JSON.parse(output)
    assert.ok(result.ok,provider+' · '+op+' · '+result.error)
    return result
  }
  await run('start')
  assert.equal((await run('discover')).projects.length,0)
  const setup=await run('setup')
  await run('create',{id:setup.id})
  const mix=await run('prepare')
  const bytes=Buffer.alloc(44+frames*8)
  bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8)
  bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(3,20);bytes.writeUInt16LE(2,22)
  bytes.writeUInt32LE(48000,24);bytes.writeUInt32LE(48000*8,28);bytes.writeUInt16LE(8,32)
  bytes.writeUInt16LE(32,34);bytes.write('data',36);bytes.writeUInt32LE(frames*8,40)
  for(let i=0;i<frames*2;i++)bytes.writeFloatLE((i%97-48)/128,44+i*4)
  await writeFile(mix.path,bytes,{flag:'wx'})
  assert.ok((await run('send',{id:mix.id})).link.synced)
  await run('unlink')
  const {projects}=await run('discover')
  assert.equal(projects.length,1)
  const restored=await run('open',{id:projects[0].id,code:setup.code})
  const reference=await readFile(join(dirname(restored.path),'media/studio-reference.wav'))
  assert.ok(reference.subarray(-frames*8).equals(bytes.subarray(44)))
  assert.equal(await readFile(path,'utf8'),native)
  await run('disconnect')
  assert.equal((await run('status'))[provider],'off')
  console.log('PASS',provider,'· fresh processes, offline HTTP, encrypted upload, reopen, stereo PCM and disconnect')
}
