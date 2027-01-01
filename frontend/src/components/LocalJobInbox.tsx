import {useEffect,useRef,useState} from "react";
import {nativeBridge} from "../services/NativeBridge";
import {Button,Input} from "./ui";

interface Review {
  version:1;
  token:string;
  name:string;
  kind:"music"|"speech"|"translation";
  model:string;
  voice?:string;
  text:string;
  start:number;
  end?:number;
  seconds:number;
  tempo:number;
  seed?:number;
  freeMiB:number;
  reserveMiB:number;
  issue?:string;
}
type Phase="checking"|"rendering"|"stopping";
const seconds=(frames:number)=>(frames/48000).toFixed(3)+" s";
const bridge=()=>window.__JUCE__?.backend?.desktopInbox;

export function LocalJobInbox({disabled}:{disabled:boolean}){
  const [file,choose]=useState<File>();
  const [code,enter]=useState("");
  const [directory,locate]=useState("");
  const [review,preview]=useState<Review>();
  const [phase,progress]=useState<Phase>();
  const [failure,warn]=useState("");
  const [receipt,complete]=useState("");
  const active=useRef<string|undefined>(undefined);
  const stopping=useRef(false);
  const picker=useRef<HTMLInputElement>(null);
  const locked=!!phase||disabled;

  function clear(){
    preview(undefined);
    warn("");
    complete("");
  }
  function stop(){
    const id=active.current;
    if(!id)return;
    stopping.current=true;
    progress("stopping");
    void bridge()?.(id,"cancel").catch(()=>{});
  }
  useEffect(()=>()=>{
    const id=active.current;
    active.current=undefined;
    if(id)void bridge()?.(id,"cancel").catch(()=>{});
  },[]);
  async function run(approved?:Review){
    if(locked||active.current||!file||!code.trim())return;
    const id=crypto.randomUUID().replace(/-/g,"");
    active.current=id;
    stopping.current=false;
    progress(approved?"rendering":"checking");
    warn("");
    complete("");
    try{
      if(!file.size||file.size>9216)throw Error("Choose the original encrypted .osjob request (up to 9 KiB).");
      const path=approved?directory:await nativeBridge.browseForFolder("Select a folder for the encrypted reply");
      if(!path||active.current!==id)return;
      locate(path);
      const data=btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer())));
      if(active.current!==id||stopping.current)return;
      const response=await bridge()?.(id,JSON.stringify({op:approved?"render":"review",data,code:code.trim(),
        directory:path,review:approved?.token})) as (Review&{ok:boolean;error?:string;bytes?:number})|undefined;
      if(active.current!==id)return;
      if(!response?.ok||response.version!==1)throw Error(response?.error||"Local job unavailable. Wait for any previous job to stop.");
      if(!approved){
        preview(response);
        return;
      }
      if(approved.name!==response.name||!response.bytes)throw Error("Could not verify the reply. Check the destination.");
      complete("Encrypted reply saved · "+response.bytes.toLocaleString()+" bytes · "+path+"/"+response.name);
      enter("");
      choose(undefined);
      if(picker.current)picker.current.value="";
      preview(undefined);
    }catch(error){
      if(active.current===id){
        preview(undefined);
        warn(error instanceof Error?error.message:"Local job interrupted. Check the destination.");
      }
    }finally{
      if(active.current===id){active.current=undefined;progress(undefined)}
    }
  }
  return <div className="flex min-w-0 flex-col gap-3 text-sm">
    <p>Open an encrypted phone or web request. Speech, translation and instrumental generation use installed tools on this Mac. Your current project stays unchanged.</p>
    <label className="flex min-w-0 flex-col gap-1">Request file
      <input ref={picker} className="max-w-full" type="file" disabled={locked} accept=".osjob,application/octet-stream"
        onChange={event=>{clear();choose(event.target.files?.[0])}}/>
    </label>
    <Input label="Job code" type="password" value={code} autoComplete="off" spellCheck={false} disabled={locked}
      onChange={event=>{clear();enter(event.target.value)}} fullWidth/>
    <div><Button disabled={locked||!file||!code.trim()} onClick={()=>void run()}>
      {review?"Change folder and review":"Choose reply folder and review"}
    </Button></div>
    {review&&<section aria-label="Local request" className="flex flex-col gap-2 rounded border border-daw-border p-3">
      <strong>{review.model}{review.voice&&" · "+review.voice}</strong>
      <p>Start {seconds(review.start)}{review.end?" · End "+seconds(review.end):""}
        {review.kind==="music"&&" · "+review.seconds+" s · "+review.tempo+" BPM · Seed "+(review.seed??"automatic")}</p>
      <bdi dir="auto" className="max-h-32 select-text overflow-auto whitespace-pre-wrap break-words">{review.text}</bdi>
      <p className="select-text break-all text-xs">{directory}/{review.name}</p>
      <p className="text-xs text-daw-text-muted">At least {review.reserveMiB} MiB free required · {review.freeMiB} MiB available. Model loading may need more memory and disk space. Temporary files stay local.</p>
      {review.issue?<p role="alert">{review.issue}</p>:<>
        <p>Check the text and permission to use this engine. Use a local disk that supports hard links. Only the encrypted reply goes in the selected folder.</p>
        <div><Button variant="primary" disabled={locked} onClick={()=>void run(review)}>Render locally and save reply</Button></div>
      </>}
    </section>}
    {phase&&<div className="flex flex-wrap items-center gap-2">
      <span role="status">{phase==="checking"?"Reviewing request…":phase==="stopping"?"Waiting for engine to stop…":"Running local engine…"}</span>
      {phase!=="checking"&&<Button disabled={phase==="stopping"} onClick={stop}>Cancel local job</Button>}
    </div>}
    {failure&&<p role="alert" className="break-words text-amber-300">{failure}</p>}
    {receipt&&<p className="select-text break-all" role="status">{receipt}. Bring it back to Studio with the original code to review and insert.</p>}
    <p className="text-xs text-daw-text-muted">Changing tabs or closing Project Manager cancels unfinished work. Keep the job code separately.</p>
  </div>;
}
