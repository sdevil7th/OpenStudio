import {expect,test,type Page} from '@playwright/test'
import {RATE} from '../session'
import {wav} from '../wav'

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
const lane=(page:Page,index:number)=>page.locator('[data-clip-row="'+index+'"]')
const clip=(page:Page,index:number)=>lane(page,index).locator('.audio-clip')
const preview=(page:Page,index:number)=>lane(page,index).locator('[data-clip-preview]')

async function setup(page:Page,inputs=1,empty=1) {
  await page.setViewportSize({width:1180,height:980})
  await page.goto('/')
  for(let i=0;i<inputs;i++){
    await page.getByLabel('Import audio file').setInputFiles({
      name:'Dry'+i+'.wav',mimeType:'audio/wav',
      buffer:Buffer.from(wav([new Float32Array(2*RATE).fill((i+1)/16)])),
    })
    await expect(clip(page,i)).toHaveCount(1)
  }
  if(!empty) return
  await button(page,'Add track').click()
  await button(page,'Manage tracks').click()
  const panel=page.getByRole('dialog',{name:'Manage tracks'})
  if(!await panel.getByLabel('Base name').isVisible()) await panel.getByText('Add empty audio tracks').click()
  await panel.getByLabel('Base name').fill('Target')
  await panel.getByLabel(/Track count/).fill(String(empty))
  await button(page,'Create tracks').click()
  await expect(panel).toHaveCount(0)
  await expect(page.locator('[data-clip-row]')).toHaveCount(inputs+empty)
}

async function point(page:Page,source:number,destination:number) {
  const start=(await clip(page,source).boundingBox())!
  const end=(await lane(page,destination).boundingBox())!
  return {x:start.x+start.width/2,y:start.y+start.height/2,target:end.y+end.height/2}
}

async function drag(page:Page,source:number,destination:number,dx=0) {
  const {x,y,target}=await point(page,source,destination)
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+dx,target,{steps:5})
}

test('a vertical pen or mouse drop keeps the exact off-grid start, then survives Undo, Redo and reload',async({page,browserName})=>{
  await setup(page)
  await drag(page,0,0,50)
  await page.mouse.up()
  await expect(clip(page,0)).toHaveAttribute('data-frame','30000')
  await button(page,'Snap to grid').click()
  const {x,y,target}=await point(page,0,1)
  const pen=browserName==='chromium'?await page.context().newCDPSession(page):undefined
  if(pen) {
    await pen.send('Input.dispatchMouseEvent',{type:'mousePressed',pointerType:'pen',x,y,buttons:1,button:'left'})
    await pen.send('Input.dispatchMouseEvent',{type:'mouseMoved',pointerType:'pen',x:x+2,y:target,buttons:1,button:'left'})
  } else await drag(page,0,1,2)
  await expect(preview(page,0)).toHaveCount(0)
  await expect(preview(page,1)).toHaveAttribute('data-clip-preview','move')
  await expect(preview(page,1)).toContainText('00:00.625')
  await expect(clip(page,0)).toHaveCount(1)
  if(pen) {
    await pen.send('Input.dispatchMouseEvent',{type:'mouseReleased',pointerType:'pen',x:x+2,y:target,buttons:0,button:'left'})
    await pen.detach()
  } else await page.mouse.up()
  await expect(clip(page,0)).toHaveCount(0)
  await expect(clip(page,1)).toHaveAttribute('data-frame','30000')
  await button(page,'Undo').click()
  await expect(clip(page,0)).toHaveAttribute('data-frame','30000')
  await expect(clip(page,1)).toHaveCount(0)
  await button(page,'Redo').click()
  await expect(clip(page,1)).toHaveAttribute('data-frame','30000')
  await page.reload()
  await expect(clip(page,1)).toHaveAttribute('data-frame','30000')
})

test('profile copy to a different row, outside cancellation and Escape do not move the original',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('openstudio.portable.mouse.v1','pro_tools'))
  await setup(page)
  await page.keyboard.down('Alt')
  await drag(page,0,1,80)
  await expect(preview(page,1)).toHaveAttribute('data-clip-preview','copy')
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await expect(clip(page,1)).toHaveAttribute('data-frame',String(RATE))
  await drag(page,1,0,180)
  await expect(preview(page,0)).toHaveAttribute('data-clip-preview','move')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator('[data-clip-preview]')).toHaveCount(0)
  await drag(page,1,0,180)
  const ruler=(await page.locator('.ruler').boundingBox())!
  await page.mouse.move(ruler.x+300,ruler.y+12)
  await expect(preview(page,1)).toHaveAttribute('data-clip-preview','cancel')
  await page.mouse.up()
  await expect(clip(page,1)).toHaveAttribute('data-frame',String(RATE))
  await expect(clip(page,0)).toHaveAttribute('data-frame','0')
  await button(page,'Undo').click()
  await expect(clip(page,1)).toHaveCount(0)
  await expect(clip(page,0)).toHaveAttribute('data-frame','0')
})

