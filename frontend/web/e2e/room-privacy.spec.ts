import {expect,test} from '@playwright/test'

// The standalone build cannot turn on a room. Only this isolated browser
// fixture supplies the opt-in host marker and an intercepted metadata route.
// Prevent a service worker from taking ownership of synthetic requests in
// WebKit. The separate SQLite host check exercises the real HTTP route.
test.use({serviceWorkers:'block'})

test('room moderation remains available after feed exhaustion and expires on wake',async({page})=>{
  await page.setViewportSize({width:320,height:700})
  const button=(name:string)=>page.getByRole('button',{name,exact:true}).first()
  const sent:string[]=[]
  const actor={id:'local-editor',artist:'Editor',handle:'editor',bio:'',role:'moderator'}
  let resolved=false
  await page.route('**/private-room/v1',route=>{
    const command=route.request().postDataJSON()
    sent.push(command.type)
    switch(command.type){
      case 'me':return route.fulfill({json:{actor}})
      case 'feed':return route.fulfill({status:429,json:{}})
      case 'queue':return route.fulfill({json:{validFor:300000,rows:resolved?[]:[
        {id:7,reason:'rights',subject:{owner:'member',title:'Private test entry'}}]}})
      case 'review':resolved=true;return route.fulfill({json:{}})
      default:return route.abort()
    }
  })
  await page.goto('/')
  await button('Artist preview').click()
  await expect(button('Room')).toHaveCount(0)
  expect(sent).toEqual([])
  await page.reload()
  await page.evaluate(()=>{
    const meta=document.createElement('meta')
    meta.name='openstudio-private-room'
    meta.content='enabled'
    document.head.append(meta)
    sessionStorage.setItem('openstudio-room-session-v1','synthetic-session')
  })
  await button('Artist preview').click()
  await button('Room').click()
  await expect(page.getByText(/Room usage limit/)).toBeVisible()
  await button('Review reports').click()
  const entry=page.getByText(/Private test entry/)
  await expect(entry).toBeVisible()
  await page.evaluate(()=>{
    const now=Date.now
    try {
      Date.now=()=>now()+300001
      window.dispatchEvent(new Event('pageshow'))
    } finally {Date.now=now}
  })
  await expect(entry).toHaveCount(0)
  await button('Review reports').click()
  await expect(entry).toBeVisible()
  page.once('dialog',dialog=>dialog.accept())
  await button('Remove item').click()
  await expect(page.getByText(/Report reviewed. Refresh/)).toBeVisible()
  await expect(page.getByText('No pending reports.')).toBeVisible()
  expect(sent.filter(item=>item==='review')).toHaveLength(1)
  expect(await page.getByRole('dialog').evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1)
})

test('a band invitation and a copy fallback expire independently, stale roles and removed links retire the view',async({page})=>{
  await page.setViewportSize({width:320,height:700})
  const button=(name:string)=>page.getByRole('button',{name,exact:true}).first()
  const link='https://example.invalid/private'
  const row={id:'piece',owner:'author',title:'Private sample',credits:'Fixture',tags:'loop',link,
    profile:{id:'peer',artist:'Peer',handle:'peer',bio:''},following:false,likes:0,marks:[],comments:[]}
  const sent:string[]=[]
  let invited=true,denied=false
  await page.route('**/private-room/v1',route=>{
    const command=route.request().postDataJSON()
    sent.push(command.type)
    switch(command.type){
      case 'me':return route.fulfill({json:{actor:{id:'me',artist:'Artist',handle:'member',bio:'',role:'member'}}})
      case 'feed':return route.fulfill({json:{validFor:300000,rows:[row],next:0,blocked:[]}})
      case 'bands':{
        if(command.action==='phase')return route.fulfill({status:409,json:{}})
        const group={band:'membership',handle:'owner',role:'editor'}
        return route.fulfill({json:{validFor:60000,bands:[invited?
          {...group,revision:3,expires:Date.now()+60000}:{...group,revision:4,phase:'Mixing',members:[]}]}})
      }
      case 'verifyLink':return denied?route.fulfill({status:404,json:{}}):route.fulfill({json:{link,validFor:30000}})
      default:return route.abort()
    }
  })
  await page.goto('/')
  await page.evaluate(()=>{
    const meta=document.createElement('meta')
    meta.name='openstudio-private-room'
    meta.content='enabled'
    document.head.append(meta)
    sessionStorage.setItem('openstudio-room-session-v1','synthetic-session')
    // No real clipboard access in this test.
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined})
  })
  const wake=(elapsed:number)=>page.evaluate(ms=>{
    const now=Date.now
    try{
      Date.now=()=>now()+ms
      window.dispatchEvent(new Event('pageshow'))
    } finally {Date.now=now}
  },elapsed)
  await button('Artist preview').click()
  await button('Room').click()
  await expect(button('Sign out')).toBeVisible()
  const bands=page.getByText('Private bands',{exact:true})
  await bands.click()
  await button('Check bands and invites').click()
  await expect(button('Join band')).toBeVisible()
  await wake(60001)
  await expect(button('Join band')).toHaveCount(0)
  await expect(page.getByText(/Band details expired/)).toBeVisible()
  invited=false
  await button('Check bands and invites').click()
  await page.getByLabel('Band status').selectOption('Rehearsing')
  await expect(page.getByText(/Band membership, invitation or status changed/)).toBeVisible()
  await expect(page.getByLabel('Band status')).toHaveCount(0)
  await expect(button('Copy link')).toHaveCount(0)
  await button('Refresh').click()
  await button('Copy link').click()
  const fallback=page.getByLabel('Verified room link')
  await expect(fallback).toHaveValue(link)
  await wake(30001)
  await expect(fallback).toHaveCount(0)
  denied=true
  await button('Copy link').click()
  await expect(page.getByText(/Link expired, removed or no longer visible/)).toBeVisible()
  await expect(fallback).toHaveCount(0)
  await expect(bands).toHaveCount(0)
  await expect(button('Copy link')).toHaveCount(0)
  expect(sent).toEqual(['me','feed','bands','bands','bands','feed','verifyLink','verifyLink'])
})

