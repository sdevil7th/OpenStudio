import {useLayoutEffect,useRef,useState} from 'react'
import {remaining,type Deadline} from './roomLease'

interface Band {
  band:string
  revision:number
  handle:string
  role:'owner'|'editor'|'viewer'
  expires?:number
  phase?:string
  offer?:string
  members?:{artist:string;handle:string;role:string;expires:number|null}[]
}
export type BandResponse={bands:Band[]}
type Command={type:string;[key:string]:unknown}

export function BandPanel({actor,call,run,feed}:{
  actor:string; call(command:Command):Promise<Deadline&BandResponse>; run(work:()=>Promise<void>):Promise<void>; feed:Deadline
}) {
  const [view,set]=useState<Deadline&BandResponse>()
  const [expired,warn]=useState(false)
  const epoch=useRef(0)
  const groups=view?.bands
  function clear(stale=false){
    epoch.current++
    set(undefined);warn(stale)
  }
  // A collapsed or refreshed sheet cannot receive a late roster. The
  // parent retires the feed on hide, offline and session expiry.
  useLayoutEffect(()=>{clear();return ()=>{epoch.current++}},[actor,feed])
  useLayoutEffect(()=>{
    if(!view)return
    const expire=()=>clear(true)
    const check=()=>{if(remaining(view)<=0)expire()}
    const timer=setTimeout(expire,Math.max(0,remaining(view)))
    window.addEventListener('pageshow',check)
    check()
    return ()=>{clearTimeout(timer);window.removeEventListener('pageshow',check)}
  },[view])
  function send(action:string,group?:Band,fields:Record<string,string>={}) {
    if(document.hidden || remaining(feed)<=0 || (action!=='list' && (!view || remaining(view)<=0))){
      clear(true)
      return
    }
    void run(async()=>{
      const start=++epoch.current
      try {
        const result=await call({type:'bands',action,...fields,
          ...(group && {band:group.band,revision:group.revision})})
        if(start!==epoch.current)return
        if(document.hidden||remaining(feed)<=0||remaining(result)<=0)return clear(true)
        warn(false);set(result)
      } catch(error) {
        clear()
        throw error
      }
    })
  }
  return <details onToggle={e=>{if(!e.currentTarget.open)clear()}}>
    <summary>Private bands</summary>
    <div className="artist-stack">
      <p className="artist-small">One band per owner, up to eight members. Invitations expire after 24 hours. Members see handles and band status. Editors can change status. No access to recordings, release rights or moderation.</p>
      {expired&&<p role="status">Band details expired. Check bands again to review roles and invitations.</p>}
      <div className="artist-row">
        <button type="button" onClick={()=>send('list')}>{groups?'Refresh bands':'Check bands and invites'}</button>
        {groups && !groups.some(g=>g.role==='owner') &&
          <button type="button" onClick={()=>send('create')}>Start private band</button>}
      </div>
      {groups?.map(group=>{
        const owner=group.role==='owner'
        const label='@'+group.handle
        return <section key={group.band+'-'+group.revision} className="artist-card artist-stack">
          <h3 className="break-all">{label} · {group.role}</h3>
          {group.expires?<div className="artist-row">
            <p>Invitation expires {new Date(group.expires).toLocaleString()}</p>
            <button type="button" onClick={()=>send('join',group)}>Join band</button>
            <button type="button" onClick={()=>send('leave',group)}>Decline invitation</button>
          </div>:<>
            {group.role==='viewer'?<p>Status · {group.phase}</p>:
              <label>Band status<select value={group.phase} onChange={e=>send('phase',group,{phase:e.target.value})}>
                {['Planning','Rehearsing','Recording','Mixing'].map(value=><option key={value}>{value}</option>)}
              </select></label>}
            {group.members?.map(({artist,handle,role,expires})=><div key={artist} className="artist-row">
              <span className="break-all">@{handle} · {role}{expires!==null?' · invited until '+new Date(expires).toLocaleString():''}</span>
              {owner && <>
                <button type="button" aria-label={(expires?'Revoke invitation for @':'Remove member @')+handle} onClick={()=>{
                  if(confirm('Remove @'+handle+' from this band?'))send('remove',group,{artist})
                }}>{expires?'Revoke invitation':'Remove member'}</button>
                {expires===null && (!group.offer || group.offer===artist) && <button type="button" aria-label={(group.offer?'Cancel transfer to @':'Offer ownership to @')+handle} onClick={()=>{
                  if(group.offer)send('cancel',group)
                  else if(confirm('Offer ownership to @'+handle+'? If accepted, you become an editor and all pending invitations end.'))send('offer',group,{artist})
                }}>{group.offer?'Cancel transfer':'Offer ownership'}</button>}
              </>}
            </div>)}
            {owner?<><form className="artist-stack" onSubmit={e=>{
              e.preventDefault()
              const data=new FormData(e.currentTarget)
              send('invite',group,{handle:String(data.get('handle')).trim().replace(/^@/,'').toLowerCase(),role:String(data.get('role'))})
            }}>
              <label>Room handle<input required name="handle" autoComplete="off" maxLength={25}/></label>
              <label>Band role<select name="role"><option value="viewer">Viewer</option><option value="editor">Editor</option></select></label>
              <button type="submit" disabled={group.members?.length===7}>Invite to band</button>
            </form>
            <p className="artist-small">To change a role, remove and invite again. Deleting your account dissolves a band you own. Transfer first to keep it.</p>
            <button type="button" onClick={()=>{if(confirm('End the band and all invitations?'))send('dissolve',group)}}>Dissolve band</button></>:
            <>
              {group.offer===actor && <button type="button" onClick={()=>{
                if(confirm('Take ownership of this band? The previous owner becomes an editor. Pending invitations end.'))send('take',group)
              }}>Accept band ownership</button>}
              <button type="button" onClick={()=>{if(confirm('Leave this band?'))send('leave',group)}}>Leave band</button>
            </>}
          </>}
        </section>
      })}
    </div>
  </details>
}
