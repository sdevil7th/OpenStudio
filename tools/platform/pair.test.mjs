import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, realpath, readdir, symlink, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { checkReplySpace, deliverReply, folders, prepare, receive } from './pair.mjs'
import { issue, pairing } from '../../frontend/web/pair.ts'

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(),'pair-'))
  t.after(()=>rm(root,{force:true,recursive:true}))
  const values = {exchange:join(root,'drop'),scratch:join(root,'temp'),model:'bs-roformer-sw','model-rights':true}
  await mkdir(values.exchange)
  await mkdir(values.scratch)
  const dirs = await folders(values)
  const code = issue(values.model)
  const pair = await pairing(code)
  const b = Buffer.alloc(46)
  b.write('RIFF'); b.writeUInt32LE(38,4); b.write('WAVEfmt ',8); b.writeUInt32LE(16,16)
  b.writeUInt16LE(1,20); b.writeUInt16LE(1,22); b.writeUInt32LE(48000,24); b.writeUInt32LE(96000,28)
  b.writeUInt16LE(2,32); b.writeUInt16LE(16,34); b.write('data',36); b.writeUInt32LE(2,40)
  const encrypted = await pair.pack('request',new Blob([b]))
  await writeFile(join(dirs.home,pair.request),new Uint8Array(await encrypted.arrayBuffer()))
  const args = [dirs,values,pair,async ()=>'PROCESS',new AbortController().signal]
  return {b,args,dirs,pair,values,code,encrypted}
}

test('desktop decrypts the approved WAV, returns a paged encrypted reply and removes scratch',async t=>{
  const {args,b,dirs,pair} = await setup(t)
  const data = Buffer.alloc(17*1024**2,31)
  const result = await receive(...args,async(_,input,output)=>{
    assert.deepEqual(await readFile(input),b)
    await writeFile(output,data)
  })
  assert.deepEqual(await readdir(dirs.base),[])
  const payload = await readFile(join(dirs.home,result))
  const recovered = await pair.unpack('result',new Blob([payload]))
  assert.deepEqual(Buffer.from(await recovered.arrayBuffer()),data)
  payload[payload.length-1] ^= 1
  await assert.rejects(pair.unpack('result',new Blob([payload])),/code/)
  await assert.rejects(receive(...args,assert.fail),/EEXIST/)
  assert.deepEqual(await readdir(dirs.base),[])
})

test('wrong code, model, direction and payload fail before processing',async t=>{
  const {pair,code,encrypted,args,dirs} = await setup(t)
  await assert.rejects(pairing('broken'),/code/)
  await assert.rejects((await pairing(issue(pair.model))).unpack('request',encrypted),/code/)
  await assert.rejects((await pairing(code.replace('bs-roformer-sw','deformer-m'))).unpack('request',encrypted),/model/)
  await assert.rejects(pair.unpack('result',encrypted),/direction/)
  const bad = await pair.pack('request',new Blob([new Uint8Array(64)]))
  await writeFile(join(dirs.home,pair.request),new Uint8Array(await bad.arrayBuffer()))
  await assert.rejects(receive(...args,assert.fail),/PCM/)
})

test('refusal, revocation, expiry, worker failure and directory isolation leave no plaintext',async t=>{
  const {args,dirs,values} = await setup(t)
  await assert.rejects(folders({...values,'model-rights':false}),/permission/)
  await assert.rejects(folders({...values,scratch:dirs.home}),/private/)
  await assert.rejects(folders({...values,model:'deformer-m'}),/permission/)
  await assert.rejects(receive(...args,assert.fail,Date.now()-1),/expired/)
  await assert.rejects(receive(...args,async()=>{throw Error('worker failed')}),/worker failed/)
  const session = new AbortController()
  args[4] = session.signal
  await assert.rejects(receive(...args,async()=>session.abort()),/abort/i)
  args[3] = async ()=>'no'
  args[4] = new AbortController().signal
  await assert.rejects(receive(...args,assert.fail),/Declined/)
  assert.equal((await readdir(dirs.home)).length,1)
  assert.deepEqual(await readdir(dirs.base),[])
})

