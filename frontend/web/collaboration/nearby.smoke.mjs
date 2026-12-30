// Two isolated profiles, synthetic audio and actual browser data channels.
// All page fetches stay in memory. Never log setup text or exchange codes.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { chromium,firefox,webkit } from '@playwright/test'

const full=process.env.OPENSTUDIO_CHECK_MAX_TRANSFER==='1'
const patterns=process.env.OPENSTUDIO_CHECK_EDITABLE_PATTERNS==='1'
if(full && patterns) throw Error('Run maximum payload and editable patterns separately.')
const root=import.meta.dirname
const entry=resolve(root,'isolated.jsx')
const built=await build({root,publicDir:false,configFile:false,logLevel:'warn',
  plugins:[react(),tailwind(),{
    name:'local-delivery-test',
    resolveId(id) { if (id===entry) return id },
    load(id) {
      if (id===entry) return `
        import "../studio.css"
        import { createRoot } from 'react-dom/client'
        import { Exchange } from './Exchange'
        import { addTake,blank,PROJECT_LIMIT,readFrames } from '../session'
        import { useState } from 'react'
        const full=${full}
        const patterns=${patterns}
        const block=262144
        const frames=block*128
        const value=(i,label)=>(i+1)/256 * (label==='Guide'?1:-1)
        function track(state,label) {
          if (full) {
            const parts=Array.from({length:128},(_,i)=>new Blob([new Float32Array(block).fill(value(i,label))]))
            const sound={kind:'pcm-f32',planes:[new Blob(parts)],frames}
            return {doc:addTake(state.doc,label,label,0,frames),media:new Map(state.media).set(label,sound)}
          }
          const samples=Float32Array.from({length:patterns?192000:200000},(_,i)=>Math.sin(i*.07)*.1)
          const doc=addTake(state.doc,label,label,0,samples.length)
          if(patterns) doc.tracks.find(t=>t.clips[0].asset===label).clips[0].pattern={
            version:1,tempo:120,bars:2,voice:'keys',controls:[{lane:'bend',step:0,value:125}],
            notes:[{step:label==='Guide'?1:3,pitch:60,length:2,velocity:87,mpe:[{at:1,bend:90,pressure:42,slide:18}]}]}
          return {doc, media:new Map(state.media).set(label,[samples])}
        }
        const original={doc:blank(),media:new Map()}
        window.installs=0
        function App() {
          const [current,set]=useState(()=>location.search==='?source'?track(original,'Guide'):original)
          return <Exchange key={current.doc.id} current={current} busy={false} budget={PROJECT_LIMIT}
            save={file=>{window.saved=file}}
            install={async(next,open)=>{
              if (full) for (const t of next.doc.tracks) {
                const c=t.clips[0]
                if (c.length!==frames) throw Error('Wrong duration')
                for (let i=0;i<128;i++) {
                  const [plane]=await readFrames(next.media.get(c.asset),i*block,block)
                  if (plane.length!==block || !plane.every(x=>x===value(i,t.name))) throw Error('Wrong samples')
                }
              }
              if(patterns) for(const t of next.doc.tracks) {
                const p=t.clips[0].pattern
                if(p?.notes[0].step!==(t.name==='Guide'?1:3) || p.notes[0].mpe[0].slide!==18 ||
                   p.controls[0].value!==125) throw Error('Wrong instrument data')
              }
              window.installs++
              window.names=next.doc.tracks.map(t=>t.name)
              if(open) set(track(next,'Harmony'))
            }}/>
        }
        createRoot(document.getElementById('root')).render(<App/>)
      `
    },
  }],build:{write:false,assetsInlineLimit:0,rollupOptions:{input:entry}}})
const files=[built].flat().flatMap(item=>item.output)
const script=files.find(f=>f.isEntry).fileName
const css=files.filter(f=>f.fileName.endsWith('.css')).map(f=>'<link rel="stylesheet" href="/'+f.fileName+'">').join('')
const html='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">'+css+
  '<div id="root"></div><script type="module" src="/'+script+'"></script>'
const headers=Object.fromEntries(readFileSync(resolve(root,'../static/_headers'),'utf8').split('\n').slice(1)
  .filter(line=>/^  (?:Cross-Origin|Content-Security|Permissions-Policy)/.test(line)).map(line=>{
    const end=line.indexOf(':')
    return [line.slice(0,end).trim(),line.slice(end+1).trim()]
  }))