test('multirow previews preserve row spacing and reject any missing destination as a unit',async({page})=>{
  await setup(page,2,2)
  await page.keyboard.press('Control+Shift+p')
  const search=page.getByLabel('Find a command')
  await search.fill('Select all clips')
  await search.press('Enter')
  await expect(page.locator('.audio-clip[aria-pressed=true]')).toHaveCount(2)
  await drag(page,0,3)
  await page.mouse.up()
  await expect(page.getByRole('alert')).toContainText('Keep every selected clip on a destination track')
  await expect(clip(page,0)).toHaveCount(1)
  await expect(clip(page,1)).toHaveCount(1)
  await drag(page,0,2)
  for(const i of [2,3]) await expect(preview(page,i)).toHaveAttribute('data-clip-preview','move')
  await page.mouse.up()
  for(const i of [0,1]) {
    await expect(clip(page,i)).toHaveCount(0)
    await expect(clip(page,i+2)).toHaveAttribute('data-frame','0')
  }
  await button(page,'Undo').click()
  for(const i of [0,1]) {
    await expect(clip(page,i)).toHaveCount(1)
    await expect(clip(page,i+2)).toHaveCount(0)
  }
})

test('staged razor edits prevent whole-clip dragging and trimming until cleared',async({page})=>{
  await setup(page)
  await clip(page,0).click()
  const range='Range, loop and punch'
  await button(page,range).click()
  const panel=page.getByRole('dialog',{name:range})
  await panel.getByText('Edit time selection',{exact:true}).click()
  await panel.getByLabel('In seconds').fill('0.25')
  await panel.getByLabel('Out seconds').fill('0.75')
  await button(page,'Add razor area').click()
  await button(page,'Close').click()
  await expect(clip(page,0).locator('.razor-preview')).toBeVisible()
  await expect(page.locator('.trim-grip')).toHaveCount(0)
  await drag(page,0,1,40)
  await expect(page.locator('[data-clip-preview]')).toHaveCount(0)
  await page.mouse.up()
  await expect(clip(page,1)).toHaveCount(0)
  await expect(clip(page,0)).toHaveAttribute('data-frame','0')
  await expect(clip(page,0).locator('.razor-preview')).toBeVisible()
  await button(page,'Clear areas').click()
  await drag(page,0,1)
  await page.mouse.up()
  await expect(clip(page,1)).toHaveAttribute('data-frame','0')
})

test('a new-track drag warns if an earlier selected clip would start before the timeline',async({page})=>{
  await setup(page,2,0)
  await drag(page,1,1,50)
  await page.mouse.up()
  await expect(clip(page,1)).toHaveAttribute('data-frame','30000')
  await page.keyboard.press('Control+Shift+p')
  const search=page.getByLabel('Find a command')
  await search.fill('Select all clips')
  await search.press('Enter')
  await expect(page.locator('.audio-clip[aria-pressed=true]')).toHaveCount(2)
  const drop=page.locator('[data-new-clip-row]')
  const preview=drop.locator('[data-new-clip-preview]')
  const {x,y}=await point(page,1,1)
  const target=(await drop.boundingBox())!
  await page.mouse.move(x,y)
  await page.mouse.down()
  // The dragged clip stays after zero. The row above would cross it.
  await page.mouse.move(x-24,target.y+24,{steps:5})
  await expect(preview).toContainText('Before timeline')
  await expect(preview).not.toContainText('00:00.000')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(preview).toHaveCount(0)
  await expect(clip(page,1)).toHaveAttribute('data-frame','30000')
})

