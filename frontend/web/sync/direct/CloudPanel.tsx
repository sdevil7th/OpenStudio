import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {useVersionReview} from '../VersionComparison'
import { android } from '../../android'
import type { Snapshot } from '../../library'
import type { Backups } from '../folder'
import type { OpenVersion, ReadVersion } from '../MirrorPanel'
import { services, type Provider } from '../companion'
import { newCode, importCode } from '../private'
import { recoveryKey, recoveryKind } from './defaults'
import { DefaultSync, CleanupChoice } from './DefaultSync'
import type { MirrorIndex } from '../mirror'
import { bookmark, type Link, type RecoveryKind } from './files'
import { account, completeTicket, browserSignIn, forget, start, studioWebsite, type Login } from './auth'
import { request } from './client'
import {libraryRead,libraryWait} from './libraryWait'
import { capacity, limitText } from './capacity'
import { Reconnect, Retry, type Destination } from './transport'
import '../companion.css'

type Review={link:Link;index:MirrorIndex;key:CryptoKey;recoveryKind?:RecoveryKind}

function StorageLimits({index,limits,connected}:{index:MirrorIndex;limits:ReturnType<typeof capacity>;connected:boolean}) {
  const {items,warning,history}=limits
  return <section aria-label="Project storage limits" className="grid min-w-0 gap-2 break-words cloud-intro">
    <strong>Versions · {index.rows.length} available</strong>
    {warning&&<p role="status" className="cloud-warning">{warning}</p>}
    <details>
      <summary className="cursor-pointer min-h-11 py-3 text-sky-300">
        {items.length?'Last check · '+items[0].left+' below project size limit':'Studio project limits'}
      </summary>
      <p>Account space is not shown here. Saves can pause sooner if more space or files are needed than remain.</p>
      {items.length?<dl className="my-2">{items.map(item=>
        <div key={item.label} className="border-t border-zinc-700 py-1">
          <dt>{item.label}</dt>
          <dd className={item.near?'cloud-warning':''}>{item.used} of {item.max} · {item.left} left</dd>
        </div>)}</dl>:<p>{limitText}</p>}
      <p>{history} Local Trash only affects this device.</p>
    </details>
    <p>{!connected&&'Open the version you want first. '}To keep a separate backup, use Project library → Export private copy.</p>
  </section>
}

function CopyCode({value,recovery=false}:{value:string; recovery?:boolean}) {
  const [message,report]=useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      report(recovery?'Recovery code copied. Save it in a password manager.':'Sign-in code copied.')
    } catch {
      report('Select the code above and copy it manually.')
    }
  }
  return <>
    <button type="button" className="action secondary" onClick={()=>void copy()}>
      {recovery?'Copy recovery code':'Copy code'}
    </button>
    {message && <small role="status">{message}</small>}
  </>
}

