import { expect, test, type Page } from '@playwright/test'
import { wav } from '../wav'
import { RATE } from '../session'

const button = (page: Page, name: string) => page.getByRole('button',{name,exact:true})
async function settings(page: Page) {
  await button(page,'Session options').click()
  await button(page,'Keyboard shortcuts').click()
  await expect(page.getByLabel('Keyboard profile')).toBeVisible()
}

test('custom keys reject conflicts, persist, and reset together with command hints', async ({page}) => {
  await page.goto('/')
  const click=button(page,'Toggle metronome')
  await expect(click).toHaveAttribute('title','Metronome (K)')
  await settings(page)
  await page.getByLabel('Filter shortcuts').fill('Toggle metronome')
  await button(page,'Set shortcut').click()
  await page.keyboard.press('m')
  await expect(page.getByRole('alert')).toContainText('assigned to Marker at playhead')
  await page.keyboard.press('b')
  await expect(page.getByRole('alert')).toContainText('assigned to Split tool')
  await page.keyboard.press('j')
  await expect(button(page,'Configure Toggle metronome')).toContainText('J')
  await button(page,'Save shortcuts').click()
  await expect(click).toHaveAttribute('title','Metronome (J)')
  await page.reload()
  // The title renders from local preferences before Studio attaches keyboard listeners.
  await expect(page.getByText('48 kHz · Offline ready',{exact:true})).toBeVisible()
  await expect(click).toHaveAttribute('title','Metronome (J)')
  await page.keyboard.press('k')
  await expect(button(page,'Undo')).toBeDisabled()
  await page.keyboard.press('j')
  await expect(button(page,'Undo')).toBeEnabled()
  await page.keyboard.press('Control+Shift+p')
  await page.getByLabel('Find a command').fill('toggle metronome')
  const command = page.getByRole('dialog').getByRole('button',{name:'Toggle metronome'})
  await expect(command).toHaveAttribute('aria-pressed','true')
  await expect(command.locator('kbd')).toHaveText('J')
  await page.keyboard.press('Escape')
  await settings(page)
  await button(page,'Reset profile').click()
  await button(page,'Confirm reset').click()
  await button(page,'Save shortcuts').click()
  await expect(click).toHaveAttribute('title','Metronome (K)')
})

test('keyboard focus stays scoped to sheets, menus and keyboard workspace areas',async ({page})=>{
  await page.goto('/')
  const session = button(page,'Session options')
  await session.focus()
  await page.keyboard.press('Enter')
  const input = page.getByLabel('Session name')
  await input.fill('')
  await input.pressSequentially('mark record k')
  await expect(input).toHaveValue('mark record k')
  await input.press('Control+Shift+p')
  await expect(page.getByLabel('Find a command')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(session).toBeFocused()
  await expect(button(page,'Undo')).toBeDisabled()
  await page.keyboard.press('F6')
  await expect(page.locator('nav.tools :focus')).toHaveCount(1)
  await page.keyboard.press('F6')
  await expect(page.getByRole('slider',{name:'Playhead'})).toBeFocused()
  await page.keyboard.press('Shift+F6')
  await expect(page.locator('nav.tools :focus')).toHaveCount(1)
  await page.getByRole('menuitem',{name:'File',exact:true}).click()
  await page.keyboard.press('k')
  await expect(page.getByRole('menu')).toBeVisible()
  await expect(button(page,'Undo')).toBeDisabled()
})

test('touch-sized profile controls fit small screens and cancel discards changes',async ({page})=>{
  await page.setViewportSize({width:320,height:570})
  await page.goto('/')
  await settings(page)
  const profiles = page.getByLabel('Keyboard profile')
  await profiles.selectOption('pro_tools')
  await page.getByLabel('Filter shortcuts').fill('Import audio')
  await expect(button(page,'Configure Import audio')).toContainText('Shift')
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await button(page,'Save shortcuts').click()
  await page.reload()
  await settings(page)
  await expect(profiles).toHaveValue('pro_tools')
  await profiles.selectOption('openstudio')
  await button(page,'Close').click()
  await settings(page)
  await expect(profiles).toHaveValue('pro_tools')
})

test('jump between real clip edges, ignoring disabled commands and held keys',async ({page})=>{
  await page.goto('/')
  await expect(button(page,'Session options')).toBeVisible()
  await page.keyboard.press('F2')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByLabel('Import audio file').setInputFiles({name:'Edge.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(RATE*2).fill(.04)]))})
  await expect(button(page,'Track properties for Edge')).toBeEnabled()
  await page.locator('.ruler').click({position:{x:80,y:9}})
  await page.keyboard.press(']')
  await expect(page.locator('.clock')).toHaveText('00:02.000')
  await page.keyboard.press('[')
  await expect(page.locator('.clock')).toHaveText('00:00.000')
  await page.keyboard.down('k')
  await page.keyboard.down('k')
  await page.keyboard.up('k')
  await page.keyboard.press('Control+Shift+p')
  await expect(page.getByRole('dialog').getByRole('button',{name:'Toggle metronome'})).toHaveAttribute('aria-pressed','true')
})

test('keyboard explores clips without seeking, selecting or editing until Enter',async({page})=>{
  await page.goto('/')
  const file=async(name:string)=>page.getByLabel('Import audio file').setInputFiles({
    name:name+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(RATE*2)])),
  })
  await file('Blue')
  await page.locator('.ruler').click({position:{x:80,y:7}})
  await button(page,'Split at playhead').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await file('Purple')
  const clips=page.locator('.audio-clip')
  await expect(clips).toHaveCount(3)
  const before=await page.locator('.clock').innerText()
  await clips.first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(clips.nth(1)).toBeFocused()
  await expect(clips.last()).toHaveAttribute('aria-pressed','true')
  await page.keyboard.press('ArrowDown')
  await expect(clips.last()).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(page.locator('.track-row').first().locator('.audio-clip:focus')).toHaveCount(1)
  await clips.first().press('Enter')
  await expect(clips.first()).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('.clock')).toHaveText(before)
  await button(page,'Undo').click()
  await expect(clips).toHaveCount(2)
})

