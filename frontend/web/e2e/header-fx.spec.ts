import {expect,test} from '@playwright/test'
import {wav} from '../wav'
import {RATE} from '../session'

test.use({hasTouch:true,viewport:{width:390,height:844}})

test('track FX opens the named channel, preserves selected audio and returns focus',async({page})=>{
  await page.goto('/')
  await page.getByLabel('Import audio file').setInputFiles(['Lead','Guitar'].map(name=>({
    name:name+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(RATE).fill(.04)])),
  })))
  await page.getByRole('button',{name:'Import selected tracks',exact:true}).click()
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const current=page.locator('.audio-clip[data-primary]')
  const selected=await current.getAttribute('aria-label')
  const name=selected!.startsWith('Guitar')?'Lead':'Guitar'
  const fx=button('Track FX for '+name)
  await fx.tap()
  const panel=page.getByRole('complementary',{name:'Mixer and recording',exact:true})
  await expect(panel.locator('summary').filter({hasText:'Channel FX & sends · '+name})).toBeFocused()
  await expect(button('Bypass FX')).toBeVisible()
  await button('Bypass FX').click()
  await expect(button('Bypass FX')).toHaveAttribute('aria-pressed','true')
  await button('Close mixer settings').click()
  await expect(fx).toBeFocused()
  await expect(current).toHaveAttribute('aria-label',selected!)
  await expect(fx).toHaveAttribute('data-state','bypassed')
  await button('Undo').click()
  await expect(fx).toHaveAttribute('data-state','empty')
  await button('Redo').click()
  await expect(fx).toHaveAttribute('data-state','bypassed')
  await page.reload()
  await expect(fx).toHaveAttribute('data-state','bypassed')
})

test('channel shortcuts stay separate from the mix and properties controls at phone and tablet widths',async({page})=>{
  await page.goto('/')
  await page.getByLabel('Import audio file').setInputFiles({name:'Bass.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(RATE)]))})
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const fx=button('Track FX for Bass')
  for(const [w,h] of [[320,568],[390,844],[667,375],[768,1024],[893,379],[1024,768],[1366,900]]){
    await page.setViewportSize({width:w,height:h})
    for(const mixer of (w<768?[false,true]:[false])){
      if(mixer)await button('Track mixer').click()
      const failures=await fx.evaluate(button=>{
        const head=button.closest('.track-head')!
        const parent=head.getBoundingClientRect()
        const boxes=Array.from(head.querySelectorAll('button,input')).map(el=>el.getBoundingClientRect()).filter(r=>r.width)
        return boxes.filter((r,i)=>r.left<parent.left-1||r.right>parent.right+1||r.top<parent.top-1||r.bottom>parent.bottom+1||
          boxes.slice(0,i).some(a=>Math.min(a.right,r.right)-Math.max(a.left,r.left)>1 &&
            Math.min(a.bottom,r.bottom)-Math.max(a.top,r.top)>1))
      })
      expect(failures,'header at '+w+' mixer='+mixer).toEqual([])
      const box=(await fx.boundingBox())!
      expect(Math.min(box.width,box.height)).toBeGreaterThanOrEqual(44)
      if(mixer)await button('Track mixer').click()
    }
  }
})

test('keyboard returns to an off-selection FX opener above the fold after closing the inspector',async({page})=>{
  await page.goto('/')
  const buffer=Buffer.from(wav([new Float32Array(RATE / 4)]))
  await page.getByLabel('Import audio file').setInputFiles(Array.from({length:10},(_,i)=>({
    name:'Part'+i+'.wav',mimeType:'audio/wav',buffer,
  })))
  await page.getByRole('button',{name:'Import selected tracks',exact:true}).click()
  const headers=page.locator('.track-fx')
  await expect(headers).toHaveCount(10)
  const current=page.locator('.audio-clip[data-primary]')
  const selected=await current.getAttribute('aria-label')
  const opener=selected!.includes('Part0')?headers.last():headers.first()
  await opener.evaluate(el=>el.scrollIntoView({block:'center'}))
  await opener.focus()
  await page.keyboard.press('Enter')
  const close=page.getByRole('button',{name:'Close mixer settings',exact:true})
  await close.focus()
  await page.keyboard.press('Enter')
  await expect(opener).toBeFocused()
  await expect(opener).toBeInViewport({ratio:0.95})
  await expect.poll(()=>opener.evaluate(el=>{
    const box=el.getBoundingClientRect()
    return document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)===el
  })).toBe(true)
  await expect(current).toHaveAttribute('aria-label',selected!)
})

test('a new clip selection in a split view supersedes the original FX opener',async({page})=>{
  await page.setViewportSize({width:1100,height:680})
  await page.goto('/')
  const buffer=Buffer.from(wav([new Float32Array(RATE)]))
  await page.getByLabel('Import audio file').setInputFiles(Array.from({length:10},(_,i)=>({
    name:'Channel'+i+'.wav',mimeType:'audio/wav',buffer,
  })))
  await page.getByRole('button',{name:'Import selected tracks',exact:true}).click()
  const clips=page.locator('.audio-clip')
  await expect(clips).toHaveCount(10)
  const nearEnd=await clips.last().getAttribute('data-primary')
  const destination=nearEnd?clips.first():clips.last()
  const opener=nearEnd?page.locator('.track-fx').last():page.locator('.track-fx').first()
  await opener.click()
  const close=page.getByRole('button',{name:'Close mixer settings',exact:true})
  await expect(close).toBeVisible()
  await destination.click()
  await expect(destination).toHaveAttribute('data-primary','true')
  await expect(destination).toBeInViewport({ratio:.8})
  await close.click()
  await expect(destination).toBeInViewport({ratio:.8})
  await expect(page.getByRole('button',{name:'Mixer and recording settings',exact:true})).toBeFocused()
})

test('rotating during tempo review keeps track toggles and FX reachable',async({page})=>{
  await page.goto('/')
  await page.getByLabel('Import audio file').setInputFiles({
    name:'Lead.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(RATE).fill(.04)])),
  })
  const tempo=page.getByRole('region',{name:'Imported tempo'})
  await expect(tempo).toBeVisible()
  await page.setViewportSize({width:815,height:384})
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  // Android can leave a sliver of a button underneath clip actions while
  // a tempo choice is pending. Check the whole face before any automatic scroll.
  const toggles=['Mute Lead','Solo Lead']
  for (const height of [401,400,384,379,375,371,370]) {
    await page.setViewportSize({width:815,height})
    for(const label of ['Track FX for Lead','Arm track Lead',...toggles]){
      await expect(button(label)).toBeInViewport({ratio:.99})
    }
    await expect(tempo).toBeInViewport({ratio:.99})
  }
  for(const label of ['Track FX for Lead','Arm track Lead',...toggles]){
    await expect.poll(()=>button(label).evaluate(el=>{
      const box=el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))
    })).toBe(true)
  }
  for(const label of toggles){
    const control=button(label)
    await expect(control).toBeInViewport({ratio:.99})
    await control.tap()
    await expect(control).toHaveAttribute('aria-pressed','true')
    await button('Undo').tap()
    await expect(control).toHaveAttribute('aria-pressed','false')
    await expect(tempo).toBeInViewport()
  }
  const fx=button('Track FX for Lead')
  await fx.tap()
  await expect(button('Bypass FX')).toBeVisible()
  await button('Close mixer settings').tap()
  await expect(fx).toBeFocused()
  await expect(tempo).toBeInViewport()
})
