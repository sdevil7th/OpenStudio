import {expect,test} from '@playwright/test'

test.use({serviceWorkers:'block'})
test.afterEach(async({page})=>{await page.unrouteAll({behavior:'wait'})})

// Simulate the Activity's query at the exact packaged origin. Only the
// local QA bundle serves resources. No Android permission or device.
test('Android Back consults the active sheet, including nested dialogs and editor guards',async({page,request,baseURL})=>{
  const origin='https://appassets.androidplatform.net'
  await page.route('**/*',async route=>{
    const req=route.request()
    const url=new URL(req.url())
    if(url.origin!==origin||req.method()!=='GET'||url.search)return route.abort()
    const asset=await request.get(baseURL+url.pathname,{maxRedirects:0})
    try {
      const headers=asset.headers()
      delete headers['content-encoding']
      delete headers['transfer-encoding']
      delete headers['content-length']
      await route.fulfill({status:asset.status(),headers,body:await asset.body()})
    } finally {await asset.dispose()}
  })
  await page.addInitScript(()=>{
    if(location.origin==='https://appassets.androidplatform.net')
      window.OpenStudioFiles={onmessage:null,postMessage(){}}
  })
  await page.setViewportSize({width:320,height:680})
  await page.goto(origin+'/')
  const press=()=>page.evaluate(async()=>{
    await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
    return window.OpenStudioBack!(Date.now())
  })
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const dialogs=page.locator('dialog[open]')
  await button('Session options').click()
  await expect(dialogs).toHaveCount(1)
  expect(await page.evaluate(()=>window.OpenStudioBack!(Date.now()-1600))).toBe('busy')
  // Sheet guards use the same cancel path as Escape or the visible Close.
  await dialogs.evaluate(el=>{
    const lock=document.createElement('p')
    lock.dataset.saving='true'
    lock.dataset.closeGuard=''
    lock.tabIndex=-1
    lock.textContent='Pending synthetic work'
    el.prepend(lock)
  })
  expect(await press()).toBe('busy')
  const blocked=page.getByText('Pending synthetic work')
  await blocked.evaluate(el=>el.removeAttribute('data-saving'))
  expect(await press()).toBe('dialog')
  await expect(blocked).toBeFocused()
  await blocked.evaluate(el=>el.remove())
  expect(await press()).toBe('dialog')
  await expect(dialogs).toHaveCount(0)
  const beforeTap=await page.evaluate(()=>Date.now())
  await button('Instruments & drums').click()
  await button('Browse instruments').click()
  await expect(dialogs).toHaveCount(2)
  await page.getByLabel('Search sounds').focus()
  expect(await page.evaluate(stale=>window.OpenStudioBack!(stale),beforeTap)).toBe('busy')
  await expect(dialogs).toHaveCount(2)
  expect(await press()).toBe('dialog')
  await expect(dialogs).toHaveCount(1)
  await expect(button('Close instruments')).toBeVisible()
  expect(await press()).toBe('dialog')
  await expect(dialogs).toHaveCount(0)
  expect(await page.evaluate(()=>{
    const root=document.querySelector<HTMLElement>('[data-back-busy]')!
    const saved=root.dataset.backBusy
    try {
      root.dataset.backBusy='true'
      return window.OpenStudioBack!(Date.now())
    } finally {root.dataset.backBusy=saved}
  })).toBe('busy')
  expect(await press()).toBe('root')
})
