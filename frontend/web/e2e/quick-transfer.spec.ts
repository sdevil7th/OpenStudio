import {expect,test,type APIRequestContext,type Page} from '@playwright/test'
import {RATE} from '../session'
import {wav} from '../wav'

const origin='https://appassets.androidplatform.net'
const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
const take=(page:Page)=>page.locator('.audio-clip[aria-label^="Microphone at "]')
const issue=(page:Page)=>page.evaluate(()=>{
  const ticket=sessionStorage.getItem('qa-offer')
  if(!ticket) throw Error('No private Quick offer')
  for(let i=0;i<2;i++)window.dispatchEvent(new CustomEvent('openstudio-take',{detail:ticket}))
})
const ack=(page:Page)=>page.evaluate(()=>sessionStorage.getItem('qa-ack'))

// A background asset may still be resolving after the last assertion.
test.afterEach(async({page})=>{await page.unrouteAll({behavior:'wait'})})

async function start(page:Page,request:APIRequestContext,baseURL:string,initial:'existing'|'blank'|'seek'='existing') {
  const pcm=Float32Array.from({length:RATE*6},(_,i)=>((i%71)-35)/512)
  const bytes=Buffer.from(wav([pcm,pcm]))
  const offsets:number[]=[]
  await page.route('**/*',async route=>{
    const req=route.request()
    const url=new URL(req.url())
    if(url.origin!==origin||req.method()!=='GET'||url.search) return route.abort()
    if(url.pathname!=='/selected.wav'){
      // Keep requests independent of the WebView navigation being simulated.
      // Supply bytes, not a response handle tied to a retired page context.
      const asset=await request.get(baseURL+url.pathname,{maxRedirects:0})
      try {
        const headers=asset.headers()
        delete headers['content-encoding']
        delete headers['transfer-encoding']
        delete headers['content-length']
        return await route.fulfill({status:asset.status(),headers,body:await asset.body()})
      } finally { await asset.dispose() }
    }
    const ticket=await req.headerValue('x-openstudio-ticket')
    const start=await req.headerValue('x-openstudio-offset')
    if(!ticket||!start||!/^(0|[1-9][0-9]{0,9})$/.test(start))return route.abort()
    const offset=Number(start)
    if(offset>=bytes.length||offset%1048576!==0)return route.abort()
    offsets.push(offset)
    const body=bytes.subarray(offset,offset+1048576)
    return route.fulfill({status:200,headers:{
      'Content-Type':'application/octet-stream','Cache-Control':'no-store','Content-Length':String(body.length),
      'X-OpenStudio-Ticket':ticket,'X-OpenStudio-Total':String(bytes.length),'X-OpenStudio-Offset':String(offset),
    },body})
  })
  await page.addInitScript((count:number)=>{
    // Only the private test origin sees this deterministic native substitute.
    if(location.origin!=='https://appassets.androidplatform.net')return
    // Observe completion before the app registers its oncomplete handler.
    // Chromium may flush promise reactions between listeners on this event.
    const heads=new WeakMap<IDBTransaction,string>()
    const transaction=IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction=function(...args){
      const tx=transaction.apply(this,args)
      if(this.name==='openstudio-workspace' && tx.mode==='readwrite'){
        tx.addEventListener('complete',()=>{
          const ticket=heads.get(tx)
          if(ticket && ticket===sessionStorage.getItem('qa-offer'))sessionStorage.setItem('qa-saved',ticket)
        },{capture:true,once:true})
      }
      return tx
    }
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,key){
      const request=put.call(this,value,key)
      const ticket=sessionStorage.getItem('qa-offer')
      if(ticket && this.name==='info' && key==='head' && value?.doc?.tracks?.length===count &&
          value.doc.tracks[count-1]?.clips?.[0]?.name==='Microphone')heads.set(this.transaction,ticket)
      return request
    }
    window.OpenStudioFiles={onmessage:null,postMessage(message){
      if(message.startsWith('recorder:')){
        sessionStorage.setItem('qa-offer',message.slice('recorder:'.length))
        sessionStorage.removeItem('qa-saved')
      } else if(message==='ready'){
        const detail=sessionStorage.getItem('qa-offer')
        if(detail)window.dispatchEvent(new CustomEvent('openstudio-take',{detail}))
      } else if(message.startsWith('take-done:')){
        const saved=!!sessionStorage.getItem('qa-saved') && sessionStorage.getItem('qa-saved')===sessionStorage.getItem('qa-offer')
        const matched=message==='take-done:'+sessionStorage.getItem('qa-offer')
        sessionStorage.setItem('qa-ack',!matched?'wrong ticket':!saved?'before commit':sessionStorage.getItem('qa-ack')?'duplicate':'committed')
        // Keep the stale native hint to exercise its rejection on reload.
      }
    }}
  },initial==='blank'?1:2)
  await page.setViewportSize({width:360,height:760})
  await page.goto(origin+'/')
  if(initial==='blank')await button(page,'Create & recent versions').click()
  else {
    await page.getByLabel('Import audio file').setInputFiles({name:'Existing.wav',mimeType:'audio/wav',
      buffer:Buffer.from(wav([new Float32Array(RATE).fill(.03)]))})
    await expect(page.locator('.audio-clip')).toHaveCount(1)
    if(initial==='seek'){
      const ruler=page.getByRole('slider',{name:'Playhead'})
      await ruler.click({position:{x:40,y:6}})
      await expect(ruler).toHaveAttribute('aria-valuenow','0.5')
    }
    await button(page,'Add track').click()
  }
  await button(page,'Quick recorder and saved takes').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(()=>page.evaluate(()=>!!sessionStorage.getItem('qa-offer'))).toBe(true)
  return offsets
}

