import { expect, test } from '@playwright/test'

test('long WAV survives zoom, a late seek and offline reload without a full-width canvas', async ({ page, browserName }) => {
  test.setTimeout(60000)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await expect(button('Session options')).toBeEnabled()
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    const pcm = new Int16Array(48000)
    for (let i = 0; i < pcm.length; i+=97) pcm[i] = i % 2 ? -1024 : 1024
    const bytes = pcm.byteLength * 130
    const header = new DataView(new ArrayBuffer(44))
    for (const [position,text] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']] as const)
      for (let i = 0; i < text.length; i++) header.setUint8(position+i,text.charCodeAt(i))
    for (const [p,n] of [[4,bytes+36],[16,16],[24,48000],[28,96000],[40,bytes]]) header.setUint32(p,n,true)
    for (const [p,n] of [[20,1],[22,1],[32,2],[34,16]]) header.setUint16(p,n,true)
    const transfer = new DataTransfer()
    transfer.items.add(new File([header.buffer,...Array(130).fill(new Blob([pcm]))], 'Long.wav', {type:'audio/wav'}))
    const field = document.querySelector<HTMLInputElement>('[aria-label="Import audio file"]')!
    field.files = transfer.files
    field.dispatchEvent(new Event('change', { bubbles:true }))
  })
  const clip = page.locator('.audio-clip').first()
  await expect(clip).toBeVisible({timeout:20000})
  await button('Fit song').click()
  const canvas = clip.locator('canvas[data-ready=true]')
  await expect(canvas).toBeVisible({timeout:15000})
  const width = (await clip.boundingBox())!.width
  expect(width).toBeLessThan(390)
  await page.locator('.ruler').click({position: {x: Math.floor(width*.95), y: 12}})
  await expect(page.locator('.clock')).toHaveText(/^02:/)
  await button('Play').click()
  await expect(button('Pause')).toBeVisible()
  await button('Pause').click()
  await expect(button('Fit song')).toBeEnabled()
  if (browserName === 'chromium') await page.context().setOffline(true)
  await page.reload()
  await expect(canvas).toBeVisible()
  expect(await canvas.evaluate((el: HTMLCanvasElement) => el.width)).toBeLessThanOrEqual(4096)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('one-take monitor requires confirmation, allows immediate mute and never re-arms', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'No synthetic microphone in WebKit.')
  await page.setViewportSize({width:390,height:844})
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Session options').click()
  await button('Input monitoring & latency').click()
  await expect(button('Monitor next take')).toBeDisabled()
  await page.getByLabel(/wearing wired headphones/).check()
  await page.getByLabel('Compressor').check()
  await button('Monitor next take').click()
  await button('Record take').click()
  await expect(button('Stop recording')).toBeVisible()
  await button('Mute input').click()
  await expect(button('Mute input')).toHaveCount(0)
  await page.waitForTimeout(350)
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await page.reload()
  await expect(button('Record take')).toBeEnabled()
  await expect(button('Mute input')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('loop wraps in playback and a compensated punch preserves the source and exact interval through undo', async ({page,browserName}) => {
  const button = (name:string) => page.getByRole('button',{name,exact:true})
  await page.goto('/')
  await expect(button('Session options')).toBeEnabled()
  const { wav } = await import('../wav')
  const buffer = Buffer.from(wav([new Float32Array(96000).fill(.01)]))
  await page.getByLabel('Import audio file').setInputFiles({name:'Bed.wav',mimeType:'audio/wav',buffer})
  await button('Range, loop and punch').click()
  await page.getByLabel('In seconds').fill('0.251')
  await page.getByLabel('Out seconds').fill('0.644')
  await button('Loop playback').click()
  await button('Play').click()
  await expect(button('Pause')).toBeVisible()
  await page.waitForTimeout(1200)
  await expect(button('Pause')).toBeVisible()
  const pos = Number((await page.locator('.clock').textContent())?.split(':')[1])
  expect(pos).toBeGreaterThanOrEqual(.251)
  expect(pos).toBeLessThanOrEqual(.644)
  await button('Stop').click()
  await button('Range, loop and punch').click()
  if (browserName === 'webkit') {
    await button('Clear range').click()
    return
  }
  await button('Punch next take').click()
  await button('Session options').click()
  await button('Mixer, metronome & recording').click()
  await page.getByLabel('Recording compensation').fill('27')
  await page.getByLabel('Recording compensation').blur()
  await button('Close mixer settings').click()
  await button('Record take').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  const saved = await page.evaluate(async () => {
    const request = <T,>(r: IDBRequest<T>) => new Promise<T>((resolve,reject) => {
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const db = await request(indexedDB.open('openstudio-workspace'))
    const { doc } = await request(db.transaction('info').objectStore('info').get('head'))
    db.close()
    return doc.tracks[1].clips[0]
  })
  expect(saved).toMatchObject({ start:12048, offset:0, length:18864 })
  await expect(page.locator('.range-position')).toContainText('Loop · 00:00.251 – 00:00.644')
  await button('Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('copy, transpose and undo a chord from a phone grid in one command', async ({page}) => {
  await page.setViewportSize({width:320,height:700})
  await page.goto('/')
  const button = (name:string) => page.getByRole('button',{name,exact:true})
  await button('Instruments & drums').click()
  await button('C4 step 1').click()
  await button('E4 step 1').click()
  await button('Edit notes').click()
  await button('Step range').click()
  await page.getByLabel('Move by steps').fill('3')
  await page.getByLabel('Transpose by semitones').fill('2')
  await page.getByLabel('Keep originals').check()
  await button('Apply note changes').click()
  await expect(button('D4 step 4')).toHaveAttribute('aria-pressed','true')
  await expect(button('F♯4 step 4')).toHaveAttribute('aria-pressed','true')
  await button('Undo pattern change').click()
  await expect(button('D4 step 4')).toHaveAttribute('aria-pressed','false')
  await expect(button('C4 step 1')).toHaveAttribute('aria-pressed','true')
  await expect(button('E4 step 1')).toHaveAttribute('aria-pressed','true')
})

test('an incomplete take can never replace the last validated project or block its export', async ({page}) => {
  const button = (name:string) => page.getByRole('button',{name,exact:true})
  await page.goto('/')
  const { wav } = await import('../wav')
  const buffer = Buffer.from(wav([new Float32Array(9600).fill(.2)]))
  await page.getByLabel('Import audio file').setInputFiles({name:'Previous.wav',mimeType:'audio/wav',buffer})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve,reject) => {
      const open = indexedDB.open('openstudio-workspace')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    const tx = db.transaction(['info','chunks'],'readwrite')
    tx.objectStore('info').add({name:'Mic',asset:'mic',start:0},'draft')
    tx.objectStore('chunks').add(new Float32Array(4096),1)
    await new Promise<void>((resolve,reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error) })
    db.close()
  })
  for (let i=0;i<2;i++) {
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('Only the earlier project')
    await expect(button('Record take')).toBeDisabled()
    await expect(button('Export')).toBeEnabled()
    await expect(page.locator('.audio-clip')).toHaveCount(1)
  }
  await button('Export').click()
  await expect(button('Mastering')).toBeDisabled()
  await expect(page.getByRole('dialog')).toContainText('Finish recovering your take before mastering.')
  const downloading = page.waitForEvent('download')
  await page.getByRole('button',{name:/Editable project/}).click()
  expect(await (await downloading).failure()).toBeNull()
})

test('Stop cancels a stalled audio startup and the next transport can start', async ({page}) => {
  const button = (name:string) => page.getByRole('button',{name,exact:true})
  await page.goto('/')
  const { wav } = await import('../wav')
  const buffer = Buffer.from(wav([new Float32Array(96000).fill(.2)]))
  await page.getByLabel('Import audio file').setInputFiles({name:'Bed.wav',mimeType:'audio/wav',buffer})
  await page.evaluate(() => {
    const owner = Object.getPrototypeOf(new OfflineAudioContext(1,1,48000).audioWorklet)
    const method = owner.addModule
    owner.addModule = () => {
      owner.addModule = method
      document.body.dataset.stalled = 'yes'
      return new Promise(() => {})
    }
  })
  await button('Play').click()
  await expect(page.locator('body')).toHaveAttribute('data-stalled','yes')
  await button('Stop').click()
  await expect(button('Play')).toBeEnabled()
  await button('Play').click()
  await expect(button('Pause')).toBeVisible()
  await button('Stop').click()
  await expect(button('Play')).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('Stop during mixer download retires the request and another Play loads a clean module',async({page})=>{
  await page.addInitScript(()=>{
    const request=window.fetch
    window.fetch=async function(input,init){
      if(String(input).includes('.wasm') && !document.body.dataset.mixerLoad){
        document.body.dataset.mixerLoad='waiting'
        return new Promise<Response>((_,reject)=>{
          init?.signal?.addEventListener('abort',()=>{
            document.body.dataset.mixerLoad='aborted'
            reject(init.signal?.reason)
          },{once:true})
        })
      }
      return request.call(window,input,init)
    }
  })
  await page.goto('/')
  const {wav}=await import('../wav')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await expect(button('Session options')).toBeEnabled()
  await page.getByLabel('Import audio file').setInputFiles({name:'Silence.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(144000)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Play').click()
  await expect(page.locator('body')).toHaveAttribute('data-mixer-load','waiting')
  await button('Stop').click()
  await expect(page.locator('body')).toHaveAttribute('data-mixer-load','aborted')
  await button('Play').click()
  await expect(button('Pause')).toBeVisible()
  await button('Stop').click()
  await expect(button('Play')).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
})
