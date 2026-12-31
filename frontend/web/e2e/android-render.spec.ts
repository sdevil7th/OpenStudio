import {androidOrigin} from './androidOrigin'
import {test,expect} from '@playwright/test'
import {requestJob} from '../textJob'
import {wav} from '../wav'

// Use the packaged origin with intercepted assets and a fixture message port.
// Real-engine checks run separately on Android.
test('a cancelled local render does not mutate an imported random seed and a retry is reversible',async({page,baseURL})=>{
  const origin=await androidOrigin(page,baseURL)
  await page.setViewportSize({width:360,height:720})
  await page.addInitScript(([audio,retry])=>{
    const seeds:number[]=[]
    const random=crypto.getRandomValues.bind(crypto)
    crypto.getRandomValues=((values:ArrayBufferView)=>{
      if(values instanceof Uint32Array&&values.length===1){
        values[0]=seeds.length===0?100:200
        return values
      }
      return random(values)
    }) as Crypto['getRandomValues']
    Object.assign(window,{sentSeeds:seeds})
    const port={
      onmessage:null as null|((message:{data:string})=>void),
      postMessage(raw:string){
        const {id,op,seed}=JSON.parse(raw)
        const send=(body:object)=>queueMicrotask(()=>port.onmessage?.({data:JSON.stringify({...body,id})}))
        if(op==='status')send({pack:'installed'})
        if(op==='music'){
          seeds.push(seed)
          if(seeds.length===4) {
            const read=Blob.prototype.arrayBuffer
            Blob.prototype.arrayBuffer=function(){
              Blob.prototype.arrayBuffer=read
              document.body.dataset.held='yes'
              return new Promise(resolve=>window.addEventListener('finish-old-render',()=>{
                resolve(read.call(this))
              },{once:true}))
            }
          }
          if(seeds.length>=3)send(seed===0?{last:seeds.length===5?retry:audio}:{error:'models'})
        }
      },
    }
    Object.assign(window,{OpenStudioRender:port})
  },[4800,9600].map(n=>Buffer.from(wav([new Float32Array(n).fill(.03)])).toString('base64')))
  await page.goto(origin+'/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.getByLabel('Import audio file').setInputFiles({name:'fixture.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(4800).fill(.01)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Session options').click()
  await button('On-device & desktop renders').click()
  const project=await page.evaluate(async()=>{
    const get=<T>(r:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{
      r.onsuccess=()=>resolve(r.result)
      r.onerror=()=>reject(r.error)
    })
    const db=await get(indexedDB.open('openstudio-workspace'))
    try{return (await get(db.transaction('info').objectStore('info').get('head'))).doc.id}
    finally{db.close()}
  })
  const request=await requestJob({project,text:'Percussion test',tempo:120,seconds:10,kind:'music',start:0})
  await page.getByLabel('Job code').fill(request.code)
  await page.getByLabel('Reopen saved request').setInputFiles({name:'test.osjob',mimeType:'application/octet-stream',
    buffer:Buffer.from(await request.file.arrayBuffer())})
  const seed=page.getByLabel('Seed · optional')
  await expect(seed).toHaveValue('')
  await button('Generate on this device').click()
  await button('Cancel local render').click()
  await expect(page.getByRole('alert')).toContainText('cancelled')
  await expect(seed).toHaveValue('')
  await button('Generate on this device').click()
  await expect(button('Cancel local render')).toBeVisible()
  await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'sentSeeds'))).toEqual([50,100])
  await button('Cancel local render').click()
  await expect(page.getByRole('alert')).toContainText('cancelled')
  await seed.fill('0')
  await button('Generate on this device').click()
  await expect(page.getByText(/Local render ready/)).toBeInViewport()
  await expect(page.getByText(/Seed 0/)).toBeVisible()
  await button('Generate on this device').click()
  await expect(page.locator('body')).toHaveAttribute('data-held','yes')
  await button('Cancel local render').click()
  await expect(page.getByRole('alert')).toContainText('Local render cancelled')
  await expect(page.getByText(/Local render ready/)).toBeVisible()
  await expect(button('Generate on this device')).toBeEnabled()
  await button('Generate on this device').click()
  await expect.poll(()=>page.evaluate(()=>Reflect.get(window,'sentSeeds'))).toHaveLength(5)
  await expect(button('Generate on this device')).toBeEnabled()
  await page.evaluate(()=>window.dispatchEvent(new Event('finish-old-render')))
  await expect(page.getByText(/Local render ready/)).toHaveCount(1)
  await expect(page.getByText(/Returned audio · 0.20 s/)).toBeVisible()
  await expect(page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).resolves.toBeLessThanOrEqual(1)
  await button('Insert on new track').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button('Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

test('Android narration rechecks voice identity and speed, requires review and inserts reversibly',async({page,baseURL})=>{
  const origin=await androidOrigin(page,baseURL)
  await page.setViewportSize({width:320,height:640})
  await page.addInitScript(audio=>{
    const v={name:'en-local-1',tag:'en-GB',engine:'test.engine'}
    const port={
      onmessage:null as null|((message:{data:string})=>void),
      postMessage(raw:string){
        const {id,op,language,...input}=JSON.parse(raw)
        const send=(body:object)=>queueMicrotask(()=>port.onmessage?.({data:JSON.stringify({...body,id})}))
        if(op==='voices'&&Object.keys(input).length===0)send({voices:language==='en'?[v,{...v,name:'en-local-2'}]:[]})
        if(op==='speech'){
          const valid=language==='en'&&input.engine===v.engine&&input.tag===v.tag&&input.name===v.name&&
            input.speed===1.25&&input.text==='Test one'&&Object.keys(input).length===5
          send(valid?{last:audio}:{error:'voice'})
        }
      },
    }
    Object.assign(window,{OpenStudioRender:port})
  },Buffer.from(wav([new Float32Array(4800).fill(.03)])).toString('base64'))
  await page.goto(origin+'/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.getByLabel('Import audio file').setInputFiles({name:'fixture.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(4800).fill(.01)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Session options').click()
  await button('On-device & desktop renders').click()
  await page.getByLabel('Text to speak').fill('Test one')
  await button('Load Android voices').click()
  await expect(page.getByText(/No offline voices found/)).toBeVisible()
  await page.getByLabel('Voice language').selectOption('en')
  await button('Load Android voices').click()
  await expect(button('Render speech on device')).toBeDisabled()
  await page.getByLabel('Device voice').selectOption('en-local-1')
  await page.getByLabel('Speech speed').selectOption('1.25')
  await button('Render speech on device').click()
  await expect(page.getByText(/Local render ready/)).toBeInViewport()
  await expect(page.getByText(/Android · en-GB · en-local-1 · 1.25×/)).toBeVisible()
  await expect(button('Insert on new track')).toBeDisabled()
  await page.getByLabel('I reviewed the language and timing').check()
  await page.getByLabel('Speech speed').selectOption('1')
  await expect(button('Insert on new track')).toHaveCount(0)
  await button('Render speech on device').click()
  await expect(page.getByRole('alert')).toContainText('Reload voices')
  await page.getByLabel('Speech speed').selectOption('1.25')
  await button('Render speech on device').click()
  await expect(button('Insert on new track')).toBeDisabled()
  await page.getByLabel('I reviewed the language and timing').check()
  await expect(page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).resolves.toBeLessThanOrEqual(1)
  await button('Insert on new track').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button('Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

test('a failed Android model change refreshes partial files, offers removal and recovers a failed check',async({page,baseURL})=>{
  const origin=await androidOrigin(page,baseURL)
  await page.setViewportSize({width:320,height:680})
  await page.addInitScript(()=>{
    let pack='missing',failStatus=false
    const port={
      onmessage:null as null|((message:{data:string})=>void),
      postMessage(raw:string){
        const {id,op}=JSON.parse(raw)
        const send=(body:object)=>queueMicrotask(()=>port.onmessage?.({data:JSON.stringify({...body,id})}))
        if(op==='status'){
          send(failStatus?{error:'busy'}:{pack})
          failStatus=false
        }
        if(op==='install'){
          pack='partial'
          send({error:'installation'})
        }
        if(op==='remove'){
          pack='missing'
          failStatus=true
          send({error:'remove'})
        }
      },
    }
    Object.assign(window,{OpenStudioRender:port})
  })
  await page.goto(origin+'/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Session options').click()
  await button('On-device & desktop renders').click()
  await page.getByLabel('Render task').selectOption('music')
  await button('Select three model files').click()
  await expect(page.getByRole('alert')).toContainText('Check all three')
  await expect(page.getByText(/Model installation is incomplete/)).toBeVisible()
  await expect(button('Generate on this device')).toHaveCount(0)
  await button('Remove model files').click()
  await button('Retry model check').click()
  await expect(button('Select three model files')).toBeEnabled()
  await expect(button('Remove model files')).toHaveCount(0)
  expect(await page.locator('dialog[open]').evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1)
})
