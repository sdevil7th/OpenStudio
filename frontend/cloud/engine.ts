import {randomUUID} from 'node:crypto'
import {dirname} from 'node:path'
import {checkpointLink,CloudFiles,type Link} from '../web/sync/direct/files'
import {libraryKey,newLibraryCode,recoveryKey} from '../web/sync/direct/defaults'
import {provision} from '../web/sync/direct/provision'
import {listMirror,restoreMirror,saveMirror,maintainMirror,successorFrom,confirmPublication,type Mirror,type MirrorIndex} from '../web/sync/mirror'
import {Pause,Reconnect,Retry,type ProviderAPI} from '../web/sync/direct/transport'
import {connect,grant,start} from './provider'
import {checkout,checkoutOverdub,eligibleOverdub,discardPrint,verifyPrint,verifyMedia,printSnapshot,requireSafe,reservePrint,saved} from './projects'
import type {Binding,Login,Provider,Vault} from './vault'

interface Command {
  reviewedHead?:string; reviewedMix?:string; repair?:boolean; downloadId?:string; keepTracks?:boolean; acceptResolution?:boolean
  op:string; provider:Provider; project:string; path:string; code:string; id:string
  title:string; frames:number; parent:string; keepLocal?:string; separate?:boolean; manageHistory?:boolean
}
const stale='Another device changed this song. Check for a newer version before saving. Both copies are safe.'
const conflict='Cloud versions need review in Studio. Nothing was overwritten.'
const missing='Open a linked project or connect this saved copy.'
const heads=(index:MirrorIndex)=>index.rows.filter(row=>row.head)
function unambiguous(index:MirrorIndex,allowEmpty=false){
  const active=heads(index)
  requireSafe(!index.incomplete && (active.length===1 || (allowEmpty&&!index.rows.length)),conflict)
  return active[0]?.id??null
}
function location(binding:Binding,api:ProviderAPI) {
  const direct:Link={auth:{id:binding.account,provider:binding.provider},destination:binding.destination,pins:new Map(binding.pins)}
  // Only completed remote reads prove progress. The helper writes JSON
  // whitespace so old readers can still parse the single response.
  let next=performance.now()+30000
  const progress=()=>{
    const now=performance.now()
    if(now<next)return
    next=now+30000
    process.stdout.write(' ')
  }
  return {direct,directory:new CloudFiles(api.open(binding.destination),direct,progress,'command')}
}
async function where(binding:Binding,api:ProviderAPI){
  return {...location(binding,api),key:await recoveryKey(binding.code,binding.provider,binding.destination)}
}
function validateHead(index:MirrorIndex,link:Binding){
  requireSafe(index.space===link.mirror.space&&index.project===link.project,'This cloud location has changed.')
  const id=unambiguous(index,!link.mirror.base)
  requireSafe(id===link.mirror.base,stale)
}
function canCheckPending(link:Binding) {
  const {pending,base,space}=link.mirror
  return !!(base && link.next?.digest && pending && pending.revision===link.sequence &&
    pending.manifest.parent===base && pending.manifest.space===space && pending.manifest.project===link.project)
}
function connected(binding:Binding){
  return {provider:binding.provider,label:binding.destination.label,pending:!!binding.next,
    synced:!!binding.mirror.base,update:!!binding.incoming,draft:!!binding.draft,queued:!!binding.queued,
    ...(canCheckPending(binding) && {checkPending:true,reviewMix:binding.incoming?binding.next?.id:undefined}),
    ...(binding.provider==='google' && binding.mirror.cleanup && {managed:true,
      manageHistory:binding.manageHistory===true,historyDeferred:!!binding.historyDeferred}),
    downloadId:binding.incoming?.downloadId, reviewedHead:binding.incoming?.head, updatedAt:binding.incoming?.savedAt, additions:!binding.queued?binding.incoming?.additions:undefined,
    resolvedElsewhere:binding.incoming?.resolvedElsewhere,
    review:binding.incoming?(binding.queued??(binding.incoming.resolvedElsewhere?binding.stamp:undefined)):undefined}
}

