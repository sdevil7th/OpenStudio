import { test, expect } from '@playwright/test'

test('a slow workspace shows a startup phase and keeps the saved project until the database opens',async({page})=>{
  await page.goto('/')
  const session=page.getByRole('button',{name:'Session options',exact:true})
  await session.click()
  await page.getByLabel('Session name').fill('Saved before reload')
  await page.getByRole('button',{name:'Rename',exact:true}).click()
  await expect(session).toContainText('Saved before reload')
  await page.addInitScript(()=>{
    const open=IDBFactory.prototype.open
    IDBFactory.prototype.open=function(name,version) {
      const request=open.call(this,name,version)
      if (name==='openstudio-workspace') {
        IDBFactory.prototype.open=open
        request.addEventListener('success',event=>{
          event.stopImmediatePropagation()
          window.addEventListener('resume-open',()=>request.onsuccess?.call(request,event),{once:true})
          document.body.dataset.ready='held'
        },{once:true})
      }
      return request
    }
  })
  await page.reload()
  await expect(page.locator('body')).toHaveAttribute('data-ready','held')
  await expect(page.getByRole('status')).toHaveText('Opening local storage…')
  await expect(session).toHaveCount(0)
  await page.locator('.workspace-boot summary').click()
  await expect(page.getByRole('button',{name:'Reload Studio'})).toBeVisible()
  await page.evaluate(()=>window.dispatchEvent(new Event('resume-open')))
  await expect(session).toContainText('Saved before reload')
  await expect(page.locator('.workspace-boot')).toHaveCount(0)
})
