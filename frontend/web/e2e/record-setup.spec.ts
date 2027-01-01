import {expect, test} from '@playwright/test'

test('phone record setup remains at the transport through width and height changes', async({page})=>{
  await page.goto('/')
  const action=(name:string)=>page.getByRole('button',{name,exact:true})
  await expect(action('Recording setup')).toBeVisible()
  for(const [width,height] of [[320,568],[340,640],[349,640],[355,640],[360,740],[420,892],[480,320],[568,320],[627,375],[628,375],[639,375],[640,375],[667,375],[746,390],[750,390],[768,1024],[844,390],[1024,768]]){
    await page.setViewportSize({width,height})
    const layout=await page.locator('.transport').evaluate(el=>{
      const buttons=Array.from(el.querySelectorAll('button,input')).map(b=>b.getBoundingClientRect()).filter(b=>b.width)
      return buttons.filter((r,i)=>r.left<0 || r.right>innerWidth+.5 || r.bottom>innerHeight+.5 ||
        buttons.slice(0,i).some(b=>Math.min(b.right,r.right)-Math.max(b.left,r.left)>.5 && Math.min(b.bottom,r.bottom)-Math.max(b.top,r.top)>.5))
        .map(b=>[b.x,b.y,b.width,b.height])
    })
    expect(layout,'transport overlap at '+width).toEqual([])
    await expect(action('Play click only metronome')).toBeInViewport()
    await expect(action('Toggle metronome')).toBeInViewport()
    await expect(action('Recording setup')).toBeInViewport()
    for(const name of ['Time signature','Tap tempo','Metronome settings']){
      await expect(action(name)).toBeInViewport({ratio:.99})
    }
    await expect(page.getByLabel('Tempo in beats per minute',{exact:true})).toBeInViewport({ratio:.99})
  }
})

test('clock, BPM and play buttons stay aligned after rotation, zoom and display insets',async({page})=>{
  await page.goto('/')
  const footer=page.locator('.transport')
  const bpm=footer.getByLabel('Tempo in beats per minute')
  await bpm.fill('131.5')
  await bpm.press('Enter')
  await expect(bpm).toHaveValue('131.5')
  for(const [width,height,inset,scale] of [[320,568,8,115],[480,320,0,100],[568,320,0,100],
    [640,360,24,100],[667,375,0,100],[768,390,44,100],[852,393,59,115],[768,1024,10,125],
    [844,390,0,100],[1024,768,0,100],[1440,900,0,100]]){
    await page.setViewportSize({width,height})
    const style=await page.addStyleTag({content:'html{font-size:'+scale+'%}.studio{padding-inline:'+inset+'px}'})
    const defects=await footer.evaluate((el,inset)=>{
      const rect=(selector:string)=>el.querySelector(selector)!.getBoundingClientRect()
      const clock=rect('.position')
      const controls=Array.from(el.querySelectorAll('button,input'))
      const boxes=controls.map(b=>b.getBoundingClientRect())
      const failures:string[]=[]
      const center=(r:DOMRect)=>r.y+r.height/2
      for(const [i,b] of controls.entries()){
        const r=boxes[i]
        const anchor=b.closest('.transport-buttons')?rect('[aria-label="Record take"]'):clock
        const id=b.getAttribute('aria-label')
        if(!r.width)continue // Optional desktop status control.
        if(Math.abs(center(r)-center(anchor))>1)failures.push(id+' off center')
        if(r.left<inset-.5||r.right>innerWidth-inset+.5)failures.push(id+' outside safe area')
        if(boxes.slice(0,i).some(a=>Math.min(a.right,r.right)-Math.max(a.left,r.left)>.5 &&
          Math.min(a.bottom,r.bottom)-Math.max(a.top,r.top)>.5))failures.push(id+' overlaps another control')
      }
      const units=Array.from(el.querySelectorAll('.transport-unit'),u=>u.getBoundingClientRect())
      if(units.length!==2||Math.abs(units[0].bottom-units[1].bottom)>1)failures.push('unit captions misaligned')
      if(el.scrollWidth>el.clientWidth+1)failures.push('horizontal overflow')
      return failures
    },inset)
    expect(defects,'transport at '+width+'×'+height).toEqual([])
    await style.evaluate(node=>node.parentNode?.removeChild(node))
  }
})