const click=(page,name)=>page.getByRole('button',{name,exact:true}).click()
const value=(page,name)=>page.getByLabel(name,{exact:true}).inputValue()
async function connect(sender,receiver) {
  await click(sender,'Create offer')
  const offer=await value(sender,'Your offer')
  await receiver.getByLabel('Paste offer').fill(offer)
  await click(receiver,'Create answer')
  const answer=await value(receiver,'Your answer')
  await sender.getByLabel('Paste answer').fill(answer)
  await click(sender,'Connect devices')
  const left=await sender.getByLabel('Pairing check').textContent()
  const right=await receiver.getByLabel('Pairing check').textContent()
  assert(left && right && left===right)
  assert(await receiver.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  assert.equal(await receiver.evaluate(()=>window.saved),undefined)
}

async function pair(sender,receiver,decline=false,interrupt=undefined) {
  await click(sender,'Send over local network')
  await click(receiver,'Open an invitation or review takes')
  await click(receiver,'Receive over local network')
  // Close the actual first data channel after one accepted binary frame.
  // No synthetic state or test interface in the shipping editor.
  if(interrupt) await receiver.evaluate(()=>{
    const proto=RTCPeerConnection.prototype
    const original=proto.createDataChannel
    proto.createDataChannel=function(...args){
      proto.createDataChannel=original
      const ch=original.apply(this,args)
      let binary=0
      ch.addEventListener('message',event=>{
        if(typeof event.data!=='string' && ++binary>=2){
          event.stopImmediatePropagation()
          if(binary===2) ch.close()
        }
      })
      return ch
    }
  })
  await connect(sender,receiver)
  if (decline) {
    await click(receiver,'Decline transfer')
    await sender.getByText('Transfer declined.').waitFor()
    assert.equal(await receiver.evaluate(()=>window.installs),0)
    await click(receiver,'Back')
    await click(receiver,'Back')
    await click(sender,'Back')
    return
  }
  await click(receiver,'Accept transfer')
  if(interrupt) interrupt.forcingClose=true
  await click(sender,'Send encrypted file')
  if(interrupt) {
    await receiver.getByText(/held here for three minutes/).waitFor()
    assert.equal(await receiver.evaluate(()=>window.installs),0)
    await click(receiver,'Start again')
    await receiver.getByText(/Partial copy expires at/).waitFor()
    await receiver.getByRole('button',{name:'Discard partial copy'}).waitFor()
    await sender.getByText(/Transfer interrupted/).waitFor()
    interrupt.forcingClose=false
    await click(sender,'Start again')
    await connect(sender,receiver)
    await receiver.getByText(/16 KiB already received/).waitFor()
    await click(receiver,'Resume transfer')
    await sender.getByText(/16 KiB already received/).waitFor()
    await click(sender,'Send remaining data')
  }
  await sender.getByText(/Encrypted file received and checked/).waitFor()
  await click(receiver,'Continue to review')
  await click(receiver,'Save received copy')
  await receiver.waitForFunction(()=>window.saved?.size>256*1024)
  if(full) assert(await receiver.evaluate(()=>window.saved.size>128*1048576 && window.saved.size<=132*1048576))
}
async function open(page,code) {
  await page.getByLabel('Exchange code').fill(code)
  await click(page,'Review file')
}
async function test(engine,peer) {
  const browser=await engine.launch({headless:true})
  const errors=[]
  const disruption={forcingClose:false}
  let receiver
  try {
    receiver=engine===peer ? browser : await peer.launch({headless:true})
    async function tab(source) {
      const page=await (source ? browser : receiver).newPage({serviceWorkers:'block',viewport:{width:source?1024:320,height:740}})
      page.setDefaultTimeout(full?120000:16000)
      await page.addInitScript(()=>{
        window.runtimeFaults=[]
        window.addEventListener('error',e=>window.runtimeFaults.push(['error',!!e.error]))
        window.addEventListener('unhandledrejection',()=>window.runtimeFaults.push(['rejection']))
      })
      page.on('pageerror',error=>{
        // WebKit can report its native SCTP send failure to the inspector
        // when the test closes the far end mid-write. Only classify this exact
        // injected transport fault. Both windows still fail on any uncaught
        // JS error or rejection, and both must show the interruption UI.
        if(source && engine===webkit && disruption.forcingClose &&
           error.message==='Error sending binary data through RTCDataChannel.') {
          console.log('diagnostic_only WebKit reported a send failure during the forced peer close')
          return
        }
        errors.push('pageerror')
      })
      page.on('dialog',event=>void event.accept())
      await page.route('**/*',route=>{
        const url=new URL(route.request().url())
        if (url.origin!=='https://studio.invalid' || route.request().method()!=='GET') {
          console.error('Unexpected request',route.request().resourceType())
          errors.push('unexpected request')
          return route.abort()
        }
        if (url.pathname==='/') return route.fulfill({body:html,contentType:'text/html',headers})
        const file=files.find(f=>'/'+f.fileName===url.pathname)
        if (!file) return route.abort()
        const contentType=file.type==='chunk' || file.fileName.endsWith('.js')?'text/javascript':
          file.fileName.endsWith('.css')?'text/css':'application/wasm'
        return route.fulfill({body:Buffer.from(file.code??file.source),contentType})
      })
      await page.goto('https://studio.invalid/'+(source?'?source':''))
      return page
    }
    const source=await tab(true), other=await tab(false)
    await click(source,'Invite a collaborator')
    await source.getByLabel('From',{exact:true}).fill('Ada')
    await source.getByLabel('To',{exact:true}).fill('Kit')
    await source.getByRole('checkbox',{name:/Guide/}).check()
    if(patterns) await source.getByRole('checkbox',{name:/Include editable patterns/}).check()
    const code=await value(source,'Exchange code')
    await pair(source,other,true)
    await pair(source,other,false,disruption)
    assert.equal(await other.evaluate(()=>window.installs),0)
    await open(other,'wrong')
    await other.getByText(/43-character/).waitFor()
    await open(other,code)
    await other.getByText('Ada to Kit').waitFor()
    assert.equal(await other.evaluate(()=>window.installs),0)
    await click(other,'Open editable copy')
    await other.waitForFunction(()=>window.installs===1)
    await click(other,'Open an invitation or review takes')
    await other.locator('input[type=file]').evaluate(input=>{
      const data=new DataTransfer()
      data.items.add(new File([window.saved],'private.osjob'))
      input.files=data.files
      input.dispatchEvent(new Event('change',{bubbles:true}))
      window.saved=undefined
    })
    await open(other,code)
    await click(other,'Prepare a reply')
    await other.getByRole('checkbox',{name:/Harmony/}).check()
    if(patterns) await other.getByRole('checkbox',{name:/Include editable patterns/}).check()
    await click(source,'Back')
    await click(source,'Back')
    await pair(other,source)
    await open(source,code)
    await source.getByText(/Base revision matches/).waitFor()
    assert.equal(await source.evaluate(()=>window.installs),0)
    await source.getByRole('checkbox',{name:/Harmony/}).check()
    await click(source,'Add selected takes')
    await source.waitForFunction(()=>window.installs===1)
    assert.deepEqual(await source.evaluate(()=>window.names),['Guide','Harmony'])
    for(const page of [source,other]) {
      const faults=await page.evaluate(()=>window.runtimeFaults)
      if(faults.length) console.error('runtime',faults)
      assert.deepEqual(faults,[])
    }
    assert.deepEqual(errors,[])
    console.log('pass',engine.name(),browser.version(),'to',peer.name(),receiver.version(),
      'two profiles, rejection, interrupted transfer, resumed invitation and reply, explicit review',full?'128 MiB each way':patterns?'editable patterns':'compact')
  } finally {
    try { if (receiver && receiver!==browser) await receiver.close() }
    finally { await browser.close() }
  }
}
const engines=[chromium,firefox,webkit]
const [first,second]=process.argv.slice(2)
const matrix=first==='--matrix'
function selected(name) {
  const browser=engines.find(candidate=>candidate.name()===name)
  if (!browser) throw Error('Choose chromium, firefox or webkit.')
  return browser
}
if ((matrix && second) || process.argv.length>4)
  throw Error('Specify --matrix or a source browser and optional peer.')
const sources=first && !matrix ? [selected(first)] : engines
for(const browser of sources) for(const peer of matrix ? engines : [second ? selected(second) : browser]) {
  try { await test(browser,peer) }
  catch(error) {
    // A browser diagnostic can include form contents. Keep only step names.
    console.error('failed',browser.name(),'to',peer.name(),error.name,error.stack?.split('\n').filter(line=>line.includes('nearby.smoke.mjs:')).join(' '))
    process.exitCode=1
  }
}