async function push(v:Vault,link:Binding,api:ProviderAPI){
  const next=link.next
  requireSafe(next,'No prepared mix is waiting.')
  requireSafe(!link.incoming,'Review the phone update before retrying this mix.')
  const {snapshot,digest}=await printSnapshot(link,next)
  next.digest=digest
  await v.commit()
  const destination=await where(link,api)
  const current=await listMirror(destination)
  const checkpoint=checkpointLink(destination.direct,link.mirror.base)
  const commit=async(mirror:Mirror,revision?:number)=>{
    link.mirror=mirror
    link.pins=[...checkpoint(mirror.base).pins]
    if(revision!==undefined) {
      link.stamp=next.stamp
      if(link.queued===next.stamp)delete link.queued
      link.uploaded=digest
      delete link.next
    }
    await v.commit()
  }
  let rows:MirrorIndex
  const pending=link.mirror.pending
  if(pending && current.rows.some(row=>row.id===pending.manifest.id)){
    requireSafe(current.space===link.mirror.space && current.project===link.project && !current.incomplete,conflict)
    const verified=await confirmPublication(destination,link.mirror,link.project,link.sequence)
    await commit(verified.mirror,link.sequence)
    rows=verified.rows
  }else{
    validateHead(current,link)
    rows=await saveMirror(destination,link.mirror,snapshot,link.sequence,undefined,commit,index=>validateHead(index,link))
  }
  await discardPrint(link,next)
  requireSafe(unambiguous(rows)===link.mirror.base,
    'Earlier mix verified. Choose Check for updates to review the newer cloud version.')
  let cleanupWait:number|undefined
  // Only an explicitly consenting writer can retire its own verified tail.
  // A cleanup failure must not put this already committed mix back in the queue.
  if(link.provider==='google' && link.mirror.cleanup && link.manageHistory===true){
    try{
      const after=await maintainMirror(destination,link.mirror,rows)
      link.historyDeferred=!!after.cleanupDeferred
      link.pins=[...destination.direct.pins]
    } catch(error){
      link.historyDeferred=true
      if(error instanceof Retry)cleanupWait=Math.max(60000,error.delayMs)
      if(error instanceof Reconnect){await v.commit();throw error}
    }
    await v.commit()
  }
  return {link:connected(link),...(cleanupWait?{retry:cleanupWait}:{})}
}

