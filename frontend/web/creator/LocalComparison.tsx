import {useLayoutEffect,useRef,useState} from 'react'
import {versionKey} from '../releaseVersions'
import {matchedActivity,type LinkCounts,type ComparisonResult,type LocalActivity} from './localActivity'
import {limited,remaining,type Deadline} from './roomLease'
import type {Release} from './releases'
import {historySummary,readRoomHistory,type HistoricalCount} from './roomHistory'

const labels:Record<ComparisonResult,string>={
  missing:'No exact local version.',
  ambiguous:'Several local versions match. Review them in My release.',
  unlinked:'Matching release details. No project linked.',
  match:'Matches the open project reference.',
  legacy:'Matches an older reference. Update it in My release.',
  different:'Matching details, different project or revision.',
}

type Owner={id:string;artist:string}
type Link=Omit<Release,'artist'> & {owner:string;profile:Owner;activity?:LinkCounts}
type View=Deadline&{rows:Link[]}

export function LocalComparison({local,actor,feed}:{
  local:LocalActivity;actor:Owner;feed:View
}){
  const ticket=useRef(0)
  const [busy,wait]=useState(false)
  const [checked,show]=useState<{feed:View;actor:Owner;revision:symbol;statuses:ComparisonResult[]}>()
  const results=checked?.feed===feed&&checked.actor===actor&&checked.revision===local.revision?checked.statuses:undefined
  const [error,warn]=useState(false)
  function retire(){
    ticket.current++
    show(undefined)
    wait(false)
    warn(false)
  }
  // The room retires the feed on expiry, hidden pages and network loss.
  // Also retire local comparisons when the source project or version changes.
  useLayoutEffect(()=>{
    retire()
    const refresh=(e:StorageEvent)=>{if(e.key===null||e.key===versionKey)retire()}
    window.addEventListener('storage',refresh)
    return ()=>{
      ticket.current++
      window.removeEventListener('storage',refresh)
    }
  },[local.revision,actor,feed])
  const rows=feed.rows.filter(row=>row.activity&&row.owner===actor.id&&row.profile.id===actor.id&&row.profile.artist===actor.artist)
  if(!rows.length)return null
  const totals=results&&matchedActivity(results,rows)
  async function compare(){
    if(document.hidden || remaining(feed)<=0 || busy)return
    const next=++ticket.current
    wait(true)
    warn(false)
    try{
      const statuses=await local.check(rows.map(({title,credits,tags,link})=>({artist:actor.artist,title,credits,tags,link})))
      if(next===ticket.current && !document.hidden && remaining(feed)>0)show({feed,actor,revision:local.revision,statuses})
    }catch{
      if(next===ticket.current)warn(true)
    }finally{
      if(next===ticket.current)wait(false)
    }
  }
  return <section aria-label="Local release comparison" className="artist-stack">
    <p className="artist-small">Compare this page with releases saved in this browser. Checks artist, title, link, credits, tags and the open project reference. Audio is excluded. Nothing is sent.</p>
    {results?<>{totals&&<p className="artist-small" role="status">
      Matches to this project on this page · Links {totals.links} · Likes {totals.likes} · Replies {totals.replies} · Unread {totals.unread}
    </p>}
    <ol className="artist-small">
      {results.map((result,index)=><li key={index} className="break-all">{index+1} · <bdi>{rows[index].title}</bdi> · {labels[result]}<br/><bdi dir="ltr">{rows[index].link}</bdi></li>)}
    </ol><button type="button" onClick={retire}>Hide comparison</button></>:
      <button type="button" disabled={busy} onClick={()=>void compare()}>{busy?'Comparing on this device…':'Compare links on this device'}</button>}
    {error&&<p role="alert">Could not compare local versions. Check My release and try again.</p>}
  </section>
}

function signed(n:number){return n>0?'+'+n:String(n)}

type HistoryPage=Deadline&{rows:(Link&{id:string;expires?:number|null})[]}

