import {expect,test,type Page} from '@playwright/test'

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
async function panel(page:Page) {
  await button(page,'Session options').click()
  await button(page,'Project library & backup').click()
  await button(page,'Google Drive & Hugging Face').click()
}

for (const [name,seconds] of [['Google Drive',900],['Hugging Face',320]] as const) {
  test(name+' pauses sign-in across foreground events and panel reload',async({page})=>{
    // Keep the broker offline, including preflight. Worker tests cover CORS.
    let requests=0
    await page.exposeFunction('ticketRequest',()=>{requests++})
    await page.route('https://auth.openstudio.org.in/**',route=>route.abort())
    await page.addInitScript(seconds=>{
      const original=window.fetch.bind(window)
      window.fetch=async(input,init)=>{
        const url=new URL(input instanceof Request?input.url:String(input),location.href)
        if(url.origin!=='https://auth.openstudio.org.in')return original(input,init)
        if(url.pathname==='/v1/start')return Response.json({
          url:'https://auth.openstudio.org.in/connect/'+'x'.repeat(43),code:'12345678'})
        if(url.pathname==='/v1/disconnect')return new Response(null,{status:204})
        if(url.pathname!=='/v1/token')throw Error('Unexpected sign-in operation')
        await (window as Window & typeof globalThis & {ticketRequest():Promise<void>}).ticketRequest()
        return new Response(null,{status:429,headers:{'Retry-After':String(seconds)}})
      }
    },seconds)
    await page.goto('/')
    await panel(page)
    await button(page,name).click()
    await button(page,'Connect '+name).click()
    const notice=page.getByText(seconds>600?/expire before the next check/:/Sign-in checks paused/)
    await expect(notice).toBeVisible({timeout:9000})
    await page.reload()
    await panel(page)
    if(name==='Hugging Face'&&await button(page,name).isVisible())await button(page,name).click()
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
    await expect(notice).toBeVisible({timeout:8000})
    // Wake again while the notice is already present. Wait past the 500 ms
    // foreground check so an accidental second request cannot escape the test.
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
    await page.waitForTimeout(800)
    expect(requests).toBe(1)
    await button(page,'Cancel sign-in').click()
    await expect(button(page,'Connect '+name)).toBeVisible()
    expect(requests).toBe(1)
  })
}
