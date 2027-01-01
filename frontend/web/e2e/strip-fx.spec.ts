import {test,expect,type Page,type Locator} from '@playwright/test'
import {wav} from '../wav'
import {RATE} from '../session'

const button=(root:Page|Locator,name:string)=>root.getByRole('button',{name,exact:true})
const fx=(root:Page|Locator)=>button(root,'Channel FX for Strip 1 · Lead')
const power=(root:Page|Locator)=>button(root,'Bypass FX for Strip 1 · Lead')
const inspector=(page:Page)=>page.getByRole('complementary',{name:'Mixer and recording',exact:true})

async function start(page:Page){
  await page.goto('/')
  for(const [i,name] of ['Lead','Second'].entries()){
    await page.getByLabel('Import audio file').setInputFiles({
      name:name+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(RATE).fill(.05)])),
    })
    await expect(page.locator('.audio-clip')).toHaveCount(i+1)
    await expect(button(page,'Undo')).toBeEnabled()
  }
  await expectSelection(page)
}

async function expectSelection(page:Page){
  await expect(page.locator('.audio-clip[data-primary]')).toHaveAttribute('aria-label',/^Second at /)
  await expect(page.locator('.track-row[data-track-selected="true"]')).toHaveCount(1)
  await expect(page.locator('.track-row[data-track-selected="true"] .track-fx')).toHaveAttribute('aria-label','Track FX for Second')
}

async function inspectLead(page:Page){
  const panel=inspector(page)
  await expect(panel.locator('summary').filter({hasText:'Channel FX & sends · Lead'})).toBeFocused()
  await expect(panel.getByLabel('Mixer channel').locator('option:checked')).toContainText('Lead')
  await expectSelection(page)
  await button(panel,'Bypass FX').click()
  await expect(power(panel)).toHaveAttribute('aria-pressed','true')
  await expect(power(panel)).toBeEnabled()
}

async function checkPower(page:Page,bank:Page|Locator){
  await expect(power(bank)).toHaveAttribute('aria-pressed','true')
  await expect(button(bank,'Bypass FX for Strip 2 · Second')).toHaveCount(0)
  await power(bank).click()
  await expect(power(bank)).toHaveAttribute('aria-pressed','false')
  await expectSelection(page)
  // Very short phone layouts give the inspector the tools row's space.
  const hidden=!(await button(page,'Undo').isVisible())
  if(hidden)await button(page,'Close mixer settings').tap()
  await button(page,'Undo').click()
  if(hidden)await button(page,'Mixer and recording settings').tap()
  await expect(power(bank)).toHaveAttribute('aria-pressed','true')
  if(hidden)await button(page,'Close mixer settings').tap()
  await button(page,'Redo').click()
  if(hidden)await button(page,'Mixer and recording settings').tap()
  await expect(power(bank)).toHaveAttribute('aria-pressed','false')
  await expectSelection(page)
}

test.describe('touch channel strips',()=>{
  test.use({hasTouch:true})
  for(const [width,height] of [[320,700],[667,375],[1024,720]])test('FX and power retain the other track and clip at '+width,async({page})=>{
    await page.setViewportSize({width,height})
    await start(page)
    const dock=width>=1024
    if(!dock)await button(page,'Mixer and recording settings').tap()
    const bank=dock?page.getByRole('region',{name:'Docked mixer'}):inspector(page)
    await expect(power(bank)).toHaveCount(0)
    await fx(bank).tap()
    await inspectLead(page)
    if(dock){
      await button(page,'Close mixer settings').click()
      await expect(fx(bank)).toBeFocused()
    }
    const fader=bank.getByRole('slider',{name:'Strip 1 volume',exact:true})
    for(const target of [fx(bank),power(bank),fader]){
      await target.scrollIntoViewIfNeeded()
      const box=(await target.boundingBox())!
      expect(Math.min(box.width,box.height)).toBeGreaterThanOrEqual(44)
    }
    if(dock){
      const levels=await bank.locator('.strip-level input[type=range]').evaluateAll(inputs=>inputs.map(input=>{
        const rect=input.getBoundingClientRect()
        return [Math.round(rect.top),Math.round(rect.bottom)]
      }))
      expect(levels).toHaveLength(3)
      expect(levels[0]).toEqual(levels[2])
    }
    await checkPower(page,bank)
    if(!dock)await button(page,'Close mixer settings').tap()
    await expect(button(page,'Track FX for Lead')).toHaveAttribute('data-state','active')
    await expect(button(page,'Track FX for Second')).toHaveAttribute('data-state','empty')
    await page.reload()
    await expect(button(page,'Track FX for Lead')).toHaveAttribute('data-state','active')
  })
})