test('offline inbox, lost curator access and expired account require fresh room checks',async({page})=>{
  const button=(name:string)=>page.getByRole('button',{name,exact:true}).first()
  const requests:string[]=[]
  let unread=true,expired=false
  await page.route('**/private-room/v1',route=>{
    const command=route.request().postDataJSON()
    const actor={id:'host',artist:'Host',handle:'host',bio:'',role:'moderator'}
    if(command.type==='me')return route.fulfill({json:{actor}})
    if(command.type!=='feed')return route.abort()
    requests.push(command.filter)
    if(expired)return route.fulfill({status:401,json:{}})
    if(command.filter==='submitted')return route.fulfill({status:403,json:{}})
    const call={id:'call',theme:'Original tracks',curator:actor.id,expires:Date.now()+300000}
    const recent=unread?[{receipt:'r',unread:1,title:'Private fixture',body:'Private inbox message',handle:'peer'}]:[]
    const activity={links:1,followers:0,likes:0,comments:recent.length,unread:recent.length,recent}
    return route.fulfill({json:{validFor:300000,rows:[],next:0,blocked:[],call,
      ...(command.filter==='mine'&&{activity})}})
  })
  await page.goto('/')
  await page.evaluate(()=>{
    const meta=document.createElement('meta')
    meta.name='openstudio-private-room'
    meta.content='enabled'
    document.head.append(meta)
    sessionStorage.setItem('openstudio-room-session-v1','synthetic-session')
  })
  await button('Artist preview').click()
  await button('Room').click()
  const filter=page.getByLabel('Room feed')
  await expect(filter).toBeVisible()
  await filter.selectOption('mine')
  const privateText=page.getByText(/Private inbox message/)
  await expect(privateText).toBeVisible()
  await expect(page.getByText(/Last checked .*on this device/)).toBeVisible()
  await page.evaluate(()=>window.dispatchEvent(new Event('offline')))
  await expect(privateText).toHaveCount(0)
  await expect(button('Mark shown replies as read')).toHaveCount(0)
  await expect(page.getByText(/Room details hidden/)).toBeVisible()
  expect(requests).toEqual(['all','mine'])
  unread=false
  await button('Refresh').click()
  await expect(page.getByText('No comments yet.')).toBeVisible()
  await expect(privateText).toHaveCount(0)
  await filter.selectOption('submitted')
  await expect(page.getByText(/You no longer curate this showcase/)).toBeVisible()
  await expect(filter).toHaveValue('all')
  await expect(page.getByRole('option',{name:'Submissions'})).toHaveCount(0)
  await expect(page.getByRole('region',{name:'Room activity'})).toHaveCount(0)
  expired=true
  await button('Refresh').click()
  await expect(page.getByText(/The session or code expired/)).toBeVisible()
  await expect(button('Sign out')).toHaveCount(0)
  expect(await page.evaluate(()=>sessionStorage.getItem('openstudio-room-session-v1'))).toBeNull()
  expect(requests).toEqual(['all','mine','mine','submitted','all'])
})