test('drop below the last track creates new channels for move or copy, with one Undo and explicit cancellation',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('openstudio.portable.mouse.v1','pro_tools'))
  await setup(page,2,0)
  await page.keyboard.press('Control+Shift+p')
  const search=page.getByLabel('Find a command')
  await search.fill('Select all clips')
  await search.press('Enter')
  await expect(page.locator('.audio-clip[aria-pressed=true]')).toHaveCount(2)
  const drop=page.locator('[data-new-clip-row]')
  const preview=drop.locator('[data-new-clip-preview]')
  const rows=page.locator('[data-clip-row]')
  async function begin(offset:number){
    const start=(await clip(page,1).boundingBox())!
    const lane=(await drop.boundingBox())!
    const x=start.x+start.width/2
    await page.mouse.move(x,start.y+start.height/2)
    await page.mouse.down()
    await page.mouse.move(x+offset,lane.y+24,{steps:5})
  }
  await begin(0)
  await expect(preview).toContainText('Move to 2 new tracks')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(preview).toHaveCount(0)
  await expect(rows).toHaveCount(2)
  await page.keyboard.down('Alt')
  await begin(80)
  await expect(preview).toHaveAttribute('data-new-clip-preview','copy')
  await expect(preview).toContainText('00:01.000')
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await expect(rows).toHaveCount(4)
  for(const i of [0,1]){
    await expect(clip(page,i)).toHaveAttribute('data-frame','0')
    await expect(clip(page,i+2)).toHaveAttribute('data-frame',String(RATE))
  }
  await button(page,'Undo').click()
  await expect(rows).toHaveCount(2)
  await begin(0)
  await expect(preview).toHaveAttribute('data-new-clip-preview','move')
  await page.mouse.up()
  await expect(rows).toHaveCount(4)
  for(const i of [0,1]){
    await expect(clip(page,i)).toHaveCount(0)
    await expect(clip(page,i+2)).toHaveAttribute('data-frame','0')
  }
  await button(page,'Undo').click()
  await expect(rows).toHaveCount(2)
  await button(page,'Redo').click()
  await expect(rows).toHaveCount(4)
  await page.reload()
  await expect(rows).toHaveCount(4)
  for(const i of [0,1]) await expect(clip(page,i+2)).toHaveAttribute('data-frame','0')
})

test.describe('touch handle',()=>{
  test.use({hasTouch:true})
  test('a 144 px clip keeps separate touch and trim handles with large text',async({page})=>{
    await page.setViewportSize({width:390,height:844})
    await page.goto('/')
    await page.evaluate(()=>{document.documentElement.style.fontSize='20px'})
    await page.getByLabel('Import audio file').setInputFiles({
      name:'Narrow.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(86400).fill(.125)]))
    })
    const item=clip(page,0)
    await item.tap()
    const grip=item.locator('[data-move-grip]')
    await expect(grip).toBeVisible()
    const center=(await grip.boundingBox())!
    const left=(await item.locator('.trim-start').boundingBox())!
    const right=(await item.locator('.trim-end').boundingBox())!
    expect(center.width).toBe(44)
    expect(center.height).toBe(44)
    expect(left.x+left.width).toBeLessThanOrEqual(center.x)
    expect(center.x+center.width).toBeLessThanOrEqual(right.x)
  })

  test('a touch handle moves vertically without retiming while a second finger cancels the move',async({page,browserName})=>{
    test.skip(browserName!=='chromium','Drives touch pointers through Chromium.')
    await setup(page,1,0)
    await page.setViewportSize({width:390,height:844})
    await clip(page,0).tap()
    const grip=clip(page,0).locator('[data-move-grip]')
    await expect(grip).toBeVisible()
    const box=(await grip.boundingBox())!
    expect(Math.min(box.width,box.height)).toBeGreaterThanOrEqual(44)
    const start={x:box.x+box.width/2,y:box.y+box.height/2,id:1}
    const target=page.locator('[data-new-clip-row]')
    const end={...start,x:start.x+10,y:(await target.boundingBox())!.y+20}
    const status=target.locator('[data-new-clip-preview]')
    const session=await page.context().newCDPSession(page)
    const send=(type:'touchStart'|'touchMove'|'touchEnd',touchPoints:typeof start[])=>session.send('Input.dispatchTouchEvent',{type,touchPoints})
    try{
      await send('touchStart',[start])
      await send('touchMove',[end])
      await expect(status).toHaveAttribute('data-new-clip-preview','move')
      await send('touchStart',[end,{...end,id:2,x:end.x+60}])
      await expect(status).toHaveCount(0)
      await send('touchEnd',[])
      await expect(clip(page,0)).toHaveAttribute('data-frame','0')
      await send('touchStart',[start])
      await send('touchMove',[end])
      await expect(status).toHaveAttribute('data-new-clip-preview','move')
      await send('touchEnd',[])
      await expect(clip(page,0)).toHaveCount(0)
      await expect(clip(page,1)).toHaveAttribute('data-frame','0')
    } finally {await session.detach()}
  })
})
