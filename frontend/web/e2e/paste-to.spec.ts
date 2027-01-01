import {expect,test,type Page} from '@playwright/test'
import {archive} from '../archive'
import {addTake,blank,RATE,type Media} from '../session'

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
async function edit(page:Page,name:string){
  await button(page,'More edits').click()
  await button(page,name).click()
}

async function start(page:Page) {
  const song=addTake(addTake(blank(),'a','Guitar',0,RATE),'b','Vox',1200,RATE)
  const target='Return'.repeat(15)
  song.tracks.push(...['one','two'].map(id=>({...song.tracks[0],name:target,id,clips:[]})))
  const media:Media=new Map([['a',[new Float32Array(RATE).fill(.2)]],['b',[new Float32Array(RATE).fill(.4)]]])
  await page.goto('/')
  await page.getByLabel('Open project archive').setInputFiles({
    name:'song.zip',mimeType:'application/zip',buffer:Buffer.from(await archive(song,media).arrayBuffer()),
  })
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await page.keyboard.press('Control+Shift+p')
  const search=page.getByLabel('Find a command')
  await search.fill('Select all clips')
  await search.press('Enter')
  await expect(page.locator('.audio-clip[aria-pressed=true]')).toHaveCount(2)
  await edit(page,'Copy clips')
}

for(const [width,height] of [[320,660],[844,390],[1280,800]]) {
  test('choose destination tracks, resolve overlaps, cancel, paste, undo, redo and reload at '+width,async({page})=>{
    await page.setViewportSize({width,height})
    await start(page)
    const panel=page.getByRole('dialog',{name:'Paste to tracks'})
    const clips=page.locator('.audio-clip')
    await edit(page,'Paste to tracks')
    await expect(panel.getByRole('alert')).toContainText('overlaps')
    await expect(button(page,'Paste clips')).toBeDisabled()
    await button(page,'Cancel').click()
    await expect(clips).toHaveCount(2)
    await page.keyboard.press('Control+Shift+p')
    const search=page.getByLabel('Find a command')
    await search.fill('Paste to tracks')
    await search.press('Enter')
    await expect(panel).toBeVisible()
    const first=panel.getByLabel('Destination 1')
    const second=panel.getByLabel('Destination 2')
    await first.selectOption('3')
    await second.selectOption('3')
    await expect(panel.getByRole('alert')).toContainText('different destination')
    await second.selectOption('2')
    await expect(button(page,'Paste clips')).toBeEnabled()
    expect(await panel.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
    await button(page,'Paste clips').click()
    await expect(panel).toHaveCount(0)
    await expect(clips).toHaveCount(4)
    const rows=page.locator('.track-row[data-wave-track]')
    await expect(rows.nth(2).locator('.audio-clip')).toHaveAttribute('aria-label',/^Vox at /)
    await expect(rows.nth(3).locator('.audio-clip')).toHaveAttribute('aria-label',/^Guitar at /)
    await button(page,'Undo').click()
    await expect(clips).toHaveCount(2)
    await button(page,'Redo').click()
    await expect(clips).toHaveCount(4)
    await page.reload()
    await expect(clips).toHaveCount(4)
    await expect(rows.nth(2).locator('.audio-clip')).toHaveAttribute('aria-label',/^Vox at /)
  })
}

test('during an interrupted save the review stays open with its destinations for retry',async({page})=>{
  await page.setViewportSize({width:360,height:670})
  await start(page)
  await edit(page,'Paste to tracks')
  const panel=page.getByRole('dialog',{name:'Paste to tracks'})
  await panel.getByLabel('Destination 1').selectOption('2')
  await panel.getByLabel('Destination 2').selectOption('3')
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,key){
      const request=put.call(this,value,key)
      if(this.name==='info' && key==='head'){
        IDBObjectStore.prototype.put=put
        document.body.dataset.holdPaste='yes'
        const until=performance.now()+7000
        // Hold just the fixture's write transaction until dismissal is tested.
        const hold=()=>{
          if(document.body.dataset.holdPaste==='yes' && performance.now()<until)
            this.getKey('head').onsuccess=hold
          else this.transaction.abort()
        }
        hold()
      }
      return request
    }
  })
  await button(page,'Paste clips').click()
  await expect(page.locator('body')).toHaveAttribute('data-hold-paste','yes')
  await page.keyboard.press('Escape')
  await panel.getByRole('button',{name:'Close'}).click({timeout:2000})
  await expect(panel).toBeVisible()
  await expect(button(page,'Cancel')).toBeDisabled()
  await page.evaluate(()=>{delete document.body.dataset.holdPaste})
  await expect(panel.getByRole('alert')).toContainText(/interrupted|abort/i)
  await expect(panel.getByLabel('Destination 1')).toHaveValue('2')
  await expect(panel.getByLabel('Destination 2')).toHaveValue('3')
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button(page,'Paste clips').click()
  await expect(page.locator('.audio-clip')).toHaveCount(4)
})

