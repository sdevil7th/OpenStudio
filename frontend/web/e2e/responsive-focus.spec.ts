import {expect,test} from '@playwright/test'

const compact={width:390,height:844}
const wide={width:1180,height:820}

for(const [name,start,end] of [['expand',compact,wide],['collapse',wide,compact]] as const){
  test('returns to Session options after nested input settings and a layout '+name,async({page})=>{
    await page.setViewportSize(start)
    await page.goto('/')
    const session=page.getByRole('button',{name:'Session options',exact:true})
    await session.focus()
    await page.keyboard.press('Enter')
    const entry=page.getByRole('dialog').getByRole('button',{name:'Input monitoring & latency',exact:true})
    await entry.focus()
    await page.keyboard.press('Enter')
    const settings=page.getByRole('dialog',{name:'Input monitoring & latency',exact:true})
    await expect(settings).toBeVisible()
    await page.setViewportSize(end)
    await expect(page.locator('.project-rail')).toHaveCount(end===wide?1:0)
    await page.keyboard.press('Escape')
    await expect(settings).toHaveCount(0)
    await expect(session).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(entry).toBeVisible()
  })
}
