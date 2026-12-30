// Browser loopback with a fresh disposable TLS certificate. The real provider
// page, token endpoint, device capability and D1 database are all simulated.
import { createRequire } from 'node:module'
import { createServer } from 'node:https'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import test from 'node:test'
import assert from 'node:assert/strict'
import { APP, HOST, environment } from './fixture.mjs'

const {chromium,firefox,webkit} = createRequire(new URL('../../frontend/package.json',import.meta.url))('playwright')
function certificate() {
  const temp = mkdtempSync(join(tmpdir(),'studio-auth-'))
  try {
    const key = join(temp,'key.pem'), cert = join(temp,'cert.pem')
    execFileSync('openssl',['req','-new','-newkey','rsa:2048','-nodes','-x509','-days','1',
      '-subj','/CN=localhost','-keyout',key,'-out',cert],{cwd:temp,stdio:'ignore'})
    return {key:readFileSync(key),cert:readFileSync(cert)}
  } finally { rmSync(temp,{recursive:true,force:true}) }
}

async function loopback(t,f,traffic,sameSite=false) {
  // Use separate sites for the Studio and broker. Only translate the exact
  // loopback origins at this boundary. Browser Origin and cookies must exist.
  let broker,studio
  async function handle(req,res) {
    const url = new URL(req.url,'https://'+req.headers.host)
    if (url.origin===studio && url.pathname==='/') {
      res.writeHead(200,{'Content-Type':'text/html','Cross-Origin-Embedder-Policy':'require-corp','Cross-Origin-Opener-Policy':'same-origin'})
      return res.end('<title>Studio</title>')
    }
    if (url.origin===studio && url.pathname==='/provider') {
      assert.ok(!req.headers.referer || req.headers.referer===broker+'/')
      const target = new URL(url.searchParams.get('redirect_uri'))
      assert.equal(target.origin,HOST)
      assert.ok(['/oauth/callback/google','/oauth/callback/huggingface'].includes(target.pathname))
      const callback = new URL(target.pathname,broker)
      callback.search = new URLSearchParams({state:url.searchParams.get('state'),code:'test-grant'})
      res.writeHead(200,{'Content-Type':'text/html'})
      return res.end('<a href="'+callback.href+'">Mock provider approval</a>')
    }
    assert.equal(url.origin,broker)
    const headers = {...req.headers}
    if (headers.origin===broker) headers.origin = HOST
    else if (headers.origin===studio) headers.origin = APP
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? Buffer.concat(chunks) : undefined
    const response = await f.request(HOST+url.pathname+url.search,{method:req.method,headers,body})
    traffic.push([req.method,url.pathname.split('/')[1],response.status,headers.origin===HOST,Boolean(headers.cookie)])
    const changed = Object.fromEntries(response.headers)
    if (changed['access-control-allow-origin']===APP) changed['access-control-allow-origin']=studio
    changed['content-security-policy'] = changed['content-security-policy'].replace('https://accounts.google.com https://huggingface.co',studio)
    if (changed.location) {
      const dest = new URL(changed.location)
      if (dest.origin===HOST) changed.location=broker+dest.pathname
      else {
        assert.ok(['https://accounts.google.com','https://huggingface.co'].includes(dest.origin))
        changed.location=studio+'/provider'+dest.search
      }
    }
    res.writeHead(response.status,changed)
    res.end(await response.text())
  }
  const server = createServer(certificate(),(req,res)=>void handle(req,res).catch(()=>res.destroy()))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.closeAllConnections(); server.close()})
  broker = 'https://localhost:'+server.address().port
  // The web pilot uses same-site subdomains. Use a separate HTTPS port on
  // localhost for the fast path and different sites for PIN fallback.
  if(sameSite){
    const editor=createServer(certificate(),(req,res)=>void handle(req,res).catch(()=>res.destroy()))
    editor.listen(0,'127.0.0.1')
    await once(editor,'listening')
    t.after(()=>{editor.closeAllConnections();editor.close()})
    studio='https://localhost:'+editor.address().port
  } else studio = 'https://127.0.0.1:'+server.address().port
  return {broker,studio}
}

for (const browserType of [chromium,firefox,webkit]) for(const fast of [false,true]) {
  test(browserType.name()+(fast?' · same-browser confirmation':' · PIN fallback')+' and OAuth callback',async t=>{
    const traffic = []
    const browser = await browserType.launch({headless:true})
    t.after(()=>browser.close())
    const pilot = environment(t)
    delete pilot.env.HF_CLIENT_SECRET
    pilot.env.HF_PUBLIC_PKCE = 'true'
    pilot.env.HF_PILOT_NAME_HASH = createHash('sha256').update('pilot').digest('base64url')
    pilot.endpoint.identity = {type:'user',name:'pilot'}
    const {broker,studio} = await loopback(t,pilot,traffic,fast)
    const context = await browser.newContext({viewport:{width:320,height:680},ignoreHTTPSErrors:true})
    context.setDefaultTimeout(5500)
    await context.route('**/*',route=>[broker,studio].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort())
    const client = await context.newPage()
    await client.goto(studio)
    for (const provider of ['google','huggingface']) {
      const tab = await context.newPage()
      try {
        const started = await client.evaluate(async({broker,provider,fast})=>{
          const session = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
            .replaceAll('/','_').replaceAll('+','-').slice(0,43)
          window.api = async action=>fetch(broker+'/v1/'+action,{method:'POST',credentials:fast&&action==='start'?'include':'omit',
            redirect:'error',mode:'cors',cache:'no-store',referrerPolicy:'no-referrer',
            headers:{'Content-Type':'application/json'},body:JSON.stringify({session,provider})})
          return (await window.api('start')).json()
        },{broker,provider,fast})
        assert.equal(new URL(started.url).origin,HOST)
        await tab.goto(broker+new URL(started.url).pathname)
        assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
        const input=tab.getByLabel('8-digit code from Studio')
        if(fast) {
          assert.equal(await input.count(),0)
          await tab.getByText(/Continue only if you just requested/).waitFor()
        } else await input.fill(started.code)
        await tab.getByRole('button').click()
        await tab.getByText('Mock provider approval').click()
        await tab.getByText('Account authorized').waitFor()
        const status = await client.evaluate(async()=>{
          const response = await window.api('token')
          const {accessToken,expiresIn} = await response.json()
          const valid = typeof accessToken==='string' && accessToken.length>=12 && expiresIn>0
          return [response.status,valid,(await window.api('disconnect')).status]
        })
        assert.deepEqual(status,[200,true,204])
      } catch {
        // Do not log identifiers or request bodies in a failed run.
        assert.fail('Browser flow interrupted at '+JSON.stringify(traffic))
      } finally { await tab.close() }
    }
    t.diagnostic('Tested '+browser.version())
  })
}