test('keyboard activation returns focus to a remounted dock FX button by track ID',async({page})=>{
  await page.setViewportSize({width:1280,height:800})
  await start(page)
  const dock=page.getByRole('region',{name:'Docked mixer'})
  await fx(dock).press('Enter')
  await inspectLead(page)
  await button(page,'Close mixer settings').press('Enter')
  await expect(fx(dock)).toBeFocused()
  await checkPower(page,dock)
})

test('linked FX opens only in the owner, locks the child, and reuses the owner history',async({page})=>{
  await page.setViewportSize({width:1280,height:800})
  await start(page)
  const opened=page.waitForEvent('popup')
  await page.keyboard.press('Control+Shift+p')
  const search=page.getByLabel('Find a command')
  await search.fill('Open mixer in new window')
  await search.press('Enter')
  const child=await opened
  await fx(child).click()
  await inspectLead(page)
  await expect(fx(child)).toBeDisabled()
  await expect(inspector(child)).toHaveCount(0)
  await button(page,'Close mixer settings').click()
  await expect(fx(child)).toBeEnabled()
  await checkPower(page,child)
  // Firefox can close the popup before it acknowledges the click.
  await Promise.all([child.waitForEvent('close'),button(child,'Return mixer').click().catch(error=>{
    if(!child.isClosed() || !String(error).includes('closed'))throw error
  })])
  await expect(fx(page.getByRole('region',{name:'Docked mixer'}))).toBeEnabled()
})

test.describe('header volume',()=>{
  test.use({hasTouch:true})
  for(const width of [320,768,1366])test('escape, change-only and input-only preserve a single edit at '+width,async({page})=>{
    await page.setViewportSize({width,height:800})
    await start(page)
    if(width<768)await button(page,'Track mixer').tap()
    const input=page.getByRole('slider',{name:'Lead volume',exact:true})
    const box=(await input.boundingBox())!
    expect(Math.min(box.width,box.height)).toBeGreaterThanOrEqual(44)
    await input.focus()
    await page.keyboard.down('ArrowLeft')
    await page.keyboard.down('ArrowLeft')
    await expect(input).toHaveValue('98')
    await page.keyboard.press('Escape')
    await page.keyboard.up('ArrowLeft')
    await expect(input).toHaveValue('100')
    const apply=(type:string,to:number)=>input.evaluate((node:HTMLInputElement,{type,to})=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(node,String(to))
      node.dispatchEvent(new Event(type,{bubbles:true}))
    },{type,to})
    await apply('input',69)
    await expect(input).toHaveAttribute('aria-valuetext',/^69% · -3\.2 dB/)
    await expect(input).toBeFocused()
    await apply('change',42)
    await expect(input).toHaveValue('42')
    await expect(input).toBeFocused()
    await button(page,'Undo').click()
    await expect(input).toHaveValue('69')
    await button(page,'Undo').click()
    await expect(input).toHaveValue('100')
    await button(page,'Redo').click()
    await expect(input).toHaveValue('69')
    await expectSelection(page)
    await page.reload()
    await expect(page.locator('.audio-clip')).toHaveCount(2)
    if(width<768&&!await input.isVisible())await button(page,'Track mixer').tap()
    await expect(input).toHaveValue('69')
  })
})