test('a duplicated Android take waits for the open sheet and retires only after a durable editor write',async({page,request,baseURL})=>{
  const offsets=await start(page,request,baseURL!)
  await button(page,'Session options').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await issue(page)
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(take(page)).toHaveCount(0)
  expect(offsets).toEqual([])
  expect(await ack(page)).toBeNull()
  await button(page,'Close').click()
  await expect(take(page)).toHaveCount(1)
  await expect.poll(()=>ack(page)).toBe('committed')
  expect(offsets).toEqual([0,1048576])
  await page.reload()
  await expect(take(page)).toHaveCount(1)
  await issue(page)
  await expect(button(page,'Undo')).toBeDisabled()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  expect(offsets).toEqual([0,1048576])
  expect(await ack(page)).toBe('committed')
})

test('an interrupted workspace commit leaves Quick unacknowledged and recreation retries the retained WAV once',async({page,request,baseURL})=>{
  const offsets=await start(page,request,baseURL!)
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,key){
      const request=put.call(this,value,key)
      if(this.name==='info' && key==='head'){
        IDBObjectStore.prototype.put=put
        this.transaction.abort()
      }
      return request
    }
  })
  await issue(page)
  await expect(page.getByRole('alert')).toContainText(/interrupted|abort/i)
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  expect(await ack(page)).toBeNull()
  expect(offsets).toEqual([0,1048576])
  await page.reload()
  await expect(take(page)).toHaveCount(1)
  await expect.poll(()=>ack(page)).toBe('committed')
  expect(offsets).toEqual([0,1048576,0,1048576])
  await button(page,'Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await expect(take(page)).toHaveCount(0)
  expect(offsets).toEqual([0,1048576,0,1048576])
})

for(const initial of ['blank','seek'] as const)test('Android recreation retains the '+initial+' launch project and position',async({page,request,baseURL})=>{
  const offsets=await start(page,request,baseURL!,initial)
  expect(offsets).toEqual([])
  // The first simulated native offer arrives in response to the next page's
  // ready notification. The recreated editor itself opens at zero.
  await page.reload()
  await expect(take(page)).toHaveAttribute('data-frame',String(initial==='seek'?RATE/2:0))
  await expect.poll(()=>ack(page)).toBe('committed')
  await expect(page.locator('.audio-clip')).toHaveCount(initial==='seek'?2:1)
  expect(offsets).toEqual([0,1048576])
})
