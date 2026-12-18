import {useState} from "react";
import {cloneEngines, indicPackSpace, type CloneEngine} from "../utils/cloneLanguages";
import {cloningStatus, setupCloningRuntime, uninstallCloningRuntime, type CloningStatus} from "../services/speechSynthesis";
import {nativeBridge} from "../services/NativeBridge";
import {Button, Checkbox, NativeSelect} from "./ui";

export function CloneEngineSetup({provider, blocked, status, run, onSetup}:{
  provider:CloneEngine; blocked:boolean; status:CloningStatus;
  run:(f:()=>Promise<unknown>)=>void;
  onSetup:()=>Promise<void>;
}) {
  const [confirmed,setConfirmed]=useState(false),[source,setSource]=useState(""),[device,setDevice]=useState<"cpu"|"cuda">(status.device??"cpu");
  const [removing,setRemoving]=useState(false);
  const [parent,setParent]=useState(""),[volume,setVolume]=useState<CloningStatus>();
  const name=cloneEngines[provider].name;
  const space=provider==="qwen3-local"?null:indicPackSpace[provider];
  const installed=status.installed||status.ready;
  const location=volume??status;
  const insufficient=!!space&&location.freeDiskBytes!==undefined&&location.freeDiskBytes<space.stagingGB[device]*1e9;
  const reusableGB=(status.installedModelBytes??0)/1e9;
  if(!status.available&&!installed) return <p role="status" className="text-sm text-daw-text-secondary">{status.reason||"This model is unavailable on this computer."}</p>;
  return <details open={!installed} className={installed?"space-y-2 text-xs text-daw-text-secondary":"space-y-2 rounded border border-daw-border p-2"}>
    <summary className="cursor-pointer">{installed?"Manage "+name+" installation":"Set up local cloning"}</summary>
    {location.installPath&&<p className="break-all text-xs">Install folder: {location.installPath}{status.device?" · Current device: "+status.device.toUpperCase():""}</p>}
    {provider!=="qwen3-local" && <>
      {provider==="indicf5-local"&&<>
        <p className="text-xs">Accept AI4Bharat's model access terms and sign in to Hugging Face on this PC before downloading IndicF5.</p>
        <Button disabled={blocked} onClick={()=>run(async()=>{
          if(!await nativeBridge.openExternalURL("https://huggingface.co/ai4bharat/IndicF5"))throw Error("Open https://huggingface.co/ai4bharat/IndicF5 in your browser to review model access.");
        })}>Review IndicF5 model access</Button>
      </>}
      <NativeSelect label="Inference device" value={device} disabled={blocked} options={[{value:"cpu",label:"CPU"},{value:"cuda",label:"NVIDIA CUDA"}]}
        onChange={v=>{setDevice(v as "cpu"|"cuda");setConfirmed(false);}}/>
      <p className="text-xs text-daw-text-secondary">
        {device==="cpu"?"CPU generation can take a minute or more for one sentence. Choose NVIDIA CUDA if you have a compatible GPU and driver.":"CUDA requires a compatible NVIDIA GPU and driver. Close other GPU-heavy apps before loading the model."}
      </p>
      {space&&<p className="text-xs">Model download about {space.modelGB} GB · Estimated installed size {space.installedGB[device]} GB · Allow {space.stagingGB[device].toFixed(2)} GB free for setup.</p>}
      {device==="cuda"&&<p className="text-xs">Measured example with CUDA · {provider==="indicf5-local"?"7.23":"8.71"} GB installed. Actual size varies.</p>}
      {!installed&&<Button disabled={blocked} onClick={()=>run(async()=>{
        const path=await nativeBridge.browseForFolder("Install to a local folder");
        if(!path)return;
        setConfirmed(false);
        const next=await cloningStatus(provider,path);
        if(!next.installPath||next.freeDiskBytes===undefined)throw Error("Cannot check this drive. Choose a connected local folder.");
        setParent(path);setVolume(next);
      })}>Install to…</Button>}
      {location.freeDiskBytes!==undefined&&<p className="text-xs">Available on this drive: {(location.freeDiskBytes/1e9).toFixed(2)} GB.</p>}
      {insufficient&&<p role="alert" className="text-xs text-amber-300">Free up space on this drive or choose a larger drive before setup.</p>}
      <p className="text-xs">Use existing files as the source, or download them during setup.</p>
      {space&&status.installedModelBytes!==undefined&&<p className="text-xs">Installed model files: {reusableGB.toFixed(2)} GB, plus runtime packages.
        {!source&&status.ready&&<> Reinstall checks these files for reuse. Estimated new model download if intact: 0 GB.</>}
      </p>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={blocked} onClick={()=>run(async()=>{const path=await nativeBridge.browseForFolder("Choose the downloaded model snapshot");if(path){setSource(path);setConfirmed(false);}})}>Choose local model folder</Button>
        {source&&<Button disabled={blocked} onClick={()=>{setSource("");setConfirmed(false);}}>Use model download</Button>}
      </div>
      {source&&<><p className="break-all text-xs">{source}</p><p className="text-xs">Setup checks the pinned file manifest online and downloads runtime packages.{provider==="indicf5-local"?" Include the vocos subfolder to use a locally supplied vocoder.":""}</p></>}
    </>}
    <Checkbox label={source?"Install the selected model and its pinned runtime packages":"Download the pinned model and Python packages from Hugging Face, PyPI and PyTorch into a separate per-user environment"}
      checked={confirmed} disabled={blocked} onChange={e=>setConfirmed(e.target.checked)}/>
    <Button disabled={blocked||!confirmed||removing||insufficient} onClick={()=>run(async()=>{setConfirmed(false);try{await setupCloningRuntime(provider,device,source,parent);setVolume(undefined);setParent("");}finally{await onSetup();}})}>
      {provider==="qwen3-local"?"Set up local cloning":(installed?"Reinstall ":"Install ")+name}
    </Button>
    {provider!=="qwen3-local"&&installed&&(removing?<div className="space-y-2 rounded border border-daw-border p-2">
      <p className="text-xs">Remove the {name} model and its runtime from this PC? Saved recordings, voice references and project settings are kept. To generate again, reinstall this pack.</p>
      <div className="flex gap-2"><Button disabled={blocked} onClick={()=>run(async()=>{setRemoving(false);try{await uninstallCloningRuntime(provider,true);}finally{await onSetup();}})}>Confirm removal</Button>
      <Button disabled={blocked} onClick={()=>setRemoving(false)}>Keep pack</Button></div>
    </div>:<Button disabled={blocked} onClick={()=>{setConfirmed(false);setRemoving(true);}}>Remove {name} pack</Button>)}
  </details>;
}
