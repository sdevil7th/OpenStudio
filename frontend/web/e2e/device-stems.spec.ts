import { expect, test } from '@playwright/test'

test('private checkpoints require approval, file validation and worker GPU support',async({page})=>{
  await page.setViewportSize({width:360,height:740})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Instruments & drums').click()
  await button('C4 step 1').click()
  await page.getByRole('dialog').getByRole('button',{name:'Add track',exact:true}).click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('More edits').click()
  await button('Audio to notes & stems').click()
  await page.getByText('AI stems on this device',{exact:true}).click()
  await page.getByText('Keep outputs · 6 of 6').click()
  await button('Vocals only').click()
  await expect(page.getByLabel('Keep vocals')).toBeDisabled()
  await page.getByLabel('Keep drums').check()
  await expect(page.getByText('Keep outputs · 2 of 6')).toBeVisible()
  await expect(page.getByLabel('Keep vocals')).toBeEnabled()
  const pick=page.getByLabel('Local separation checkpoint')
  const model=page.getByRole('combobox',{name:'Separation model'})
  await page.getByRole('checkbox',{name:/I have permission/}).check()
  await pick.setInputFiles({name:'BS-Roformer-SW.ckpt',mimeType:'application/octet-stream',buffer:Buffer.alloc(16)})
  await expect(page.getByText(/File size differs/)).toBeVisible()
  await expect(page.getByRole('checkbox',{name:/I have permission/})).not.toBeChecked()
  await expect(button('Separate with BS-RoFormer SW')).toBeDisabled()
  await button('Forget file').click()
  await expect(pick).toHaveValue('')
  // Give the real worker an invalid first page without loading a checkpoint.
  await pick.evaluate(el=>{
    const fixture=new File([new Uint8Array(4194304)],'probe.ckpt')
    Object.defineProperty(fixture,'size',{value:699412152})
    Object.defineProperty(el,'files',{value:[fixture],configurable:true})
    el.dispatchEvent(new Event('change',{bubbles:true}))
    Reflect.deleteProperty(el,'files')
  })
  await expect(button('Check model file only')).toBeDisabled()
  await page.getByRole('checkbox',{name:/I have permission/}).check()
  await button('Check model file only').click()
  await expect(page.getByText(/Checkpoint verification failed/)).toBeVisible()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Forget file').click()
  // Model an Android WebView where navigator.gpu exists but requestAdapter fails.
  await page.evaluate(()=>{
    const Native=window.Worker
    window.Worker=class extends Native {
      postMessage(data:unknown) {
        if(data!=='probe') throw Error('Expected an empty GPU probe')
        this.dispatchEvent(new MessageEvent('message',{data:{supported:false}}))
      }
    }
  })
  await model.selectOption('deformer-s')
  await expect(page.getByText(/Hardware WebGPU is unavailable/)).toBeVisible()
  await expect(pick).toBeDisabled()
  await button('Check again').click()
  await expect(pick).toBeDisabled()
  await page.getByRole('combobox',{name:'Local output'}).selectOption('12')
  await expect(page.getByText('Keep outputs · 12 of 12')).toBeVisible()
  await page.getByLabel('Keep acoustic guitar').uncheck()
  await expect(page.getByText('Keep outputs · 11 of 12')).toBeVisible()
  await page.getByRole('checkbox',{name:/I will use Meta/}).check()
  await model.selectOption('deformer-m')
  await expect(page.getByRole('checkbox',{name:/I will use Meta/})).not.toBeChecked()
  await expect(page.getByRole('combobox',{name:'Local output'})).toHaveValue('6')
  await expect(button('Separate with DeFormer M')).toBeDisabled()
  await model.selectOption('bs-roformer-sw')
  await expect(pick).toBeEnabled()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
})