test.describe('touch placement',()=>{
  test.use({hasTouch:true})
  for(const [width,height] of [[320,640],[844,390],[1024,768]]){
    test('swap selected rows with no timing change, keep the clipboard and move to an empty track at '+width,async({page})=>{
      await page.setViewportSize({width,height})
      await start(page)
      const panel=page.getByRole('dialog',{name:'Move to tracks'})
      const rows=page.locator('.track-row[data-wave-track]')
      const clip=(row:number)=>rows.nth(row).locator('.audio-clip')
      const move=async()=>{
        await button(page,'More edits').tap()
        await button(page,'Move to tracks').tap()
        await expect(panel).toBeVisible()
      }
      await move()
      const a=await panel.getByLabel('Destination 1').boundingBox()
      const b=await panel.getByLabel('Destination 2').boundingBox()
      if(width>=680){
        expect(a!.y).toBe(b!.y)
        expect(a!.x+a!.width).toBeLessThan(b!.x)
      } else expect(a!.y+a!.height).toBeLessThan(b!.y)
      await expect(button(page,'Move clips')).toBeDisabled()
      await panel.getByLabel('Destination 1').selectOption('1')
      await expect(panel.getByRole('alert')).toContainText(/overlaps|different destination/)
      await panel.getByLabel('Destination 2').selectOption('0')
      expect(await panel.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
      await button(page,'Move clips').tap()
      await expect(clip(0)).toHaveAttribute('data-frame','1200')
      await expect(clip(1)).toHaveAttribute('data-frame','0')
      await button(page,'Undo').tap()
      await expect(clip(1)).toHaveAttribute('data-frame','1200')
      await button(page,'Redo').tap()
      await expect(clip(0)).toHaveAttribute('data-frame','1200')
      await move()
      await panel.getByLabel('Destination 1').selectOption('2')
      await panel.getByLabel('Destination 2').selectOption('new')
      await button(page,'Move clips').tap()
      await expect(rows).toHaveCount(5)
      await expect(clip(0)).toHaveCount(0)
      await expect(clip(1)).toHaveCount(0)
      await expect(clip(2)).toHaveAttribute('data-frame','1200')
      await expect(clip(4)).toHaveAttribute('data-frame','0')
      await button(page,'More edits').tap()
      await button(page,'Paste at playhead').tap()
      await expect(clip(0)).toHaveAttribute('data-frame','0')
      await expect(clip(1)).toHaveAttribute('data-frame','1200')
      await page.reload()
      await expect(page.locator('.audio-clip')).toHaveCount(4)
      await expect(clip(2)).toHaveAttribute('data-frame','1200')
    })
  }
})

test('background context pastes at the raw pointer on the chosen rows without seeking',async({page})=>{
  await page.setViewportSize({width:1100,height:800})
  await start(page)
  const pointer=page.locator('[data-clip-row="2"]')
  const before=await page.locator('.clock').textContent()
  const x=37
  const scale=await page.locator('.audio-clip').first().evaluate(node=>parseFloat((node as HTMLElement).style.getPropertyValue('--size')))
  const at=Math.round(x*RATE/scale)
  await pointer.click({button:'right',position:{x,y:14}})
  const panel=page.getByRole('dialog',{name:'Paste to tracks'})
  await expect(panel).toContainText('Pointer at frame '+at+'.')
  await expect(panel.getByLabel('Destination 1')).toHaveValue('2')
  await expect(panel.getByLabel('Destination 2')).toHaveValue('3')
  await button(page,'Paste clips').click()
  await expect(pointer.locator('.audio-clip')).toHaveAttribute('data-frame',String(at))
  await expect(page.locator('[data-clip-row="3"] .audio-clip')).toHaveAttribute('data-frame',String(at+1200))
  await expect(page.locator('.clock')).toHaveText(before!)
  await button(page,'Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await pointer.click({button:'right',position:{x,y:14}})
  await button(page,'Cancel').click()
  await edit(page,'Paste to tracks')
  await expect(panel).not.toContainText('Pointer at frame')
})

test('320px exact paste frame preserves relative positions and rejects an invalid draft',async({page})=>{
  await page.setViewportSize({width:320,height:690})
  await start(page)
  await edit(page,'Paste to tracks')
  await page.getByLabel('Set exact paste frame').check()
  const at=page.getByLabel('Paste position (frames)')
  await at.fill('1e5')
  await expect(page.getByRole('alert')).toContainText('whole frame')
  await expect(button(page,'Paste clips')).toBeDisabled()
  await at.fill('96001')
  const dialog=page.getByRole('dialog')
  expect(await dialog.evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1)
  await button(page,'Paste clips').press('Enter')
  await expect(page.locator('.audio-clip[data-frame="96001"]')).toHaveCount(1)
  await expect(page.locator('.audio-clip[data-frame="97201"]')).toHaveCount(1)
  await button(page,'Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button(page,'Redo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(4)
  await page.reload()
  await expect(page.locator('.audio-clip[data-frame="97201"]')).toHaveCount(1)
})
