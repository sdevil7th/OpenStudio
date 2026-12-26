import { DubMixPreview } from "./DubMixPreview";
import { deliveryAudio } from "../utils/dialoguePlacement";
import { captionChoices } from "../utils/dialogueVariants";
import {WorkflowHelp} from "./WorkflowHelp";
import { useEffect,useMemo,useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { exportVideo } from "../services/videoExport";
import { productionLibrary,useProductionJob } from "../services/productionJobs";
import { Button, Input, NativeSelect } from "./ui";
import {copyablePicture,hdr10EditedPictureIssue,supportedCopyCodec,supportedDeliveryRate,supportedEncodedCanvas,supportedHdr10Canvas} from "../utils/videoExport";

const hdrFrameRates = ["24/1","25/1","30/1","24000/1001","30000/1001"];
const frameRates = ["24/1","25/1","30/1","50/1","24000/1001","30000/1001","60000/1001","60/1"];
const largeCanvases = new Set(["3840x2160", "2160x3840"]);

export function VideoExportPanel({run,blocked}:{run:(fn:()=>Promise<unknown>)=>void;blocked:boolean}) {
  const {tracks,cues,voices} = useDAWStore(useShallow(s=>({tracks:s.tracks,cues:s.productionDocument.cues,voices:s.productionDocument.voices})));
  const job = useProductionJob(useShallow(s=>({mode:s.mode,result:s.result})));
  const pictures = useMemo(()=>tracks.flatMap(t=>t.linkedVideoOwner?t.clips.filter(c=>c.linkedVideo?.pictureEnabled):[]),[tracks]);
  const pictureEnd = pictures.reduce((last,c)=>Math.max(last,c.startTime+c.duration),0);
  const [parent,setParent]=useState(""),[name,setName]=useState("Video delivery"),[start,setStart]=useState(0),[end,setEnd]=useState(pictureEnd);
  const [format,setFormat]=useState<"mp4-h264"|"mp4"|"mkv">("mp4-h264"),[mode,setMode]=useState<"encode"|"copy">("encode"),[rate,setRate]=useState("source"),[size,setSize]=useState("source");
  const copying=mode==="copy";
  const range = useMemo(() => pictures.flatMap(c => c.linkedVideo && c.startTime < end && c.startTime+c.duration > start
    ? [{ video: c.linkedVideo, start: c.startTime, duration: c.duration }] : []), [pictures,start,end]);
  const editedHdr = !copying && range.some(({video}) => video.displayGeometry?.hdr10);
  const hdrIssue = editedHdr ? hdr10EditedPictureIssue(range,start,end) : undefined;
  const deliveryFormat = editedHdr ? "mkv" : format;
  const copySource=useMemo(()=>copyablePicture(tracks,start,end),[tracks,start,end]);
  const source=copying?copySource?.video:range[0]?.video;
  const sourceRate=source&&supportedDeliveryRate(source)?`${source.frameRate.numerator}/${source.frameRate.denominator}`:null;
  const rateChoices = editedHdr ? hdrFrameRates : frameRates;
  const sourceRateFits = source && sourceRate &&
    (!editedHdr || source.frameRate.numerator / source.frameRate.denominator <= 30);
  const chosenRate = editedHdr && rate !== "source" && !rateChoices.includes(rate) ? "source" : rate;
  const outputRate = copying ? sourceRate ?? "25/1" : chosenRate === "source"
    ? sourceRateFits ? sourceRate : editedHdr ? "30/1" : "25/1"
    : chosenRate;
  const [rateNum,rateDen]=outputRate.split("/").map(Number);
  const display=source?.displayGeometry??source;
  const canvasAllowed = editedHdr ? supportedHdr10Canvas : supportedEncodedCanvas;
  const sourceCanvas=display&&canvasAllowed(display.width,display.height,editedHdr ? Math.min(60,end-start) : end-start,rateNum/rateDen)
    ? `${display.width}x${display.height}` : null;
  const chosenSize = editedHdr && largeCanvases.has(size) ? "source" : size;
  const outputCanvas=copying&&source?`${source.width}x${source.height}`:chosenSize==="source"?sourceCanvas??"1280x720":chosenSize;
  const hdrRangeIssue = editedHdr && end-start > 60 ? "Edited HDR10 supports up to 60 seconds." : hdrIssue;
  const [oldCodec,setOldCodec]=useState<{source:typeof source;name:string}|null>(null),[codecError,setCodecError]=useState("");
  useEffect(()=>{
    let retired=false;
    setCodecError("");
    if(copying&&source&&!source.videoCodec) {
      void productionLibrary("linkedPictureCodec",{filePath:source.filePath,sourceBytes:source.sourceBytes,sourceModified:source.sourceModified,videoStream:source.videoStream}).then(reply=>{
        if(typeof reply.codec!=="string")throw Error("Missing source codec.");
        if(!retired)setOldCodec({source,name:reply.codec});
      }).catch(error=>{if(!retired)setCodecError(String(error));});
    }
    return ()=>{retired=true;};
  },[source,copying]);
  const copyCodec=source?.videoCodec??(oldCodec?.source===source?oldCodec?.name:undefined);
  const [capabilities,setCapabilities]=useState<{h264:boolean;probe:boolean}|null>(null),[capabilityError,setCapabilityError]=useState("");
  useEffect(()=>{let retired=false;void productionLibrary("videoExportCapabilities",{}).then(r=>{if(retired)return;if(typeof r.h264Available!=="boolean"||typeof r.probeAvailable!=="boolean")throw Error("Video runtime check returned invalid capabilities.");setCapabilities({h264:r.h264Available,probe:r.probeAvailable});if(!r.h264Available)setFormat("mp4");}).catch(e=>{if(!retired)setCapabilityError(String(e));});return()=>{retired=true;};},[]);
  const choices=captionChoices(cues), [caption,setCaption]=useState(""),[extra,setExtra]=useState<string[]>([]);
  const [audioLanguage,setAudioLanguage]=useState(""),[bed,setBed]=useState(""),[partial,setPartial]=useState(false);
  const audioIssue=useMemo(()=>{
    if(!audioLanguage)return "";
    try{const p=deliveryAudio(tracks,cues,voices,audioLanguage,bed?[bed]:[],start,end,partial);return p.missing.length?"Partial preview skips: "+p.missing.join(" | "):"";}catch(error){return error instanceof Error?error.message:String(error);}
  },[audioLanguage,tracks,cues,voices,bed,start,end,partial]);
  const scope=choices.find(c=>c.value===caption)?.value??choices[0]?.value;
  const [subtitles,setSubtitles]=useState(false),[stems,setStems]=useState<string[]>([]);
  return <section aria-label="Video export" className="space-y-3 rounded border border-daw-border p-3">
    <h3 className="font-medium">Export video delivery</h3>
    <WorkflowHelp title="What is included in the export">Exports enabled linked picture with the actual stereo DAW master mix, including FX and mute/solo routing. Picture gaps and any added end range are black. The end rounds up to a whole output frame; audio stops there. No automatic FX tail. Original video audio is never added a second time.</WorkflowHelp>
    <div className="grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <Input label="Delivery parent folder" value={parent} onChange={e=>setParent(e.target.value)} disabled={blocked}
          fullWidth className="min-w-0 flex-1" title={parent || undefined}/>
        <Button className="shrink-0 self-start sm:self-auto" disabled={blocked} onClick={()=>run(async()=>{
          const folder=await nativeBridge.browseForFolder("Choose video delivery parent folder");
          if(folder)setParent(folder);
        })}>Choose video destination</Button>
      </div>
      <Input label="New delivery folder" value={name} onChange={e=>setName(e.target.value)} disabled={blocked} fullWidth/>
    </div>
    <div className="flex flex-wrap gap-3"><Input label="Video export start (seconds)" type="number" value={copying?copySource?.start??start:start} onChange={e=>setStart(Number(e.target.value))} disabled={blocked||copying}/><Input label="Video export end (seconds)" type="number" value={copying?copySource?.end??end:end} onChange={e=>setEnd(Number(e.target.value))} disabled={blocked||copying}/>{!copying&&<Button disabled={blocked||!pictureEnd} onClick={()=>{setStart(0);setEnd(pictureEnd);}}>Use picture bounds</Button>}</div>
    <div className="flex flex-wrap gap-3">
      <NativeSelect label="Picture export mode" value={mode} onChange={v=>setMode(v==="copy"?"copy":"encode")} disabled={blocked} options={[{value:"encode",label:"Encode edited picture"},{value:"copy",label:"Copy unchanged full picture",disabled:!copySource}]}/>
      {!copying&&<NativeSelect label="Video delivery format" value={deliveryFormat} onChange={v=>setFormat(v as typeof format)}
        disabled={blocked||!capabilities||editedHdr} options={editedHdr
          ? [{value:"mkv",label:"Matroska · HDR10 FFV1 / float PCM"}]
          : [{value:"mp4-h264",label:"MP4 · H.264 / AAC",disabled:!capabilities?.h264},{value:"mp4",label:"MP4 · MPEG-4 Part 2 / AAC"},{value:"mkv",label:"Matroska · FFV1 / float PCM"}]}/>}
    </div>
    {capabilityError&&<p role="alert" className="text-xs">{capabilityError}</p>}{capabilities&&!capabilities.probe&&<p role="alert" className="text-xs">FFprobe is unavailable. Repair the bundled video runtime before exporting.</p>}
    {copying ? <p className="text-xs" aria-label="Original picture format">
      {codecError||(!copySource?"Select a range with one complete, unchanged picture.":copyCodec&&!supportedCopyCodec(copyCodec)?"This source codec requires encoding.":
        `MP4 · ${copyCodec==="h264"?"H.264":copyCodec==="hevc"?"HEVC":copyCodec==="mpeg4"?"MPEG-4 Part 2":"Reading source codec…"} · ${outputCanvas.replace("x","×")} · ${outputRate} fps · AAC mix`)}
    </p> : <div className="flex flex-wrap gap-3">
      <NativeSelect label="Output frame rate" value={chosenRate} onChange={v=>setRate(String(v))} disabled={blocked}
        options={[{value:"source",label:sourceRateFits?`Match source · ${sourceRate} fps`:editedHdr?"HDR10 default · 30 fps":"Default · 25 fps"},...rateChoices.map(value=>({value,label:value}))]}/>
      <NativeSelect label="Encoded video canvas" value={chosenSize} onChange={v=>setSize(String(v))} disabled={blocked}
        options={[{value:"source",label:sourceCanvas?`Match source · ${sourceCanvas.replace("x","×")}`:"Default · 1280×720"},{value:"640x360",label:"640×360"},{value:"1280x720",label:"1280×720"},{value:"1920x1080",label:"1920×1080"},{value:"1080x1920",label:"1080×1920 portrait"},
          ...(editedHdr?[]:[{value:"3840x2160",label:"3840×2160 (up to 60 s / 30 fps)"},{value:"2160x3840",label:"2160×3840 (up to 60 s / 30 fps)"}])]}/>
    </div>}
    <WorkflowHelp title="Codec and canvas details">Encoding fits crop inside the canvas with black bars. H.264 uses Windows Media Foundation software encoding with an automatic canvas/rate-based bitrate; the Windows media components must be available. MPEG-4 Part 2 remains an explicit alternative. Copy preserves original dimensions and only accepts one complete uncropped H.264/HEVC/MPEG-4 source at zero source timestamp and its original frame rate. Matroska retains lossless encoded picture and float PCM audio; player support varies.</WorkflowHelp>
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={subtitles} disabled={blocked||!cues.length} onChange={e=>setSubtitles(e.target.checked)}/>Include timed cues as SRT sidecar ({cues.length})</label>
    {subtitles&&<><NativeSelect label="Primary captions" value={scope??""} options={choices} disabled={blocked} onChange={v=>setCaption(String(v))}/>
      {choices.filter(c=>c.value!==scope).map(c=><label key={c.value} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={extra.includes(c.value)} disabled={blocked} onChange={e=>setExtra(e.target.checked?[...extra,c.value]:extra.filter(k=>k!==c.value))}/>Additional sidecar: {c.label}</label>)}</>}
    <NativeSelect label="Audio delivery" value={audioLanguage} options={[{value:"",label:"Arrangement mix"},...choices.filter(c=>c.value!=="@lyrics").map(c=>({value:c.value,label:"Target-language dub ("+c.value+")"}))]} disabled={blocked} onChange={v=>{setAudioLanguage(String(v));setStems([]);if(v)setCaption(String(v));}}/>
    {audioLanguage&&<><NativeSelect label="Music and effects bed" value={bed} options={[{value:"",label:"Dub only"},...tracks.filter(t=>!t.linkedVideoOwner&&t.type==="audio"&&t.clips.length&&!t.midiClips.length).map(t=>({value:t.id,label:t.name}))]} disabled={blocked} onChange={v=>setBed(String(v))}/>
      <p className="text-xs">Camera audio is excluded. Choose a dedicated music and effects track to mix under the dialogue.</p>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={partial} disabled={blocked} onChange={e=>setPartial(e.target.checked)}/>Partial preview with available placements</label>
      {audioIssue&&<p role="status" className="text-xs">{audioIssue}</p>}<DubMixPreview language={audioLanguage} bed={bed} start={start} end={end} partial={partial} blocked={blocked} run={run}/></>}
    {!audioLanguage&&<details><summary>Optional audio stems (up to 16)</summary><p className="py-2 text-xs">Stereo 48 kHz float WAV, same time range. Uses ordinary track-stem routing; shared returns/master processing are not a reconstructable master mix.</p><div className="flex max-h-40 flex-wrap gap-3 overflow-auto">{tracks.map(t=><label key={t.id} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={stems.includes(t.id)} disabled={blocked||!stems.includes(t.id)&&stems.length>=16} onChange={e=>setStems(ids=>e.target.checked?[...ids,t.id]:ids.filter(id=>id!==t.id))}/>{t.name}</label>)}</div></details>}
    {editedHdr&&<p className="text-xs" role={hdrRangeIssue ? "status" : undefined}>{hdrRangeIssue ?? "Keeps 10-bit PQ color and the source’s static HDR metadata. Up to Full HD, 30 fps and 60 seconds."}</p>}
    <Button disabled={blocked||!!audioIssue&&!partial||!!hdrRangeIssue||!parent||!pictureEnd||!capabilities?.probe||(copying?(!copySource||!copyCodec||!supportedCopyCodec(copyCodec)||!!codecError):(deliveryFormat==="mp4-h264"&&!capabilities.h264))} onClick={()=>run(async()=>{
      const [fpsNumerator,fpsDenominator]=outputRate.split("/").map(Number),[width,height]=outputCanvas.split("x").map(Number);
      await exportVideo({parent,name,start:copying&&copySource?copySource.start:start,end:copying&&copySource?copySource.end:end,
        format:copying||deliveryFormat==="mp4-h264"?"mp4":deliveryFormat,
        ...(copying||deliveryFormat==="mkv"?{}:{videoCodec:deliveryFormat==="mp4-h264"?"h264" as const:"mpeg4" as const}),
        ...(editedHdr?{colorMode:"hdr10" as const}:{}),
        pictureMode:mode,fpsNumerator,fpsDenominator,width,height,stemIds:stems,subtitles,...(subtitles?{captionScope:scope,additionalCaptions:extra.filter(k=>choices.some(c=>c.value===k))}:{}),...(audioLanguage?{audioLanguage,bedTrackIds:bed?[bed]:[],partialPreview:partial}:{})});
    })}>Export video package</Button>
    <WorkflowHelp title="Export details">Creates a new folder containing video, mix.wav, a delivery report and selected sidecars. Existing folders are never overwritten. Stop transport and leave the project unchanged while exporting. Cancel task stops rendering/encoding; incomplete output is not published.</WorkflowHelp>
    {job.mode==="videoExport"&&typeof job.result?.directory==="string"&&<p role="status" className="break-all text-xs">Video delivery saved: {String(job.result.directory)}</p>}
  </section>;
}
