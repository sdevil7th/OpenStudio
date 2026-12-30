import {useEffect, useRef, useState} from "react";
import {useDAWStore} from "../store/useDAWStore";
import {nativeBridge} from "../services/NativeBridge";
import {cancelRender, cancelSetupRetry, retrySetup, runCloud, setupWait, useCloud, type Provider, type RemoteSong} from "../services/desktopCloud";
import {Button, Input} from "./ui";

const names={google:"Google Drive",huggingface:"Hugging Face"};
const providers:Provider[]=["google","huggingface"];
const printId=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const transfer="A normal Save sends a stereo mix and timing when playback stops. The native project and plug-ins stay here. Phone edits open as a separate desktop copy.";

export function CloudSyncPanel({close,disabled}:{close:()=>void;disabled:boolean}){
  const {busy,rendering,message,status,failure,setupRetry}=useCloud();
  const [provider,choose]=useState<Provider>(status?.link?.provider??"google");
  const [projects,list]=useState<RemoteSong[]>();
  const [rescue,restore]=useState(false);
  const [song,select]=useState<RemoteSong>();
  const [ticket,show]=useState<{url:string;code:string;until:number}>();
  const [setup,setSetup]=useState<{id:string;code:string;managed?:boolean}>();
  const [manageHistory,setManageHistory]=useState(false);
  const [review,confirm]=useState<"disconnect"|"unlink"|"resetDraft">();
  const [accepted,acknowledge]=useState<string>();
  const [warning,warn]=useState("");
  const [permission,approve]=useState(false);
  const [code,enter]=useState("");
  const alive=useRef(false);
  const instruction=useRef<HTMLParagraphElement>(null);
  useEffect(()=>{
    if(ticket||projects||setup)instruction.current?.focus();
  },[ticket,projects,setup]);
  const path=useDAWStore(s=>s.projectPath);
  const modified=useDAWStore(s=>s.isModified);
  const link=status?.link;
  // A staged render can change without changing the project file or remote
  // head. Approval belongs only to the exact three versions being reviewed.
  const interrupted=!!link?.update&&(!!link.pending||link.reviewMix!==undefined);
  const reviewMix=interrupted&&link?.pending&&link.synced&&!link.draft&&
    typeof link.reviewMix==="string"&&printId.test(link.reviewMix)?link.reviewMix:undefined;
  const needsConsent=interrupted||link?.resolvedElsewhere||link?.review!==undefined;
  const reviewKey=path&&link?.update&&link.reviewedHead&&link.review&&(!interrupted||reviewMix)
    ?JSON.stringify([path,link.provider,link.reviewedHead,link.downloadId,link.review,reviewMix,link.resolvedElsewhere]):undefined;
  const keepLocal=reviewKey&&accepted===reviewKey?link?.review:undefined;
  useEffect(()=>{acknowledge(undefined)},[reviewKey]);
  const [picking,setPicking]=useState(false);
  const picker=useRef(false);
  const lock=busy||disabled||picking;
  const active=status?.[provider]==="signed";
  const pending=status?.[provider]==="pending";
  const expired=status?.[provider]==="expired";
  const wait=active?Math.ceil(setupWait(provider)):0;
  const linkedWait=link?Math.ceil(setupWait(link.provider)):0;
  const reconnect=link&&status?.[link.provider]!=="signed";
  const paused=reconnect||linkedWait>0;
  const ready=path&&!modified;
  const canAdopt=ready&&!lock&&!paused&&link?.update&&link.reviewedHead&&(!needsConsent||!!keepLocal);
  useEffect(()=>{
    alive.current=true;
    void runCloud("status").then(reply=>{if(alive.current&&reply?.link)choose(reply.link.provider)});
    return ()=>{alive.current=false;cancelSetupRetry()};
  },[]);
  function clear(){
    cancelSetupRetry();restore(false);acknowledge(undefined);setSetup(undefined);setManageHistory(false);approve(false);confirm(undefined);show(undefined);select(undefined);list(undefined);enter("");warn("");
  }
  function reviewAction(action:"disconnect"|"unlink"|"resetDraft"){
    clear();
    confirm(action);
  }
  const retry=!link&&setupRetry&&setup?.id===setupRetry.id&&permission&&active&&provider===setupRetry.provider&&
    path===setupRetry.target.path&&manageHistory===setupRetry.manageHistory&&ready&&!lock?setupRetry:undefined;
  // Reread the monotonic deadline on mount and after background throttling.
  // Closing setup withdraws consent, never the storage provider's hold.
  const [,tick]=useState(0);
  useEffect(()=>{
    const next=wait&&linkedWait?Math.min(wait,linkedWait):wait||linkedWait;
    if(next>0){
      const timer=window.setTimeout(()=>tick(n=>n+1),Math.min(next,next>60000?30000:1000));
      return ()=>window.clearTimeout(timer);
    }
    if(retry)void retrySetup(retry)?.then(result=>{if(alive.current&&result)clear()});
  },[wait,linkedWait,retry]);
  async function connect(){
    const next=await runCloud("start",provider);
    if(!alive.current||!next?.ticket)return;
    show(next.ticket);
    if(!/^https:\/\/auth\.openstudio\.org\.in\/connect\/[\w-]{43}$/.test(next.ticket.url)||
        !await nativeBridge.openExternalURL(next.ticket.url))warn("Could not open sign-in. Check your default browser.");
  }
  async function browse(){
    clear();
    const reply=await runCloud("discover",provider);
    if(alive.current&&reply?.projects)list(reply.projects);
  }
  async function open(update=false,keepTracks=false){
    warn("");
    if(picker.current||update&&(!canAdopt||keepTracks&&needsConsent))return;
    let parent="";
    if(!update&&(!song?.remembered||rescue)){
      picker.current=true;
      setPicking(true);
      try {parent=await nativeBridge.browseForFolder("Choose where to keep the desktop project");}
      catch {warn("The folder picker could not open. Try again.");return;}
      finally {picker.current=false;setPicking(false);}
      if(!parent){warn("Cancelled. No local copy was made.");return;}
    }
    if(!alive.current)return;
    const result=update?await runCloud("adopt",link?.provider,{keepLocal,downloadId:link?.downloadId,reviewedHead:link?.reviewedHead,reviewedMix:reviewMix,keepTracks,acceptResolution:!!keepLocal&&link?.resolvedElsewhere}):await runCloud("open",provider,{id:song?.id,code:code.trim(),parent,separate:rescue});
    if(!alive.current||!result?.path)return;
    close();
    await useDAWStore.getState().requestOpenProject(result.path);
  }
  return <section aria-label="Cloud sync" className="flex min-w-0 flex-col gap-3 p-1 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      {providers.map(key=><Button key={key} active={provider===key} aria-pressed={provider===key} disabled={lock}
        onClick={()=>{clear();choose(key);void runCloud("status")}}>{names[key]}</Button>)}
      <span className="ml-auto text-xs text-daw-text-muted">{active?"Connected":pending?"Awaiting sign-in":expired?"Sign-in needed":"Private pilot"}</span>
    </div>
    {link&&<div className="flex flex-col gap-2 rounded border border-daw-border bg-daw-dark p-3">
      <strong className="break-all">{names[link.provider]} · {link.label}</strong>
      <p className="text-xs">{reconnect?"Sync paused · reconnect "+names[link.provider]:linkedWait?"Sync paused · retry in "+Math.ceil(linkedWait/1000)+" s":link.draft?"Unfinished render":link.resolvedElsewhere?"Chosen version ready for review":link.update?"New phone version ready":link.pending||link.queued?"Saved locally · mix waiting":link.synced?"Automatic sync on":"Waiting for first mix"}</p>
      <p className="text-xs text-daw-text-muted">{transfer} Save As needs a separate link.</p>
      {link.managed&&<label className="text-xs"><input type="checkbox" checked={!!link.manageHistory} disabled={lock||paused}
        onChange={event=>void runCloud("history",link.provider,{manageHistory:event.target.checked})}/> Manage history on this Mac. Move eligible older copies from this Mac to Drive trash after verified saves.</label>}
      {link.provider==="google"&&<p className="text-xs text-daw-text-muted">A project can reach Studio’s 1,152 MiB limit before cleanup. Drive trash still uses account storage.</p>}
      {link.historyDeferred&&<p role="status" className="text-amber-300">Drive history cleanup is waiting. Check access and storage before the next save.</p>}
      {link.historyDeferred&&link.manageHistory&&<Button disabled={lock||paused||!ready||link.draft||link.queued||link.pending||link.update}
        onClick={()=>void runCloud("retryHistory",link.provider)}>Retry Drive history cleanup</Button>}
      {link.update&&link.updatedAt&&<p className="break-words text-xs">{link.resolvedElsewhere?"Chosen version":"Phone version"} saved {new Date(link.updatedAt).toLocaleString()}</p>}
      {link.resolvedElsewhere&&<p role="status" className="text-amber-300">
        Another version was chosen during conflict review. Opening it moves sync to a new copy. This project and its edits stay on your Mac.
      </p>}
      {interrupted&&(reviewKey?<p role="status" className="text-xs text-amber-300">
        The queued mix may not have synced. Your original project stays on this Mac.
        Opening the new copy keeps the hidden file <code className="select-text break-all">.OpenStudioMix-{reviewMix}.wav</code> beside your original project.
      </p>:<p role="alert" className="text-xs text-amber-300">
        Studio could not verify the interrupted mix. Check for updates again before opening the phone copy.
      </p>)}
      {reviewKey&&<label className="text-amber-300"><input type="checkbox" checked={!!keepLocal}
        disabled={lock||paused||!ready} onChange={event=>acknowledge(event.target.checked?reviewKey:undefined)}/>
        {interrupted?" Stop retrying this mix and move sync to the new "+(link.resolvedElsewhere?"chosen version.":"phone copy."):
          link.resolvedElsewhere?" Keep this project on my Mac and sync the chosen version.":
          " Keep my newer desktop save on this Mac only. Move sync to the phone version."}</label>}
      {link.update&&link.additions&&link.reviewedHead&&!needsConsent&&<div className="rounded border border-daw-border p-2 text-xs">
        <strong>Keep the desktop tracks and plug-ins</strong>
        <p className="my-1">Download again and open a copy beside this project. It adds {link.additions} muted phone audio {link.additions===1?"track":"tracks"}. Unmute to remix. Phone instruments and routing stay on the phone. Both projects share the original media. Keep it in place. Sync moves to the new copy.</p>
        <Button disabled={lock||paused||modified} onClick={()=>void open(true,true)}>Open with desktop tracks</Button>
        <p className="mt-1 text-daw-text-muted">To hear the phone mix as saved, choose Open phone update instead.</p>
      </div>}
      <div className="flex flex-wrap gap-2">
        {link.update?<Button variant="primary" disabled={!canAdopt} onClick={()=>void open(true)}>{link.resolvedElsewhere?"Open chosen version":"Open phone update"}</Button>:
          link.draft?<Button disabled={lock} onClick={()=>reviewAction("resetDraft")}>Clear unfinished render…</Button>:
          <Button variant="primary" disabled={lock||paused||!ready} onClick={()=>void runCloud("sync")}>{link.pending?"Retry queued mix":"Sync mix now"}</Button>}
        {link.synced&&!link.draft&&(!link.pending||link.checkPending||link.update)&&<Button disabled={lock||paused} onClick={()=>void runCloud("check",link.provider)}>Check for updates</Button>}
        <Button disabled={lock||link.draft} onClick={()=>reviewAction("unlink")}>Stop project sync…</Button>
      </div>
      {link.update&&link.reviewedHead&&<details key={link.downloadId??link.reviewedHead}>
        <summary className="cursor-pointer py-1">Missing or changed download?</summary>
        <p className="my-1">Download the reviewed version to a new local folder. Previous files and queued edits stay in place. This needs space for another copy.</p>
        <Button disabled={lock||paused||!ready} onClick={()=>{
          acknowledge(undefined);
          void runCloud("check",link.provider,{repair:true,reviewedHead:link.reviewedHead,downloadId:link.downloadId});
        }}>Download fresh copy</Button>
      </details>}
      {modified&&<p>Save the current project before opening an update or syncing a new mix.</p>}
    </div>}
    {!active&&status&&<div className="flex flex-col items-start gap-2">
      <p>{provider==="google"?"Use your private Google Drive. Studio requests access to files you create or choose for the app.":"Use a private bucket on a personal Free account. Studio checks billing eligibility and requires permission for app-created resources."}</p>
      {expired&&<p role="status">Sign in again with the same account. Projects and waiting mixes are kept on this Mac.</p>}
      {ticket&&pending&&<>
        <p tabIndex={0} ref={instruction}>Enter this code only on the OpenStudio page opened by this Mac. After approval return here and choose Check sign-in.</p>
        <input aria-label="Sign-in code" className="w-44 select-all rounded bg-daw-dark p-2 font-mono text-lg tracking-widest"
          autoComplete="off" readOnly value={ticket.code} onFocus={event=>event.target.select()}/>
      </>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={lock} onClick={()=>void connect()}>{pending?"Reopen sign-in":expired?"Reconnect "+names[provider]:"Connect "+names[provider]}</Button>
        {pending&&<Button disabled={lock} onClick={()=>void browse()}>Check sign-in</Button>}
        {(pending||expired)&&<Button disabled={lock} onClick={()=>reviewAction("disconnect")}>Disconnect {names[provider]}…</Button>}
      </div>
    </div>}
    {active&&<>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={lock||wait>0} onClick={()=>void browse()}>Open cloud project…</Button>
        {!link&&<Button disabled={lock||!ready||wait>0} onClick={async()=>{
          clear();
          const reply=await runCloud("setup",provider);
          if(reply?.code&&reply.id)setSetup({id:reply.id,code:reply.code,managed:reply.managed});
        }}>Sync this project…</Button>}
        <Button disabled={lock} onClick={()=>reviewAction("disconnect")}>Disconnect {names[provider]}…</Button>
      </div>
      {wait>0&&link?.provider!==provider&&<p className="text-xs" role="timer">{names[provider]} paused setup for this project. Try again in {wait>60000?Math.ceil(wait/60000)+" min":Math.ceil(wait/1000)+" s"}.</p>}
      {!link&&!ready&&<p className="text-xs text-daw-text-muted">Save the project locally before enabling automatic sync.</p>}
      {projects&&!song&&<div className="flex flex-col items-start gap-1">
        <p ref={instruction} tabIndex={0} className="text-xs text-daw-text-muted">{projects.length?"Choose a project. Titles stay encrypted until opened. If you closed this window while opening a song, choose its linked copy here.":"No private projects found on this account."}</p>
        {projects.map(item=><Button key={item.id} disabled={lock} onClick={()=>{select(item);approve(false)}}>
          {item.label}{item.remembered?" · linked":""}</Button>)}
      </div>}
      {song&&<div className="flex flex-col gap-2">
        <strong>{song.label}</strong>
        {song.remembered&&<label><input type="checkbox" checked={rescue} onChange={e=>{restore(e.target.checked);enter("");approve(false)}}/> Restore a separate local copy</label>}
        {(!song.remembered||rescue)&&<>
          <Input label="Project or library recovery code" value={code} type="password" autoComplete="off" spellCheck={false}
            onChange={event=>enter(event.target.value)} fullWidth/>
          <p className="text-xs text-daw-text-muted">A new local folder will hold the reference and muted source tracks, including untrimmed audio. {transfer}</p>
          {rescue?<p>This copy stays offline. The original link and any waiting changes are kept.</p>:
            <label><input type="checkbox" checked={permission} onChange={e=>approve(e.target.checked)}/> Enable automatic sync for this copy</label>}
        </>}
        <div className="flex gap-2">
          <Button variant="primary" disabled={lock||wait>0||(rescue?!code.trim():!song.remembered&&(!permission||!code.trim()))} onClick={()=>void open()}>
            {rescue?"Choose folder and restore…":song.remembered?"Open linked copy":"Choose folder and open…"}</Button>
          <Button disabled={lock} onClick={clear}>Cancel</Button>
        </div>
      </div>}
      {setup&&<>
        <p tabIndex={0} ref={instruction}>{transfer} Use a private local project folder. Keep this recovery code separately to open the song on another device.</p>
        <input aria-label="Recovery code" className="w-full select-all rounded bg-daw-dark p-2 font-mono text-sm" readOnly value={setup.code} onFocus={e=>e.target.select()}/>
        <label><input type="checkbox" disabled={lock} checked={permission} onChange={e=>{if(!e.target.checked)cancelSetupRetry();approve(e.target.checked)}}/> I saved the code and want to send this mix on Save.</label>
        {provider==="google"&&setup.managed!==false&&<label><input type="checkbox" checked={manageHistory} disabled={lock}
          onChange={e=>{cancelSetupRetry();setManageHistory(e.target.checked)}}/> Manage Drive history automatically
          <span className="block text-xs text-daw-text-muted">Keep recent versions. Move eligible older Studio copies to Drive trash after verification. Managed projects require a compatible Studio build. A project can reach 1,152 MiB before cleanup starts. Drive trash still uses account storage.</span>
        </label>}
        {provider==="google"&&<p className="text-xs text-daw-text-muted">{setup.managed===true
          ?"This project already uses managed history. This choice applies to this Mac only."
          :setup.managed===undefined?"Leaving management off creates a permanent history. The format cannot be changed later.":null}</p>}
        {setup.managed===false&&provider==="google"&&<p>This interrupted setup keeps all versions. Check available Drive space before syncing.</p>}
        {retry&&<p role="status">Setup will retry automatically if you keep this panel open. Cancel to stop.</p>}
        <div className="flex gap-2"><Button variant="primary" disabled={lock||!permission||!ready||wait>0} onClick={async()=>{
          if(await runCloud("create",provider,{id:setup.id,manageHistory}))clear();
        }}>Enable automatic sync</Button><Button disabled={lock} onClick={clear}>Cancel</Button></div>
      </>}
    </>}
    {review&&<div className="flex flex-col gap-2 rounded border border-daw-border p-2">
      <strong>{review==="disconnect"?"Disconnect "+names[provider]+" on this Mac":(review==="unlink"?"Stop sync for ":"Clear unfinished render for ")+link?.label}</strong>
      <p>{review==="resetDraft"?"Clear only when no other window is exporting. The next Save makes a new mix. Any unfinished .OpenStudioMix WAV stays in the project folder.":
        review==="disconnect"?"Stop all transfers for this account and discard its temporary mixes on this Mac? Original projects and cloud files are kept. Keep your recovery codes to reconnect.":
        "Stop automatic sync for this file? A waiting temporary mix will be discarded. Both projects are kept."}</p>
      <div className="flex gap-2"><Button disabled={lock} onClick={async()=>{
        await runCloud(review,review==="disconnect"?provider:link?.provider);
        clear();
      }}>{review==="disconnect"?"Disconnect account":review==="unlink"?"Stop project sync":"Clear render"}</Button><Button disabled={lock} onClick={()=>confirm(undefined)}>Cancel</Button></div>
    </div>}
    {rendering&&<Button onClick={cancelRender}>Cancel cloud render</Button>}
    <p role="status" className="break-words text-xs text-daw-text-muted">{message}</p>
    {(failure||warning)&&<p role="alert" className="break-words text-xs text-amber-300">{failure||warning}</p>}
  </section>;
}
