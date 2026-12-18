import {useEffect,useState} from "react";
import {Image as KonvaImage,Rect} from "react-konva";
import type {VideoCrop} from "../utils/linkedVideo";
import {fullVideoCrop} from "../utils/linkedVideo";
import type {ThumbnailRole,TimelineVideoThumbnails,VideoThumbnail,VideoThumbnailRequest} from "../services/timelineVideoThumbnails";
export function TimelineVideoThumbnail({owner,request,role,x,y,width,height,crop=fullVideoCrop}:{owner:TimelineVideoThumbnails;request:VideoThumbnailRequest;role:ThumbnailRole;x:number;y:number;width:number;height:number;crop?:VideoCrop}) {
 const defer = role === "visible";
 const [snapshot,setSnapshot]=useState<{key:string;value:VideoThumbnail}|null>(null);
 useEffect(()=>{let release:(()=>void)|undefined;setSnapshot(null);const start=()=>{release=owner.subscribe(request,value=>setSnapshot({key:request.key,value}));};if(!defer)start();const timer=defer?setTimeout(start,150):undefined;return()=>{clearTimeout(timer);release?.();};},[owner,request.key,defer]);
 const image=snapshot?.key===request.key?snapshot.value.image:undefined;
 const sw=(image?.naturalWidth??1)*(crop.right-crop.left),sh=(image?.naturalHeight??1)*(crop.bottom-crop.top),scale=Math.min(width/sw,height/sh);
 return <>
  <Rect x={x} y={y} width={width} height={height} fill="#111820" cornerRadius={1} listening={false}/>
  {image&&<KonvaImage name={`linked-video-thumbnail linked-video-${role}`} sourceTime={request.time} image={image} x={x+(width-sw*scale)/2} y={y+(height-sh*scale)/2} width={sw*scale} height={sh*scale} crop={{x:image.naturalWidth*crop.left,y:image.naturalHeight*crop.top,width:sw,height:sh}} listening={false} perfectDrawEnabled={false}/>}
 </>;
}
