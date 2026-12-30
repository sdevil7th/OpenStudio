// Real, isolated browser storage and WebCrypto. No live broker, login or files.
import {test} from 'node:test'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const require=createRequire(new URL('../../frontend/package.json', import.meta.url))
const engines=require('playwright')
const {rolldown}=await import(pathToFileURL(require.resolve('rolldown')))
const bundle=await rolldown({input:resolve('frontend/web/sync/direct/auth.ts'),platform:'browser'})
const {output}=await bundle.generate({format:'iife',name:'accounts',codeSplitting:false})
await bundle.close()

for(const engine of ['chromium','webkit','firefox'])test(engine+' private replacement and cancellation',async t=>{
  const browser=await engines[engine].launch()
  t.after(()=>browser.close())
  for(const kind of ['google','huggingface','android']){
    const page=await browser.newPage({serviceWorkers:'block'})
    const origin=kind==='android'?'https://appassets.androidplatform.net/':'https://studio.openstudio.org.in/'
    await page.route('**/*',route=>route.request().url()===origin?
      route.fulfill({contentType:'text/html',body:'<!doctype html><title>Local QA</title>'}):route.abort())
    await page.goto(origin)
    await page.addScriptTag({content:output[0].code})
    await page.evaluate(async kind=>{
      const {account,start,completeTicket,forget,local}=window.accounts
      const check=(v,why)=>{if(!v)throw Error(why)}
      const provider=kind==='android'?'google':kind
      let wrong=false, offline=false
      window.OpenStudioGoogleDrive={postMessage(request){
        const id=request.split(':')[0]
        queueMicrotask(()=>this.onmessage({data:id+':code:private-fixture'}))
      }}
      window.fetch=async url=>{
        const {pathname}=new URL(url)
        if(offline)throw Error('offline')
        if(pathname==='/v1/start')return Response.json({url:'https://auth.openstudio.org.in/connect/'+'a'.repeat(43),code:'12345678'})
        if(pathname==='/v1/disconnect')return new Response(null,{status:204})
        if(['/v1/android','/v1/token'].includes(pathname))return Response.json({accessToken:'fixture-bearer-000',expiresIn:3600})
        if(pathname==='/drive/v3/about')return Response.json({user:{me:true,permissionId:wrong?'other-owner':'test-owner'},storageQuota:{limit:'999',usage:'0'}})
        if(pathname==='/api/whoami-v2')return Response.json({id:(wrong?'b':'a').repeat(24),type:'user',name:'test',isPro:false,canPay:false})
        throw Error('unexpected request')
      }
      const finish=async attempt=>attempt.ticket?completeTicket(attempt.auth):attempt
      const rejects=async (fn,why)=>{try{await fn()}catch{return}throw Error(why)}
      const signed=await finish(await start(provider))
      const {auth,owner}=signed
      const cache=auth.id+'/new-sessions'
      await local('cache',cache,{keep:true})
      const old=await local('account',provider)
      offline=true
      await rejects(()=>start(provider),'accepted offline replacement')
      offline=false
      check((await account(provider)).auth.id===auth.id,'lost original after network failure')
      wrong=true
      if(kind==='android')await rejects(()=>start(provider),'accepted foreign Android grant')
      else {
        const pending=await start(provider)
        check(!!pending.ticket,'absent ticket')
        await rejects(()=>completeTicket(pending.auth),'accepted different owner')
        await forget(pending.auth)
        await rejects(()=>local('account',provider,old,old.generation),'stale write after cancel')
        await rejects(()=>completeTicket(pending.auth),'retired ticket reused')
      }
      wrong=false
      check((await account(provider)).owner===owner,'lost owner on cancel')
      const renewed=await finish(await start(provider))
      check(renewed.auth.id===auth.id && renewed.generation!==signed.generation,'invalid replacement')
      check((await local('cache',cache)).keep,'lost saved default')
      await rejects(()=>local('account',provider,old,old.generation),'stale token overwrote fresh login')
      const legacy=await local('account',provider)
      delete legacy.owner
      await local('account',provider,legacy,legacy.generation)
      await rejects(()=>start(provider,{owner,id:'different'}),'trusted unrelated legacy project')
      if(kind!=='android'){
        const cancelled=await start(provider,{owner,id:auth.id})
        await forget(cancelled.auth)
        check(!(await account(provider)).owner,'unverified owner persisted on cancellation')
      }
      await finish(await start(provider,{owner,id:auth.id}))
      await forget(auth)
      check(!await account(provider) && !await local('cache',cache),'sign out left credentials')
    },kind)
    await page.close()
  }
})