// Every imported version is a new, local native file. Never replace an open
// document, even if two devices have identical titles and project IDs.
async function incoming(v:Vault,link:Binding,api:ProviderAPI,c:Command) {
  const adopt=c.op==='adopt'
  const repair=c.op==='check'&&c.repair===true
  if(adopt||repair)requireSafe(link.incoming?.downloadId===c.downloadId,
    'The downloaded copy changed. Review it again before continuing.')
  const {keepLocal}=c
  const base=link.mirror.base
  const interrupted=link.next
  requireSafe(base && (!interrupted || canCheckPending(link)),'Send the pending mix before checking for updates.')
  const source=await where(link,api)
  const index=await listMirror(source)
  requireSafe(index.space===link.mirror.space&&index.project===link.project,conflict)
  const reservation=link.mirror.pending?.manifest.id
  if(interrupted && index.rows.some(row=>row.id===reservation)){
    // A previously missing confirmation arrived. Resume the read-only
    // verification path instead of offering to abandon this transfer.
    if(link.incoming){
      delete link.incoming
      await v.commit()
    }
    throw new Pause('This mix is now visible in cloud storage. Choose Retry queued mix to verify it.')
  }
  const head=unambiguous(index)
  if(head===base){
    if(link.incoming){
      // A withdrawn phone revision must not strand the local queue.
      delete link.incoming
      await v.commit()
    }
    return {link:connected(link)}
  }
  requireSafe(head,conflict)
  if(adopt||repair)requireSafe(link.incoming?.head===head && c.reviewedHead===head,
    'The phone version changed. Check for updates and review the new version before opening.')
  if(repair||link.incoming?.head!==head){
    const next=await successorFrom(source,link.mirror.space,base,{id:head,reviewResolution:true})
    requireSafe(next,conflict)
    link.parent??=dirname(link.path)
    const waiting=interrupted?(await saved(link.path,link.project)).stamp:undefined
    const copy=await checkout(link.parent,next.snapshot)
    const additions=interrupted||next.resolvedElsewhere?undefined:await eligibleOverdub(link,next.snapshot)
    if(repair){
      // The remote owner may have saved during a long local render. Keep
      // the previous receipt and all user files if the replacement is stale.
      const latest=await listMirror(source)
      requireSafe(latest.project===link.project&&latest.space===link.mirror.space&&unambiguous(latest)===head,
        'A newer cloud version arrived. Check for updates. The previous copy is still on this Mac.')
    }
    if(waiting&&!repair)link.queued=waiting
    link.incoming={...copy,head,additions,...(repair&&{downloadId:randomUUID()}),resolvedElsewhere:next.resolvedElsewhere,savedAt:index.rows.find(row=>row.id===head)?.saved}
    link.pins=[...source.direct.pins]
    await v.commit()
  }
  if(!adopt)return {link:connected(link)}
  const pending=link.incoming
  requireSafe(c.reviewedMix===interrupted?.id && !(interrupted && c.keepTracks),
    'Review the interrupted mix before moving sync to the phone version.')
  const {stamp}=await saved(link.path,link.project)
  if(pending.resolvedElsewhere){
    requireSafe(c.acceptResolution===true && !c.keepTracks,
      'Review the chosen version before moving this project to another branch.')
    if(stamp===link.stamp && !link.queued)requireSafe(keepLocal===stamp,'Confirm the local copy and the chosen version.')
  }
  if(interrupted || stamp!==link.stamp || link.queued){
    if(link.queued!==stamp || keepLocal!==stamp){
      link.queued=stamp
      await v.commit()
      throw new Pause('A local save is waiting. Review both copies before switching.')
    }
  }
  const recheckMedia=await verifyMedia(pending.path,pending.media)
  // Verifying a large local checkout may take longer than a phone save.
  // Reopen the reviewed head before switching, then check the local files
  // again after the provider wait. Keep Tracks does this via successorFrom.
  if(!c.keepTracks){
    const recheckMix=interrupted?await verifyPrint(link,interrupted).catch(()=>undefined):undefined
    const changedMix='The interrupted mix is missing or changed. Keep the original project and restore a separate cloud copy.'
    requireSafe(!interrupted||recheckMix,changedMix)
    const latest=await listMirror(source)
    requireSafe(latest.project===link.project && latest.space===link.mirror.space &&
      unambiguous(latest)===head && !latest.rows.some(row=>row.id===reservation),
      'The cloud version changed. Check for updates again before switching.')
    if(recheckMix)requireSafe(await recheckMix().catch(()=>false),changedMix)
  }
  await recheckMedia()
  requireSafe((await saved(pending.path,link.project)).stamp===pending.stamp,'The downloaded file has been edited. Keep the local copy and reopen from cloud storage.')
  requireSafe((await saved(link.path,link.project)).stamp===stamp,
    'A local save arrived during verification. Review the latest copies before switching.')
  let target={path:pending.path,stamp:pending.stamp}
  if(c.keepTracks){
    requireSafe(c.reviewedHead===head && pending.additions && !link.queued && stamp===link.stamp,
      'Recheck this saved desktop project and the phone update before returning takes.')
    const next=await successorFrom(source,link.mirror.space,base,{id:head})
    requireSafe(next && await eligibleOverdub(link,next.snapshot)===pending.additions,conflict)
    target=await checkoutOverdub(link,next.snapshot)
  }
  // Only explicit, version-bound adoption retires the retry intent.
  // A missing remote manifest is never proof the upload failed. Keep the
  // user's original descriptor and exact interrupted WAV beside each other.
  if(interrupted)delete link.next
  link.path=target.path
  link.stamp=target.stamp
  link.mirror={space:index.space,base:pending.head,cleanup:index.cleanup}
  delete link.historyDeferred
  delete link.incoming
  delete link.uploaded
  delete link.queued
  await v.commit()
  return {path:link.path,link:connected(link)}
}

