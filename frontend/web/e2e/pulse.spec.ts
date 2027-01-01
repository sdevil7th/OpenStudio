import { expect,test } from '@playwright/test'
import { RATE } from '../session'
import { wav } from '../wav'

for(const width of [320,1024]) test('detect, audition and undo local pulse at '+width,async({page:p})=>{
  await p.setViewportSize({width,height:820})
  await p.goto('/')
  const click=(name:string)=>p.getByRole('button',{name,exact:true}).click()
  const pcm=new Float32Array(12*RATE)
  for(let i=0;i<18;i++) for(let j=0;j<900;j++) pcm[i*32000+800+j]=.2*Math.exp(-j/200)
  await p.getByLabel('Import audio file').setInputFiles({name:'Fixture.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([pcm]))})
  await expect(p.getByRole('button',{name:'Export',exact:true})).toBeEnabled()
  await click('More edits')
  await click('Detect tempo')
  await click('Analyze tempo')
  const value=p.getByLabel('Detected tempo in BPM')
  await expect(value).toBeVisible()
  expect(Number(await value.inputValue())).toBeCloseTo(90,0)
  const modal=p.getByRole('dialog',{name:'Detect tempo'})
  expect(await modal.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true)
  const choices=p.getByRole('group',{name:'Tempo candidates'}).getByRole('button')
  expect(await choices.count()).toBeGreaterThanOrEqual(3)
  const primary=Number(await value.inputValue())
  for(const [i,ratio] of [[1,.5],[2,2],[0,1]]) {
    await choices.nth(i).click()
    await expect(choices.nth(i)).toHaveAttribute('aria-pressed','true')
    expect(Math.abs(Number(await value.inputValue())-primary*ratio)).toBeLessThan(.11)
    await click('Preview with click')
    await expect(p.getByRole('button',{name:'Stop preview'})).toBeEnabled()
    // Selecting the next hypothesis must stop the previous click player.
  }
  await value.fill('90.5')
  await expect(p.getByRole('button',{name:'Stop preview'})).toHaveCount(0)
  await click('Preview with click')
  await expect(p.getByRole('button',{name:'Stop preview'})).toBeEnabled()
  await click('Stop preview')
  await click('Set starting tempo')
  const bpm=p.getByLabel('Tempo in beats per minute')
  await expect(bpm).toHaveValue('90.5')
  await click('Undo')
  await expect(bpm).toHaveValue('120')
  await click('Redo')
  await expect(bpm).toHaveValue('90.5')
  await expect(p.getByRole('button',{name:'Export',exact:true})).toBeEnabled()
  await p.reload()
  await expect(bpm).toHaveValue('90.5')
})

test('finishing an import does not move More edits while pressed',async({page:p})=>{
  await p.setViewportSize({width:320,height:820})
  // Cached worker scripts can bypass network interception. Hold only the
  // final response from the real worker, even when the page is offline.
  await p.addInitScript(()=>{
    window.Worker=class extends Worker {
      constructor(url:string|URL,options?:WorkerOptions){
        super(url,options)
        if(!String(url).includes('pulse.worker-')) return
        const hold=(e:MessageEvent)=>{
          if(!e.data?.result) return
          e.stopImmediatePropagation()
          this.removeEventListener('message',hold)
          window.addEventListener('release-pulse',()=>{
            this.dispatchEvent(new MessageEvent('message',{data:e.data}))
          },{once:true})
          document.body.dataset.pulseReady='yes'
        }
        this.addEventListener('message',hold)
      }
    }
  })
  const release=()=>p.evaluate(()=>window.dispatchEvent(new Event('release-pulse')))
  await p.goto('/')
  const pcm=new Float32Array(12*RATE)
  for(let i=0;i<18;i++)for(let j=0;j<900;j++)pcm[i*32000+800+j]=.2*Math.exp(-j/200)
  await p.getByLabel('Import audio file').setInputFiles({name:'Steady.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([pcm]))})
  const more=p.getByRole('button',{name:'More edits',exact:true})
  try{
    await expect(p.locator('body')).toHaveAttribute('data-pulse-ready','yes')
    await expect(p.getByText(/Finding tempo/)).toBeVisible()
    const r=await more.boundingBox()
    if(!r)throw Error('Missing More edits')
    await p.mouse.move(r.x+r.width/2,r.y+r.height/2)
    await p.mouse.down()
    await release()
    await expect(p.getByRole('button',{name:'Review',exact:true})).toBeVisible()
    // The button animates its scale while held. Its center must not move.
    const pressed=await more.boundingBox()
    if(!pressed)throw Error('Lost More edits')
    expect(pressed.y+pressed.height/2).toBeCloseTo(r.y+r.height/2,1)
    expect(pressed.x+pressed.width/2).toBeCloseTo(r.x+r.width/2,1)
    await p.mouse.up()
    await expect(p.getByRole('button',{name:'Detect tempo',exact:true})).toBeVisible()
  }finally{await release()}
})
