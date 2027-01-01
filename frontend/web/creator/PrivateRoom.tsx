import { LocalComparison, useRoomHistory } from './LocalComparison'
import type { LocalActivity } from './localActivity'
import { BandPanel,type BandResponse } from './BandPanel'
import {copyOnClick,limited,remaining,type Deadline} from './roomLease'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { newCode } from '../sync/private'
import { Cover } from './Library'
import { kitContent, metadata, previewKey, restorePreview, type Preview, type Release } from './releases'

type Actor={id:string;handle:string;artist:string;bio:string;role:'member'|'moderator'}
type Track=Omit<Release,'artist'> & {activity?:{likes:number;comments:number;unread:number};entry?:'featured'|'pending';receipt?:string;decided?:number;expires?:number;id:string;owner:string;profile:Omit<Actor,'role'>;following:boolean;likes:number;marks:string[]
  comments:{id:string;author:string;handle:string;body:string}[]}
type Activity={links:number;followers:number;likes:number;comments:number;unread:number;recent:{receipt:string;unread:number;title:string;body:string;handle:string}[]}
type EntryState='featured'|'pending'|'hidden'
type Withdrawal={state:EntryState;receipt:string}
type OwnedEntry={id:string;owner:string;call:string;state:EntryState;intent:string;title?:string;link?:string}
type Feed={validFor:number;activity?:Activity;call?:{id:string;intent?:string;theme:string;curator:string;expires:number;myEntry?:{state:EntryState;review:string}|null};rows:Track[];next:number;blocked:{id:string;handle:string}[]}
type Case={id:number;reason:string;subject?:{owner:string;title?:string;link?:string;body?:string}}
type Command={type:string;[key:string]:unknown}
type Queue={rows:Case[]}
type Removal={id:number;reasons:string;title?:string;link?:string;body?:string;message?:string;decision?:'uphold'|'restore'}
type Decisions={rows:Removal[];restored?:number}
type Access={actor:Actor;token:string}
const cache='openstudio-room-session-v1'
const interruptedRequest='Connection interrupted.'
function currentPermit(value:unknown):value is string{
  return typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value)
}
const errors:Record<number,string>={
  400:'Review the fields and permissions.',401:'The session or code expired. Use your latest recovery code.',
  403:'This action is restricted.',404:'This item is no longer visible. Refresh the room.',
  409:'Handle, artist or link conflict. Check the saved preview and refresh.',
  413:'This request is too large.',429:'Room usage limit reached. Try again later.',
  503:'Room unavailable. Sharing requires an active moderation team.',507:'The room reached a storage limit.',
}
export function roomEnabled() {
  return typeof document!=='undefined' && location.hostname==='127.0.0.1' && location.protocol==='http:' &&
    !!document.querySelector('meta[name="openstudio-private-room"][content="enabled"]')
}
function saved() {
  try {return sessionStorage.getItem(cache)??''} catch {return ''}
}
function remember(value:string) {
  try {if(value)sessionStorage.setItem(cache,value);else sessionStorage.removeItem(cache)}
  catch { /* A private browser may retain this session only until the panel closes. */ }
}
function Report({id,send}:{id:string;send:(c:Command)=>void}) {
  const [reason,set]=useState('spam')
  return <details>
    <summary>Report</summary>
    <div className="artist-row">
      <select aria-label="Reason" value={reason} onChange={e=>set(e.target.value)}>
        <option value="spam">Spam</option><option value="harassment">Harassment</option>
        <option value="rights">Rights concern</option><option value="misleading">Misleading link</option><option value="other">Other</option>
      </select>
      <button onClick={()=>send({type:'report',release:id,reason})}>Send report</button>
    </div>
  </details>
}