type Factory=(v:Vault,p:Provider,a:Login)=>ProviderAPI
export async function dispatch(v:Vault,c:Command,factory:Factory=connect):Promise<Record<string,unknown>> {
  try {return await execute(v,c,factory)}
  catch(error){
    const account=v.state.accounts[c.provider]
    if(account && error instanceof Reconnect && c.op!=='start'){
      // Keep the binding ID, receipts, local changes and recovery keys. No
      // operation can reuse this grant, including after a helper restart.
      account.reconnect=true
      delete account.bearer
      delete account.expires
      delete account.pending
      delete account.verifying
      await v.commit()
      await grant(c.provider,account,'disconnect').catch(()=>{})
    }
    throw error
  }
}

function connection(account?:Login){
  if(!account)return 'off'
  if(account.reconnect || account.pending && account.pending.until<=Date.now())return 'expired'
  return account.pending||account.verifying?'pending':'signed'
}

async function execute(v:Vault,c:Command,factory:Factory):Promise<Record<string,unknown>> {
  const {state}=v
  const {op,path,project,provider}=c
  const local=state.links.find(l=>l.path===path&&l.project===project)
  if(op==='status'){
    const status=(p:Provider)=>connection(state.accounts[p])
    return {google:status('google'),huggingface:status('huggingface'),link:local&&connected(local)}
  }
  if(op==='mark'){
    if(!local)return {}
    local.queued=(await saved(path,project)).stamp
    await v.commit()
    return {link:connected(local)}
  }
  requireSafe(provider==='google'||provider==='huggingface','Choose Google Drive or Hugging Face.')
  if(op==='start')return {ticket:await start(v,provider)}
  const login=state.accounts[provider]
  requireSafe(login,'Sign in first.')
  if(op==='disconnect'){
    requireSafe(!state.links.some(l=>l.provider===provider&&l.draft),'Finish or cancel the active render before disconnecting.')
    delete state.accounts[provider]
    if(state.setup?.provider===provider)delete state.setup
    const departing=state.links.filter(l=>l.provider===provider)
    state.links=state.links.filter(l=>l.provider!==provider)
    if(provider==='google')state.writes={}
    await v.commit()
    let retained=false
    for(const link of departing)if(link.next&&!await discardPrint(link,link.next))retained=true
    try {await grant(provider,login,'disconnect')}
    catch {throw new Pause('Disconnected here. Remote sign-out could not be verified. Check access in your provider settings.'+(retained?' Check the local mix folder too.':''))}
    if(retained)throw new Pause('Disconnected. An unverified staging file was left in the project folder.')
    return {}
  }
  // Offline unlink and render cancellation must also work after revocation.
  const offline=op==='unlink'||op==='cancel'||op==='resetDraft'
  if(!offline && (op==='discover'?login.reconnect:connection(login)!=='signed'))
    throw new Pause('Sign in to the original account to resume. Saved projects and transfers are kept.')
  const api=factory(v,provider,login)
  if(op==='discover'){
    if(login.verifying || login.pending){
      requireSafe(api.identity,'Cannot verify this account.')
      const owner=await api.identity()
      const setup=state.setup?.account===login.id?state.setup:undefined
      const expected=[login.owner,setup?.destination?.owner,setup?.reserved?.owner,
        ...state.links.filter(l=>l.account===login.id).map(l=>l.destination.owner)]
      if(!owner || expected.some(id=>id!==undefined&&id!==owner))
        throw new Reconnect('Choose the original account. No projects were moved or sent.')
      login.owner=owner
      delete login.verifying
      delete login.pending
      await v.commit()
    }
    const projects=await api.discover()
    return {projects:projects.map(p=>({id:p.id,label:p.label,remembered:state.links.some(l=>
      l.account===login.id&&l.destination.owner===p.owner&&l.destination.id===p.id)}))}
  }
  if(op==='open'){
    const dest=(await api.discover()).find(p=>p.id===c.id)
    requireSafe(dest,'Choose a current cloud project.')
    const known=state.links.find(l=>l.account===login.id&&l.destination.owner===dest.owner&&l.destination.id===dest.id)
    if(known && !c.separate){
      try {await saved(known.path,known.project)}
      catch {throw new Pause('The linked file is missing or changed. Restore a separate copy or locate the original file.')}
      return {path:known.path,link:connected(known)}
    }
    requireSafe(typeof c.code==='string' && /^(oslib1-)?[A-Za-z0-9_-]{43}$/.test(c.code),'Enter the recovery code from the other device.')
    const binding:Binding={provider,account:login.id,project:'',path:'',destination:dest,code:c.code,pins:[],
      mirror:{space:'',base:null},stamp:'',sequence:0}
    const source=await where(binding,api)
    const index=await listMirror(source)
    const head=unambiguous(index)
    requireSafe(head,'This project has no verified version.')
    const snapshot=await restoreMirror(source,index.space,head)
    const after=await listMirror(source)
    requireSafe(unambiguous(after)===head && after.space===index.space && after.project===index.project,stale)
    const copy=await checkout(c.parent,snapshot)
    // A rescue checkout is local-only. Never replace a link with pending
    // transfers or turn a restore into a second automatic writer.
    if(c.separate)return {path:copy.path}
    Object.assign(binding,{path:copy.path,stamp:copy.stamp,parent:c.parent,project:index.project,mirror:{base:head,space:index.space,cleanup:index.cleanup},pins:[...source.direct.pins]})
    state.links.push(binding)
    await v.commit()
    return {path:copy.path,link:connected(binding)}
  }
  if(op==='setup'||op==='create'){
    requireSafe(!local,'This saved file is already linked.')
    const {stamp}=await saved(path,project)
    let setup=state.setup
    if(!setup||setup.account!==login.id||setup.project!==project||setup.path!==path) {
      requireSafe(op==='setup','Reconnect this project.')
      setup={id:randomUUID(),path,project,provider,account:login.id,code:newLibraryCode()}
      state.setup=setup
      await v.commit()
    }
    // Previously interrupted Google creations always used a managed marker.
    // Reading that format is independent of consenting to move files to trash.
    const locked=setup.managed ?? (setup.reserved ? provider==='google' : undefined)
    if(op==='setup')return {id:setup.id,code:setup.code,managed:locked}
    requireSafe(setup.id===c.id,'Review the recovery code first.')
    const manageHistory=provider==='google' && c.manageHistory===true
    const managed=locked ?? manageHistory
    requireSafe(!manageHistory || managed,'This interrupted setup uses permanent history. Resume without automatic cleanup.')
    const auth={provider,id:login.id}
    const result=await provision({
      provider,project,directory:null,audit:[],copies:[],key:await libraryKey(setup.code),
      enroll:{auth,owner:login.owner,cleanup:managed,reserved:setup.reserved,destination:setup.destination}
    },api,async step=>{
      if(step.enroll){
        setup.managed=managed
        setup.reserved=step.enroll.reserved
        setup.destination=step.enroll.destination
        await v.commit()
      }
    })
    requireSafe(result.direct&&result.mirror,'Cloud setup did not finish.')
    const binding:Binding={provider,account:login.id,path,project,stamp,queued:stamp,sequence:0,code:setup.code,
      destination:result.direct.destination,mirror:result.mirror,manageHistory,pins:[...result.direct.pins]}
    state.links.push(binding)
    delete state.setup
    await v.commit()
    return {link:connected(binding)}
  }
  requireSafe(local&&local.account===login.id&&local.provider===provider,missing)
  if(op==='retryHistory'){
    requireSafe(provider==='google' && local.manageHistory && local.historyDeferred && local.mirror.cleanup &&
      local.mirror.base && !local.draft && !local.next && !local.queued && !local.incoming,
      'Finish syncing the current version before retrying Drive history.')
    const destination=await where(local,api)
    const index=await listMirror(destination)
    validateHead(index,local)
    const now=Date.now()
    const history=destination.directory.managed?.history
    requireSafe(local.mirror.writer && history && history.receipts.every(r=>r.saved<=now) &&
      index.rows.every(row=>row.saved<=now),'Drive history is still paused. Check the current project and system clock.')
    const after=await maintainMirror(destination,local.mirror,index,now)
    validateHead(after,local)
    local.historyDeferred=!!after.cleanupDeferred
    local.pins=[...destination.direct.pins]
    await v.commit()
    return {link:connected(local)}
  }
  if(op==='history'){
    requireSafe(provider==='google' && local.mirror.cleanup && typeof c.manageHistory==='boolean',
      'History management needs a managed Google Drive project.')
    local.manageHistory=c.manageHistory
    delete local.historyDeferred
    await v.commit()
    return {link:connected(local)}
  }
  if(op==='resetDraft'){
    requireSafe(local.draft && (local.draft.started??0)<Date.now()-60000,'Wait for the render to finish before resetting it.')
    // The reservation holds a name, never proof that we created a file there.
    // An interrupted render may leave a WAV for manual review.
    delete local.draft
    await v.commit()
    return {}
  }
  if(op==='unlink'||op==='adopt'||op==='check')requireSafe(!local.draft,'Finish or cancel the pending render first.')
  if(op==='unlink'){
    state.links=state.links.filter(l=>l!==local)
    await v.commit()
    if(local.next&&!await discardPrint(local,local.next))
      throw new Pause('Sync stopped. An unverified staging file was left in the project folder.')
    return {}
  }
  if(op==='check'||op==='adopt')return incoming(v,local,api,c)
  if(op==='prepare'){
    requireSafe(!local.incoming,stale)
    requireSafe(!local.next,'Finish the queued transfer first.')
    const draft=await reservePrint(local,c.frames,c.title)
    requireSafe(!local.queued||local.queued===draft.stamp,'The saved file has changed. Verify the local mix and save again.')
    // A crashed render is never promoted automatically or used in place of
    // a new save. A concurrent live render must finish or be cancelled.
    if(local.draft) {
      requireSafe((local.draft.started??0)<Date.now()-3600000,'A render is still pending. Cancel it before trying again.')
    }
    local.draft=draft
    await v.commit()
    return {path:draft.path,id:draft.id}
  }
  if(op==='cancel'){
    if(local.draft && local.draft.id===c.id){
      delete local.draft
      await v.commit()
    }
    return {}
  }
  if(op==='send'){
    requireSafe(local.draft && local.draft.id===c.id && !local.next,'The prepared mix changed. Save again.')
    local.next=local.draft
    delete local.draft
    local.sequence++
    // push captures the digest and timing before its first vault commit.
    // A crash before that commit must leave only a draft, never a retry.
  } else requireSafe(op==='retry','Unknown cloud command.')
  try {
    if(op==='retry' && local.next)
      requireSafe(local.next.digest && local.next.timing,
        'Unverified render after an interruption. The file was kept locally. Save again to create a new mix.')
    return await push(v,local,api)
  }
  catch(error){
    if(error instanceof Retry || error instanceof Reconnect)throw error
    // Nothing was published before a manifest reservation. A stale remote
    // version must not permanently block the user from opening that version.
    if(!local.mirror.pending && local.next){
      if(local.next.digest && local.next.timing)await discardPrint(local,local.next)
      delete local.next
      await v.commit()
    }
    throw error
  }
}
