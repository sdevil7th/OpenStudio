import {expect,test} from '@playwright/test'

const compact={width:390,height:844}
const wide={width:1180,height:820}

for(const [name,start,end] of [['expand',compact,wide],['collapse',wide,compact]] as const){
  test('returns to Session options after nested input settings and a layout '+name,async({page})=>{
    await page.setViewportSize(start)
    await page.goto('/')
    const session=page.getByRole('button',{name:'Session options',exact:true})
    await session.focus()
    await page.keyboard.press('Enter')
    const entry=page.getByRole('dialog').getByRole('button',{name:'Input monitoring & latency',exact:true})
    await entry.focus()
    await page.keyboard.press('Enter')
    const settings=page.getByRole('dialog',{name:'Input monitoring & latency',exact:true})
    await expect(settings).toBeVisible()
    await page.setViewportSize(end)
    await expect(page.locator('.project-rail')).toHaveCount(end===wide?1:0)
    await page.keyboard.press('Escape')
    await expect(settings).toHaveCount(0)
    await expect(session).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(entry).toBeVisible()
  })
}

for (const viewport of [compact,{width:667,height:375},{width:815,height:384},{width:800,height:1200},{width:1280,height:720}]) {
  test('mixer follows both sheet entries and section jumps at '+viewport.width,async({page,browserName})=>{
    await page.setViewportSize(viewport)
    await page.goto('/')
    const button=(name:string)=>page.getByRole('button',{name,exact:true})
    await button('Instruments & drums').click()
    await button('C4 step 1').click()
    await page.getByRole('dialog').getByRole('button',{name:'Add track',exact:true}).click()
    await expect(page.locator('.audio-clip')).toHaveCount(1)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const inspector=page.getByRole('complementary',{name:'Mixer and recording'})
    for(const [opener,entry,section] of [
      ['Session options','Mixer, metronome & recording','Recording'],
      ['More edits','Mixer & automation','Channel'],
    ]){
      await expect(button(opener)).toBeEnabled()
      await button(opener).focus()
      await expect(button(opener)).toBeFocused()
      await page.keyboard.press('Enter')
      const option=page.getByRole('dialog').getByRole('button',{name:entry,exact:true})
      await expect(option).toBeVisible()
      await option.press('Enter')
      await expect(inspector.getByRole('button',{name:'Mixer',exact:true})).toBeFocused()
      await inspector.getByRole('button',{name:section,exact:true}).press('Enter')
      const target=inspector.getByRole('heading',{name:section,exact:true})
      await expect(target).toBeFocused()
      await expect(target).toBeInViewport({ratio:.99})
      const top=await inspector.locator('.inspector-head').evaluate(el=>el.getBoundingClientRect().bottom)
      expect(await target.evaluate(el=>el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(top-1)
      // On macOS WebKit, Option-Tab includes buttons and selects when
      // the system's full keyboard traversal preference is off.
      await page.keyboard.press(browserName==='webkit' && process.platform==='darwin'?'Alt+Tab':'Tab')
      await expect(section==='Recording'?button('Click off'):inspector.getByLabel('Mixer channel',{exact:true})).toBeFocused()
      await button('Close mixer settings').press('Enter')
      await expect(button('Mixer and recording settings')).toBeFocused()
    }
  })
}

test('closing the mixer restores the focused arrangement toolbar',async({page,browserName})=>{
  await page.setViewportSize(compact)
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Instruments & drums').click()
  await button('C4 step 1').click()
  await page.getByRole('dialog').getByRole('button',{name:'Add track',exact:true}).click()
  const focus=button('Focus arrangement')
  await focus.press('Enter')
  await expect(button('Mixer and recording settings')).toHaveCount(0)
  await button('Session options').press('Enter')
  await button('Mixer, metronome & recording').press('Enter')
  await expect(button('Mixer')).toBeFocused()
  await button('Close mixer settings').press('Enter')
  await expect(focus).toBeFocused()
  await expect(focus).toHaveAttribute('aria-pressed','true')
  await page.keyboard.press(browserName==='webkit' && process.platform==='darwin'?'Alt+Tab':'Tab')
  await expect(button('Undo')).toBeFocused()
})

for (const [width,height] of [[320,568],[568,320],[390,844],[854,384],[800,1180],[1366,768]]) {
  test('Session keyboard traversal stays visible at '+width,async({page,browserName})=>{
    await page.setViewportSize({width,height})
    await page.goto('/')
    const opener=page.getByRole('button',{name:'Session options',exact:true})
    await opener.press('Enter')
    const dialog=page.getByRole('dialog',{name:'Session',exact:true})
    await expect(dialog).toBeVisible()
    const tab=browserName==='webkit'&&process.platform==='darwin'?'Alt+Tab':'Tab'
    await expect(dialog.getByRole('button',{name:'New session',exact:true})).toBeEnabled()
    const count=await dialog.locator('button:enabled,input:enabled').count()
    await expect(dialog.getByRole('button',{name:'Close',exact:true})).toBeFocused()
    const errors:string[]=[]
    let pictureVisits=0
    for(const direction of ['', 'Shift+']){
      for(let step=0;step<count-1;step++){
        await page.keyboard.press(direction+tab)
        const issue=await dialog.evaluate(d=>{
          const item=document.activeElement!
          const r=item.getBoundingClientRect(),bounds=d.getBoundingClientRect()
          const top=d.querySelector('.sheet-title')!.getBoundingClientRect().bottom
          const label=item.getAttribute('aria-label')||item.textContent?.trim()
          if(!d.contains(item))return 'lost focus'
          if(label==='Link video at playhead'){
            const style=getComputedStyle(item.closest('label')!)
            if(style.outlineStyle!=='solid'||parseFloat(style.outlineWidth)<2)return 'invisible picker focus'
          }
          if(r.left<bounds.left-1||r.right>bounds.right+1||r.bottom>bounds.bottom+1||(!item.closest('.sheet-title')&&r.top<top-1))
            return [label,r.left,r.right,r.top,r.bottom,top,bounds.bottom].join(' ')
          if(label==='Link video at playhead')return 'picture'
        })
        if(issue==='picture')pictureVisits++
        else if(issue)errors.push(direction+issue)
      }
      if(!direction)await expect(dialog.getByRole('button',{name:'Restore previous workspace'})).toBeFocused()
    }
    expect(pictureVisits).toBe(2)
    expect(errors).toEqual([])
    await expect(dialog.getByRole('button',{name:'Close',exact:true})).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(opener).toBeFocused()
  })
}
