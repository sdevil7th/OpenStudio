// Exercise real Web Crypto, IndexedDB, the bundled worker and Drive adapter
// against an intercepted memory-only API. Never forward traffic from a test.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { build } from 'vite'
import { chromium, firefox, webkit } from 'playwright'
import { driveFixture } from '../../../../tools/platform/direct_drive_fixture.mjs'

const root=import.meta.dirname
const entry=resolve(root,'retention-test.js')
const result=await build({
  root,publicDir:false,configFile:false,logLevel:'error',
  worker:{format:'iife',rolldownOptions:{output:{codeSplitting:false}}},
  plugins:[{
    name:'retention-browser-test',
    resolveId(id){if(id===entry)return id},
    load(id) {if(id===entry)return `
      import { addTake,blank } from '../../session'
      import { request,cloudWorker } from './client'
      import { importCode,newCode,seal } from '../private'
      import { local } from './auth'
      window.run=async()=>{
        const auth={provider:'google',id:crypto.randomUUID()}
        const key=await importCode(newCode())
        const sessionKey=await importCode(newCode())
        const bearer=await (await seal(new Blob(['local-testing-only']),sessionKey)).arrayBuffer()
        await local('account','google',{...auth,key:sessionKey,bearer,expires:Date.now()+300000})
        const prefix=auth.id+'/["artist","private-bucket"]/'
        const metadata=prefix+crypto.randomUUID()+'.osrevision'
        const bookmark=prefix+'bookmark'
        const cache={version:'test',cached:Date.now()-90000000,bytes:new ArrayBuffer(80)}
        await local('cache',metadata,cache)
        await local('cache',bookmark,cache)
        const doc=addTake(blank(),'source','Test',0,40)
        let grant={enroll:{auth,owner:'drive-test-owner',cleanup:true},provider:'google',project:doc.id,
          recoveryKind:'project',key,directory:null,audit:[],copies:[]}
        async function save(revision,scan=false) {
          const worker=cloudWorker()
          const snapshot={doc:{...doc,name:'Version '+revision},media:new Map([['source',[new Float32Array(40).fill(.25)]]])}
          return new Promise((resolve,reject)=>{
            worker.onerror=()=>reject(Error('Worker crashed'))
            worker.onmessage=async({data})=>{
              if(data.activity===true) return
              if(data.error) return reject(Error(data.error))
              if(data.done) return resolve(data.index)
              if (data.persist.mirror?.pending && data.persist.uploaded) return reject(Error('Pending upload received a receipt'))
              grant={...grant,...data.persist}
              await local('cache',auth.id+'/test-grant',grant)
              worker.postMessage('committed')
            }
            worker.postMessage({mode:'save',grant,snapshot:scan?undefined:snapshot,revision})
          }).finally(()=>worker.terminate())
        }
        const ids=[]
        let result
        for(let i=1;i<=30;i++){
          if(i===2) grant.hold={kind:'wait',until:Date.now()-1000}
          result=await save(i)
          grant=await local('cache',auth.id+'/test-grant')
          if (grant.hold || grant.uploaded?.base!==grant.mirror.base || grant.uploaded?.revision!==i ||
              !Number.isSafeInteger(grant.uploaded.at)) throw Error('Verified upload receipt missing or stale')
          if(i===3) {
            const uploaded=grant.uploaded.at
            grant.hold={kind:'wait',until:Date.now()-1000}
            await save(i,true)
            grant=await local('cache',auth.id+'/test-grant')
            if(grant.hold || grant.uploaded.at!==uploaded) throw Error('Scan failed to restore original receipt')
          }
          ids.push(grant.mirror.base)
        }
        const {index,link}=await request({mode:'join',auth,key,destination:grant.direct.destination})
        const original=await request({mode:'open',link,key,space:index.space,id:ids[0]})
        const latest=await request({mode:'open',link,key,space:index.space,id:ids[29]})
        return {
          latest:latest.snapshot.doc.name,
          first:original.snapshot.doc.name,
          sample:original.snapshot.media.get('source')[0][0],
          reopened:index.rows.length,
          versions:result.rows.length,
          expired:!await local('cache',metadata),
          preserved:!!await local('cache',bookmark)
        }
      }
    `},
  }],
  build:{write:false,assetsInlineLimit:0,rolldownOptions:{input:entry}},
})
const files=[result].flat().flatMap(o=>o.output)
const src=files.find(f=>f.isEntry).fileName
const origin='https://studio.invalid'
for(const engine of [chromium,webkit,firefox]) {
  test(engine.name()+' managed Drive worker round trip',{timeout:120000},async t=>{
    const browser=await engine.launch({headless:true})
    t.after(()=>browser.close())
    const ctx=await browser.newContext({serviceWorkers:'block'})
    const remote=driveFixture()
    let removed=0
    const errors=[]
    await ctx.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url())
      try {
        if(url.protocol==='blob:' && url.origin===origin) return route.continue()
        if(url.origin===origin) {
          if(url.pathname==='/')return route.fulfill({contentType:'text/html',
            body:'<!doctype html><script type="module" src="/'+src+'"></script>'})
          const file=files.find(f=>'/'+f.fileName===url.pathname)
          if(url.pathname==='/favicon.ico') return route.fulfill({status:204})
          assert(file,url.pathname)
          return route.fulfill({contentType:'text/javascript',body:Buffer.from(file.code??file.source)})
        }
        assert.equal(url.origin,'https://www.googleapis.com')
        const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET,POST,PATCH,OPTIONS',
          'access-control-allow-headers':'Authorization,Content-Type,If-Match'}
        if(req.method()==='OPTIONS')return route.fulfill({status:204,headers})
        const result=await remote(req)
        if(req.method()==='PATCH') removed++
        return route.fulfill({...result,headers:{...headers,...result.headers}})
      } catch(error) {errors.push(error);return route.abort()}
    })
    const page=await ctx.newPage()
    await page.goto(origin)
    try {
      assert.deepEqual(await page.evaluate(()=>window.run()),{
        latest:'Version 30',first:'Version 1',sample:.25,reopened:22,versions:22,expired:true,preserved:true,
      })
      assert.equal(removed,8)
    } finally {assert.deepEqual(errors,[])}
  })
}