test('compact private replies keep separate drafts and retry IDs, then retire a withdrawn link',async({page})=>{
  await page.setViewportSize({width:320,height:670})
  const rows=['First','Second'].map(id=>({id,owner:'peer',title:id,credits:'Demo',tags:'loop',
    link:'https://example.invalid/'+id,profile:{id:'peer',artist:'Peer',handle:'peer',bio:''},
    following:false,likes:0,marks:[],comments:[]}))
  const sent:{id:string;request:string;body:string}[]=[]
  await page.route('**/private-room/v1',route=>{
    const c=route.request().postDataJSON()
    if(c.type==='me')return route.fulfill({json:{actor:{id:'self',artist:'Artist',handle:'local',bio:'',role:'member'}}})
    if(c.type==='feed')return route.fulfill({json:{validFor:300000,rows,next:0,blocked:[]}})
    if(c.type==='comment'){
      sent.push(c)
      return route.fulfill({status:sent.length===1?503:200,json:{}})
    }
    return route.abort()
  })
  await page.goto('/')
  await page.evaluate(()=>{
    const meta=document.createElement('meta')
    meta.name='openstudio-private-room'
    meta.content='enabled'
    document.head.append(meta)
    sessionStorage.setItem('openstudio-room-session-v1','synthetic-session')
  })
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).first().click()
  await click('Artist preview')
  await click('Room')
  const first=page.getByRole('article',{name:'First'})
  const second=page.getByRole('article',{name:'Second'})
  const a=first.getByLabel('Room comment'),b=second.getByLabel('Room comment')
  await a.fill('First draft')
  await b.fill('Second draft')
  await expect(a).toHaveValue('First draft')
  await second.getByRole('button',{name:'Add comment'}).click()
  await expect(second).toHaveCount(0)
  await click('Refresh')
  await expect(b).toHaveValue('Second draft')
  await second.getByRole('button',{name:'Add comment'}).click()
  await expect(b).toHaveValue('')
  await expect(a).toHaveValue('First draft')
  expect(sent).toHaveLength(2)
  expect(sent[0]).toEqual(sent[1])
  expect(sent[1]).toMatchObject({id:'Second',body:'Second draft'})
  const gone=rows.shift()!
  await click('Refresh')
  await expect(first).toHaveCount(0)
  rows.push({...gone,owner:'new'})
  await click('Refresh')
  await expect(a).toHaveValue('')
  expect(sent).toHaveLength(2)
})

test('compare only visible owned releases on demand without posting references, retire results on storage change and offline',async({page})=>{
  const {versionKey}=await import('../releaseVersions')
  await page.setViewportSize({width:320,height:700})
  const actor={id:'author',handle:'artist',artist:'Studio',bio:'',role:'member'}
  const release={artist:actor.artist,title:'One',link:'https://soundcloud.com/studio/one'}
  const owner={id:'shown',owner:actor.id,title:release.title,link:release.link,credits:'',tags:'',profile:actor,following:false,
    comments:[],likes:2,marks:[],activity:{likes:2,comments:0,unread:0}}
  const activity={likes:2,comments:0,unread:0,links:1,followers:0,recent:[]}
  const sent:string[]=[]
  await page.route('**/private-room/v1',route=>{
    const command=route.request().postDataJSON()
    sent.push(JSON.stringify(command))
    if(command.type==='me')return route.fulfill({json:{actor}})
    if(command.type!=='feed')return route.abort()
    const mine=command.filter==='mine'
    return route.fulfill({json:{validFor:300000,rows:mine?[owner,{...owner,id:'wrong',owner:'other',title:'Other'}]:[],
      next:0,blocked:[],...(mine&&{activity})}})
  })
  await page.goto('/')
  await page.evaluate(({key,release})=>{
    const meta=document.createElement('meta')
    meta.name='openstudio-private-room'
    meta.content='enabled'
    document.head.append(meta)
    sessionStorage.setItem('openstudio-room-session-v1','test-session')
    localStorage.setItem(key,JSON.stringify([{at:1,release},{at:2,release:{...release,title:'Hidden local title'},projectStamp:'f'.repeat(64)}]))
  },{key:versionKey,release})
  const button=(name:string)=>page.getByRole('button',{name,exact:true}).first()
  await button('Artist preview').click()
  await button('Room').click()
  const compare=button('Compare links on this device')
  const feed=page.getByLabel('Room feed')
  await expect(feed).toBeEnabled()
  await expect(compare).toHaveCount(0)
  await feed.selectOption('mine')
  await expect(compare).toBeEnabled()
  const local=page.getByRole('region',{name:'Local release comparison'})
  await expect(local.getByRole('listitem')).toHaveCount(0)
  const count=sent.length
  await compare.click()
  await expect(local.getByRole('listitem')).toHaveCount(1)
  await expect(local).toContainText('One · Matching release details. No project linked.')
  await expect(local).not.toContainText('Hidden local title')
  await page.evaluate(key=>{
    const rows=JSON.parse(localStorage.getItem(key)!)
    rows[0].projectStamp='b'.repeat(64)
    localStorage.setItem(key,JSON.stringify(rows))
    window.dispatchEvent(new StorageEvent('storage',{key}))
  },versionKey)
  await expect(local.getByRole('listitem')).toHaveCount(0)
  await compare.click()
  await expect(local).toContainText('Matching details, different project or revision.')
  await expect(local).not.toContainText('b'.repeat(64))
  await button('Hide comparison').click()
  await expect(local.getByRole('listitem')).toHaveCount(0)
  await compare.click()
  await expect(local.getByRole('listitem')).toHaveCount(1)
  await page.evaluate(()=>window.dispatchEvent(new Event('offline')))
  await expect(local).toHaveCount(0)
  expect(sent).toHaveLength(count)
  expect(sent.join(' ')).not.toMatch(/projectStamp|Hidden local title|b{64}|f{64}/)
})

