import { expect, test } from '@playwright/test'
import { RATE } from '../session'
import { wav } from '../wav'

test('duck a channel from another track with a single undoable write, no destructive replacement',async({page})=>{
  await page.setViewportSize({width:340,height:740})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const ready=()=>expect(button('Export')).toBeEnabled()
  const source=new Float32Array(RATE*2).fill(.5,4800,19200)
  await page.getByLabel('Import audio file').setInputFiles(['Key','Backing'].map(name=>({
    name:name+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([source]))})))
  await page.getByRole('button',{name:'Import selected tracks',exact:true}).click()
  await ready()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button('Mixer and recording settings').click()
  await page.locator('summary').filter({hasText:'Sidechain ducking'}).click()
  await page.getByLabel('Sidechain key').selectOption({index:1})
  await button('Analyze key track').click()
  await expect(page.getByText('1 phrase · 4 volume points')).toBeVisible()
  await page.getByLabel('Ducking depth').fill('12')
  await expect(button('Write ducking')).toHaveCount(0)
  await button('Analyze key track').click()
  await button('Write ducking').click()
  await ready()
  await expect(page.getByText(/Volume automation already exists/)).toBeVisible()
  await expect(page.getByText('4 / 128 points',{exact:true})).toBeVisible()
  await button('Undo').click()
  await expect(page.getByText('0 / 128 points',{exact:true})).toBeVisible()
  await button('Redo').click()
  await expect(page.getByText('4 / 128 points',{exact:true})).toBeVisible()
  expect(await page.locator('.inspector').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
})

test('320px live key survives reload and can be removed without changing the volume lane',async({page})=>{
  await page.setViewportSize({width:320,height:650})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.getByLabel('Import audio file').setInputFiles(['Key','Backing'].map(name=>({
    name:name+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(RATE).fill(.2)]))})))
  await button('Import selected tracks').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  const inspect=async()=>{
    await page.locator('.audio-clip').last().click()
    if(!await page.locator('.inspector').isVisible())await button('Mixer and recording settings').click()
    const summary=page.locator('summary').filter({hasText:'Sidechain ducking'})
    if(!await button('Remove live ducking').isVisible())await summary.click()
  }
  await inspect()
  await page.getByLabel('Sidechain key').selectOption({index:1})
  await page.getByLabel('Low cut on key').check()
  await page.getByLabel('Key low cut frequency').fill('231')
  await button('Enable live ducking').click()
  await expect(button('Remove live ducking')).toBeEnabled()
  await expect(page.getByText('0 / 128 points',{exact:true})).toBeVisible()
  await page.reload()
  await inspect()
  await expect(page.getByText(/Live key · Key/)).toBeVisible()
  await expect(page.getByLabel('Key low cut frequency')).toHaveValue('231')
  await button('Remove live ducking').click()
  await expect(button('Enable live ducking')).toBeVisible()
  await button('Undo').click()
  await expect(button('Remove live ducking')).toBeVisible()
  expect(await page.locator('.inspector').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
})

test('audition a filtered key with existing automation and retire pending audio behind another panel',async({page})=>{
  await page.setViewportSize({width:320,height:700})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const sample=Float32Array.from({length:4*RATE},(_,i)=>.5*Math.sin(i*Math.PI/10))
  await page.getByLabel('Import audio file').setInputFiles(['Key','Backing'].map(name=>({
    name:name+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([sample]))})))
  await button('Import selected tracks').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button('Keep tempo').click()
  await button('Mixer and recording settings').click()
  const summary=page.locator('summary').filter({hasText:'Sidechain ducking'})
  await summary.click()
  await page.getByLabel('Sidechain key').selectOption({index:1})
  await page.getByLabel('Low cut on key').check()
  await button('Analyze key track').click()
  await button('Write ducking').click()
  await expect(page.getByText(/Volume automation already exists/)).toBeVisible()
  await page.evaluate(()=>{
    // Inspect the PCM without sending test audio to any speaker.
    const disconnect=AudioBufferSourceNode.prototype.disconnect
    const start=AudioBufferSourceNode.prototype.start
    const close=AudioContext.prototype.close
    AudioContext.prototype.close=function(){
      if((window as Window & {keyContext?:BaseAudioContext}).keyContext!==this)return close.call(this)
      document.body.dataset.closing='yes'
      const result=close.call(this)
      result.then(()=>{document.body.dataset.closed=this.state},e=>{document.body.dataset.closed=e.name})
      return result
    }
    AudioBufferSourceNode.prototype.start=function(){
      if(this.buffer?.length!==3*48000||'keyContext' in window)return
      document.body.dataset.preview=String(this.buffer.length)
      Object.assign(window,{keyContext:this.context})
      // Run a real source against the browser clock, connected only through
      // an explicitly silent gain so the WebKit audio thread gets started.
      Reflect.apply(disconnect,this,[])
      const mute=this.context.createGain()
      mute.gain.value=0
      this.connect(mute).connect(this.context.destination)
      start.call(this)
      this.disconnect=()=>{
        document.body.dataset.disconnected='yes'
        Reflect.apply(disconnect,this,[])
      }
    }
  })
  await button('Listen to key').click()
  await expect(page.locator('body')).toHaveAttribute('data-preview',String(3*RATE))
  await summary.click()
  await expect(page.locator('body')).toHaveAttribute('data-disconnected','yes')
  await expect(page.locator('body')).toHaveAttribute('data-closing','yes')
  await expect.poll(()=>page.evaluate(()=>[
    document.body.dataset.closed,(window as Window & {keyContext?:BaseAudioContext}).keyContext?.state
  ])).toEqual(['closed','closed'])
  await summary.click()
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage,stop=Worker.prototype.terminate
    Worker.prototype.postMessage=function(message,transfer?:Transferable[]|StructuredSerializeOptions){
      if(message?.listen){
        document.body.dataset.pending='yes'
        this.terminate=()=>{document.body.dataset.pending='no';stop.call(this)}
        return
      }
      Reflect.apply(send,this,[message,transfer])
    }
  })
  await button('Listen to key').click()
  await expect(page.locator('body')).toHaveAttribute('data-pending','yes')
  await button('Export').click()
  await expect(page.locator('body')).toHaveAttribute('data-pending','no')
})
