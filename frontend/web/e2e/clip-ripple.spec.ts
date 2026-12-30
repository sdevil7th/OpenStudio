import {expect,test,type Page} from '@playwright/test'
import {archive} from '../archive'
import {addTake,blank,RATE} from '../session'
import {makeMarker} from '../shell/markers'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const clips=(p:Page)=>p.locator('.audio-clip')
const review=(p:Page)=>p.getByRole('dialog',{name:'Review clip ripple'})
async function check(page:Page,expected:number[]) {
  await expect.poll(()=>clips(page).evaluateAll(rows=>rows.map(c=>Number(c.getAttribute('data-frame'))))).toEqual(expected)
}
async function start(page:Page,anchor=false,url='/') {
  const song=addTake(addTake(blank(),'a','Lead',0,RATE),'a','Second',72000,RATE)
  song.name='QA'
  const t=song.tracks[0]
  t.clips.push({...t.clips[0],id:'tail',start:60000,name:'Tail'.repeat(20)})
  if(anchor) {
    song.markers=[makeMarker(song,4000)]
    t.panLine=[{frame:2000,gain:-.5}]
  }
  const zip=archive(song,new Map([['a',[new Float32Array(RATE).fill(.05)]]]))
  await page.goto(url)
  await page.getByLabel('Open project archive').setInputFiles({
    name:'QA.zip',mimeType:'application/zip',buffer:Buffer.from(await zip.arrayBuffer()),
  })
  await check(page,[0,60000,72000])
  await clips(page).first().click()
  await expect(clips(page).first()).toHaveAttribute('aria-pressed','true')
}

test('phone clip ripple reviews retained automation, cancels safely and persists for edits until reopen',async({page})=>{
  await page.setViewportSize({width:320,height:568})
  await start(page,true)
  await page.addStyleTag({content:'.studio{padding-inline:8px}'})
  await button(page,'More edits').click()
  await button(page,'Clip ripple · Off').click()
  await button(page,'Per track').click()
  const project=button(page,'Session options')
  for(const focus of [false,true]) {
    if(focus)await button(page,'Focus arrangement').click()
    await expect(project).toHaveAttribute('aria-description','Clip ripple · Per track')
    await expect(project.getByText('QA',{exact:true})).toBeVisible()
    for(const target of [project,button(page,'Command palette')])
      expect((await target.boundingBox())!.width).toBeGreaterThanOrEqual(44)
    expect(await project.getByText('QA',{exact:true}).evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await button(page,'Focus arrangement').click()
  await button(page,'More edits').click()
  await button(page,'Delete clip').click()
  const dialog=review(page)
  await expect(dialog).toContainText('1 track affected')
  await expect(dialog).toContainText('mixer automation on 1 track')
  await expect(dialog).toContainText('markers and regions')
  await expect(dialog).toContainText('-48000 frames')
  expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await expect(button(page,'Delete with ripple')).toBeDisabled()
  await button(page,'Cancel').click()
  await check(page,[0,60000,72000])
  await page.keyboard.press('Delete')
  await dialog.getByLabel('I reviewed what stays in place').check()
  await button(page,'Delete with ripple').click()
  await check(page,[12000,72000])
  await button(page,'Undo').click()
  await check(page,[0,60000,72000])
  await expect(project).toHaveAttribute('aria-description','Clip ripple · Per track')
  await button(page,'Redo').click()
  await check(page,[12000,72000])
  await page.reload()
  await check(page,[12000,72000])
  await clips(page).first().click()
  await button(page,'More edits').click()
  await expect(button(page,'Clip ripple · Off')).toBeEnabled()
})

test('all-track horizontal drag previews affected rows, retains mode across Undo and leaves Off immediate',async({page})=>{
  await page.setViewportSize({width:1200,height:900})
  await start(page)
  await page.keyboard.press('Control+Shift+p')
  const search=page.getByLabel('Find a command')
  await search.fill('Clip ripple · All tracks')
  await search.press('Enter')
  await expect(button(page,'Clip ripple · All tracks')).toBeVisible()
  const box=(await clips(page).first().boundingBox())!
  const x=box.x+box.width/2,y=box.y+box.height/2
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+50,y,{steps:5})
  await page.mouse.up()
  await expect(review(page)).toContainText('2 tracks affected')
  await expect(review(page)).toContainText('Move 3 clips')
  await check(page,[0,60000,72000])
  await button(page,'Move with ripple').click()
  await check(page,[30000,90000,102000])
  await button(page,'Undo').click()
  await check(page,[0,60000,72000])
  await page.keyboard.press('Control+x')
  await expect(review(page)).toContainText('Cut 1 clip')
  await button(page,'Cut with ripple').click()
  await check(page,[12000,24000])
  await button(page,'Undo').click()
  await check(page,[0,60000,72000])
  await button(page,'Clip ripple · All tracks').click()
  await button(page,'Off').click()
  await clips(page).first().click()
  await page.keyboard.press('Delete')
  await check(page,[60000,72000])
  await expect(review(page)).toHaveCount(0)
})

async function checkWidths(page:Page){
  for(const active of [false,true]){
    if(active){
      await page.keyboard.press('Control+Shift+p')
      const search=page.getByLabel('Find a command')
      await search.fill('Clip ripple · Per track')
      await search.press('Enter')
      await expect(button(page,'Clip ripple · Per track')).toBeVisible()
    }
    for(const [width,height] of [[768,1024],[820,1180],[1024,768],[1280,800],[1366,800]]){
      await page.setViewportSize({width,height})
      await expect.poll(()=>page.evaluate(()=>{
        const issues:string[]=[]
        const minimum=matchMedia('(pointer: coarse)').matches?44:36
        for(const label of ['Grid settings','Zoom in','Zoom out','Command palette','Session options','Export']){
          const control=Array.from(document.querySelectorAll<HTMLElement>('[aria-label="'+label+'"]'))
            .find(el=>el.getBoundingClientRect().width>0)
          if(!control){issues.push(label+' is unavailable');continue}
          const b=control.getBoundingClientRect()
          const hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)
          if(b.width<minimum || b.height<minimum || b.left<0 || b.top<0 || b.right>innerWidth || b.bottom>innerHeight || !control.contains(hit))
            issues.push(label+' at '+Math.round(b.left)+'..'+Math.round(b.right)+' size '+b.width+'×'+b.height)
        }
        return issues
      }),{message:width+'px, clip ripple '+(active?'on':'off')}).toEqual([])
    }
  }
}

