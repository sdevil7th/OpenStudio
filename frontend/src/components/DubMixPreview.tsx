import {useEffect,useRef,useState} from "react";
import {MediaPreviewController,emptyMediaPreview} from "../services/mediaPreview";
import {nativeBridge} from "../services/NativeBridge";
import {productionLibrary} from "../services/productionJobs";
import {previewDub} from "../services/videoExport";
import {getProjectActivation} from "../utils/projectLifetime";
import {Button} from "./ui";

export function DubMixPreview({language,bed,start,end,partial,blocked,run}:{language:string;bed:string;start:number;end:number;partial:boolean;blocked:boolean;run:(fn:()=>Promise<unknown>)=>void}){
 const [status,setStatus]=useState(emptyMediaPreview);
 const owner=useRef<MediaPreviewController|null>(null),token=useRef(""),generation=useRef(0),activation=getProjectActivation();
 async function release(){
   const held=token.current;token.current="";
   await owner.current?.stop();
   if(held)await productionLibrary("dubPreviewRelease",{token:held});
 }
 useEffect(()=>{
   const player=new MediaPreviewController(nativeBridge,setStatus);owner.current=player;
   const interval=setInterval(()=>void player.poll(),250);
   return ()=>{++generation.current;clearInterval(interval);const held=token.current;token.current="";owner.current=null;
     void player.stop().finally(()=>{player.dispose();if(held)void productionLibrary("dubPreviewRelease",{token:held}).catch(()=>undefined);});};
 },[activation,language,bed,start,end,partial]);
 async function play(mode:"original"|"dialogue"|"mix"){
   const ticket=++generation.current;await release();
   if(generation.current!==ticket)return;
   const result=await previewDub(mode,language,bed,start,end,partial);
   if(typeof result.token!=="string"||typeof result.filePath!=="string")throw Error("Missing rendered preview.");
   if(ticket!==generation.current||activation!==getProjectActivation()){await productionLibrary("dubPreviewRelease",{token:result.token});return;}
   token.current=result.token;await owner.current?.start(result.filePath);
 }
 return <div className="flex flex-wrap items-center gap-2" aria-label="Audition delivery range">
   {(["original","dialogue","mix"] as const).map((mode,i)=><Button key={mode} disabled={blocked||end-start>60||end<=start} onClick={()=>run(()=>play(mode))}>{["Original","Dub only","Full mix"][i]}</Button>)}
   <Button onClick={()=>run(async()=>{++generation.current;await release();})}>Stop audition</Button>
   <span role="status" className="text-xs">{end-start>60?"Select up to 60 seconds for audition.":status.error||status.state}</span>
 </div>;
}
