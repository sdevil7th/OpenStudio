import {expect,test,type Page} from '@playwright/test'
import {RATE} from '../session'
import {wav} from '../wav'

const selected=(page:Page)=>page.locator('.audio-clip[aria-pressed=true]')
const item=(page:Page,i:number)=>page.locator('.audio-clip').nth(i)
async function setup(page:Page){
  await page.setViewportSize({width:1180,height:980})
  await page.goto('/')
  for(let i=0;i<3;i++){
    await page.getByLabel('Import audio file').setInputFiles({
      name:'Try '+i+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(2*RATE).fill(.125)])),
    })
    await expect(page.locator('.audio-clip')).toHaveCount(i+1)
  }
}

async function start(page:Page,from:number,to:number) {
  const a=(await item(page,from).boundingBox())!, b=(await item(page,to).boundingBox())!
  await page.mouse.move(a.x+a.width+120,a.y+12)
  await page.mouse.down()
  await page.mouse.move(b.x+b.width-10,b.y+b.height-15,{steps:5})
  await expect(page.locator('[data-marquee]')).toBeVisible()
}

test('dragging empty lane space selects clips across rows without seeking; Shift extends and Escape preserves',async({page})=>{
  await setup(page)
  const time=page.locator('.position .clock')
  const before=await time.innerText()
  await start(page,1,0)
  await page.mouse.up()
  await expect(selected(page)).toHaveCount(2)
  for(const n of [0,1])await expect(item(page,n)).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('[data-marquee]')).toBeHidden()
  await expect(time).toHaveText(before)
  await start(page,2,2)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(selected(page)).toHaveCount(2)
  await expect(item(page,2)).toHaveAttribute('aria-pressed','false')
  await expect(time).toHaveText(before)
  await page.keyboard.down('Shift')
  await start(page,2,2)
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await expect(selected(page)).toHaveCount(3)
  await expect(time).toHaveText(before)
  // Ordinary blank clicks must keep their existing seek behavior.
  const c=(await item(page,2).boundingBox())!
  await page.mouse.click(c.x+240,c.y+15)
  await expect(time).toHaveText('00:03.000')
})

test('a grouped locked selection expands to linked clips and keeps the edit lock',async({page})=>{
  await setup(page)
  await start(page,0,2)
  await page.mouse.up()
  await expect(selected(page)).toHaveCount(3)
  async function run(command:string){
    await page.keyboard.press('Control+Shift+p')
    const search=page.getByLabel('Find a command')
    await search.fill(command)
    await search.press('Enter')
  }
  await run('Group selected clips')
  await expect(page.locator('.audio-clip[data-grouped]')).toHaveCount(3)
  await run('Lock selected clips')
  await expect(page.locator('.audio-clip[data-locked]')).toHaveCount(3)
  await start(page,1,1)
  await page.mouse.up()
  await expect(selected(page)).toHaveCount(3)
  await expect(page.locator('.audio-clip[data-locked]')).toHaveCount(3)
  await expect(page.locator('.trim-grip')).toHaveCount(0)
  await page.getByRole('button',{name:'Undo',exact:true}).click()
  await expect(page.locator('.audio-clip[data-locked]')).toHaveCount(0)
  await expect(page.locator('.audio-clip[data-grouped]')).toHaveCount(3)
})

test('releasing in the sticky rail excludes clips hidden under it',async({page})=>{
  await setup(page)
  await page.setViewportSize({width:680,height:970})
  const viewport=page.locator('.timeline-scroll')
  const header=page.locator('.track-row .track-head').first()
  const rail=(await header.boundingBox())!
  const c=(await item(page,0).boundingBox())!
  await viewport.evaluate((v,x)=>{v.scrollLeft=x},c.width+Math.floor(rail.width/2))
  const a=(await item(page,0).boundingBox())!
  expect(a.x+a.width).toBeLessThan(rail.x+rail.width)
  await page.mouse.move(rail.x+rail.width+120,a.y+12)
  await page.mouse.down()
  const before=await viewport.evaluate(v=>v.scrollLeft)
  await page.mouse.move(rail.x+3,a.y+a.height-10)
  // Hold behind the rail for several frames. Only the visible edge scrolls.
  await page.evaluate(()=>new Promise<void>(done=>{
    let left=6
    const tick=()=>--left?requestAnimationFrame(tick):done()
    requestAnimationFrame(tick)
  }))
  expect(await viewport.evaluate(v=>v.scrollLeft)).toBe(before)
  await page.mouse.up()
  await expect(selected(page)).toHaveCount(0)
})