test('one tap opens input, monitoring and delay settings with a storage budget and no microphone access',async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(Object.getPrototypeOf(navigator.storage),'estimate',{value:async()=>({usage:0,quota:5*1024*1024})})
    navigator.mediaDevices.getUserMedia=async()=>{document.body.dataset.mic='yes';throw Error('Unexpected mic access')}
  })
  await page.setViewportSize({width:320,height:568})
  await page.goto('/')
  const action=(name:string)=>page.getByRole('button',{name,exact:true})
  await action('Recording setup').click()
  const plan=page.getByRole('group',{name:'Next recording'})
  await expect(plan).toContainText('Estimated maximum · 00:02')
  await expect(plan).toContainText('Switching apps stops recording')
  await action('Inputs').click()
  await expect(page.getByLabel('Recording input',{exact:true})).toBeFocused()
  await page.getByLabel('Record channels').selectOption('stereo')
  await expect(plan).toContainText('00:01')
  await page.getByText(/^Interface inputs/).click()
  await page.getByLabel('Interface channel count').selectOption('4')
  await page.getByLabel(/to separate mono tracks/).check()
  await page.getByLabel('Input 3',{exact:true}).check()
  await expect(plan).toContainText('Insufficient device storage')
  await action('Monitor').click()
  await expect(page.getByLabel(/wearing wired headphones/)).toBeFocused()
  await expect(action('Monitor next take')).toBeDisabled()
  await action('Delay').click()
  await expect(page.getByText('Measure recording delay',{exact:true})).toBeFocused()
  await expect(action('Measure delay')).toBeDisabled()
  await expect(page.getByRole('dialog').evaluate(d=>d.scrollWidth-d.clientWidth)).resolves.toBeLessThanOrEqual(1)
  await action('Close').click()
  expect(await page.locator('body').getAttribute('data-mic')).toBeNull()
})

test('click pair and input shortcut stay reachable around a phone display inset',async({page})=>{
  await page.setViewportSize({width:320,height:600})
  await page.goto('/')
  await page.addStyleTag({content:'html{font-size:115%} .studio{padding-inline:8px}'})
  const footer=page.locator('.transport')
  await expect(footer).toBeVisible()
  const layout=await footer.evaluate(el=>Array.from(el.querySelectorAll('button,input'))
    .map(b=>({label:b.getAttribute('aria-label'),box:b.getBoundingClientRect()}))
    .filter(({box})=>box.width && (box.left<8 || box.right>innerWidth-7 || box.width<38))
    .map(({label,box})=>[label,box.left,box.right,box.width]))
  expect(layout).toEqual([])
})

test('compact transport keeps the entire hit target while held',async({page})=>{
  await page.goto('/')
  const footer=page.locator('.transport')
  for(const [width,height] of [[320,568],[420,892],[667,375]]){
    await page.setViewportSize({width,height})
    for(const name of ['Toggle metronome','Play click only metronome','Recording setup']){
      const control=footer.getByRole('button',{name,exact:true})
      await expect(control).toBeEnabled()
      const box=(await control.boundingBox())!
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
      await page.mouse.down()
      try{
        await control.evaluate(async el=>{
          // Allow a pressed transition to settle before measuring the hit box.
          el.getBoundingClientRect()
          await Promise.all(el.getAnimations().map(animation=>animation.finished.catch(()=>{})))
        })
        const held=(await control.boundingBox())!
        expect(held.width,name+' at '+width).toBeGreaterThanOrEqual(44)
        expect(held.height,name+' at '+width).toBeGreaterThanOrEqual(44)
      }finally{
        await page.mouse.move(0,0)
        await page.mouse.up()
      }
    }
  }
})