test('a showcase requires a current host and refreshes artist consent after a stale withdrawal',async({page})=>{
  await page.setViewportSize({width:320,height:694})
  let token='',entered=false
  const submitted:string[]=[]
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).first().click()
  await page.route('**/private-room/v1',route=>{
    const c=route.request().postDataJSON()
    const actor={id:'self',artist:'Artist',handle:'local',bio:'',role:'member'}
    const call={id:'showcase',theme:'Original tracks',curator:'another',expires:Date.now()+30000,intent:token,myEntry:entered?{state:'pending',review:'c'.repeat(64)}:null}
    if(c.type==='me')return route.fulfill({json:{actor}})
    if(c.type==='feed')return route.fulfill({json:{validFor:30000,call,next:0,blocked:[],rows:[
      {id:'audio',owner:'self',title:'Test',profile:actor,credits:'Writer',tags:'loop',link:'https://example.invalid/test',
        entry:entered?'pending':undefined,comments:[],marks:[],likes:0}]}})
    submitted.push(c.intent)
    if(c.type==='enterCall'){entered=true;token='b'.repeat(36);return route.fulfill({json:{}})}
    if(c.type==='retractEntry')return route.fulfill({status:409,json:{}})
    return route.abort()
  })
  await page.goto('/')
  await page.evaluate(()=>{
    const meta=document.createElement('meta')
    meta.name='openstudio-private-room'
    meta.content='enabled'
    document.head.append(meta)
    sessionStorage.setItem('openstudio-room-session-v1','synthetic-session')
  })
  await click('Artist preview')
  await click('Room')
  await expect(page.getByText(/Update the room host/)).toBeVisible()
  await expect(page.getByRole('button',{name:'Submit to showcase'})).toHaveCount(0)
  token='a'.repeat(36)
  await click('Refresh')
  let title=''
  page.once('dialog',async d=>{title=d.message();await d.dismiss()})
  await click('Submit to showcase')
  expect(title).toContain('I have permission')
  expect(title).toContain('Original tracks')
  expect(title).toContain('https://example.invalid/test')
  expect(submitted).toEqual([])
  // A blocking consent dialog can outlive the feed's relative lease.
  await page.evaluate(()=>{
    const original=window.confirm,now=Date.now
    window.confirm=()=>{
      Date.now=()=>now()+60000
      window.confirm=original
      return true
    }
  })
  await click('Submit to showcase')
  await expect(page.getByText(/Showcase details expired/)).toBeVisible()
  expect(submitted).toEqual([])
  await click('Refresh')
  page.once('dialog',d=>d.accept())
  await click('Submit to showcase')
  await click('Withdraw entry')
  await expect(page.getByText(/showcase or your entry changed/)).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(0)
  expect(submitted).toEqual(['a'.repeat(36),'b'.repeat(36)])
})

test('showcase selection requires moderator and receipt, then retires revoked access without replay',async({page})=>{
  let receipt=''
  const sent:unknown[]=[]
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).first().click()
  const actor={id:'host',artist:'Curator',handle:'moderator',bio:'',role:'member'}
  const owner={id:'author',artist:'Band',handle:'owner',bio:''}
  await page.route('**/private-room/v1',route=>{
    const c=route.request().postDataJSON()
    if(c.type==='me')return route.fulfill({json:{actor}})
    if(c.type==='feed')return route.fulfill({json:{validFor:60000,next:0,blocked:[],
      call:{id:'call',theme:'Original tracks',curator:actor.id,expires:Date.now()+60000},
      rows:[{id:'entry',owner:owner.id,profile:owner,entry:'pending',receipt,title:'Private application',
        link:'https://example.invalid/one',credits:'',tags:'',comments:[],marks:[],likes:0}]}})
    sent.push(c)
    return route.fulfill({status:403,json:{}})
  })
  await page.goto('/')
  const open=async()=>{
    await page.evaluate(()=>{
      const meta=document.createElement('meta')
      meta.name='openstudio-private-room'
      meta.content='enabled'
      document.head.append(meta)
      sessionStorage.setItem('openstudio-room-session-v1','synthetic-session')
    })
    await click('Artist preview')
    await click('Room')
    await expect(page.getByRole('article')).toHaveCount(1)
  }
  receipt='a'.repeat(36)
  await open()
  const feature=page.getByRole('button',{name:'Feature entry'})
  await expect(feature).toHaveCount(0)
  await expect(page.getByLabel('Room feed').locator('option[value="submitted"]')).toHaveCount(0)
  actor.role='moderator'
  receipt=''
  await page.reload()
  await open()
  await expect(feature).toHaveCount(0)
  receipt='b'.repeat(36)
  await click('Refresh')
  await feature.click()
  await expect(page.getByText(/Selection unavailable/)).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(0)
  expect(sent).toEqual([{type:'feature',call:'call',id:'entry',receipt,on:true}])
})

