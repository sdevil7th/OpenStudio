// Bundled Studio, independent browser profiles and a temporary SQLite
// database. All actions stay on 127.0.0.1. No local artist data is touched.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {serveRoom} from './server.mjs'
import {handoff} from './handoff.mjs'

const engines=createRequire(new URL('../../frontend/package.json',import.meta.url))('playwright')
const bundle=process.argv.slice(2).find(value=>!value.startsWith('--'))??'frontend/dist-web'
const races=process.argv.includes('--showcase-races')
const move=process.argv.includes('--handoff')
assert(!(races&&(move||process.argv.includes('--restart'))),'Run showcase races separately from restart or handoff')
const restart=move||process.argv.includes('--restart')
const button=(page,name)=>page.getByRole('button',{name,exact:true})
const click=(page,name)=>button(page,name).click()
const scenario=races?' private submission and selection races':' private room profile, shared release, moderator and erase'
for (const name of ['chromium','webkit','firefox']) test(name+scenario,async t=>{
  const folder=restart?mkdtempSync(join(tmpdir(),'studio-private-room-')):undefined
  const path=folder?join(folder,'check.sqlite'):':memory:'
  let db=new DatabaseSync(path),server
  t.after(async()=>{
    try{await server?.close()}finally{
      if(db.isOpen)db.close()
      if(folder)rmSync(folder,{recursive:true,force:true})
    }
  })
  server=await serveRoom({enabled:true,db,dist:bundle})
  async function reopen(){
    const {port}=new URL(server.origin)
    await server.close()
    server=undefined
    db.close()
    db=new DatabaseSync(path)
    server=await serveRoom({enabled:true,db,dist:bundle,port:Number(port)})
    assert.equal(new URL(server.origin).port,port)
  }
  const browser=await engines[name].launch({headless:true})
  t.after(()=>browser.close())
  const faults=[]
  const api=server.origin+'/private-room/v1'
  assert.equal((await fetch(api,{method:'POST',headers:{Origin:'http://bad.invalid','Content-Type':'application/json'},body:'{}'})).status,403)
  assert.equal((await fetch(api,{method:'POST',headers:{Origin:server.origin,'Content-Type':'application/json'},body:' '.repeat(8193)})).status,413)
  assert.equal((await fetch(api)).status,404)
  let recovery,artistRecovery
  async function member(handle,role='member',returning=false) {
    const context=await browser.newContext({serviceWorkers:'block',viewport:{width:handle==='listener'?320:850,height:760}})
    await context.route('**/*',route=>{
      if (new URL(route.request().url()).origin===server.origin) return route.continue()
      faults.push('external request')
      return route.abort()
    })
    const page=await context.newPage()
    page.on('pageerror',e=>faults.push(e.name))
    page.setDefaultTimeout(6000)
    await page.goto(server.origin)
    await click(page,'Artist preview')
    if (handle==='artist'){
      await page.getByLabel('Artist name',{exact:true}).fill('artist')
      await page.getByLabel('Release title').fill('Local test')
      await page.getByLabel('Public listening link').fill('https://soundcloud.com/room/trial')
      await click(page,'Save preview')
    }
    await click(page,'Room')
    if(returning){
      await click(page,'Sign in')
      return page
    }
    if(handle==='artist'&&move) artistRecovery=await page.getByLabel('New recovery code',{exact:true}).inputValue()
    if(handle==='listener'&&restart) recovery=await page.getByLabel('New recovery code',{exact:true}).inputValue()
    await page.getByLabel('Single-use invitation').fill(server.issue(role))
    await page.getByLabel('Handle',{exact:true}).fill(handle)
    await page.getByLabel('Artist name',{exact:true}).fill(handle)
    await page.getByLabel(/I will share/).check()
    await page.getByLabel(/I saved my new/).check()
    await click(page,'Join private room')
    await button(page,'Refresh').waitFor()
    return page
  }
  const moderator=await member('moderator','moderator')
  await click(moderator,'Open showcase')
  await button(moderator,'Close showcase').waitFor()
  const artist=await member('artist')
  await artist.getByText('Share saved preview with members').click()
  await artist.getByLabel(/I have permission/).check()
  await click(artist,'Share in private room')
  await button(artist,'Unpublish').waitFor()
  if(races){
    await verifyShowcaseRaces({db,api,artist,moderator,listener:await member('listener')})
    assert.deepEqual(faults,[])
    return
  }
  artist.once('dialog',d=>d.accept())
  await click(artist,'Submit to showcase')
  await button(artist,'Withdraw entry').waitFor()
  let other=await member('listener')
  assert.equal(await other.getByText('Submitted for review').count(),0)
  await moderator.getByLabel('Room feed').selectOption('submitted')
  await click(moderator,'Feature entry')
  await button(moderator,'Remove selection').waitFor()
  await other.getByLabel('Room feed').selectOption('showcase')
  await other.getByText('Curator selection').waitFor()
  await other.getByLabel('Room feed').selectOption('all')
  await click(artist,'Withdraw entry')
  await button(artist,'Submit to showcase').waitFor()
  await click(other,'Refresh')
  await other.getByText('Curator selection').waitFor({state:'hidden'})
  await click(other,'Follow')
  await button(other,'Unfollow').waitFor()
  await click(other,'Add to playlist')
  await button(other,'Remove from playlist').waitFor()
  await other.getByLabel('Room comment').fill('Private room check')
  await click(other,'Add comment')
  await other.getByText(/@listener · Private room check/).waitFor()
  assert(await other.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await artist.getByLabel('Room feed').selectOption('mine')
  const activity=artist.getByRole('region',{name:'Room activity'})
  await activity.getByText('Links 1 · Followers 1 · Likes 0 · Comments 1').waitFor()
  await activity.getByText(/@listener · Private room check/).waitFor()
  await activity.getByText('Replies · 1 unread').waitFor()
  const perLink=artist.getByLabel('Private link activity')
  await perLink.waitFor()
  assert.match(await perLink.innerText(),/Replies 1 · Unread 1/)
  await artist.evaluate(()=>window.dispatchEvent(new Event('offline')))
  await activity.waitFor({state:'hidden'})
  await perLink.waitFor({state:'hidden'})
  await artist.getByText(/Room details hidden/).waitFor()
  await click(artist,'Refresh')
  await activity.getByText('Replies · 1 unread').waitFor()
  await artist.evaluate(()=>{
    const now=Date.now
    try {
      Date.now=()=>now()+2*86400000
      window.dispatchEvent(new Event('pageshow'))
    } finally { Date.now=now }
  })
  await activity.waitFor({state:'hidden'})
  await button(artist,'My removals and appeals').waitFor()
  await click(artist,'Refresh')
  await activity.getByText('Replies · 1 unread').waitFor()
  await click(artist,'Mark shown replies as read')
  await perLink.filter({hasText:'Replies 1 · Unread 0'}).waitFor()
  await activity.getByText('Replies · 0 unread').waitFor()
  await click(artist,'Refresh')
  await activity.getByText('Replies · 0 unread').waitFor()
  await artist.getByLabel('Room feed').selectOption('all')
  await activity.waitFor({state:'hidden'})
  await other.locator('article details summary').first().click()
  await click(other,'Send report')
  await other.getByText('Report sent for private review.').waitFor()
  await click(moderator,'Review reports')
  const quota=route=>route.request().postDataJSON().type==='feed'?
    route.fulfill({status:429,body:'{}'}):route.fallback()
  await moderator.route(api,quota)
  moderator.once('dialog',d=>d.accept())
  await click(moderator,'Remove item')
  await moderator.getByText('No pending reports.').waitFor()
  await moderator.getByText(/Report reviewed. Refresh/).waitFor()
  await moderator.unroute(api,quota)
  await click(other,'Refresh')
  await other.getByText('No matching links.').waitFor()
  await click(artist,'My removals and appeals')
  await artist.getByLabel('Reason for appeal').fill('Original local demonstration')
  await click(artist,'Submit appeal')
  await artist.getByText(/Awaiting independent review/).waitFor()
  await click(moderator,'Review appeals')
  await moderator.getByText('No eligible appeals on this page.').waitFor()
  const reviewer=await member('secondmod','moderator')
  await click(reviewer,'Review appeals')
  await reviewer.getByText(/Artist explanation · Original local demonstration/).waitFor()
  reviewer.once('dialog',d=>d.accept())
  await click(reviewer,'Restore item')
  await reviewer.getByText('Restored in this room.').waitFor()
  await click(other,'Refresh')
  await button(other,'Remove from playlist').waitFor()
  await click(artist,'My removals and appeals')
  await artist.getByText(/Restored after appeal · 1/).waitFor()
  async function useRecovery(page){
    try{
      await page.getByLabel('Current recovery code').fill(recovery)
      await page.getByLabel(/I saved my new/).check()
      await click(page,'Sign in with recovery code')
    }catch{throw Error('Cannot submit the synthetic recovery form.')}
  }
  const expired='The session or code expired. Use your latest recovery code.'
  if(restart){
    await reopen()
    const prior=other
    other=await member('listener','member',true)
    const next=await other.getByLabel('New recovery code',{exact:true}).inputValue()
    assert(Boolean(next&&recovery&&next!==recovery))
    await useRecovery(other)
    await button(other,'Remove from playlist').waitFor()
    await button(other,'Unfollow').waitFor()
    await other.getByText(/@listener · Private room check/).waitFor()
    await click(prior,'Refresh')
    await prior.getByText(expired).waitFor()
    assert.equal(await prior.locator('article').count(),0)
    const reused=await member('listener','member',true)
    await useRecovery(reused)
    await reused.getByText(expired).waitFor()
    recovery=next
  }
  await other.getByText('Profile, data and account').click()
  other.once('dialog',d=>d.accept('listener'))
  await click(other,'Delete room account')
  await button(other,'Join private room').waitFor()
  if(restart){
    await reopen()
    const deleted=await member('listener','member',true)
    await useRecovery(deleted)
    await deleted.getByText(expired).waitFor()
    await click(artist,'Refresh')
    await artist.getByLabel('Room feed').selectOption('mine')
    await activity.getByText('Links 1 · Followers 0 · Likes 0 · Comments 0').waitFor()
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check,'ok')
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0)
    t.diagnostic('Two host restarts, independent recovery, expired sessions and erasure verified')
  }
  if(move){
    const old=server
    const retired=db
    const next=join(folder,'second.sqlite')
    handoff(path,next)
    const response=await fetch(old.origin+'/private-room/v1',{method:'POST',
      headers:{Origin:old.origin,'Content-Type':'application/json'},body:'{"type":"me"}'})
    assert.equal(response.status,503)
    const fresh=new DatabaseSync(next)
    try {
      server=await serveRoom({enabled:true,db:fresh,dist:bundle})
      db=fresh
    }catch(error){fresh.close();throw error}
    try{
      assert.notEqual(server.origin,old.origin)
      const gone=await member('listener','member',true)
      await useRecovery(gone)
      await gone.getByText(expired).waitFor()
      const recovered=await member('artist','member',true)
      recovery=artistRecovery
      await useRecovery(recovered)
      await button(recovered,'Unpublish').waitFor()
      await recovered.getByLabel('Room feed').selectOption('mine')
      await recovered.getByText('Links 1 · Followers 0 · Likes 0 · Comments 0').waitFor()
      await click(recovered,'My removals and appeals')
      await recovered.getByText(/Restored after appeal · 1/).waitFor()
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
      t.diagnostic('Second loopback host, retired prior host, artist recovery, appeal history and erasure verified')
      // Reusing an erased handle must not confer the previous session's
      // playlist, replies, role or authority to edit a new project.
      const peer=await member('listener')
      await button(peer,'Follow').waitFor()
      await button(peer,'Add to playlist').waitFor()
      await peer.getByLabel('Search room').fill('@ARTIST')
      await click(peer,'Refresh')
      await peer.getByText('Search changed.',{exact:false}).waitFor({state:'hidden'})
      await button(peer,'Follow').waitFor()
      await recovered.getByText('Private bands',{exact:true}).click()
      await click(recovered,'Check bands and invites')
      await click(recovered,'Start private band')
      await recovered.getByLabel('Room handle').fill('@listener')
      await recovered.getByLabel('Band role').selectOption('editor')
      await click(recovered,'Invite to band')
      await button(recovered,'Revoke invitation for @listener').waitFor()
      await peer.getByText('Private bands',{exact:true}).click()
      await click(peer,'Check bands and invites')
      await click(peer,'Join band')
      await peer.getByLabel('Band status').selectOption('Recording')
      await peer.getByLabel('Band status').locator('option:checked').filter({hasText:'Recording'}).waitFor({state:'attached'})
      await click(recovered,'Refresh bands')
      await button(recovered,'Remove member @listener').waitFor()
      assert.equal(await recovered.getByLabel('Band status').inputValue(),'Recording')
      recovered.once('dialog',d=>d.accept())
      await click(recovered,'Remove member @listener')
      await button(recovered,'Remove member @listener').waitFor({state:'hidden'})
      await peer.getByLabel('Band status').selectOption('Mixing')
      await peer.getByText(/Band membership, invitation or status changed/).waitFor()
      assert.equal(await peer.getByLabel('Band status').count(),0)
      await click(recovered,'Refresh bands')
      assert.equal(await recovered.getByLabel('Band status').inputValue(),'Recording')
      await click(peer,'Refresh')
      await button(peer,'Follow').waitFor()
      // Two independent sessions can post together. A later reply must
      // survive a "mark shown" action prepared before that reply existed.
      const extra=await member('secondlistener')
      const reply=async(page,text)=>{
        await page.getByLabel('Room comment').fill(text)
        await click(page,'Add comment')
        await page.locator('article').getByText(text,{exact:false}).waitFor()
      }
      await Promise.all([reply(peer,'First profile response'),reply(extra,'Other profile response')])
      const inbox=recovered.getByRole('region',{name:'Room activity'})
      await click(recovered,'Refresh')
      await inbox.getByText('Replies · 2 unread').waitFor()
      await inbox.getByText(/@listener · First profile response/).waitFor()
      await inbox.getByText(/@secondlistener · Other profile response/).waitFor()
      await reply(extra,'Arrived during review')
      await click(recovered,'Mark shown replies as read')
      await inbox.getByText('Replies · 1 unread').waitFor()
      await inbox.getByText(/@secondlistener · Arrived during review/).waitFor()
      await extra.getByText('Profile, data and account').click()
      extra.once('dialog',d=>d.accept('secondlistener'))
      await click(extra,'Delete room account')
      await button(extra,'Join private room').waitFor()
      await click(recovered,'Refresh')
      await inbox.getByText('Replies · 0 unread').waitFor()
      await inbox.getByText('Links 1 · Followers 0 · Likes 0 · Comments 1').waitFor()
      assert.equal(await inbox.getByText(/secondlistener/).count(),0)
      recovered.once('dialog',d=>d.accept())
      await click(recovered,'Unpublish')
      await recovered.getByText('No matching links.').waitFor()
      await click(peer,'Refresh')
      await peer.getByText('No matching links.').waitFor()
      assert.equal(await peer.locator('article').count(),0)
      await peer.getByText('Profile, data and account').click()
      peer.once('dialog',d=>d.accept('listener'))
      await click(peer,'Delete room account')
      await button(peer,'Join private room').waitFor()
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
      t.diagnostic('Fresh membership, revocation, stale status refusal, concurrent replies, erasure and withdrawal verified on the new host')
    }finally{await old.close();retired.close()}
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM artists').get().n,3)
  assert.deepEqual(faults,[])
})

