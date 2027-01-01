import type { Page } from '@playwright/test'

// Firefox preserves the simulated Android Host header on route.fetch redirects.
// Request the preview server directly and keep all assets on loopback.
export async function androidOrigin(page:Page,baseURL:string|undefined){
  if(!baseURL || new URL(baseURL).hostname!=='127.0.0.1')throw Error('Local editor preview required.')
  const origin='https://appassets.androidplatform.net'
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url())
    if(url.origin!==origin||req.method()!=='GET'||url.search)return route.abort()
    // WebKit also routes the in-memory render worker through this handler.
    if(url.protocol==='blob:')return route.continue()
    const response=await page.request.get(baseURL+url.pathname,{maxRedirects:0})
    try{
      if(response.status()>=300&&response.status()<400)return await route.abort()
      await route.fulfill({response})
    }finally{await response.dispose()}
  })
  return origin
}
