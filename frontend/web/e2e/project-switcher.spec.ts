import {test,expect,type Page} from '@playwright/test'
import {wav} from '../wav'

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
const active=(page:Page)=>button(page,'Session options')
async function rename(page:Page,name:string){
  await active(page).click()
  await page.getByLabel('Session name').fill(name)
  await button(page,'Rename').click()
  await expect(active(page)).toContainText(name)
}
async function projects(page:Page){
  await active(page).click()
  await button(page,'Switch projects').click()
  await expect(button(page,'New local project')).toBeEnabled()
}
test('park and resume local songs across undo, redo, reload and close into library',async({page})=>{
  await page.setViewportSize({width:320,height:650})
  await page.goto('/')
  await rename(page,'A first take')
  await page.getByLabel('Import audio file').setInputFiles({name:'Take.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(48000).fill(.08)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await projects(page)
  await button(page,'New local project').click()
  await expect(active(page)).toContainText('Untitled session')
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  await button(page,'Undo').click()
  await expect(active(page)).toContainText('A first take')
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button(page,'Redo').click()
  await expect(active(page)).toContainText('Untitled session')
  await rename(page,'B empty')
  await page.reload()
  await projects(page)
  await page.getByRole('button',{name:/Switch to A first take/}).click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await expect(active(page)).toContainText('A first take')
  await projects(page)
  expect(await page.locator('dialog[open]').evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1)
  await button(page,'Close B empty into library').click()
  await expect(page.getByText('B empty moved to Project library.')).toBeVisible()
  await button(page,'Project library & backup').click()
  await expect(button(page,'Trash B empty')).toBeEnabled()
  await button(page,'Close').click()
  await page.reload()
  await expect(active(page)).toContainText('A first take')
  await projects(page)
  await expect(page.getByRole('button',{name:/Switch to B empty/})).toHaveCount(0)
})
test('failed storage during a switch retains the exact song and offers a retry',async({page})=>{
  await page.goto('/')
  await rename(page,'Unsent edits')
  await projects(page)
  await page.evaluate(()=>{
    const add=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(value,key){
      if(typeof key==='string'&&key.startsWith('version/')){
        IDBObjectStore.prototype.add=add
        throw new DOMException('Full','QuotaExceededError')
      }
      return add.call(this,value,key)
    }
  })
  await button(page,'New local project').click()
  await expect(page.getByRole('alert')).toContainText('Not enough space')
  await button(page,'New local project').click()
  await expect(active(page)).toContainText('Untitled session')
  await projects(page)
  await expect(page.getByRole('button',{name:/Switch to Unsent edits/})).toHaveCount(1)
})

test('a delayed switch owns its sheet until the storage transaction finishes',async({page})=>{
  await page.goto('/')
  await rename(page,'First')
  await projects(page)
  // Delay delivery of the genuine transaction completion event, never the
  // write. The user must see the pending state until the editor publishes.
  await page.evaluate(()=>{
    const add=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(value,key){
      if(typeof key==='string'&&key.startsWith('version/')){
        IDBObjectStore.prototype.add=add
        const tx=this.transaction,notify=tx.oncomplete!
        tx.oncomplete=e=>{Object.assign(window,{finishSwitch:()=>notify.call(tx,e)})}
      }
      return add.call(this,value,key)
    }
  })
  await button(page,'New local project').click()
  await page.waitForFunction(()=>'finishSwitch' in window)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(button(page,'New local project')).toBeDisabled()
  await page.evaluate(()=>Reflect.get(window,'finishSwitch')())
  await expect(active(page)).toContainText('Untitled session')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('switching back restores the right independent Undo and Redo without crossing songs',async({page})=>{
  await page.setViewportSize({width:320,height:650})
  await page.goto('/')
  await rename(page,'A original')
  await rename(page,'A updated')
  await projects(page)
  await button(page,'New local project').click()
  await rename(page,'B original')
  await rename(page,'B updated')
  const back=async(name:string)=>{
    await projects(page)
    await page.getByRole('button',{name:new RegExp('Switch to '+name)}).click()
    await expect(active(page)).toContainText(name)
  }
  await back('A updated')
  await button(page,'Undo').click()
  await expect(active(page)).toContainText('A original')
  await back('B updated')
  await button(page,'Undo').click()
  await expect(active(page)).toContainText('B original')
  await back('A original')
  await button(page,'Redo').click()
  await expect(active(page)).toContainText('A updated')
  await page.reload()
  await expect(active(page)).toContainText('A updated')
  await expect(button(page,'Undo')).toBeDisabled()
})

test('returning after a source change never offers Undo into another song',async({page})=>{
  await page.goto('/')
  await rename(page,'Original')
  await page.getByLabel('Import audio file').setInputFiles({name:'Voice.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(48000)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await projects(page)
  await button(page,'New local project').click()
  await rename(page,'Different song')
  await projects(page)
  await page.getByRole('button',{name:/Switch to Original/}).click()
  await expect(active(page)).toContainText('Original')
  await expect(button(page,'Undo')).toBeDisabled()
  await expect(button(page,'Redo')).toBeDisabled()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

for(const redo of [false,true])test('closing the inactive slot retires only its '+(redo?'Redo':'Undo')+' transition',async({page})=>{
  await page.setViewportSize({width:390,height:760})
  await page.goto('/')
  await rename(page,'First')
  await projects(page)
  await button(page,'New local project').click()
  await expect(active(page)).toContainText('Untitled session')
  if(redo){
    await button(page,'Undo').click()
    await expect(active(page)).toContainText('First')
  }else{
    await rename(page,'Second')
    await rename(page,'Revised')
    await button(page,'Undo').click()
    await expect(active(page)).toContainText('Second')
  }
  await projects(page)
  const archived=redo?'Untitled session':'First'
  const close=button(page,'Close '+archived+' into library')
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,key){
      if(key==='open-projects'){
        IDBObjectStore.prototype.put=put
        throw new DOMException('Disk full','QuotaExceededError')
      }
      return put.call(this,value,key)
    }
  })
  await close.click()
  await expect(page.getByText(/Disk full/)).toBeVisible()
  await button(page,'Close').click()
  await expect(button(page,redo?'Redo':'Undo')).toBeEnabled()
  await projects(page)
  await close.click()
  await expect(page.getByText(archived+' moved to Project library.')).toBeVisible()
  await button(page,'Close').click()
  if(!redo){
    await button(page,'Redo').click()
    await expect(active(page)).toContainText('Revised')
    await button(page,'Undo').click()
    await button(page,'Undo').click()
    await expect(active(page)).toContainText('Untitled session')
  }
  await expect(button(page,redo?'Redo':'Undo')).toBeDisabled()
})