// Hold one request after the actual UI confirmation while another session
// commits. Every response still comes from the real temporary SQLite host.
async function verifyShowcaseRaces({db,api,artist,moderator,listener}){
  const confirm=(page,label)=>{
    page.once('dialog',dialog=>dialog.accept())
    return click(page,label)
  }
  const submit=()=>confirm(artist,'Submit to showcase')
  const close=()=>confirm(moderator,'Close showcase')
  const select=()=>click(moderator,'Feature entry')
  const withdraw=()=>click(artist,'Withdraw entry')
  const feed=page=>page.getByLabel('Room feed')
  const response=(page,type)=>page.waitForResponse(r=>r.url()===api&&r.request().postDataJSON().type===type)
  async function delayed(page,type,action,other,expected){
    let failure,held=false
    await page.route(api,async route=>{
      if(route.request().postDataJSON().type===type){
        held=true
        try{await other()}catch(error){failure=error}
      }
      await route.continue()
    },{times:1})
    const [result]=await Promise.all([response(page,type),action()])
    if(failure)throw failure
    assert(held)
    assert.equal(result.status(),expected)
  }
  async function open(){
    await click(moderator,'Open showcase')
    await button(moderator,'Close showcase').waitFor()
    await click(artist,'Refresh')
    await button(artist,'Submit to showcase').waitFor()
  }
  async function receive(){
    await submit()
    await button(artist,'Withdraw entry').waitFor()
    await feed(moderator).selectOption('submitted')
    await button(moderator,'Feature entry').waitFor()
  }
  async function empty(){
    for(const table of ['entries','entry_reviews'])
      assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0)
    if(!await button(artist,'Export my room data').isVisible())
      await artist.getByText('Profile, data and account').click()
    const [result]=await Promise.all([response(artist,'export'),click(artist,'Export my room data')])
    const {data}=await result.json()
    assert.deepEqual(data.entries,[])
    assert.equal(data.releases.length,1)
    assert.equal(data.releaseActivity.length,1)
    const [mine]=await Promise.all([response(artist,'feed'),feed(artist).selectOption('mine')])
    const {rows}=await mine.json()
    assert.equal(rows.length,1)
    assert.equal(rows[0].entry,undefined)
    await listener.getByLabel('Search room').fill('Local test')
    const [search]=await Promise.all([response(listener,'feed'),click(listener,'Refresh')])
    const found=await search.json()
    assert.equal(found.rows.length,1)
    assert.equal(found.rows[0].entry,undefined)
    assert.equal(found.rows[0].receipt,undefined)
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
  }

  await delayed(artist,'enterCall',submit,async()=>{
    await close()
    await button(moderator,'Open showcase').waitFor()
  },404)
  await artist.getByText(/showcase or your entry changed/).waitFor()
  await empty()
  await open()
  await delayed(moderator,'closeCall',close,async()=>{
    await submit()
    await button(artist,'Withdraw entry').waitFor()
  },200)
  await button(moderator,'Open showcase').waitFor()
  await empty()
  await open()
  await receive()
  await delayed(moderator,'feature',select,async()=>{
    await withdraw()
    await button(artist,'Submit to showcase').waitFor()
  },404)
  await moderator.getByText(/Selection unavailable/).waitFor()
  await empty()
  await click(moderator,'Refresh')
  await button(moderator,'Close showcase').waitFor()
  await receive()
  await delayed(artist,'retractEntry',withdraw,async()=>{
    await select()
    await button(moderator,'Remove selection').waitFor()
  },200)
  await button(artist,'Submit to showcase').waitFor()
  await empty()
  for(const [page,filter] of [[moderator,'submitted'],[listener,'showcase']]){
    const [result]=await Promise.all([response(page,'feed'),feed(page).selectOption(filter)])
    assert.deepEqual((await result.json()).rows,[])
  }
  await close()
  await button(moderator,'Open showcase').waitFor()
  for(const table of ['submission_intents','showcase'])
    assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0)
}