export function useRoomHistory(actor:Owner|undefined,feed:HistoryPage|undefined){
  const details=useRef<HTMLDetailsElement>(null)
  const choosing=useRef<Owner|null>(null)
  const expires=useRef<Deadline|null>(null)
  const [pending,hold]=useState(false)
  const picker=useRef<HTMLInputElement>(null)
  const generation=useRef(0)
  const [reading,read]=useState<{token:number;limit:Deadline}>()
  const busy=!!reading
  const [error,warn]=useState('')
  const [seen,show]=useState<{feed:HistoryPage;actor:Owner;counts:HistoricalCount[];totals:ReturnType<typeof historySummary>}>()
  const results=seen&&seen.feed===feed&&seen.actor===actor?seen:undefined
  function reset(){
    generation.current++
    read(undefined)
    warn('')
    show(undefined)
  }
  // A native chooser can hide the WebView. Keep only the file control
  // mounted across that transition. Never retain the old rows or results.
  function forget(){
    choosing.current=null
    expires.current=null
    if(picker.current)picker.current.value=''
    hold(false)
  }
  useLayoutEffect(()=>{forget()},[actor])
  // A File read can outlive the picker or never settle. Carry the same
  // absolute deadline into the read, including a suspended WebView.
  useLayoutEffect(()=>{
    const limit=reading?.limit??(pending?expires.current:null)
    if(!limit)return
    const expire=()=>{
      if(reading){
        if(generation.current!==reading.token)return
        reset()
        warn('Selection expired. Choose your export again.')
      }else if(expires.current===limit)forget()
    }
    const wake=()=>{if(remaining(limit)<=0)expire()}
    const timer=setTimeout(expire,Math.max(0,Math.ceil(remaining(limit))))
    window.addEventListener('pageshow',wake)
    document.addEventListener('visibilitychange',wake)
    wake()
    return ()=>{
      clearTimeout(timer)
      window.removeEventListener('pageshow',wake)
      document.removeEventListener('visibilitychange',wake)
    }
  },[pending,reading])
  useLayoutEffect(()=>{
    reset()
    return ()=>{generation.current++}
  },[actor,feed])
  async function compare(file:File,actor:Owner,feed:HistoryPage,limit:Deadline){
    const token=++generation.current
    const active=()=>generation.current===token&&!document.hidden&&remaining(feed)>0&&remaining(limit)>0
    if(!active())return
    read({token,limit})
    warn('')
    show(undefined)
    try{
      const counts=await readRoomHistory(file,actor.id,feed.rows,active)
      if(active())show({feed,actor,counts,totals:historySummary(actor.id,feed.rows,counts)})
    }catch{
      if(active())warn('Could not read counts. Choose an unedited room data export from this account, up to 4 MiB.')
    }finally{
      if(generation.current===token){
        read(undefined)
        if(remaining(limit)<=0){show(undefined);warn('Selection expired. Choose your export again.')}
      }
    }
  }
  const eligible=actor&&feed&&feed.rows.some(row=>row.activity&&row.owner===actor.id&&row.profile.id===actor.id)
  useLayoutEffect(()=>{
    if(pending&&details.current)details.current.open=true
  },[pending,feed])
  function readSelection(){
    const file=picker.current?.files?.[0]
    const limit=expires.current
    if(!file||!actor||choosing.current!==actor||!limit||remaining(limit)<=0){forget();return}
    if(!feed||!eligible||remaining(feed)<=0||document.hidden){hold(true);return}
    forget()
    void compare(file,actor,feed,limit)
  }
  const control=<input hidden type="file" ref={picker} accept=".json,application/json"
    aria-label="Choose room activity export" onChange={()=>{
      expires.current=limited(Date.now(),performance.now(),60000)
      readSelection()
    }}/>
  const prompt=pending&&<div className="artist-stack">
    <p role="status">Room export selected. {eligible?'Only this refreshed page will be compared.':'Refresh My links to compare within one minute.'}</p>
    <button type="button" onClick={forget}>Discard selection</button>
  </div>
  if(!actor||!feed||!eligible)return {control,prompt}
  const panel=<details className="artist-stack" ref={details}>
    <summary>Compare with a room export</summary>
    <p className="artist-small">Choose a JSON file from Profile, data and account → Export my room data. Only likes and replies for your matching links on this page are compared. Nothing is uploaded or saved.</p>
    <p className="artist-small">File counts are unverified and may include responses since removed or blocked. No visitor, listening or playback data. Refresh clears the comparison.</p>
    {pending?<button type="button" onClick={readSelection}>Compare selected export</button>:
      <button type="button" disabled={busy} onClick={()=>{
        choosing.current=actor
        picker.current?.click()
      }}>{busy?'Reading counts…':'Choose room export'}</button>}
    {error&&<p role="alert">{error}</p>}
    {results&&<>
      <p role="status">{results.counts.length?'Matched links on this page · '+results.counts.length:'No matching link counts on this page.'}</p>
      {results.totals&&<div role="group" aria-label="Matched link totals" className="artist-card">
        <strong>Totals for matched links only</strong>
        <p>File · Likes {results.totals.fileLikes} · Replies {results.totals.fileReplies}</p>
        <p>Last room check · Likes {results.totals.roomLikes} · Replies {results.totals.roomReplies}</p>
        <p>Difference from file · Likes {signed(results.totals.likesDelta)} · Replies {signed(results.totals.repliesDelta)}</p>
        <p className="artist-small">The file date is unverified. Differences do not count new visitors or plays.</p>
      </div>}
      <ol className="artist-small">
        {results.counts.map(({index,likes,replies})=>{
          const row=feed.rows[index]
          return <li key={index} className="break-all"><bdi>{row.title}</bdi><br/>
            File · Likes {likes} · Replies {replies}<br/>
            Last room check · Likes {row.activity!.likes} · Replies {row.activity!.comments}</li>
        })}
      </ol>
      <button type="button" onClick={reset}>Clear comparison</button>
    </>}
  </details>
  return {control,prompt,panel}
}
