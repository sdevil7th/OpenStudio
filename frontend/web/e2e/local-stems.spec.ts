import { expect, test } from '@playwright/test'

test('on-device separation cancels, auditions aligned stems and commits one selected part as one edit',async({page,browserName})=>{
  await page.setViewportSize({width:360,height:740})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Instruments & drums').click()
  await button('C4 step 1').click()
  await page.getByRole('dialog').getByRole('button',{name:'Add track',exact:true}).click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await page.evaluate(async()=>{await navigator.serviceWorker.ready})
  if(browserName==='chromium') await page.context().setOffline(true)
  await button('More edits').click()
  await button('Audio to notes & stems').click()
  const split=button('Separate harmonic & percussive')
  // Hold the first local worker before processing so cancellation is
  // deterministic even on a fast desktop. The next run uses the real worker.
  await page.evaluate(()=>{
    const Native=window.Worker
    window.Worker=class extends Native {
      constructor(url:string|URL, options?:WorkerOptions) {
        super(url,options)
        window.Worker=Native
      }
      postMessage() {}
    }
  })
  await split.click()
  await button('Cancel job').click()
  await expect(page.getByText('Cancelled. No tracks changed.')).toBeVisible()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await split.click()
  await expect(button('Preview harmonic')).toBeVisible({timeout:10000})
  await button('Preview harmonic').click()
  await expect(button('Stop harmonic')).toBeVisible()
  await button('Preview original').click()
  await expect(button('Stop original')).toBeVisible()
  await button('Stop original').click()
  await button('Clear').click()
  await expect(button('Add selected tracks')).toBeDisabled()
  await page.getByRole('checkbox',{name:/percussive/i}).check()
  await page.getByRole('checkbox',{name:'Mute original selection'}).uncheck()
  await button('Add selected tracks').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button('Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Redo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
})