export function PrivateRoom({preview,download,local}:{local?:LocalActivity;preview:Preview|null;download:(body:string)=>Promise<void>}) {
  const [actor,setActor]=useState<Actor>()
  const token=useRef(saved())
  const hasSession=!!token.current
  const [busy,working]=useState(false)
  const [message,report]=useState('')
  const [returning,recover]=useState(false)
  const [next,replace]=useState(newCode)
  const [theme,setTheme]=useState('Original tracks')
  const [filter,choose]=useState('all')
  const [search,find]=useState('')
  const [feed,setFeed]=useState<Feed & Deadline & {query:string;checked:number;reviewed?:OwnedEntry}>()
  const history=useRoomHistory(actor,filter==='mine'&&feed?.activity&&search===feed.query?feed:undefined)
  const [manual,reveal]=useState<Deadline & {row:Track}>()
  const [withdrawal,reviewedWithdrawal]=useState<Withdrawal & Deadline>()
  const [safety,setSafety]=useState<Deadline>()
  const [queue,inspect]=useState<Case[]>()
  const [decisions,showDecisions]=useState<Decisions>()
  const [appeals,showAppeals]=useState<Decisions>()
  const [approval,approve]=useState(false)
  const [days,expiry]=useState(0)
  // Only visible rows in this account can own a draft. Keep its retry ID
  // through a network failure, never reuse it after the body is edited.
  const [comments,write]=useState<Map<string,{owner:string;body:string;request:string}>>(()=>new Map())
  function draft(row:Track,body:string){
    const request=crypto.randomUUID()
    write(current=>{
      const next=new Map(current)
      if(body)next.set(row.id,{owner:row.owner,body,request})
      else next.delete(row.id)
      return next
    })
  }
  const operation=useRef<AbortController|undefined>(undefined)

  function hideSafety(){
    reviewedWithdrawal(undefined);setSafety(undefined);inspect(undefined);showDecisions(undefined);showAppeals(undefined)
  }
  function hidePrivateRows(){
    setFeed(undefined);hideSafety();reveal(undefined)
    choose(current=>current==='showcase'||current==='submitted'?'all':current)
  }
  function clear() {
    expiry(0);hideSafety();reveal(undefined)
    remember('');token.current='';setActor(undefined);setFeed(undefined);inspect(undefined)
    write(new Map());find('');choose('all');approve(false);replace(newCode());showDecisions(undefined);showAppeals(undefined)
  }
  async function call<T>(command:Command):Promise<T> {
    if (!roomEnabled()) throw Error('Private room disabled.')
    const signal=operation.current?.signal
    const response=await fetch('/private-room/v1',{method:'POST',credentials:'omit',mode:'same-origin',
      // Explicit origin avoids a null Origin on same-origin WebKit/Firefox
      // POST requests. No page path, query or fragment travels.
      redirect:'error',cache:'no-store',referrerPolicy:'origin',signal,
      headers:{'Content-Type':'application/json',...(token.current?{Authorization:'Bearer '+token.current}:{})},
      body:JSON.stringify(command)})
    signal?.throwIfAborted()
    if(!response.ok) {
      if(response.status===401 && token.current) clear()
      if(command.type==='confirmWithdrawal'&&[404,409].includes(response.status))
        throw Error('Withdrawal expired or the entry changed. Review your showcase withdrawal again.')
      if((command.type==='enterCall'||command.type==='reviewEntry'||command.type==='retractEntry')&&[404,409].includes(response.status))
        throw Error('The showcase or your entry changed. Refresh to review it before trying again.')
      if(command.type==='feature'&&[403,404,409].includes(response.status))
        throw Error('Selection unavailable. Refresh to check your curator role and the latest entry.')
      if(command.type==='bands'&&[403,404,409].includes(response.status))
        throw Error('Band membership, invitation or status changed. Refresh the room and check bands again.')
      if(command.type==='feed'&&command.filter==='submitted'&&response.status===403)
        throw Error('You no longer curate this showcase. Refresh Discover to see available links.')
      if(command.type==='verifyLink'&&response.status===404)
        throw Error('Link expired, removed or no longer visible. Refresh the room.')
      throw Error(errors[response.status]??'Room unavailable.')
    }
    const data=await response.json()
    signal?.throwIfAborted()
    return data as T
  }
  async function run(fn:(signal:AbortSignal)=>Promise<void>) {
    if(operation.current)return
    const life=operation.current=new AbortController()
    working(true);report('')
    const timer=window.setTimeout(()=>life.abort(),15000)
    try {await fn(life.signal)}
    catch(e){
      if(operation.current!==life)return
      hidePrivateRows()
      report(life.signal.aborted?interruptedRequest:e instanceof Error?e.message:'Check the private room connection.')
    }
    finally {window.clearTimeout(timer);if(operation.current===life){operation.current=undefined;working(false)}}
  }
  async function refresh(before=0,choice=filter,query=search) {
    hideSafety();reveal(undefined)
    const page=await timed<Feed>({type:'feed',before,filter:choice,search:query})
    if(!page.call&&(choice==='showcase'||choice==='submitted'))choose('all')
    write(previous=>new Map([...previous].filter(([id,item])=>
      page.rows.some(row=>row.id===id&&row.owner===item.owner))))
    setFeed({...page,query,checked:Date.now()})
  }
  async function timed<T>(command:Command) {
    const started=performance.now(),wall=Date.now()
    const page=await call<T & {validFor:number}>(command)
    if(document.hidden)throw Error('Room details hidden. Refresh to check access.')
    return {...page,...limited(wall,started,page.validFor,command.type==='verifyLink'?30000:300000)}
  }
  function copy(row:Track) {
    void run(async()=>{
      reveal(undefined)
      const signal=operation.current!.signal
      function check(limit:Deadline) {
        signal.throwIfAborted()
        if(!feed || remaining(feed)<=0 || remaining(limit)<=0 || document.hidden)
          throw Error('Room details expired. Refresh before copying.')
      }
      const verified=timed<{link:string}>({type:'verifyLink',id:row.id}).then(page=>{
        check(page)
        if(page.link!==row.link)throw Error('The link changed. Refresh before copying.')
        return page
      })
      const payload=verified.then(page=>{check(page);return row.link})
      void payload.catch(()=>{})
      const writing=copyOnClick(payload)
      const interrupted=new Promise<boolean>(done=>signal.addEventListener('abort',()=>done(false),{once:true}))
      const [page,written]=await Promise.all([verified,Promise.race([writing,interrupted])])
      check(page)
      if(written)report('Link copied.')
      else reveal({wall:page.wall,monotonic:page.monotonic,row})
    })
  }
  async function cases(after=0) {
    const page=await timed<Queue>({type:'queue',after})
    hideSafety();setSafety({wall:page.wall,monotonic:page.monotonic})
    inspect(page.rows)
  }
  async function review(kind:'decisions'|'appealQueue',after=0) {
    const page=await timed<Decisions>({type:kind,after})
    hideSafety();setSafety({wall:page.wall,monotonic:page.monotonic})
    if(kind==='decisions') showDecisions(page)
    else showAppeals(page)
  }
  // Closing the sheet also closes the in-flight authorization window.
  useLayoutEffect(()=>()=>{operation.current?.abort();operation.current=undefined},[])
  function reconnect(){
    if(!token.current||document.hidden)return
    void run(async signal=>{
      const {actor}=await call<{actor:Actor}>({type:'me'})
      signal.throwIfAborted()
      if(document.hidden)throw Error('Room hidden. Reconnect to check access.')
      setActor(actor)
      await refresh()
    })
  }
  // Do not retry a retired session automatically on pageshow or reconnect.
  useEffect(()=>{reconnect()},[])

  // Expiry and visibility guards must be active by the first paint. A
  // restored WebView can dispatch pageshow before passive effects run.
  useLayoutEffect(()=>{
    if(!manual)return
    const expire=()=>reveal(undefined)
    const timer=setTimeout(expire,Math.max(0,remaining(manual)))
    const wake=()=>{if(remaining(manual)<=0)expire()}
    window.addEventListener('pageshow',wake)
    wake()
    return ()=>{clearTimeout(timer);window.removeEventListener('pageshow',wake)}
  },[manual])

  useLayoutEffect(()=>{
    // Protect the saved session while its first identity request is pending.
    // A new join or recovery can consume a one-time code and must settle.
    if(!actor&&!hasSession)return
    const invalidate=()=>{
      operation.current?.abort()
      hidePrivateRows()
      report(actor?'Room details hidden. Refresh to check access and new replies.':'Room hidden. Reconnect to check access.')
    }
    const available=()=>Math.min(...[feed,safety].map(limit=>limit?remaining(limit):Infinity))
    const wake=()=>{if(document.hidden||available()<=0)invalidate()}
    const timer=feed||safety?setTimeout(invalidate,Math.max(0,available())):undefined
    document.addEventListener('visibilitychange',wake)
    window.addEventListener('pageshow',wake)
    wake()
    window.addEventListener('offline',invalidate)
    window.addEventListener('pagehide',invalidate)
    return ()=>{
      clearTimeout(timer)
      document.removeEventListener('visibilitychange',wake)
      window.removeEventListener('pageshow',wake)
      window.removeEventListener('offline',invalidate)
      window.removeEventListener('pagehide',invalidate)
    }
  },[actor,hasSession,feed,safety])

  useLayoutEffect(()=>{
    if(!withdrawal)return
    const expire=()=>{
      reviewedWithdrawal(undefined)
      report('Withdrawal review expired. Check your showcase entry again.')
    }
    const timer=setTimeout(expire,Math.max(0,remaining(withdrawal)))
    const wake=()=>{if(remaining(withdrawal)<=0)expire()}
    window.addEventListener('pageshow',wake)
    wake()
    return ()=>{clearTimeout(timer);window.removeEventListener('pageshow',wake)}
  },[withdrawal])

  // This is an explicit, status-only safety check. It does not fetch a
  // feed page, reveal a hidden URL or depend on ordinary browsing quota.
  function checkWithdrawal(){
    void run(async()=>{
      const started=performance.now(),wall=Date.now()
      const result=await call<Withdrawal & {validFor:number}|{state:'none'}>({type:'reviewWithdrawal'})
      if(document.hidden)return
      // The status-only response has no link identity. It cannot confirm
      // that an earlier review, title, URL or retract intent is still valid.
      // Retire that page before installing the new independent receipt.
      if(feed?.call?.myEntry)hidePrivateRows()
      if(result.state==='none'){report('No current showcase entry for this account.');return}
      if(!['pending','featured','hidden'].includes(result.state)||typeof result.receipt!=='string'||
         !/^[1-9][0-9]{0,15}\.[a-f0-9]{64}$/.test(result.receipt))
        throw Error('Cannot verify this withdrawal. Check the private room host.')
      reviewedWithdrawal({state:result.state,receipt:result.receipt,...limited(wall,started,result.validFor,30000)})
    })
  }
  function confirmWithdrawal(){
    if(!withdrawal||document.hidden||remaining(withdrawal)<=0){
      reviewedWithdrawal(undefined)
      report('Withdrawal review expired. Check your showcase entry again.')
      return
    }
    void run(async()=>{
      reviewedWithdrawal(undefined)
      await call({type:'confirmWithdrawal',receipt:withdrawal.receipt})
      hidePrivateRows()
      report('Showcase entry withdrawn. The shared link is unchanged.')
    })
  }

  function send(c:Command){
    void run(async()=>{
      const result=await call<{actor?:Actor}>(c)
      if(c.type==='leave' || c.type==='erase') {clear();recover(c.type==='leave');return}
      if(result.actor)setActor(result.actor)
      if(c.type==='comment')write(current=>new Map([...current].filter(([,item])=>item.request!==c.request)))
      const confirmation=c.type==='report'?'Report sent for private review.':
        c.type==='review'?'Report reviewed.':
        c.type==='appeal'?'Appeal submitted. A different moderator must review it.':
        c.type==='decideAppeal'?(c.decision==='restore'?'Restored in this room.':'Removal upheld.'):''
      // A committed decision must never look like a failed submission when
      // the ordinary feed is out of quota. The safety queue has its own limit.
      let failed=false
      try {await refresh()}
      catch {
        failed=true
        hidePrivateRows()
      }
      if(token.current&&!operation.current?.signal.aborted){
        try {
          if(c.type==='review') await cases()
          if(c.type==='appeal') await review('decisions')
          if(c.type==='decideAppeal') await review('appealQueue')
        } catch {failed=true;hideSafety()}
      }
      report(failed?(confirmation||'Change saved.')+' Refresh to check the latest room details.':confirmation)

    })
  }
  // Confirmation may block the browser past a link, membership or call
  // deadline. Never use a stale embedded intent even for the same title.
  function currentShowcase(){
    if(!feed?.call||document.hidden||remaining(feed)<=0){
      hidePrivateRows()
      report('Showcase details expired. Refresh to check access before continuing.')
      return false
    }
    return true
  }
  function reviewEntry(){
    const showcase=feed?.call
    if(!feed||!actor||!showcase?.myEntry||showcase.curator===actor.id||!currentShowcase())return
    const review=showcase.myEntry.review
    void run(async()=>{
      const entry=await timed<OwnedEntry>({type:'reviewEntry',call:showcase.id,review})
      if(!currentShowcase())return
      if(entry.owner!==actor.id||entry.call!==showcase.id||!currentPermit(entry.intent)||
        !currentPermit(entry.id)||!['pending','featured','hidden'].includes(entry.state)||
        (entry.state!=='hidden'&&(!entry.title||!entry.link)))
        throw Error('Entry unavailable. Refresh to review it again.')
      // Preserve the original page deadline, even if the review is newer.
      setFeed({...feed,reviewed:entry,wall:Math.min(entry.wall,feed.wall),
        monotonic:Math.min(entry.monotonic,feed.monotonic)})
    })
  }
  function applyToShowcase(row:Track){
    const call=feed?.call
    if(!actor||!call||!currentPermit(call.intent)||!currentShowcase()||
       row.owner!==actor.id||row.profile.id!==actor.id||call.curator===actor.id)return
    if(row.entry){
      send({type:'retractEntry',call:call.id,intent:call.intent,id:row.id})
      return
    }
    if(call.myEntry!==null)return
    const deadline=new Date(Math.min(call.expires,row.expires??call.expires)).toLocaleString()
    if(confirm('I have permission to submit this link to “'+call.theme+'” for all private room members.\n'+
      row.title+'\n'+row.link+'\nThe curator can feature it until '+deadline+'. Submit?')&&currentShowcase())
      send({type:'enterCall',call:call.id,intent:call.intent,id:row.id,on:true})
  }
  const ownEntry=feed?.call?.myEntry
  const entryOnPage=feed?.rows.some(row=>row.owner===actor?.id&&row.entry)
  const reviewed=feed?.reviewed
  const state=reviewed?.state??ownEntry?.state
  const release=preview?.published && !preview.blocked ? metadata(preview):undefined
  return <fieldset className="artist-stack" disabled={busy}>
    <p className="artist-small">Private room · invitation only. Members on this test host can see shared links, profiles and comments. No audio or projects are uploaded.</p>
    {history.control}{history.prompt}
    {message && <p role="status" className="artist-notice">{message}
      {message===interruptedRequest && hasSession && (actor?' Refresh to check the room.':' Reconnect to check the room.')}
    </p>}
    {!actor && hasSession ? <div className="artist-row">
      <button onClick={reconnect}>Reconnect to room</button>
      <button onClick={clear}>Forget local session</button>
    </div> : !actor ? <form className="artist-stack" onSubmit={event=>{
      event.preventDefault()
      const fields=new FormData(event.currentTarget)
      void run(async()=>{
        const code=String(fields.get('code')).trim()
        const result=await call<Access>(returning?{type:'recover',code,next}:
          {type:'join',code,next,accepted:true,artist:fields.get('artist'),bio:fields.get('bio'),handle:fields.get('handle')})
        token.current=result.token;remember(result.token);setActor(result.actor);replace(newCode())
        await refresh()
      })
    }}>
      <div className="artist-row">
        <button type="button" aria-pressed={!returning} onClick={()=>recover(false)}>Join</button>
        <button type="button" aria-pressed={returning} onClick={()=>recover(true)}>Sign in</button>
      </div>
      <label>{returning?'Current recovery code':'Single-use invitation'}<input type="password" name="code" autoComplete="off" required/></label>
      {!returning && <>
        <label>Handle<input name="handle" pattern="[a-z][a-z0-9_]{2,23}" placeholder="artist_name" required maxLength={24}/></label>
        <label>Artist name<input name="artist" maxLength={60} required defaultValue={preview?.artist??''}/></label>
        <label>Bio<input name="bio" maxLength={200}/></label>
        <label className="artist-consent"><input type="checkbox" required/>I will share only music I may share, respect other members and report abuse.</label>
      </>}
      <label>New recovery code<input className="select-text" readOnly value={next}/></label>
      <p className="artist-small">Save this code privately before continuing. Signing in replaces the previous code and signs out the previous session. No email reset.</p>
      <label className="artist-consent"><input type="checkbox" required/>I saved my new recovery code.</label>
      <button className="artist-primary">{returning?'Sign in with recovery code':'Join private room'}</button>
    </form> : <>
      <div className="artist-row"><h3>@{actor.handle}</h3><button onClick={()=>send({type:'leave'})}>Sign out</button></div>
      {(!feed||ownEntry&&!entryOnPage)&&<section aria-label="Showcase withdrawal" className="artist-stack">
        {withdrawal?<div className="artist-card artist-stack">
          <strong>Your only entry · {withdrawal.state==='featured'?'Selected':withdrawal.state==='hidden'?'Link hidden':'Pending review'}</strong>
          <p>Remove it from the showcase? Your shared link stays in the room. This check expires within 30 seconds.</p>
          <div className="artist-row">
            <button onClick={()=>reviewedWithdrawal(undefined)}>Cancel withdrawal</button>
            <button className="artist-danger" onClick={confirmWithdrawal}>Confirm withdrawal</button>
          </div>
        </div>:<button onClick={checkWithdrawal}>Review showcase withdrawal</button>}
      </section>}
      {feed && <BandPanel key={actor.id} actor={actor.id} call={command=>timed<BandResponse>(command)} run={run} feed={feed}/>}
      <details>
        <summary>Profile, data and account</summary>
        <form className="artist-stack" onSubmit={e=>{
          e.preventDefault()
          const data=new FormData(e.currentTarget)
          send({type:'profile',artist:data.get('artist'),bio:data.get('bio')})
        }}>
          <label>Artist name<input name="artist" maxLength={60} required defaultValue={actor.artist}/></label>
          <label>Bio<input name="bio" maxLength={200} defaultValue={actor.bio}/></label>
          <button>Save profile</button>
        </form>
        <div className="artist-row">
          <button onClick={()=>void run(async()=>{
            const {data}=await call<{data:unknown}>({type:'export'})
            await download(JSON.stringify(data,null,2)+'\n')
          })}>Export my room data</button>
          <button className="artist-danger" onClick={()=>{
            if(prompt('Remove this private room account and its listings, comments and connections? Local projects and moderation records stay. Type your handle to confirm.')===actor.handle)
              send({type:'erase',confirm:actor.handle})
          }}>Delete room account</button>
        </div>
        {feed?.blocked.map(peer=><button key={peer.id} onClick={()=>send({type:'block',id:peer.id,on:false})}>Unblock @{peer.handle}</button>)}
      </details>
      {release && release.artist===actor.artist ? <details>
        <summary>Share saved preview with members</summary>
        <Cover release={release}/>
        <label>Keep in this room<select value={days} onChange={e=>{expiry(Number(e.target.value));approve(false)}}>
          <option value="0">Until I unpublish</option><option value="1">24 hours</option>
          <option value="7">7 days</option><option value="30">30 days</option>
        </select></label>
        {!!days&&<p>After this time, the next signed-in room request removes the link and its comments. The external recording stays online.</p>}
        <label className="artist-consent"><input type="checkbox" checked={approval} onChange={e=>approve(e.target.checked)}/>
          I have permission to share these details and this public link in the room.</label>
        <button className="artist-primary" disabled={!approval} onClick={()=>{
          approve(false)
          void run(async()=>{
            const latest=restorePreview(localStorage.getItem(previewKey))
            if(!latest?.published || latest.blocked || kitContent(latest)!==kitContent(release))
              throw Error('The saved preview changed. Review it again.')
            await call({type:'share',release,approved:true,days})
            choose('mine');find('');await refresh(0,'mine','')
          })
        }}>Share in private room</button>
      </details> : <p className="artist-small">To share, save a preview under your room artist name in My release.</p>}
      <section className="artist-stack">
        <button onClick={()=>void run(()=>review('decisions'))}>My removals and appeals</button>
        {decisions && <p>{decisions.rows.length?'Removed items on this page.':'No more removed items.'} Restored after appeal · {decisions.restored}</p>}
        {decisions?.rows.map(row=><div key={row.id} className="artist-card">
          <h4>Removed · {row.reasons}</h4>
          <p>{row.title} {row.link} {row.body}</p>
          {row.message ? <p>{row.decision==='uphold'?'Removal upheld':'Awaiting independent review'} · {row.message}</p> :
            <form className="artist-stack" onSubmit={e=>{
              e.preventDefault()
              const message=new FormData(e.currentTarget).get('explanation')
              send({type:'appeal',id:row.id,message})
            }}>
              <label>Reason for appeal<input name="explanation" required maxLength={500}/></label>
              <p className="artist-small">One appeal per removal. Independent moderators can read your explanation. Leave out private contact details.</p>
              <button>Submit appeal</button>
            </form>}
        </div>)}
        {decisions?.rows.length===20 && <button onClick={()=>void run(()=>review('decisions',decisions.rows[19].id))}>More removed items</button>}
      </section>
      {actor.role==='moderator' && <section className="artist-stack">
        <button onClick={()=>void run(()=>review('appealQueue'))}>Review appeals</button>
        {appeals && !appeals.rows.length && <p>No eligible appeals on this page.</p>}
        {appeals?.rows.map(row=><div key={row.id} className="artist-card">
          <h4>Appeal {row.id} · {row.reasons}</h4>
          <p>{row.title} {row.link} {row.body}</p>
          <p>Artist explanation · {row.message}</p>
          <div className="artist-row">
            <button onClick={()=>{
              if(confirm('Restore this item for room members?')) send({type:'decideAppeal',id:row.id,decision:'restore'})
            }}>Restore item</button>
            <button onClick={()=>{
              if(confirm('Keep this item removed and close the appeal?')) send({type:'decideAppeal',id:row.id,decision:'uphold'})
            }}>Uphold removal</button>
          </div>
        </div>)}
        {appeals?.rows.length===20 && <button onClick={()=>void run(()=>review('appealQueue',appeals.rows[19].id))}>More appeals</button>}
        <button onClick={()=>void run(()=>cases())}>Review reports</button>
        {queue && !queue.length && <p>No pending reports.</p>}
        {queue?.map(row=><div className="artist-card" key={row.id}>
          <h4>Case {row.id} · {row.reason}</h4>
          <p>{row.subject?.title} {row.subject?.link} {row.subject?.body}</p>
          <div className="artist-row">
            <button onClick={()=>send({type:'review',id:row.id,decision:'dismiss'})}>Dismiss</button>
            <button className="artist-danger" onClick={()=>{
              if(confirm('Remove this item from the room?'))send({type:'review',id:row.id,decision:'remove'})
            }}>Remove item</button>
          </div>
        </div>)}
        {queue?.length===20 && <button onClick={()=>void run(()=>cases(queue[19].id))}>More reports</button>}
      </section>}
      {feed?.call?<section className="artist-card artist-stack">
        <h3>Room showcase · {feed.call.theme}</h3>
        <p>{feed.call.curator===actor.id?'You curate this showcase and cannot submit.':ownEntry?'Withdraw your entry before submitting another link.':'Submit one link you have permission to share.'} Ends {new Date(feed.call.expires).toLocaleString()}.
          {' '}Only the artist and curator see pending entries. Withdraw from the shared link or My links. A link that expires earlier also leaves the showcase. Selections appear in this room only. No payment or rights transfer.</p>
        {ownEntry&&!entryOnPage&&feed.call.curator!==actor.id&&<>
          <strong role="status">Your entry · {state==='hidden'?'Link unavailable':state==='featured'?'Curator selection':'Submitted for review'}</strong>
          {!reviewed?<button onClick={reviewEntry}>Review my entry</button>:<>
            {reviewed.state==='hidden'?<p>This link is hidden. You can still withdraw the entry.</p>:
              <p className="break-all">{reviewed.title}<br/>{reviewed.link}</p>}
            <button onClick={()=>{
              if(reviewed.owner===actor.id&&reviewed.call===feed.call?.id&&currentShowcase())
                send({type:'retractEntry',call:reviewed.call,intent:reviewed.intent,id:reviewed.id})
            }}>Withdraw entry</button>
          </>}
        </>}
        {actor.role==='moderator'&&<button onClick={()=>{
          if(currentShowcase()&&confirm('Close this showcase and remove all submissions and selections? Shared tracks stay in the feed.')&&currentShowcase())
            send({type:'closeCall',call:feed.call!.id})
        }}>Close showcase</button>}
      </section>:feed&&actor.role==='moderator'&&<section className="artist-card artist-stack">
        <h3>Invite submissions</h3>
        <p>Open one room showcase for 14 days. The curator cannot enter.</p>
        <select aria-label="Showcase theme" value={theme} onChange={e=>setTheme(e.target.value)}>
          {['Original tracks','Instrumentals','Works in progress'].map(t=><option key={t}>{t}</option>)}
        </select>
        <button onClick={()=>send({type:'openCall',theme})}>Open showcase</button>
      </section>}
      <p className="artist-small">Private results hide when you leave this tab or after five minutes. Refresh to check access again.</p>
      <form className="artist-row" onSubmit={e=>{e.preventDefault();void run(()=>refresh())}}>
        <input aria-label="Search room" placeholder="Title, tag or @handle" maxLength={60} value={search} onChange={e=>find(e.target.value)}/>
        <select aria-label="Room feed" value={filter} onChange={e=>{
          const value=e.target.value;choose(value);void run(()=>refresh(0,value))
        }}>
          <option value="all">Discover</option><option value="following">Following</option>
          {feed?.call&&<option value="showcase">Showcase</option>}
          {actor.role==='moderator'&&feed?.call?.curator===actor.id&&<option value="submitted">Submissions</option>}
          <option value="saved">Playlist</option><option value="mine">My links</option>
        </select>
        <button>Refresh</button>
      </form>
      {feed && search!==feed.query && <p role="status">Search changed. Refresh to update the results.</p>}
      {filter==='mine' && feed?.activity && <section className="artist-card artist-stack" aria-label="Room activity">
        <h3>Room activity</h3>
        <p>Links {feed.activity.links} · Followers {feed.activity.followers} · Likes {feed.activity.likes} · Comments {feed.activity.comments}</p>
        <p className="artist-small">Across your visible links in this room. Excludes your own responses. Last checked {new Date(feed.checked).toLocaleString()} on this device.</p>
        {history.panel}
        {local&&search===feed.query&&<LocalComparison local={local} actor={actor} feed={feed}/>}
        <h4 aria-live="polite">Replies · {feed.activity.unread} unread</h4>
        {feed.activity.recent.map(item=><p className="break-all" key={item.receipt}>
          {!!item.unread && <strong className="text-sky-300">New · </strong>}
          <strong>{item.title}</strong> · @{item.handle} · {item.body}
        </p>)}
        {feed.activity.unread>0 && <button onClick={()=>send({type:'readReplies',
          ids:feed.activity!.recent.filter(row=>row.unread).map(row=>row.receipt)})}>Mark shown replies as read</button>}
        {!feed.activity.recent.length && <p>No comments yet.</p>}
      </section>}
      {feed && comments.size>0 && <p className="artist-small">Draft replies stay while their links are in these results. Changing pages or filters can clear them.</p>}
      {feed && !feed.rows.length && <p>No matching links.</p>}
      {feed?.rows.map(row=><article key={row.id} className="artist-card artist-stack" aria-label={row.title}>
        <Cover release={{...row,artist:row.profile.artist}}/>
        {row.expires&&<p>In room until {new Date(row.expires).toLocaleString()}</p>}
        {row.decided&&<p>Selection updated {new Date(row.decided).toLocaleString()}</p>}
        {row.entry&&<strong>{row.entry==='featured'?'Curator selection':'Submitted for review'}</strong>}
        {feed.call&&row.owner===actor.id&&feed.call.curator!==actor.id&&
          (row.entry||(!ownEntry&&!entryOnPage))&&
          (!currentPermit(feed.call.intent)||row.profile.id!==actor.id||(!row.entry&&ownEntry!==null)?
          <p>Update the room host and refresh before submitting or withdrawing this entry.</p>:
          <button onClick={()=>applyToShowcase(row)}>{row.entry?'Withdraw entry':'Submit to showcase'}</button>)}
        {row.entry&&feed.call?.curator===actor.id&&
          (actor.role!=='moderator'||row.owner===actor.id||row.owner!==row.profile.id||!currentPermit(row.receipt)?
          <p>Refresh to check your curator role and the latest entry before choosing.</p>:
          <button onClick={()=>{
            if(currentShowcase())send({type:'feature',call:feed.call!.id,id:row.id,receipt:row.receipt,on:row.entry!=='featured'})
          }}>{row.entry==='featured'?'Remove selection':'Feature entry'}</button>)}
        <p>@{row.profile.handle}{row.profile.bio && ' · '+row.profile.bio} · {row.likes} {row.likes===1?'like':'likes'}</p>
        {row.activity&&<p aria-label="Private link activity" className="artist-small">From others · Likes {row.activity.likes} · Replies {row.activity.comments} · Unread {row.activity.unread}</p>}
        <div className="artist-row">
          {row.owner===actor.id ? <button onClick={()=>{
            if(confirm('Unpublish this link from the room and remove its comments? The external recording stays online.'))
              send({type:'withdraw',id:row.id})
          }}>Unpublish</button> : <>
            <button onClick={()=>send({type:'follow',id:row.owner,on:!row.following})}>{row.following?'Unfollow':'Follow'}</button>
            <button onClick={()=>send({type:'block',id:row.owner,on:true})}>Block artist</button>
          </>}
          <button onClick={()=>send({type:'like',id:row.id,on:!row.marks.includes('like')})}>{row.marks.includes('like')?'Unlike':'Like'}</button>
          <button onClick={()=>send({type:'save',id:row.id,on:!row.marks.includes('save')})}>{row.marks.includes('save')?'Remove from playlist':'Add to playlist'}</button>
          <button onClick={()=>copy(row)}>Copy link</button>
        </div>
        {manual?.row===row&&<label>Clipboard unavailable. Select and copy this verified link while this field is visible.
          <input aria-label="Verified room link" readOnly value={row.link} onFocus={e=>{
            if(document.hidden||remaining(manual)<=0||remaining(feed)<=0)reveal(undefined)
            else e.currentTarget.select()
          }}/>
        </label>}
        {row.owner!==actor.id && <Report id={row.id} send={send}/>}
        {row.comments.map(entry=><div key={entry.id}>
          <p>@{entry.handle} · {entry.body}</p>
          {entry.author===actor.id?<button onClick={()=>send({type:'removeComment',id:entry.id})}>Remove comment</button>:
            <><button onClick={()=>send({type:'block',id:entry.author,on:true})}>Block @{entry.handle}</button>
              <Report id={entry.id} send={send}/></>}
        </div>)}
        <form className="artist-row" onSubmit={e=>{
          e.preventDefault()
          const comment=comments.get(row.id)
          if(!comment||comment.owner!==row.owner)return
          if(document.hidden||remaining(feed)<=0){
            hidePrivateRows()
            report('Refresh the room before sending your reply.')
            return
          }
          send({type:'comment',id:row.id,request:comment.request,body:comment.body})
        }}>
          <input aria-label="Room comment" maxLength={280} required value={comments.get(row.id)?.body??''}
            onChange={e=>draft(row,e.target.value)}/>
          <button>Add comment</button>
        </form>
      </article>)}
      {feed?.next ? <button disabled={feed.query!==search} onClick={()=>void run(()=>refresh(feed.next))}>Older links</button> : null}
    </>}
  </fieldset>
}