test('review my entry checks hidden submissions without clearing search, or offering another link',async({page})=>{
  await page.setViewportSize({width:320,height:694})
  const actor={id:'self',artist:'Artist',handle:'local',bio:'',role:'member'}
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).first().click()
  const review='a'.repeat(64),id='b'.repeat(36),intent='c'.repeat(36)
  const requests:unknown[]=[]
  let state:'pending'|'hidden'|null='pending'
  await page.route('**/private-room/v1',route=>{
    const c=route.request().postDataJSON()
    if(c.type==='me')return route.fulfill({json:{actor}})
    if(c.type==='feed'){
      const call={id:'showcase',theme:'Original tracks',curator:'another',expires:Date.now()+30000,
        myEntry:state?{review,state}:null,intent:state?undefined:'d'.repeat(36)}
      return route.fulfill({json:{validFor:30000,call,next:1,blocked:[],rows:[
        {id:'another',owner:'self',title:'Second link',profile:actor,credits:'Writer',tags:'loop',
          link:'https://example.invalid/test',comments:[],marks:[],likes:0}]}})
    }
    requests.push(c)
    if(c.type==='reviewEntry')return route.fulfill({json:{validFor:30000,state,id,call:'showcase',owner:actor.id,intent,
      ...(state==='pending'?{title:'Older track',link:'https://example.invalid/'+id}:{})}})
    if(c.type==='retractEntry'){state=null;return route.fulfill({json:{}})}
    return route.abort()
  })
  await page.goto('/')
  await page.evaluate(()=>{
    const meta=document.createElement('meta')
    meta.name='openstudio-private-room'
    meta.content='enabled'
    document.head.append(meta)
    sessionStorage.setItem('openstudio-room-session-v1','synthetic-session')
  })
  await click('Artist preview')
  await click('Room')
  await expect(page.getByText('Your entry · Submitted for review')).toBeVisible()
  const search=page.getByRole('textbox',{name:'Search room'})
  await search.fill('Second')
  await click('Refresh')
  await expect(page.getByRole('article',{name:'Second link'})).toBeVisible()
  await expect(page.getByRole('button',{name:'Submit to showcase'})).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Withdraw entry'})).toHaveCount(0)
  expect(requests).toEqual([])
  await click('Review my entry')
  await expect(page.getByText(/Older track/)).toBeVisible()
  await expect(search).toHaveValue('Second')
  await expect(page.getByRole('button',{name:'Withdraw entry'})).toBeEnabled()
  expect(requests).toEqual([{type:'reviewEntry',call:'showcase',review}])
  state='hidden'
  await click('Refresh')
  await expect(page.getByText(/Older track/)).toHaveCount(0)
  await click('Review my entry')
  await expect(page.getByText(/This link is hidden/)).toBeVisible()
  await click('Withdraw entry')
  await expect(page.getByRole('button',{name:'Submit to showcase'})).toBeEnabled()
  expect(requests).toEqual([{type:'reviewEntry',call:'showcase',review},{type:'reviewEntry',call:'showcase',review},
    {type:'retractEntry',call:'showcase',id,intent}])
})

