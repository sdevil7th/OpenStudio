import { useRef, useState, type ReactNode } from "react";
import { useShallow } from "zustand/shallow";
import { Group, Rect, Text } from "react-konva";
import type { KonvaEventObject } from "konva/lib/Node";
import { useDAWStore, type AudioClip } from "../store/useDAWStore";
import { editLinkedVideo } from "../services/linkedVideo";
import { linkedVideoPlacement, type LinkedVideo, type LinkedVideoPart } from "../utils/linkedVideo";
import { activateShortcutContext } from "../utils/shortcutContext";
import { getProjectActivation } from "../utils/projectLifetime";
import { toastBridgeError } from "../utils/bridgeErrorHandler";
import {TimelineVideoThumbnail} from "./TimelineVideoThumbnail";
import {videoThumbnailRequest,type ThumbnailRole,type TimelineVideoThumbnails} from "../services/timelineVideoThumbnails";
interface LinkedVideoTimelineClipProps {
  clip: AudioClip;
  video: LinkedVideo;
  trackId: string;
  y: number;
  height: number;
  pps: number;
  scrollX: number;
  scrollY: number;
  viewportWidth: number;
  audio: ReactNode;
  thumbnails: TimelineVideoThumbnails;
}

export function LinkedVideoTimelineClip({clip,video,trackId,y,height,pps,scrollX,scrollY,viewportWidth,audio,thumbnails}: LinkedVideoTimelineClipProps) {
  const [trim,setTrim]=useState<ReturnType<typeof linkedVideoPlacement>|null>(null), generation=useRef(0);
  const {selectedPart,editable,toolMode}=useDAWStore(useShallow(s=>({selectedPart:s.selectedClipIds.includes(clip.id) ? s.selectedLinkedVideoPart : null,toolMode:s.toolMode,
    editable:!s.globalLocked&&!s.lockSettings.items&&!s.transport.isPlaying&&!s.transport.isRecording&&!s.isProjectLoading&&!s.historyBusy})));
  const dragging=editable&&(toolMode==="select"||toolMode==="smart");
  const x=clip.startTime*pps-scrollX,w=clip.duration*pps,h=height-8;
  const labelX=Math.max(0,x)+5,labelWidth=Math.max(1,Math.min(viewportWidth,x+w)-labelX-5);
  const showAudio = video.hasAudio && !video.audioRemoved;
  const frameHeight=Math.max(0,h-20),frameWidth=Math.min(frameHeight*16/9,Math.max(0,(w-10)/2));
  const frames:Array<{role:ThumbnailRole;x:number;offset:number}>=[];
  if(frameHeight>=8&&w>=18){
    if(x+4+frameWidth>0&&x+4<viewportWidth)frames.push({role:"head",x:x+4,offset:clip.offset});
    if(w>=40&&x+w-4>0&&x+w-frameWidth-4<viewportWidth)frames.push({role:"tail",x:x+w-frameWidth-4,offset:clip.offset+clip.duration});
    if(!frames.length&&x<viewportWidth&&x+w>0){const visibleX=Math.max(0,x)+4;frames.push({role:"visible",x:visibleX,offset:clip.offset+(visibleX-x)/pps});}
  }
  const apply=(edit:Parameters<typeof editLinkedVideo>[2]) => {
    if(generation.current!==getProjectActivation() || useDAWStore.getState().tracks.find(t=>t.id===trackId)?.clips.find(c=>c.id===clip.id)!==clip)return;
    void editLinkedVideo(trackId,clip.id,edit).catch(toastBridgeError("Linked video edit"));
  };
  const selectPart=(part:LinkedVideoPart)=>{
    activateShortcutContext({ kind: "timeline" });
    generation.current=getProjectActivation();
    useDAWStore.setState({selectedTrackId:null,selectedTrackIds:[],lastSelectedTrackId:null,selectedClipId:clip.id,selectedClipIds:[clip.id],selectedLinkedVideoPart:part});
  };
  const select=(part:LinkedVideoPart,e:KonvaEventObject<MouseEvent|TouchEvent>)=>{
    e.cancelBubble=true;selectPart(part);
    if(toolMode==="split"&&editable){const point=e.target.getStage()?.getPointerPosition();if(point)apply({kind:"split",time:(point.x+scrollX)/pps});}
  };
  const hit=(part:"picture"|"audio",top:number)=><Rect name={`linked-${part}-${clip.id}`} x={x} y={top+4} width={w} height={h} fill="transparent"
    onMouseDown={e=>{select(part,e);if(dragging)e.target.getParent()?.startDrag();}} onTouchStart={e=>{select(part,e);if(dragging)e.target.getParent()?.startDrag();}}
    onDblClick={e=>{e.cancelBubble=true;selectPart(part);useDAWStore.setState({productionPanel:"delivery"});}}
    onContextMenu={e=>{e.cancelBubble=true;e.evt.preventDefault();selectPart(part);useDAWStore.setState({productionPanel:"delivery"});}} />;
  return <Group name={`linked-clip-${clip.id}`} draggable={dragging}
    onMouseMove={e=>{e.cancelBubble=true;}} onMouseEnter={e=>{const container=e.target.getStage()?.container();if(container)container.style.cursor=dragging?"grab":"default";}} onMouseLeave={e=>{const container=e.target.getStage()?.container();if(container)container.style.cursor="default";}}
    dragBoundFunc={pos=>({x:pos.x,y:-scrollY})} onDragStart={e=>{e.cancelBubble=true;generation.current=getProjectActivation();}}
    onDragEnd={e=>{e.cancelBubble=true;const delta=e.target.x()/pps;e.target.position({x:0,y:0});apply({kind:"placement",...linkedVideoPlacement(clip,"move",delta)});}}>
    <Rect x={x} y={y+4} width={w} height={h} fill={clip.color||"#356b79"} opacity={video.pictureEnabled ? .5:.15} stroke="#777" cornerRadius={3} listening={false}/>
    <Group clipX={Math.max(x+2,0)} clipY={y+24} clipWidth={Math.max(0,Math.min(x+w-2,viewportWidth)-Math.max(x+2,0))} clipHeight={frameHeight} listening={false} opacity={video.pictureEnabled?1:.35}>
      {frames.map(frame=><TimelineVideoThumbnail role={frame.role} key={frame.role} owner={thumbnails} request={videoThumbnailRequest(video,frame.offset,frame.role)} x={frame.x} y={y+24} width={frameWidth} height={frameHeight} crop={video.crop}/>)}
    </Group>
    <Text name={`linked-title-${clip.id}`} x={labelX} y={y+9} width={labelWidth} height={14} wrap="none" text={`${video.displayGeometry?.hdr10?"HDR10":"Video"} · ${clip.name}${clip.linkedVideo?.crop?" · crop":""}`} fontSize={11} fill="#fff" ellipsis listening={false}/>
    {hit("picture",y)}
    {showAudio&&<><Group listening={false}>{audio}</Group>{hit("audio",y+height)}</>}
    {selectedPart && (selectedPart === "picture" || showAudio) && <Rect name={`linked-selection-${selectedPart}`} x={x} y={y+4+(selectedPart==="audio"?height:0)} width={w} height={h} stroke="#4cc9f0" strokeWidth={2} cornerRadius={3} listening={false}/>}
    {dragging&&w>12 && (["left","right"] as const).map(kind=><Rect key={kind} name={`linked-${kind}-${clip.id}`} x={kind==="left"?x:x+w-6} y={y+4} width={6} height={h} fill={selectedPart==="picture"?"#8adeef":"#aaaaaa"} opacity={.7} draggable
      onMouseDown={e=>select("picture",e)} onDragStart={e=>{e.cancelBubble=true;generation.current=getProjectActivation();}}
      dragBoundFunc={pos=>({x:pos.x,y:y+4-scrollY})}
      onDragMove={e=>{e.cancelBubble=true;setTrim(linkedVideoPlacement(clip,kind,(e.target.x()-(kind==="left"?x:x+w-6))/pps));}}
      onDragEnd={e=>{e.cancelBubble=true;const target=linkedVideoPlacement(clip,kind,(e.target.x()-(kind==="left"?x:x+w-6))/pps);e.target.position({x:kind==="left"?x:x+w-6,y:y+4});setTrim(null);apply({kind:"placement",...target});}} />)}
    {trim&&<Rect x={trim.start*pps-scrollX} y={y+3} width={trim.duration*pps} height={(showAudio?2:1)*height-6} stroke="#fff" dash={[4,4]} listening={false}/>}
  </Group>;
}
