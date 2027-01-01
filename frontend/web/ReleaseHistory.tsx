import { useEffect, useRef, useState } from 'react'
import type { Release } from './creator/releases'
import { writeArtist } from './creator/artistStorage'
import type {ListeningSource,ProjectComparison} from './creator/listeningSource'
import { addVersion, compareVersion, maxVersions, readVersions, reviewVersionKit, versionKey } from './releaseVersions'

function load(){
  try {
    const raw=localStorage.getItem(versionKey)
    return {raw,versions:readVersions(raw)}
  } catch { return undefined }
}

type Action='restore'|'save'|'delete'|'open'|'attach'|'unlink'
export function ReleaseHistory({draft,modified,restore,report,source}:{
  draft:Release; modified:boolean; restore(next:Release):void; report(text:string,error?:boolean):void
  source?:Pick<ListeningSource,'revision'|'projectStamp'>
}) {
  const [book,set]=useState(load)
  const [id,choose]=useState(0)
  const [confirm,ask]=useState<'delete'|'replace'|'attach'|'unlink'>()
  const [busy,wait]=useState(false)
  const [kit,stage]=useState<{release:Release;accepted:boolean}>()
  const [comparison,compare]=useState<ProjectComparison & {revision:symbol}>()
  const item=book?.versions.find(v=>v.at===id)??book?.versions[0]
  const current=source && comparison?.revision===source.revision?comparison:undefined
  const match=current&&item?compareVersion(item,current):undefined
  const token=useRef(0)
  useEffect(()=>{
    ask(undefined)
    stage(undefined)
    wait(false)
    return ()=>{token.current++}
  },[draft,source?.revision])
  useEffect(()=>{
    function refresh(event:StorageEvent) {
      if(event.key!==versionKey && event.key!==null) return
      token.current++
      wait(false)
      set(load())
      stage(undefined)
      ask(undefined)
    }
    window.addEventListener('storage',refresh)
    return ()=>window.removeEventListener('storage',refresh)
  },[])
  async function review(file:File){
    if(!book||busy)return
    const ticket=++token.current
    stage(undefined)
    ask(undefined)
    wait(true)
    try{
      const release=await reviewVersionKit(file)
      if(ticket!==token.current)return
      // Validate capacity and duplicates before asking the user, then again
      // against the same raw history under the local writer when saving.
      addVersion(book.versions,release)
      stage({release,accepted:false})
    }catch(e){
      if(ticket===token.current)report(e instanceof Error?e.message:'Cannot read the kit.',true)
    }finally{if(ticket===token.current)wait(false)}
  }
  async function change(action:Action){
    if(!book || busy)return
    const ticket=++token.current
    wait(true)
    try {
      await writeArtist(()=>{
        if(ticket!==token.current)return
        if(localStorage.getItem(versionKey)!==book.raw) {
          set(load())
          stage(undefined)
          throw Error('Versions changed in another tab. Review the list and try again.')
        }
        if(action==='open') {
          if(item)restore({...item.release})
          return
        }
        let versions=book.versions
        if(action==='restore'){
          if(!kit?.accepted)throw Error('Review the kit before adding a version.')
          versions=addVersion(versions,kit.release)
        }
        else if(action==='save')versions=addVersion(versions,draft)
        else if(action==='delete')versions=versions.filter(v=>v!==item)
        else {
          if(!item || (action==='attach' && !current))throw Error('Compare the open project again.')
          versions=versions.map(v=>v===item?{at:v.at,release:v.release,
            ...(action==='attach' && {projectStamp:current?.stamp})}:v)
        }
        const raw=versions.length?JSON.stringify(versions):null
        readVersions(raw)
        if(raw)localStorage.setItem(versionKey,raw)
        else localStorage.removeItem(versionKey)
        set({raw,versions})
        stage(undefined)
        if(action==='restore')compare(undefined)
        choose(action==='save'||action==='delete'||action==='restore'?0:id)
        report(action==='save'?'Version saved on this device. The listener preview is unchanged.':
          action==='restore'?'Local version added. Compare the open project to link it separately. Your draft and preview are unchanged.':
          action==='delete'?'Local version deleted. Your form and listener preview are unchanged.':
          action==='attach'?'Linked to this project state on this device.':'Project reference removed.')
      })
    } catch(e){
      if(ticket===token.current)report(e instanceof DOMException?'Cannot save changes in browser storage.':
        e instanceof Error?e.message:'Check local storage.',true)
    } finally {
      if(ticket===token.current){ask(undefined);wait(false)}
    }
  }
  async function check(){
    if(!source || busy)return
    const ticket=++token.current
    wait(true)
    try{
      const stamp=await source.projectStamp()
      if(ticket===token.current)compare({...stamp,revision:source.revision})
    }catch{if(ticket===token.current)report('Could not compare the project on this device.',true)}
    finally{if(ticket===token.current)wait(false)}
  }
  return <details>
    <summary>Local release versions{book?' · '+book.versions.length+' / '+maxVersions:''}</summary>
    {!book?<p role="alert">Versions unavailable. Check browser storage or delete artist data in Safety.</p>:
      <fieldset className="min-w-0" disabled={busy}>
      <p className="artist-small">Save the five fields above, including a public link. Opening a version changes only this form. Clearing the demo leaves versions here.</p>
      <button type="button" disabled={!!kit} onClick={()=>void change('save')}>Save local version</button>
      <label>Restore version from release kit
        <input type="file" accept=".json,application/json" onChange={e=>{
          const file=e.currentTarget.files?.[0]
          e.currentTarget.value=''
          if(file)void review(file)
        }}/>
      </label>
      {kit?<section className="artist-stack" aria-label="Review release kit">
        <p>Review this local copy. Anyone can make a kit. No music, permissions or project reference will be imported.</p>
        <p className="break-all"><bdi>{kit.release.artist}</bdi> · <bdi>{kit.release.title}</bdi></p>
        <p className="break-all" dir="ltr">{kit.release.link}</p>
        {kit.release.credits&&<p className="break-all">Credits · <bdi>{kit.release.credits}</bdi></p>}
        {kit.release.tags&&<p className="break-all">Tags · <bdi>{kit.release.tags}</bdi></p>}
        <label className="artist-consent">
          <input type="checkbox" checked={kit.accepted} onChange={e=>stage({...kit,accepted:e.target.checked})}/>
          I reviewed the artist, link and release details
        </label>
        <button type="button" disabled={!kit.accepted} onClick={()=>void change('restore')}>Add local version</button>
        <button type="button" onClick={()=>stage(undefined)}>Cancel import</button>
      </section>:item && <>
        <label>Release version
          <select aria-label="Release version" className="min-w-0 max-w-full" value={item.at}
            onChange={e=>{choose(+e.target.value);ask(undefined)}}>
            {book.versions.map(v=><option key={v.at} value={v.at}>{v.release.title} · {new Date(v.at).toLocaleString()}</option>)}
          </select>
        </label>
        <p className="artist-small break-all">{item.release.artist} · {item.release.title} · {item.release.link}</p>
        <div className="artist-row">
          {confirm==='delete' || confirm==='replace'?<><button type="button" onClick={()=>void change(confirm==='replace'?'open':'delete')}>
            {confirm==='delete'?'Confirm version deletion':'Replace unsaved edits'}</button>
            <button type="button" onClick={()=>ask(undefined)}>Cancel</button></>:<>
            <button type="button" onClick={()=>modified?ask('replace'):void change('open')}>Open as draft</button>
            <button type="button" onClick={()=>ask('delete')}>Delete version</button>
          </>}
        </div>
        {source && <details>
          <summary>Private project reference</summary>
          <p className="artist-small">Only a fingerprint of this project’s saved fields and source references stays here. It excludes audio bytes and never enters the release kit. Keep a project backup separately.</p>
          <p aria-live="polite" className="artist-small">{!item.projectStamp?'No project linked.':
            !current?'Saved reference · compare to check this project.':
              match==='match'||match==='legacy'?'Matches the open project state.':'Different project or revision. Open the separately saved project to compare, or relink deliberately.'}</p>
          {match==='legacy'&&<p className="artist-small">This older reference depends on field order. Update it here to recognize the same project after a ZIP restore.</p>}
          <div className="artist-row">
            {confirm==='attach' || confirm==='unlink'?<>
              <button type="button" onClick={()=>void change(confirm)}>
                {confirm==='unlink'?'Confirm unlink':'Confirm new project reference'}</button>
              <button type="button" onClick={()=>ask(undefined)}>Cancel</button>
            </>:!confirm && <>
            {!current?<button type="button" onClick={()=>void check()}>Check open project</button>:
              match!=='match' && <button type="button" onClick={()=>ask('attach')}>
                {match==='legacy'?'Update older reference':item.projectStamp?'Relink to open project':'Link open project'}</button>}
            {item.projectStamp && <button type="button" onClick={()=>ask('unlink')}>Unlink project</button>}
            </>}
          </div>
        </details>}
      </>}
    </fieldset>}
  </details>
}