test('ignore symbolic link requests', {skip:process.platform==='win32'},async t=>{
  const {args,dirs,pair} = await setup(t)
  const target = join(dirs.home,pair.request)
  await rm(target)
  await symlink(import.meta.filename,target)
  await assert.rejects(receive(...args,assert.fail),/ELOOP|symbolic/)
})

test('check local readiness before offering a code, without passing media or a rights argument',async t=>{
  const root = await mkdtemp(join(tmpdir(),'preflight-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const options={exchange:join(root,'x'),scratch:join(root,'s'),model:'deformer-s',noncommercial:true}
  await mkdir(options.exchange)
  await mkdir(options.scratch)
  await assert.rejects(prepare({...options,noncommercial:false},assert.fail),/permission/)
  await assert.rejects(prepare(options,async()=>{throw Error('missing checkpoint')}),/missing checkpoint/)
  const {dirs,code}=await prepare(options,async(values,args,signal)=>{
    assert.equal(values,options)
    assert.deepEqual(args.slice(0,4),['--check','--seconds','1','--scratch-dir'])
    assert.equal(args[4],await realpath(options.scratch))
    assert.deepEqual(args.slice(5),['--verify-runtime'])
    assert.equal(signal.aborted,false)
  })
  assert.equal((await pairing(code)).model,'deformer-s')
  assert.deepEqual(await readdir(dirs.home),[])
  assert.deepEqual(await readdir(dirs.base),[])
})

test('check a separate exchange volume before approving grouped or individual output',async()=>{
  const frames=180*48000
  const volume=async()=>({bavail:128000n,bsize:4096n})
  assert.equal(await checkReplySpace('local',frames,false,volume),397)
  await assert.rejects(checkReplySpace('local',frames,true,volume),/Insufficient space/)
  assert.equal(await checkReplySpace('local',frames,true,async()=>({bavail:256000n,bsize:4096n})),793)
})

test('never replace a reply created while a model is running',async t=>{
  const {args,dirs,pair}=await setup(t)
  const existing=join(dirs.home,pair.result)
  await assert.rejects(receive(...args,async(_,__,output)=>{
    await writeFile(existing,'keep me')
    await writeFile(output,Buffer.alloc(32))
  }),/EEXIST/)
  assert.equal(await readFile(existing,'utf8'),'keep me')
  assert.deepEqual(await readdir(dirs.base),[])
})

test('interrupted reply staging leaves the exchange clear and removes job scratch',async t=>{
  const {args,dirs,pair}=await setup(t)
  const controller=new AbortController()
  args[4]=controller.signal
  args[2]={...pair,pack:async()=>({
    stream:()=> (async function* () {
      yield Buffer.alloc(4096)
      assert.deepEqual(await readdir(dirs.home),[pair.request])
      controller.abort()
      yield Buffer.alloc(4096)
    })()
  })}
  await assert.rejects(receive(...args,async(_,__,output)=>writeFile(output,Buffer.alloc(32))),/abort/i)
  assert.deepEqual(await readdir(dirs.home),[pair.request])
  assert.deepEqual(await readdir(dirs.base),[])
})

test('a separate drive receives a complete exclusive copy, never an overwrite',async t=>{
  const {dirs,pair}=await setup(t)
  const target=join(dirs.home,pair.result)
  const crossVolume=async()=>{throw Object.assign(Error('different drive'),{code:'EXDEV'})}
  const signal=new AbortController().signal
  const save=async bytes=>deliverReply(await mkdtemp(join(dirs.base,'job-')),target,
    new Blob([bytes]),signal,crossVolume)
  await save('first')
  await assert.rejects(save('second'),/EEXIST/)
  assert.equal(await readFile(target,'utf8'),'first')
})