test('320px keyboard import, F6, multi-selection and one mute edit preserve focus through Undo',async({page})=>{
  await page.setViewportSize({width:320,height:595})
  await page.goto('/')
  const clips=page.locator('.audio-clip')
  const announcement=page.locator('[aria-label="Clip selection"][aria-live="polite"]')
  const key=(stroke:string)=>page.keyboard.press(stroke)
  async function load(name:string,count:number) {
    const picker=page.waitForEvent('filechooser')
    await key('Control+i')
    await (await picker).setFiles({name:name+'.wav',mimeType:'audio/wav',
      buffer:Buffer.from(wav([new Float32Array(RATE*8)]))})
    await expect(clips).toHaveCount(count)
    await expect(clips.last()).toBeEnabled()
  }
  await expect(button(page,'Session options')).toBeEnabled()
  await load('First',1)
  await key(']')
  await expect(page.locator('.clock')).toHaveText('00:08.000')
  await load('Second',2)
  // Enter the clips without programmatic focus, clicking, or tabbing
  // through every track strip. The new import is the starting selection.
  for(let i=0;i<9;i++){
    await key('F6')
    if(await page.locator('.audio-clip:focus').count())break
  }
  const visible=async(index:number)=>{
    const clip=clips.nth(index)
    await expect(clip).toBeFocused()
    await expect.poll(()=>clip.evaluate(item=>{
      const row=item.closest('.track-row')!
      const rail=row.querySelector('.track-head')!.getBoundingClientRect()
      const box=item.getBoundingClientRect()
      const x=box.left+Math.min(8,box.width/2)
      const y=box.top+Math.min(20,box.height/2)
      const hit=document.elementFromPoint(x,y)
      return item.matches(':focus-visible') && getComputedStyle(item).outlineStyle!=='none' &&
        box.left>=rail.right-1 && !!hit && item.contains(hit)
    })).toBe(true)
  }
  await visible(1)
  await expect(clips.last()).toHaveAttribute('aria-description',/Second .*Shift\+Enter/)
  await key('Shift+F6')
  await expect(page.locator('.track-head :focus')).toHaveCount(1)
  await key('F6')
  await visible(1)
  await key('ArrowUp')
  await visible(0)
  await expect(clips.first()).toHaveAttribute('aria-pressed','false')
  await expect(clips.last()).toHaveAttribute('aria-pressed','true')
  await page.keyboard.down('Shift')
  await page.keyboard.down('Enter')
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await page.keyboard.up('Shift')
  await expect(announcement).toHaveText('2 clips selected.')
  await key('Shift+Enter')
  await expect(announcement).toHaveText('1 clip selected.')
  await visible(0)
  await key('Shift+Enter')
  await expect(announcement).toHaveText('2 clips selected.')
  await key('u')
  await expect(announcement).toHaveText('2 clips selected. 2 muted.')
  await expect(clips.first()).toBeEnabled()
  await visible(0)
  await expect(clips.last()).toHaveAttribute('aria-description',/Muted/)
  await key('Control+z')
  await expect(announcement).toHaveText('2 clips selected.')
  await expect(clips.first()).toBeEnabled()
  await visible(0)
  await expect(clips).toHaveCount(2)
  await expect(page.locator('.clock')).toHaveText('00:08.000')
  await key('Enter')
  await expect(announcement).toHaveText('1 clip selected.')
  await key('F2')
  await expect(page.getByRole('dialog')).toBeVisible()
  await key('Escape')
  await visible(0)
})

test('320px keyboard commands see the first enabled frame after import', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 595 })
  await page.goto('/')
  await expect(button(page, 'Session options')).toBeEnabled()
  // A mutation observer can deliver the first key after React commits the
  // enabled controls, before the browser paints or runs passive effects.
  await page.locator('.studio').evaluate(studio => {
    const firstEnabled = new MutationObserver(() => {
      if (!studio.querySelector('.audio-clip:enabled:not([aria-disabled="true"])')) return
      firstEnabled.disconnect()
      document.body.dispatchEvent(new KeyboardEvent('keydown', {
        key: ']', code: 'BracketRight', bubbles: true, cancelable: true,
      }))
    })
    firstEnabled.observe(studio, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['disabled', 'aria-disabled'],
    })
  })
  await page.getByLabel('Import audio file').setInputFiles({
    name: 'First frame.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav([new Float32Array(RATE * 2)])),
  })
  await expect(page.locator('.clock')).toHaveText('00:02.000')
})