test('room history reads only this page’s owned totals and drops late file reads on refresh',async({page})=>{
  await page.setViewportSize({width:320,height:694})
  const actor={id:'4eec600e-9f12-4e65-98ce-cf5fac051789',artist:'Signed in',handle:'local',bio:'',role:'member'}
  const first={id:'c1a6ff4a-9fa3-492c-a218-d5e17f38f7b3',title:'First',credits:'Writer',tags:'loop',
    link:'https://soundcloud.com/studio/first',expires:null}
  const second={...first,id:'5d527273-c2e9-4c79-bc6c-d6705e4cce37',title:'Hidden historical song',
    link:'https://soundcloud.com/studio/hidden'}
  const file={profile:{id:actor.id,bio:'Unknown profile'},releases:[first,second],
    comments:[{body:'Private old comment'}],activity:{links:2,comments:8,likes:10},
    releaseActivity:[{track:second.id,likes:7,comments:6,unread:4,expires:null},
      {track:first.id,likes:3,comments:2,unread:1,expires:null}]}
  const sent:string[]=[]
  await page.route('**/private-room/v1',route=>{
    const c=route.request().postDataJSON()
    sent.push(JSON.stringify(c))
    if(c.type==='me')return route.fulfill({json:{actor}})
    if(c.type!=='feed')return route.abort()
    const mine=c.filter==='mine'
    const row={...first,owner:actor.id,profile:actor,comments:[],marks:[],likes:2,activity:{likes:1,comments:0,unread:0}}
    return route.fulfill({json:{validFor:300000,next:0,blocked:[],rows:mine?[row]:[],activity:mine?
      {likes:1,comments:0,unread:0,links:1,followers:0,recent:[]}:undefined}})
  })
  await page.clock.install()
  await page.goto('/')
  await page.evaluate(()=>{
    const meta=document.createElement('meta')
    meta.name='openstudio-private-room'
    meta.content='enabled'
    document.head.append(meta)
    sessionStorage.setItem('openstudio-room-session-v1','synthetic-session')
  })
  const button=(name:string)=>page.getByRole('button',{name,exact:true}).first()
  await button('Artist preview').click()
  await button('Room').click()
  await page.getByLabel('Room feed').selectOption('mine')
  const history=page.locator('details').filter({has:page.getByText('Compare with a room export',{exact:true})}).last()
  await history.locator('summary').click()
  const read=async(data:unknown,background=false)=>{
    const chosen=page.waitForEvent('filechooser')
    await button('Choose room export').click()
    const picker=await chosen
    if(background){
      await page.evaluate(()=>{
        Object.defineProperty(document,'hidden',{configurable:true,value:true})
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await expect(history).toHaveCount(0)
      await page.evaluate(()=>{
        Reflect.deleteProperty(document,'hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      })
    }
    await picker.setFiles({name:'studio-room-data.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  }
  const baseline=sent.length
  await read({...file,profile:{id:second.id}})
  await expect(history.getByRole('alert')).toBeVisible()
  await read(file)
  await expect(history.getByRole('listitem')).toHaveCount(1)
  const totals=history.getByRole('group',{name:'Matched link totals'})
  const item=history.getByRole('listitem')
  for(const part of [totals,item]){
    await expect(part).toContainText('File · Likes 3 · Replies 2')
    await expect(part).toContainText('Last room check · Likes 1 · Replies 0')
  }
  await expect(totals).toContainText('Difference from file · Likes -2 · Replies -2')
  expect(await totals.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  await expect(page.locator('body')).not.toContainText('Private old comment')
  await expect(page.locator('body')).not.toContainText('Hidden historical song')
  await expect(page.locator('body')).not.toContainText('Unknown profile')
  await button('Clear comparison').click()
  await expect(totals).toHaveCount(0)
  await expect(history.getByRole('listitem')).toHaveCount(0)
  expect(sent).toHaveLength(baseline)
  const deferRead=()=>page.evaluate(()=>{
    document.documentElement.removeAttribute('data-history-read')
    const original=File.prototype.arrayBuffer
    File.prototype.arrayBuffer=async function(){
      File.prototype.arrayBuffer=original
      const bytes=await original.call(this)
      document.documentElement.setAttribute('data-history-read','pending')
      await new Promise<void>(resolve=>window.addEventListener('finish-history',()=>resolve(),{once:true}))
      return bytes
    }
  })
  await deferRead()
  await read(file)
  await expect(button('Reading counts…')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-history-read','pending')
  await button('Refresh').click()
  await expect(button('Choose room export')).toBeEnabled()
  const releaseRead=()=>page.evaluate(async()=>{
    window.dispatchEvent(new Event('finish-history'))
    await new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
  })
  await releaseRead()
  await expect(history.getByRole('listitem')).toHaveCount(0)
  await expect(totals).toHaveCount(0)
  expect(sent).toHaveLength(baseline+1)
  await read(file,true)
  await expect(button('Discard selection')).toBeVisible()
  await expect(history).toHaveCount(0)
  expect(sent).toHaveLength(baseline+1)
  await button('Refresh').click()
  await expect(history.getByRole('listitem')).toHaveCount(0)
  await button('Compare selected export').click()
  await expect(history).toContainText('File · Likes 3 · Replies 2')
  await expect(history.getByRole('listitem')).toBeVisible()
  expect(sent).toHaveLength(baseline+2)
  // A hung file provider must not block this page. The pending picker and
  // the asynchronous read share one deadline, including time spent hidden.
  await deferRead()
  await read(file,true)
  await expect(button('Discard selection')).toBeVisible()
  await page.clock.fastForward(45000)
  await button('Refresh').click()
  await button('Compare selected export').click()
  await expect(page.locator('html')).toHaveAttribute('data-history-read','pending')
  await expect(button('Reading counts…')).toBeVisible()
  await page.clock.fastForward(16000)
  await expect(history.getByRole('alert')).toContainText('Selection expired')
  await expect(button('Choose room export')).toBeEnabled()
  await read({...file,profile:{id:second.id}})
  await expect(history.getByRole('alert')).toContainText('Could not read counts')
  await releaseRead()
  await expect(history.getByRole('alert')).toContainText('Could not read counts')
  await expect(totals).toHaveCount(0)
  // A suspended read also expires on pageshow without firing its timer.
  await deferRead()
  await read(file)
  await expect(page.locator('html')).toHaveAttribute('data-history-read','pending')
  await page.evaluate(()=>{
    const now=Date.now
    Date.now=()=>now()+61000
    window.dispatchEvent(new Event('pageshow'))
  })
  await expect(history.getByRole('alert')).toContainText('Selection expired')
  await read(file)
  await expect(totals).toBeVisible()
  await releaseRead()
  await expect(totals).toBeVisible()
  await expect(history.getByRole('alert')).toHaveCount(0)
  expect(sent).toHaveLength(baseline+3)
  // A frozen WebView can defer timers. Check the selection clock both on
  // return and after a slow read, even if this five-minute page is valid.
  await read(file,true)
  await expect(button('Discard selection')).toBeVisible()
  await page.evaluate(()=>{
    const now=Date.now
    Date.now=()=>now()+61000
    window.dispatchEvent(new Event('pageshow'))
  })
  await expect(button('Discard selection')).toHaveCount(0)
  await button('Refresh').click()
  await history.locator('summary').click()
  await page.evaluate(()=>{
    const original=File.prototype.arrayBuffer
    File.prototype.arrayBuffer=async function(){
      const bytes=await original.call(this)
      const now=Date.now
      Date.now=()=>now()+61000
      return bytes
    }
  })
  await read(file)
  await expect(history.getByRole('alert')).toContainText('Selection expired')
  await expect(history.getByRole('listitem')).toHaveCount(0)
  expect(sent).toHaveLength(baseline+4)
  expect(sent.join(' ')).not.toMatch(/Unknown profile|Private old comment|Hidden historical song/)
})

test('reserved withdrawal remains possible after quota, without a feed or a link',async({page})=>{
  await page.setViewportSize({width:320,height:700})
  const button=(name:string)=>page.getByRole('button',{name,exact:true}).first()
  const actor={id:'owner',artist:'Local',handle:'local',bio:'',role:'member'}
  const sent:{type:string;receipt?:string}[]=[]
  let receipt=''
  await page.route('**/private-room/v1',route=>{
    const c=route.request().postDataJSON()
    sent.push(c)
    if(c.type==='me')return route.fulfill({json:{actor}})
    if(c.type==='feed')return route.fulfill({status:429,json:{}})
    if(c.type==='reviewWithdrawal'){
      receipt=String(Date.now()+30000)+'.'+String(sent.length).repeat(64)
      return route.fulfill({json:{state:'hidden',validFor:30000,receipt}})
    }
    if(c.type==='confirmWithdrawal')return route.fulfill({json:{}})
    return route.abort()
  })
  await page.goto('/')
  await page.evaluate(()=>{
    const meta=document.createElement('meta')
    meta.name='openstudio-private-room'
    meta.content='enabled'
    document.head.append(meta)
    sessionStorage.setItem('openstudio-room-session-v1','synthetic-session')
  })
  await button('Artist preview').click()
  await button('Room').click()
  await expect(page.getByText(/Room usage limit/)).toBeVisible()
  const review=button('Review showcase withdrawal')
  const confirm=button('Confirm withdrawal')
  await review.click()
  await expect(page.getByText('Your only entry · Link hidden')).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(0)
  await expect(page.getByRole('region',{name:'Showcase withdrawal'}).getByRole('link')).toHaveCount(0)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await button('Cancel withdrawal').click()
  await review.click()
  await expect(confirm).toBeEnabled()
  await page.evaluate(()=>{
    const now=Date.now
    try {
      Date.now=()=>now()+30001
      window.dispatchEvent(new Event('pageshow'))
    } finally {Date.now=now}
  })
  await expect(confirm).toHaveCount(0)
  await expect(page.getByText(/Withdrawal review expired/)).toBeVisible()
  await review.click()
  await confirm.click()
  await expect(page.getByText('Showcase entry withdrawn. The shared link is unchanged.')).toBeVisible()
  expect(sent.map(c=>c.type)).toEqual(['me','feed','reviewWithdrawal','reviewWithdrawal','reviewWithdrawal','confirmWithdrawal'])
  expect(sent[5]).toEqual({type:'confirmWithdrawal',receipt})
})

for(const state of ['hidden','none'] as const)test('status-only withdrawal retires a previously reviewed off-page link on '+state,async({page})=>{
  await page.setViewportSize({width:320,height:700})
  const actor={id:'owner',artist:'Local',handle:'local',bio:'',role:'member'}
  const button=(name:string)=>page.getByRole('button',{name,exact:true}).first()
  const title='Previously visible entry',link='https://example.invalid/off-page'
  const receipt=String(Date.now()+30000)+'.'+'c'.repeat(64)
  const requests:unknown[]=[]
  await page.route('**/private-room/v1',route=>{
    const c=route.request().postDataJSON()
    if(c.type==='me')return route.fulfill({json:{actor}})
    if(c.type==='feed')return route.fulfill({json:{validFor:30000,blocked:[],rows:[],next:1,
      call:{id:'showcase',theme:'Original tracks',curator:'other',expires:Date.now()+30000,
        myEntry:{state:'pending',review:'a'.repeat(64)}}}})
    if(c.type==='reviewEntry')return route.fulfill({json:{owner:actor.id,validFor:30000,
      state:'pending',id:'b'.repeat(36),intent:'d'.repeat(36),call:'showcase',title,link}})
    requests.push(c)
    if(c.type==='reviewWithdrawal')return route.fulfill({json:state==='none'?{state}:{state,validFor:30000,receipt}})
    if(c.type==='confirmWithdrawal')return route.fulfill({json:{}})
    return route.abort()
  })
  await page.goto('/')
  await page.evaluate(()=>{
    const meta=document.createElement('meta')
    meta.name='openstudio-private-room'
    meta.content='enabled'
    document.head.append(meta)
    sessionStorage.setItem('openstudio-room-session-v1','synthetic-session')
  })
  await button('Artist preview').click()
  await button('Room').click()
  await button('Review my entry').click()
  await expect(page.locator('body')).toContainText(title)
  await expect(page.locator('body')).toContainText(link)
  await expect(button('Withdraw entry')).toBeEnabled()
  await button('Review showcase withdrawal').click()
  await expect(page.getByText(state==='none'?'No current showcase entry for this account.':'Your only entry · Link hidden')).toBeVisible()
  await expect(page.locator('body')).not.toContainText(title)
  await expect(page.locator('body')).not.toContainText(link)
  await expect(button('Review my entry')).toHaveCount(0)
  await expect(button('Withdraw entry')).toHaveCount(0)
  await expect(button('Submit to showcase')).toHaveCount(0)
  expect(requests).toEqual([{type:'reviewWithdrawal'}])
  if(state==='hidden'){
    await button('Confirm withdrawal').click()
    await expect(page.getByText('Showcase entry withdrawn. The shared link is unchanged.')).toBeVisible()
    expect(requests).toEqual([{type:'reviewWithdrawal'},{type:'confirmWithdrawal',receipt}])
  }else await expect(button('Confirm withdrawal')).toHaveCount(0)
})

for(const event of ['pagehide','offline'])test('room restoration interrupted by '+event+' requires explicit reconnect',async({page})=>{
  const sent:string[]=[]
  const button=(name:string)=>page.getByRole('button',{name,exact:true}).first()
  await page.route('**/private-room/v1',async route=>{
    const {type}=route.request().postDataJSON()
    sent.push(type)
    if(sent.length===1)await page.evaluate(event=>{
      window.dispatchEvent(new Event(event))
      window.dispatchEvent(new Event(event==='pagehide'?'pageshow':'online'))
    },event)
    if(type==='me')return route.fulfill({json:{actor:{id:'test',artist:'Fixture',handle:'member',bio:''}}})
    if(type==='feed')return route.fulfill({json:{validFor:300000,rows:[],next:0,blocked:[]}})
    return route.abort()
  })
  await page.goto('/')
  await page.evaluate(()=>{
    const meta=document.createElement('meta')
    meta.name='openstudio-private-room'
    meta.content='enabled'
    document.head.append(meta)
    sessionStorage.setItem('openstudio-room-session-v1','synthetic-session')
  })
  await button('Artist preview').click()
  await button('Room').click()
  const reconnect=button('Reconnect to room')
  await expect(reconnect).toBeEnabled()
  expect(sent).toEqual(['me'])
  await expect(page.getByText('@member')).toHaveCount(0)
  await reconnect.click()
  await expect(page.getByLabel('Room feed')).toBeEnabled()
  expect(sent).toEqual(['me','me','feed'])
})

test('expired room restoration cannot abort the one-use recovery response',async({page})=>{
  const sent:string[]=[]
  const button=(name:string)=>page.getByRole('button',{name,exact:true}).first()
  await page.route('**/private-room/v1',async route=>{
    const {type}=route.request().postDataJSON()
    sent.push(type)
    if(type==='me')return route.fulfill({status:401,json:{}})
    if(type==='recover'){
      await page.evaluate(()=>{
        window.dispatchEvent(new Event('pagehide'))
        window.dispatchEvent(new Event('pageshow'))
      })
      return route.fulfill({json:{token:'new-synthetic-session',actor:{id:'test',artist:'Fixture',handle:'member',bio:''}}})
    }
    if(type==='feed')return route.fulfill({json:{validFor:300000,rows:[],next:0,blocked:[]}})
    return route.abort()
  })
  await page.goto('/')
  await page.evaluate(()=>{
    const meta=document.createElement('meta')
    meta.name='openstudio-private-room'
    meta.content='enabled'
    document.head.append(meta)
    sessionStorage.setItem('openstudio-room-session-v1','synthetic-session')
  })
  await button('Artist preview').click()
  await button('Room').click()
  await expect(page.getByText(/The session or code expired/)).toBeVisible()
  await button('Sign in').click()
  await page.getByLabel('Current recovery code').fill('private-fixture')
  await page.getByLabel(/I saved my new recovery code/).check()
  await button('Sign in with recovery code').click()
  await expect(page.getByLabel('Room feed')).toBeEnabled()
  expect(sent).toEqual(['me','recover','feed'])
  expect(await page.evaluate(()=>sessionStorage.getItem('openstudio-room-session-v1'))).toBe('new-synthetic-session')
})

test('losing the first feed after identity succeeds offers Refresh without signing in again',async({page})=>{
  const sent:string[]=[]
  const button=(name:string)=>page.getByRole('button',{name,exact:true}).first()
  await page.route('**/private-room/v1',async route=>{
    const {type}=route.request().postDataJSON()
    sent.push(type)
    if(type==='me')return route.fulfill({json:{actor:{id:'test',artist:'Fixture',handle:'member',bio:''}}})
    if(type!=='feed')return route.abort()
    if(sent.length===2)await page.evaluate(()=>window.dispatchEvent(new Event('offline')))
    return route.fulfill({json:{validFor:300000,rows:[],next:0,blocked:[]}})
  })
  await page.goto('/')
  await page.evaluate(()=>{
    const meta=document.createElement('meta')
    meta.name='openstudio-private-room'
    meta.content='enabled'
    document.head.append(meta)
    sessionStorage.setItem('openstudio-room-session-v1','synthetic-session')
  })
  await button('Artist preview').click()
  await button('Room').click()
  await expect(page.getByText(/Connection interrupted\. Refresh/)).toBeVisible()
  await expect(button('Reconnect to room')).toHaveCount(0)
  await button('Refresh').click()
  await expect(page.getByLabel('Room feed')).toBeEnabled()
  expect(sent).toEqual(['me','feed','feed'])
})