export default function CloudPanel({backups,current,open,run,back,readVersion}:{
  readVersion: ReadVersion
  backups:Backups; current:Snapshot; open:OpenVersion
  run(task:()=>Promise<void>):Promise<void>; back():void
}) {
  useSyncExternalStore(backups.subscribe,backups.getChange)
  const [browsing,browse]=useState(false)
  const activeProject=backups.directInfo()
  const [revision,tick]=useState(0)
  const setup=backups.pendingSetup()
  const connected=browsing?undefined:activeProject
  const [provider,choose]=useState<Provider>(connected?.link.auth.provider ?? setup?.step.auth.provider ?? 'google')
  const [login,setLogin]=useState<Login>()
  const [checking,setChecking]=useState(true)
  const [error,warn]=useState('')
  const [retryLogin,setRetryLogin]=useState(false)
  const [projects,list]=useState<Destination[]>()
  const [joining,join]=useState<Destination>()
  const [review,show]=useState<Review>()
  const [fresh,create]=useState(false)
  const [cleanup,setCleanup]=useState(false)
  const [code,write]=useState('')
  const [follow,setFollow]=useState(true)
  const [waiting,setWaiting]=useState(false)
  const [signingOut,askSignOut]=useState<string>()
  const canceled=useRef<string|undefined>(undefined)
  const currentLink = connected?.link.auth.id ?? setup?.step.auth.id
  const owner=connected?.link.destination.owner ?? setup?.owner
  const expected=connected?{project:current.doc.id,link:connected.link}:undefined
  const otherAccount=!!currentLink && !!owner && !!login?.owner && login.owner!==owner && !login.ticket
  const legacyLost=setup && !owner && !login?.ticket && login?.auth.id!==currentLink
  const title=services[provider]
  const auth=login?.auth
  const ticket=login?.ticket
  const index=connected?.index ?? review?.index
  const libraryMs=auth&&!ticket&&!connected&&!setup&&auth.provider===provider?libraryWait(auth):0
  const retryMs=Math.max(activeProject?.retryMs??0,libraryMs)
  const refreshWait=()=>tick(n=>n+1)
  useEffect(()=>{
    if (!retryMs) return
    const timer=window.setTimeout(refreshWait,Math.min(libraryMs&&libraryMs<=30000?1000:30000,retryMs))
    return ()=>window.clearTimeout(timer)
  },[retryMs,libraryMs,revision])
  const readLinked=<T,>(link:Link, read:()=>Promise<T>)=>connected
    ? backups.readDirect(link,read) : libraryRead(link.auth,read,refreshWait)
  const base=connected?.mirror.base
  const limits=index && capacity(index,provider)
  const heads=index?.rows.filter(r=>r.head).map(r=>r.id) ?? []
  const needsAccess=retryLogin || (!!currentLink && (connected?.reconnect || setup?.reconnect || otherAccount || auth?.id!==currentLink))

  const resumeLogin=(next:Login)=>setup ? backups.renewSetup(setup.step,next.auth,next.generation)
    : backups.updateDirect({auth:next.auth,expected,generation:next.generation})

  const comparison=useVersionReview(current,needsAccess||ticket?undefined:index)

  useEffect(()=>{
    let mounted=true
    setChecking(true)
    setLogin(undefined); setRetryLogin(false)
    list(undefined); join(undefined); show(undefined); create(false); write(''); warn('')
    void account(provider).then(result=>{if(mounted)setLogin(result)})
      .catch(()=>{if(mounted)warn('Unable to read the saved connection.')})
      .finally(()=>{if(mounted)setChecking(false)})
    return ()=>{mounted=false}
  },[provider])

  useEffect(()=>{
    if (!auth || !ticket || retryLogin) return
    let active=true, timer:number|undefined, busy=false
    const poll=async()=>{
      if (!active || busy || document.hidden) return
      busy=true
      let nextCheck=5000
      try {
        const verified=await completeTicket(auth)
        if (!active || canceled.current===auth.id) return
        if (!verified && ticket.until<=Date.now()) {
          warn('Sign-in expired. Your project is saved here.')
          setRetryLogin(true)
          return
        }
        if (verified) {
          setLogin(verified)
          warn('')
          if (expected || setup) await resumeLogin(verified).catch(error=>warn(error.message))
          return
        }
      } catch(reason) {
        if (!active || canceled.current===auth.id) return
        warn(reason instanceof Error?reason.message:'Unable to check sign-in.')
        if(reason instanceof Retry)nextCheck=Math.max(nextCheck,reason.delayMs)
        if (reason instanceof Reconnect || ticket.until<=Date.now()) {
          setRetryLogin(true)
          return
        }
      } finally {busy=false}
      if (active) timer=window.setTimeout(poll,Math.min(nextCheck,Math.max(0,ticket.until-Date.now())))
    }
    const resume=()=>{clearTimeout(timer);if(!document.hidden)timer=window.setTimeout(poll,500)}
    timer=window.setTimeout(poll,3500)
    document.addEventListener('visibilitychange',resume)
    return ()=>{active=false;clearTimeout(timer);document.removeEventListener('visibilitychange',resume)}
  },[auth,ticket,backups,retryLogin,currentLink,current.doc.id,connected?.link.destination.id,setup?.step])

  function discoveryFailed(reason:unknown) {
    warn(reason instanceof Error?reason.message:'Unable to find your projects.')
    if (reason instanceof Reconnect) setRetryLogin(true)
  }

  useEffect(()=>{
    // Detaching the workspace publishes a change before the login is erased.
    // Never discover projects with that retiring login or show its late replies.
    if (retryMs || review || joining || fresh || !auth || ticket || connected || setup || checking || retryLogin || provider!==auth.provider || canceled.current===auth.id) return
    const abort=new AbortController()
    const current=()=>!abort.signal.aborted && canceled.current!==auth.id
    setWaiting(true)
    void libraryRead(auth,()=>request({mode:'discover',auth},45000,abort.signal),refreshWait)
      .then(data=>{if(current()){list(data.projects);warn('')}})
      .catch(reason=>{if(current())discoveryFailed(reason)})
      .finally(()=>{if(current())setWaiting(false)})
    return ()=>{abort.abort();setWaiting(false)}
  },[auth,ticket,!!connected,!!setup,checking,provider,retryLogin,!!retryMs,!!joining,!!review,fresh])

  async function signIn() {
    // Replace only the login. A connected project's local key, destination and
    // queued edits stay intact during a retry, including while browsing.
    const next=await start(provider,owner && currentLink?{owner,id:currentLink}:undefined)
    canceled.current=undefined
    setRetryLogin(false); warn('')
    browse(false); list(undefined); join(undefined); show(undefined); create(false); write('')
    setLogin(next)
    if (!next.ticket && (connected || setup)) await resumeLogin(next)
  }

  async function disconnect() {
    if (!auth) return
    if (connected && !ticket && !otherAccount && signingOut!==auth.id) return
    askSignOut(undefined)
    canceled.current=auth.id
    if (connected && !ticket && !otherAccount) {
      try { await backups.disconnect() }
      catch (error) { canceled.current=undefined; throw error }
    }
    try { await forget(auth,login?.generation??auth.id) } finally {
      setWaiting(false)
      const prior=ticket||otherAccount?await account(provider):undefined
      setLogin(prior);setRetryLogin(!!prior);warn('');list(undefined);join(undefined);create(false);write('');show(undefined)
    }
  }

  if (connected && auth && signingOut===auth.id && !ticket) return <div className="cloud-sync">
    <h3 className="font-semibold">Sign out of {title}?</h3>
    <p role="status">{backups.getStatus()}</p>
    <p>This stops sync on this device. Pending edits stay here and your cloud files stay in your account.
      Keep your {connected.recoveryKind==='library'?'library recovery code':connected.recoveryKind==='project'?'project recovery code':'original recovery code'} to open them again.</p>
    <button className="action primary" onClick={()=>askSignOut(undefined)}>Keep syncing</button>
    <button className="action secondary" onClick={()=>void run(disconnect)}>Disconnect and sign out</button>
  </div>

  if(comparison.panel) return comparison.panel
  return <div className="cloud-sync">
    <h3 className="font-semibold">Cloud storage</h3>
    {!activeProject && !setup && !ticket && <div role="group" aria-label="Storage accounts" className="cloud-tabs">
      {(['google','huggingface'] as const).map(id=><button key={id} className={'action '+(id===provider?'primary':'secondary')}
        aria-pressed={provider===id} onClick={()=>choose(id)}>{services[id]}</button>)}
    </div>}
    {error && <p role="alert" className="cloud-warning">{error}</p>}
    {!!libraryMs && <p className="cloud-warning" role="status">Library paused · Try again in about {libraryMs<=30000?Math.ceil(libraryMs/1000)+' s':Math.ceil(libraryMs/60000)+' min'}. Local saves continue.</p>}
    {!libraryMs && !!retryMs && <p className="cloud-warning" role="status">Storage paused transfers for this project. Try again in about {Math.ceil(retryMs/60000)} min. Local saves continue.</p>}
    {checking ? <p>Checking this device…</p> : ticket && !retryLogin ? <>
      <p>Open sign-in, approve access and return to Studio. Use the original account when reconnecting. Cancelling keeps existing project keys.</p>
      <a className="action primary text-center" href={ticket.url} target={android?'_self':'_blank'} rel="noopener noreferrer">Open {title} sign-in</a>
      <details key={auth?.id} open={!browserSignIn(provider)}>
        <summary>{browserSignIn(provider)?'Need a sign-in code?':'Your sign-in code'}</summary>
        <div className="flex flex-col gap-3">
          <p>Enter this code only on Studio’s sign-in page. It expires in 10 minutes. Never use a code someone sends you.</p>
          <output aria-label="Sign-in code" className="text-center font-mono text-2xl tracking-widest select-text">{ticket.code}</output>
          <CopyCode value={ticket.code}/>
        </div>
      </details>
      <button className="action secondary" onClick={()=>void run(disconnect)}>Cancel sign-in</button>
    </> : legacyLost ? <p role="alert">This older setup cannot verify the original account. Keep the local project and its recovery code. Stop syncing in Project library before setting up a new connection.</p>
      : otherAccount ? <>
        <p role="alert">A different {title} account is signed in. Sign out here to reconnect the original one. The queued project and recovery code stay on this device.</p>
        <button className="action secondary" onClick={()=>{
          if (confirm('Sign out of this other account on this device? Its other projects will pause until you reconnect.'))
            void run(disconnect)
        }}>Sign out of other account</button>
      </> : !auth || needsAccess ? <>
      <p>{provider==='google'?'Work directly on private Studio projects in your Google Drive. Studio can access the files it creates or you explicitly open with it.':
        'Use a private Studio bucket in your free personal Hugging Face account. Studio checks payment status and requires permission to store your project.'}</p>
      <p className="cloud-intro">Encrypted files go directly to your account. Studio’s sign-in service handles authorization and renewal. Choose a project after signing in.</p>
      {provider==='huggingface' && <p className="cloud-intro">Sign-in requests access to app-created storage and billing information. That permission can include organization billing information.</p>}
      {studioWebsite && <a href="https://studio.openstudio.org.in/privacy"
        className="cloud-intro underline" target="_blank" rel="noopener noreferrer">How Studio handles your data</a>}
      {!retryLogin && auth && owner && login?.owner===owner && <button className="action secondary" onClick={()=>void run(()=>
        resumeLogin(login))}>Resume with this sign-in</button>}
      <button className="action primary" onClick={()=>void run(signIn)}>
        {retryLogin?'Try sign-in again':(connected || setup?'Reconnect ':'Connect ')+title}
      </button>
      {ticket && <button className="action secondary" onClick={()=>void run(disconnect)}>Cancel sign-in</button>}
    </> : null}
    {setup && !ticket && !needsAccess && <>
      <p role="status" className="text-sky-300">{backups.getStatus()}</p>
      {current.doc.tracks.length ? <>
        <p className="cloud-intro">{title} · Keep Studio open to finish the first upload. Your recovery code stays the same.</p>
        <button className="action secondary" onClick={backups.retry}>Sync now</button>
      </> : <p className="cloud-intro">Record or import a track to start automatic sync.</p>}
    </>}
    {auth && !ticket && !needsAccess && !connected && !setup && !review && <>
      {!fresh && !joining ? <>
        {!browsing && <button className="action primary" disabled={!!retryMs||!current.doc.tracks.length}
          onClick={()=>{create(true);setCleanup(false);write(newCode())}}>Sync this project</button>}
        {!current.doc.tracks.length && <p className="cloud-intro">Record or import audio to create a cloud project, or open an existing one below.</p>}
        <p className="font-semibold">Open from {title}</p>
        {waiting && <p>Finding projects…</p>}
        {projects?.length===0 && <p>No Studio projects found in this account.</p>}
        {projects?.map(project=><button className="choice cloud-name" key={project.id}
          disabled={waiting||!!retryMs||activeProject?.link.destination.id===project.id} onClick={()=>void run(async()=>{
            const saved=await bookmark(auth,project)
            if (!saved) { join(project);write('');return }
            const data=await readVersion(signal=>libraryRead(auth,()=>request({mode:'join',destination:project,auth,key:saved.key,pins:saved.pins},600000,signal),refreshWait))
            if (data.index.space!==saved.space || !data.index.rows.length) throw Error('This destination changed. Keep your original project.')
            show({...data,key:saved.key,recoveryKind:saved.recoveryKind});setFollow(saved.follow)
          })}>{project.label}</button>)}
        <button className="action secondary" disabled={waiting||!!retryMs} onClick={()=>void run(async()=>{
          warn('')
          try {list((await readVersion(signal=>libraryRead(auth,()=>request({mode:'discover',auth},45000,signal),refreshWait))).projects)}
          catch (reason) {discoveryFailed(reason)}
        })}>Refresh projects</button>
      </> : <form className="flex flex-col gap-3" onSubmit={event=>{
        event.preventDefault()
        if(retryMs||libraryWait(auth))return
        void run(async()=>{
          const key=joining ? await recoveryKey(code.trim(),provider,joining) : await importCode(code.trim())
          if (joining) {
            const data=await readVersion(signal=>libraryRead(auth,()=>request({mode:'join',destination:joining,auth,key},600000,signal),refreshWait))
            if (!data.index.rows.length) throw Error('No complete version yet. Wait for the original device to finish syncing.')
            show({...data,key,recoveryKind:recoveryKind(code.trim())});write('');join(undefined)
          } else {
            await backups.beginDirect(current,auth,key,follow,cleanup)
            create(false);write('')
          }
        })
      }}>
        <p className="cloud-name">{joining ? joining.label : current.doc.name}</p>
        <p>{joining?'Enter the project or library recovery code to open it on this device.':
          'Save this code outside Studio. You’ll need it on another device. Studio cannot reset it. Sync includes full recordings, even audio hidden by trims.'}</p>
        <label>{joining?'Project recovery code or library recovery code':'Project recovery code'}<textarea className="mt-2 w-full rounded bg-zinc-950 border border-zinc-600 p-2 font-mono select-text"
          autoCapitalize="none" autoComplete="off" spellCheck={false} readOnly={fresh} required value={code}
          onChange={e=>write(e.target.value)}/></label>
        {fresh && <CopyCode value={code} recovery/>}
        {fresh && provider==='google' && <CleanupChoice enabled={cleanup} change={setCleanup}/>}
        {!joining && <label className="flex gap-2 items-center"><input className="size-5 shrink-0" type="checkbox" required/>
          I saved the code and can store this project here.</label>}
        <label className="flex items-center gap-2 min-h-11"><input className="size-5 shrink-0" type="checkbox" checked={follow}
          onChange={e=>setFollow(e.target.checked)}/>Open verified updates on a clean restart</label>
        <p className="cloud-intro">Per project · {limitText}. Your account may fill sooner.
          {provider==='huggingface'&&' Studio does not delete files from this bucket.'}</p>
        <button className="action primary" disabled={!!retryMs}>{joining?'Find cloud versions':'Start automatic sync'}</button>
        <button type="button" className="action secondary" onClick={()=>{create(false);join(undefined);write('')}}>Cancel</button>
      </form>}
    </>}
    {connected && !ticket && !needsAccess && <>
      <p className="cloud-name">{title} · {connected.link.destination.label}</p>
      <p role="status" className="text-sky-300">{backups.getStatus()}</p>
      {connected.uploaded && <small>Upload verified on this device · {new Date(connected.uploaded).toLocaleString()}</small>}
      {connected.verified && <small>Last checked {new Date(connected.verified).toLocaleString()}</small>}
      {connected.scheduled && <p role="status" className={connected.scheduled==='deferred'?'cloud-warning':'cloud-intro'}>
        {connected.scheduled==='requested'?'Requesting background sync from Android…'
          :connected.scheduled==='scheduled'?'Android scheduled background sync. Timing depends on unmetered data, battery and storage.'
          :'Android could not confirm background sync. Keep Studio open or tap Sync now to retry.'}
      </p>}
      <label className="flex items-center gap-2 min-h-11"><input className="size-5 shrink-0" type="checkbox" checked={!!connected.follow}
        onChange={e=>void run(()=>backups.updateDirect({follow:e.target.checked}))}/>Open verified updates on a clean restart</label>
      <p className="cloud-intro">Changes save here first. Keep Studio open until synced before switching devices. Reopen to resume interrupted transfers.</p>
      <button className="action secondary" onClick={backups.retry}>Sync now</button>
      {!needsAccess && <button className="action secondary" disabled={connected.pending||!!retryMs}
        onClick={()=>{show(undefined);list(undefined);browse(true)}}>Browse other projects</button>}
    </>}
    {connected && !index && !ticket && !needsAccess && <details className="cloud-intro">
      <summary className="min-h-11 cursor-pointer py-3 text-sky-300">Storage usage unverified · Project limits</summary>
      <p>{limitText}. Available account storage is unknown.</p>
      <p>If sync pauses, keep your local project and use Project library → Export private copy.</p>
    </details>}
    {index && limits && !ticket && !needsAccess && <>
      {index.cleanup && (index.cleanupDeferred
        ? <p className="cloud-warning" role="status">{index.cleanupDeferred}</p>
        : <p className="cloud-intro">Automatic Drive history management is on.</p>)}
      <StorageLimits index={index} limits={limits} connected={!!connected}/>
      {heads.length>1 && <p className="cloud-warning">{limits.full
        ? 'Choosing a mix needs another version. Compare the branches and export a private copy of each mix you want to keep.'
        : 'Compare the branches before opening one. Choosing a mix keeps the branches separate.'}</p>}
      {!limits.full && connected && base && heads.length>1 && heads.includes(base) && !connected.pending &&
        <button className="action secondary" disabled={!!retryMs} onClick={()=>{
          if (!confirm('Use the current mix on this project? Other branches remain in history. Their audio will not be combined.')) return
          void run(()=>backups.resolveBranches(index.space,base,()=>request({mode:'resolve',link:connected.link,
            key:connected.key,space:index.space,base,heads})))
        }}>Use current mix for everyone</button>}
      {index.rows.map(row=><div key={row.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <button className="choice min-w-0 grow text-left" disabled={!!retryMs || row.id===base || connected?.pending}
        onClick={()=>void run(async()=>{
          const selected=connected ?? review
          if (!selected) return
          const {snapshot,link}=await readVersion(signal=>readLinked(selected.link,()=>request({mode:'open',link:selected.link,key:selected.key,
            space:index.space,id:row.id,reviewed:row.head?{project:index.project,heads}:undefined},600000,signal)))
          await open(snapshot,{directory:null,direct:link,key:selected.key,provider,recoveryKind:selected.recoveryKind,
            mirror:{space:index.space,base:row.id,cleanup:index.cleanup},project:index.project,follow:(connected?.follow??follow)&&row.head,
            copies:[],audit:[]})
        })}><span className="min-w-0"><span className="block truncate">{row.title}</span>
          <small>{row.id===base?(connected?.pending?'Last synced':'Current'):row.head?(heads.length>1?'Open branch':'Open latest'):'Open earlier'} · {row.id.slice(0,8)} · {new Date(row.saved).toLocaleString()}</small></span></button>
        {(row.id!==base||connected?.pending)&&<button disabled={!!retryMs} className="text-choice shrink-0" aria-label={'Compare version '+row.id.slice(0,8)+' · '+row.title}
          onClick={()=>void run(async()=>{
            const source=connected??review
            if(!source) return
            const {snapshot}=await readVersion(signal=>readLinked(source.link,()=>request({mode:'open',link:source.link,key:source.key,
              space:index.space,id:row.id},600000,signal)))
            comparison.inspect(row,snapshot)
          })}>Compare</button>}
      </div>)}
      {review && !connected && <button className="action secondary" onClick={()=>show(undefined)}>Other projects</button>}
    </>}
    {auth && !ticket && !needsAccess && !browsing && !setup && !fresh && !joining && !review && auth.provider===provider &&
      <DefaultSync key={auth.id} auth={auth} run={run} follow={connected?.follow ?? follow}/>}
    {auth && !otherAccount && !ticket && !browsing && !setup && <button className="text-choice" onClick={()=>connected?askSignOut(auth.id):void run(disconnect)}>Sign out of {title}</button>}
    <button className="action secondary" onClick={()=>{if (browsing) {browse(false);join(undefined);show(undefined);write('')} else back()}}>Back</button>
  </div>
}
