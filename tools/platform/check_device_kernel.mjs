// Opt-in comparison with private PyTorch sweep fixtures. Loads the actual
// worker kernels in an isolated browser and never writes model or audio bytes.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join,resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { catalog,confirm } from '../../frontend/web/deviceStems/catalog.ts'

const {values}=parseArgs({options:{
  model:{type:'string'},browser:{type:'string',default:'chromium'},
  'models-dir':{type:'string'},'reference-dir':{type:'string'},
  'model-rights':{type:'boolean'},noncommercial:{type:'boolean'},
}})
const {model,browser}=values
const bs=model==='bs-roformer-sw'
assert(Object.hasOwn(catalog,model) && ['chromium','webkit','firefox'].includes(browser))
const {file,bytes}=catalog[model]
confirm({model,approved:bs?values['model-rights']:values.noncommercial,individual:!bs},bytes)
const refs={
  'bs-roformer-sw':['bs','bs','745c313b16fe6a2cc0759a56905b481e0a8c6d7c922786b02b101be8a0a5d561'],
  'deformer-s':['s','small','fa67c8dfbed2dcbad4c9d13f0775f109dfb4471f6aee8f1c008049980a1255b7'],
  'deformer-m':['m','medium','d56b2093eb0fb7cb2ab99e78c2f779584ee293fb3a35b8e8beba74ddffde72a7'],
}
const [fixture,index,digest]=refs[model]
function reference(suffix,hash) {
  const data=readFileSync(join(values['reference-dir'],fixture+suffix))
  assert.equal(createHash('sha256').update(data).digest('hex'),hash,'Use the original private sweep fixtures.')
  return data
}
const source=reference('.input',bs?'01d486449557f7db3edbd7bdf2ccd37d5ce6b9c25c1af5289a1418ebea4424f0':
  '22cfcce1c5f7194dd6cb7fa97f63dd6a5828d3a169829588a11604971e47e2de')
const expected=reference('.output',digest)
const root=resolve(import.meta.dirname,'../../frontend/web/deviceStems')
const require=createRequire(join(root,'../../package.json'))
const {build}=await import(require.resolve('vite'))
const entry=join(root,'comparison.ts')
const built=await build({root,publicDir:false,configFile:false,logLevel:'warn',plugins:[{
  name:'local-kernel-check',
  resolveId(id){if(id===entry) return id},
  load(id){if(id===entry) return `
    import data from './${index}.json'
    import {Weights} from './weights'
    ${bs?"import {roformer} from './roformer'":"import {deformer} from './deformer'"}
    self.onmessage=async({data:job})=>{
      try {
        const weights=new Weights({size:job.size,read:(start,end)=>new Promise(resolve=>{
          self.onmessage=e=>resolve(e.data)
          self.postMessage({start,end})
        })},data)
        await weights.verify(()=>{})
        const run=await ${bs?'roformer(await WebAssembly.compile(job.kernel),weights)':
          'deformer(weights,'+JSON.stringify({model,approved:true,individual:true})+')'}
        const n=job.input.length/2
        const parts=await run([job.input.slice(0,n),job.input.slice(n)],()=>{})
        self.postMessage({planes:parts.flat()})
      } catch { self.postMessage({failed:true}) }
    }
  `},
}],build:{write:false,target:'esnext',lib:{entry,formats:['es']}}})
const script=[built].flat()[0].output.find(x=>x.isEntry).code
const engine=require('playwright')[browser]
const instance=await engine.launch(!bs && browser==='chromium'?{channel:'chromium'}:{})
try {
  const page=await instance.newPage({serviceWorkers:'block'})
  const assets=new Map([
    ['/',['text/html','<input type=file>']],
    ['/worker',['text/javascript',script]],
    ['/input',['application/octet-stream',source]],
    ['/kernel',['application/wasm',readFileSync(join(root,'bs.wasm'))]],
  ])
  let actual,unexpected=0
  await page.route('**/*',route=>{
    const request=route.request(),url=new URL(request.url())
    if(url.origin==='https://studio.invalid'){
      if(request.method()==='GET' && assets.has(url.pathname)){
        const [contentType,body]=assets.get(url.pathname)
        return route.fulfill({contentType,body})
      }
      if(url.pathname==='/result' && request.method()==='POST' && !actual) {
        actual=request.postDataBuffer()
        return route.fulfill({body:'ok'})
      }
    }
    unexpected++
    return route.abort()
  })
  await page.goto('https://studio.invalid')
  await page.locator('input').setInputFiles(resolve(values['models-dir'],file))
  await page.evaluate(async()=>{
    const file=document.querySelector('input').files[0]
    const input=new Float32Array(await (await fetch('/input')).arrayBuffer())
    const kernel=await (await fetch('/kernel')).arrayBuffer()
    const worker=new Worker('/worker')
    const signal=AbortSignal.timeout(1800000)
    try {
      await new Promise((resolve,reject)=>{
        signal.onabort=()=>reject(Error('Comparison timed out.'))
        worker.onerror=worker.onmessageerror=()=>reject(Error('Worker failed.'))
        worker.onmessage=async({data})=>{
          try {
            if(data.planes) {
              const body=await new Blob(data.planes).arrayBuffer()
              await fetch('/result',{method:'POST',body})
              resolve()
            } else if(data.end>data.start && data.start>=0 && data.end<=file.size && data.end-data.start<=4194304) {
              const block=await file.slice(data.start,data.end).arrayBuffer()
              worker.postMessage(block,[block])
            } else reject(Error('Verify the device and checkpoint.'))
          }catch(e){reject(e)}
        }
        worker.postMessage({size:file.size,input,kernel})
      })
    }finally{worker.terminate()}
  })
  assert.equal(unexpected,0)
  assert.equal(actual?.length,expected.length)
  let energy=0,difference=0,maximum=0
  for(let i=0;i<expected.length;i+=4) {
    const target=expected.readFloatLE(i)
    const error=actual.readFloatLE(i)-target
    energy+=target*target
    difference+=error*error
    maximum=Math.max(maximum,Math.abs(error))
  }
  const relative=Math.sqrt(difference/energy)
  console.log('diagnostic_only',model,browser,{relative,maximum,samples:expected.length/4})
  assert(Number.isFinite(relative) && relative<.001 && maximum<.001,'Numerical regression against the private reference.')
}finally{await instance.close()}