test('local windows resume only when source, layout and file still match',async({page})=>{
  await page.setViewportSize({width:360,height:740})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const {wav}=await import('../wav')
  await page.getByLabel('Import audio file').setInputFiles({name:'Source.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(300000).fill(.1)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('More edits').click()
  await button('Audio to notes & stems').click()
  await page.getByText('AI stems on this device',{exact:true}).click()
  await page.evaluate(()=>{
    const Native=window.Worker
    // Only the inference boundary is simulated. UI, backpressure, cancellation,
    // resume matching, insertion and Undo are the shipped application code.
    window.Worker=class extends Native {
      resumed=false
      postMessage(data:unknown) {
        const emit=(value:unknown)=>this.dispatchEvent(new MessageEvent('message',{data:value}))
        if(data==='accepted'){
          if(this.resumed) emit({done:true})
          else emit({stage:'Waiting at accepted window',value:.3})
          return
        }
        const job=data as {model?:string;resume?:{start:number};frames?:number}
        if(job.model!=='bs-roformer-sw') {super.postMessage(data);return}
        const step=81920
        this.resumed=!!job.resume
        const parts=(n:number)=>Array.from({length:6},(_,i)=>[new Float32Array(n).fill((i+1)/8),new Float32Array(n)])
        const start=job.resume?.start??0
        const remaining=job.frames!-start
        if((window as Window & {holdWindow?:boolean}).holdWindow){
          emit({stage:'Rendering controlled block',value:.2})
          window.addEventListener('finish-test-window',()=>emit({start,parts:parts(step),tail:parts(step)}),{once:true})
        }
        else if(remaining<=step*2)emit({start,parts:parts(remaining)})
        else emit({start,parts:parts(step),tail:parts(step)})
      }
    }
  })
  await page.getByLabel('Local separation checkpoint').evaluate(node=>{
    const fake=new File(['fixture'],'unit-test-only.ckpt')
    Object.defineProperty(fake,'size',{value:699412152})
    Object.defineProperty(node,'files',{value:[fake]})
    node.dispatchEvent(new Event('change',{bubbles:true}))
  })
  await expect(button('Run first window')).toBeDisabled()
  await page.getByRole('checkbox',{name:/I have permission/}).check()
  await page.evaluate(()=>{Object.assign(window,{holdWindow:true})})
  await button('Separate with BS-RoFormer SW').click()
  await expect(page.getByRole('status').filter({hasText:/Rendering controlled block/})).toBeVisible()
  await button('Pause after window').click()
  await expect(page.getByText(/Pausing after this window/)).toBeVisible()
  await expect(button('Cancel job')).toBeEnabled()
  await expect(button('Resume with BS-RoFormer SW')).toBeHidden()
  await button('Cancel job').click()
  await expect(page.getByText('Cancelled. No tracks changed.')).toBeVisible()
  await expect(button('Resume with BS-RoFormer SW')).toHaveCount(0)
  await button('Separate with BS-RoFormer SW').click()
  await expect(page.getByRole('status').filter({hasText:/Rendering controlled block/})).toBeVisible()
  await button('Pause after window').click()
  await page.evaluate(()=>{
    Reflect.deleteProperty(window,'holdWindow')
    window.dispatchEvent(new Event('finish-test-window'))
  })
  await expect(page.getByRole('status').filter({hasText:/Window 1 of 3 · About/})).toBeFocused()
  await expect(button('Resume with BS-RoFormer SW')).toBeEnabled()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Discard local progress').click()
  await button('Run first window').click()
  await expect(page.getByRole('status').filter({hasText:/Window 1 of 3 · About/})).toBeFocused()
  await expect(page.getByText(/bytes of audio held here, including overlap/)).toBeVisible()
  await expect(button('Resume with BS-RoFormer SW')).toBeEnabled()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
  await button('Discard local progress').click()
  await button('Separate with BS-RoFormer SW').click()
  await expect(page.getByRole('status').filter({hasText:/Waiting at accepted window/})).toBeVisible()
  await button('Cancel job').click()
  await expect(button('Resume with BS-RoFormer SW')).toBeEnabled()
  await expect(page.getByLabel('Stem start (s)')).toBeDisabled()
  await expect(page.getByRole('combobox',{name:'Separation model'})).toBeDisabled()
  await expect(page.getByLabel('Local separation checkpoint')).toBeDisabled()
  await expect(button('Forget file')).toBeDisabled()
  await page.getByText('AI stems on this device',{exact:true}).click()
  await page.keyboard.press('Escape')
  const decision=page.getByText(/Resume or discard local progress before closing/)
  await expect(decision).toBeFocused()
  await button('Close').click()
  await expect(decision).toBeFocused()
  await expect(button('Resume with BS-RoFormer SW')).toBeEnabled()
  await button('Discard local progress').click()
  await page.getByLabel('Stem start (s)').fill('1')
  await expect(button('Resume with BS-RoFormer SW')).toHaveCount(0)
  await button('Whole clip').click()
  await button('Separate with BS-RoFormer SW').click()
  await expect(page.getByRole('status').filter({hasText:/Waiting at accepted window/})).toBeVisible()
  await button('Cancel job').click()
  await button('Run next window').click()
  await expect(page.getByRole('status').filter({hasText:/Window 2 of 3 · About/})).toBeVisible()
  await expect(button('Run next window')).toHaveCount(0)
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Resume with BS-RoFormer SW').click()
  await expect(button('Pause after window')).toHaveCount(0)
  await expect(page.getByRole('group',{name:'Review stems'})).toBeVisible()
  await expect(page.getByText('6 selected',{exact:false})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByText(/Add the selected tracks or discard/)).toBeFocused()
  await button('Add selected tracks').click()
  await expect(page.locator('.audio-clip')).toHaveCount(7)
  await button('Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

for(const tracks of [31,32]) test('local stem capacity is visible before processing with '+tracks+' tracks',async({page})=>{
  await page.setViewportSize({width:320,height:740})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const {wav}=await import('../wav')
  const buffer=Buffer.from(wav([new Float32Array(4800).fill(.1)]))
  await page.getByLabel('Import audio file').setInputFiles(Array.from({length:tracks},(_,i)=>({
    name:'Channel '+i+'.wav',mimeType:'audio/wav',buffer,
  })))
  await button('Import selected tracks').click()
  await button('More edits').click()
  await button('Audio to notes & stems').click()
  await page.getByText('AI stems on this device',{exact:true}).click()
  if(tracks===32){
    await expect(page.getByText(/Local separation unavailable. Free enough tracks/)).toBeVisible()
  }else{
    const alert=page.getByText(/room for all 6 tracks/)
    await expect(alert).toBeVisible()
    await page.getByText('Keep outputs · 6 of 6').click()
    await button('Vocals only').click()
    await expect(alert).toHaveCount(0)
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
})

test('saved pause survives reload, restores the precise input, and retires only its own completed pages',async({page})=>{
  await page.setViewportSize({width:320,height:720})
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const approve=page.getByRole('checkbox',{name:/I have permission/})
  const retain=page.getByRole('checkbox',{name:'Keep completed windows after reload'})
  const choose=()=>page.getByLabel('Local separation checkpoint').evaluate(node=>{
    const fake=new File(['fixture'],'never-persist-this-file.ckpt')
    Object.defineProperty(fake,'size',{value:699412152})
    Object.defineProperty(node,'files',{value:[fake],configurable:true})
    node.dispatchEvent(new Event('change',{bubbles:true}))
  })
  await page.addInitScript(()=>{
    const Native=window.Worker
    window.Worker=class extends Native {
      postMessage(data:unknown){
        const emit=(packet:unknown)=>this.dispatchEvent(new MessageEvent('message',{data:packet}))
        if(data==='accepted'){emit({done:true});return}
        const job=data as {model?:string;outputs?:number[];frames?:number;resume?:{start:number;tail:Float32Array[][]}}
        if(job?.model!=='bs-roformer-sw'){super.postMessage(data);return}
        if(job.frames!==192000||job.outputs?.join()!=='0'){emit({error:'Unexpected range or outputs'});return}
        const step=81920
        const pair=(n:number,value:number)=>[[new Float32Array(n).fill(value),new Float32Array(n).fill(-value)]]
        if(!job.resume)emit({start:0,parts:pair(step,.25),tail:pair(step,.125)})
        else if(job.resume.start!==step||job.resume.tail[0][1][step-1]!==-.125)emit({error:'Wrong resume seam'})
        else emit({start:step,parts:pair(job.frames-step,.5)})
      }
    }
  })
  const open=async()=>{
    await page.locator('.audio-clip').first().click()
    await button('More edits').click()
    await button('Audio to notes & stems').click()
    await page.getByText('AI stems on this device',{exact:true}).click()
  }
  const inspect=(action:'inspect'|'supersede'|'damage')=>page.evaluate(action=>new Promise<{rows:number;active:boolean}>((resolve,reject)=>{
    const request=indexedDB.open('openstudio-stem-pause')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result
      const tx=db.transaction('windows','readwrite')
      const store=tx.objectStore('windows')
      const head=store.get('head')
      const count=store.count()
      head.onsuccess=()=>{
        if(action==='supersede')store.put({...head.result,ticket:crypto.randomUUID()},'head')
        if(action==='damage')store.delete('head')
      }
      tx.oncomplete=()=>{db.close();resolve({rows:count.result,active:!!head.result?.pause})}
      tx.onabort=()=>{db.close();reject(tx.error)}
    }
  }),action)
  await page.goto('/')
  const {wav}=await import('../wav')
  await page.getByLabel('Import audio file').setInputFiles({name:'Original.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(288000).fill(.1)]))})
  await open()
  await page.getByLabel('Stem start (s)').fill('1')
  await page.getByLabel('Stem end (s)').fill('5')
  await page.getByText('Keep outputs · 6 of 6').click()
  await button('Vocals only').click()
  await choose()
  await approve.check()
  await expect(retain).not.toBeChecked()
  await retain.check()
  const before=await inspect('inspect')
  for(const name of ['Run first window','Separate with BS-RoFormer SW']){
    await page.evaluate(()=>{
      Object.defineProperty(navigator.storage,'estimate',{configurable:true,value:()=>{
        Reflect.deleteProperty(navigator.storage,'estimate')
        window.dispatchEvent(new Event('pagehide'))
        return Promise.resolve({usage:0,quota:1e9})
      }})
    })
    await button(name).click()
    await expect(page.getByText(/Studio left the foreground/)).toBeVisible()
    await expect(button(name)).toBeEnabled()
    expect(await inspect('inspect')).toEqual(before)
  }
  await button('Run first window').click()
  await expect(button('Keep saved pause and unlock tools')).toBeVisible()
  expect(await inspect('inspect')).toEqual({rows:3,active:true})
  await page.reload()
  await open()
  await button('Load paused settings').click()
  await expect(page.getByLabel('Stem start (s)')).toHaveValue('1')
  await expect(page.getByLabel('Stem end (s)')).toHaveValue('5')
  await expect(page.getByText('Keep outputs · 1 of 6')).toBeVisible()
  await expect(approve).not.toBeChecked()
  await expect(button('Restore saved pause')).toBeDisabled()
  await choose()
  await expect(button('Restore saved pause')).toBeDisabled()
  await approve.check()
  await page.evaluate(()=>{
    const digest=crypto.subtle.digest.bind(crypto.subtle)
    crypto.subtle.digest=(...args)=>{
      crypto.subtle.digest=digest
      window.dispatchEvent(new Event('pagehide'))
      return new Promise(resolve=>window.addEventListener('late-digest',()=>resolve(digest(...args)),{once:true}))
    }
  })
  await button('Restore saved pause').click()
  await expect(page.getByText(/Studio left the foreground/)).toBeVisible()
  expect(await inspect('inspect')).toEqual({rows:3,active:true})
  await button('Restore saved pause').click()
  await expect(page.getByText(/Window 1 of 2 · About/)).toBeVisible()
  await page.evaluate(()=>window.dispatchEvent(new Event('late-digest')))
  expect(await inspect('inspect')).toEqual({rows:3,active:true})
  await inspect('supersede')
  await button('Resume with BS-RoFormer SW').click()
  await expect(page.getByText(/saved stem pause changed in another window/)).toBeVisible()
  page.once('dialog',dialog=>dialog.accept())
  await button('Keep saved pause and unlock tools').click()
  await expect(button('Restore saved pause')).toBeDisabled()
  expect(await inspect('inspect')).toEqual({rows:3,active:true})
  await choose()
  await approve.check()
  await button('Restore saved pause').click()
  await button('Resume with BS-RoFormer SW').click()
  await expect(page.getByRole('group',{name:'Review stems'})).toBeVisible()
  expect(await inspect('inspect')).toEqual({rows:1,active:false})
  await button('Add selected tracks').click()
  // The default mute splits only the selected middle of the original.
  await expect(page.locator('.audio-clip')).toHaveCount(4)
  await button('Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await open()
  await page.getByLabel('Stem start (s)').fill('1')
  await page.getByLabel('Stem end (s)').fill('5')
  await page.getByText('Keep outputs · 6 of 6').click()
  await button('Vocals only').click()
  await choose()
  await approve.check()
  await retain.check()
  await button('Run first window').click()
  await button('Keep saved pause and unlock tools').click()
  await expect(button('Load paused settings')).toBeVisible()
  await inspect('damage')
  await button('Refresh saved pause').click()
  await expect(page.getByText(/Unreadable or incompatible saved pause/)).toBeVisible()
  page.once('dialog',dialog=>dialog.accept())
  await button('Delete saved pause').click()
  await expect(retain).not.toBeChecked()
  expect(await inspect('inspect')).toEqual({rows:1,active:false})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})