test('Zoom and project controls stay fully visible with clip ripple off and on',async({page})=>{
  await start(page)
  await checkWidths(page)
})

test.describe('touch tablets',()=>{
  test.use({hasTouch:true})
  test('Zoom and project controls stay reachable with the extra Android Quick recorder',async({page,request,baseURL})=>{
    const origin='https://appassets.androidplatform.net'
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url())
      if(url.origin!==origin||url.search||route.request().method()!=='GET')return route.abort()
      const asset=await request.get(baseURL+url.pathname,{maxRedirects:0})
      try{
        await route.fulfill({status:asset.status(),contentType:asset.headers()['content-type'],body:await asset.body()})
      }finally{await asset.dispose()}
    })
    try{
      await start(page,false,origin+'/')
      await expect(button(page,'Quick recorder')).toBeVisible()
      expect(await page.evaluate(()=>matchMedia('(pointer: coarse)').matches)).toBe(true)
      await checkWidths(page)
    }finally{await page.unrouteAll({behavior:'wait'})}
  })
})

test('diagonal ripple drag checks the final destination gap, previews its mix and keeps followers on their rows',async({page})=>{
  await page.setViewportSize({width:1200,height:900})
  await start(page)
  const choose=async(name:string)=>{
    await button(page,'Command palette').click()
    const search=page.getByLabel('Find a command')
    await search.fill('Clip ripple · '+name)
    await search.press('Enter')
    await expect(button(page,'Clip ripple · '+name)).toBeVisible()
  }
  const drag=async()=>{
    const box=(await clips(page).first().boundingBox())!
    const target=(await page.locator('[data-clip-row="1"]').boundingBox())!
    const x=box.x+box.width/2
    await page.mouse.move(x,box.y+box.height/2)
    await page.mouse.down()
    await page.mouse.move(x+50,target.y+target.height/2,{steps:5})
    await page.mouse.up()
  }
  await choose('Per track')
  await drag()
  await expect(page.getByRole('alert')).toContainText('overlap')
  await check(page,[0,60000,72000])
  await choose('All tracks')
  await drag()
  await expect(review(page)).toContainText('1 clip from track 1 → 2')
  await expect(review(page)).toContainText('Later clips shift on their original tracks')
  await expect(button(page,'Move with ripple')).toBeDisabled()
  await check(page,[0,60000,72000])
  await review(page).getByLabel('I reviewed the destinations and what stays in place').check()
  await button(page,'Move with ripple').click()
  await check(page,[90000,30000,102000])
  await expect(page.locator('[data-clip-row="1"] .audio-clip')).toHaveCount(2)
  await button(page,'Undo').click()
  await check(page,[0,60000,72000])
  await button(page,'Redo').click()
  await check(page,[90000,30000,102000])
  await page.reload()
  await check(page,[90000,30000,102000])
})

test.describe('touch ripple destinations',()=>{
  test.use({hasTouch:true})
  test('review a fixed-time transfer, cancel it and move to the playhead with one Undo',async({page})=>{
    await page.setViewportSize({width:320,height:640})
    await start(page,true)
    await page.locator('.ruler').click({position:{x:40,y:7}})
    await button(page,'More edits').tap()
    await button(page,'Clip ripple · Off').tap()
    await button(page,'All tracks').tap()
    const panel=page.getByRole('dialog',{name:'Move to tracks'})
    for(const atCursor of [false,true]) {
      await button(page,'More edits').tap()
      await button(page,'Move to tracks').tap()
      await panel.getByLabel('Destination 1').selectOption(atCursor?'new':'1')
      if(atCursor)await panel.getByLabel(/Start selection at playhead/).check()
      expect(await panel.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
      await button(page,'Review move').tap()
      await expect(review(page)).toContainText(atCursor?'New · copies source mix':'Timing stays fixed')
      await expect(review(page)).toContainText('markers and regions')
      await expect(button(page,'Move with ripple')).toBeDisabled()
      expect(await review(page).evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
      if(!atCursor) {
        await button(page,'Cancel').tap()
        await check(page,[0,60000,72000])
      }
    }
    await review(page).getByLabel('I reviewed the destinations and what stays in place').check()
    await button(page,'Move with ripple').tap()
    await check(page,[84000,96000,24000])
    await button(page,'Undo').tap()
    await check(page,[0,60000,72000])
    await button(page,'Redo').tap()
    await check(page,[84000,96000,24000])
  })
})
