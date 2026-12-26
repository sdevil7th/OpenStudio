import { describe, it, expect } from "vitest";
import { createDefaultTrack } from "../store/useDAWStore";
import { copyablePicture, planVideoExport, type VideoExportOptions } from "../utils/videoExport";
import { editedVideoCrop, parseVideoCrop, type VideoDisplayGeometry } from "../utils/linkedVideo";
const options:VideoExportOptions={parent:"C:/delivery",name:"Scene",start:1,end:3,format:"mp4",pictureMode:"encode",fpsNumerator:25,fpsDenominator:1,width:1280,height:720,stemIds:[],subtitles:false};
const track=()=>({...createDefaultTrack("a","Picture"),linkedVideoOwner:true,clips:[{id:"c",name:"Video",filePath:"C:/audio.wav",startTime:1,offset:0,duration:2,volumeDB:0,fadeIn:0,fadeOut:0,color:"red",linkedVideo:{version:1 as const,filePath:"C:/source.mp4",sourceBytes:100,sourceModified:1000,width:160,height:90,frameRate:{numerator:25,denominator:1},timeBase:{numerator:1,denominator:1000},startTimestamp:0,duration:2,videoStream:0,audioStream:1,audioStartTimestamp:0,hasAudio:true,audioRemoved:false,pictureEnabled:true}}]});
const hdrGeometry:VideoDisplayGeometry={width:160,height:90,rotation:0,sarNumerator:1,sarDenominator:1,fieldOrder:"progressive",hdr10:true};
const hdrOptions:VideoExportOptions={...options,format:"mkv",colorMode:"hdr10"};
describe("video delivery planning",()=>{
 it("preserves whole original-picture copy and requires explicit HDR mode when encoding",()=>{
   const t=track();Object.assign(t.clips[0].linkedVideo,{videoCodec:"hevc",displayGeometry:hdrGeometry});
   expect(()=>planVideoExport([t],[],options)).toThrow(/HDR10/);
   expect(planVideoExport([t],[],{...options,pictureMode:"copy",width:160,height:90}).pictures[0].displayGeometry?.hdr10).toBe(true);
 });
 it("plans one static HDR10 source with exact joined edits and refuses a gap or incompatible source",()=>{
   const t=track(), first=t.clips[0];
   Object.assign(first.linkedVideo,{videoCodec:"hevc",displayGeometry:hdrGeometry,crop:{left:.25,top:0,right:.75,bottom:1}});
   first.duration=1;
   t.clips.push({...first,id:"next",startTime:2,offset:1,linkedVideo:{...first.linkedVideo}});
   expect(planVideoExport([t],[],hdrOptions)).toMatchObject({colorMode:"hdr10",frames:50});
   expect(()=>planVideoExport([t],[],{...hdrOptions,fpsNumerator:50})).toThrow(/30 fps/);
   expect(()=>planVideoExport([t],[],{...hdrOptions,format:"mp4"})).toThrow(/Matroska/);
   t.clips[1].startTime=2.04;
   expect(()=>planVideoExport([t],[],hdrOptions)).toThrow(/gaps/);
   t.clips[1].startTime=2;
   t.clips[1].linkedVideo.filePath="C:/another.mp4";
   expect(()=>planVideoExport([t],[],hdrOptions)).toThrow(/one HDR10 source/);
 });
 it("snaps new HDR crops to even source pixels and leaves SDR editing on the percentage grid",()=>{
   const requested={left:.257,top:.059,right:.745,bottom:.934};
   const snapped=editedVideoCrop(requested,hdrGeometry);
   expect([snapped.left*160,snapped.top*90,snapped.right*160,snapped.bottom*90]).toEqual([42,6,120,84]);
   expect(editedVideoCrop(requested,undefined)).toEqual(requested);
   const edge=editedVideoCrop({left:.99,top:.99,right:1,bottom:1},hdrGeometry);
   expect(parseVideoCrop(edge)).toEqual(edge);
   const t=track();
   Object.assign(t.clips[0].linkedVideo,{displayGeometry:hdrGeometry,crop:{left:41/160,top:0,right:1,bottom:1}});
   expect(()=>planVideoExport([t],[],hdrOptions)).toThrow(/even source-pixel/);
 });
 it("uses the upright canvas for edited portrait and limits expensive large encodes",()=>{
   const t=track();
   expect(planVideoExport([t],[],{...options,width:1080,height:1920}).width).toBe(1080);
   expect(planVideoExport([t],[],{...options,width:2160,height:3840,end:61}).frames).toBe(1500);
   for(const extra of [{end:61.01},{fpsNumerator:50},{width:3842}])
     expect(()=>planVideoExport([t],[],{...options,width:3840,height:2160,...extra})).toThrow(/Full HD/);
 });
 it("allows an hour of original-picture copy while limiting edited exports and source duration",()=>{
   const t=track();t.clips[0].duration=3600;t.clips[0].linkedVideo.duration=3600;
   expect(planVideoExport([t],[],{...options,pictureMode:"copy",width:160,height:90,end:3601}).duration).toBe(3600);
   expect(()=>planVideoExport([t],[],{...options,end:1801.1})).toThrow(/30 minutes/);
   t.clips[0].duration=3601;t.clips[0].linkedVideo.duration=3601;
   expect(()=>planVideoExport([t],[],{...options,pictureMode:"copy",width:160,height:90,end:3602})).toThrow();
 });
 it("matches whole HEVC source bounds, canvas and exact 50 fps for copy",()=>{
   const t=track(),v=t.clips[0].linkedVideo;
   Object.assign(v,{videoCodec:"hevc",frameRate:{numerator:50,denominator:1},width:3840,height:2160});
   const source=copyablePicture([t],1.5,2);
   expect(source).toMatchObject({start:1,end:3,video:{videoCodec:"hevc",frameRate:{numerator:50},width:3840,height:2160}});
   expect(planVideoExport([t],[],{...options,pictureMode:"copy",fpsNumerator:50,width:3840,height:2160}).frames).toBe(100);
   expect(copyablePicture([t,{...t,id:"overlapping"}],1.5,2)).toBeNull();
   Object.assign(v,{videoCodec:"vp9"});expect(copyablePicture([t],1.5,2)).toBeNull();
 });
 it("keeps picture precedence independent from audio mute/solo",()=>{const upper=track(),lower={...track(),id:"b"};upper.muted=true;upper.clips.push({...upper.clips[0],id:"last"});upper.clips[1].linkedVideo={...upper.clips[1].linkedVideo,filePath:"C:/last.mp4",audioRemoved:true};const p=planVideoExport([upper,lower],[],options);expect(p.pictures.map(p=>p.filePath)).toEqual(["C:/last.mp4","C:/source.mp4","C:/source.mp4"]);});
 it("excludes disabled and out-of-range picture",()=>{const t=track();t.clips.push({...t.clips[0],id:"later",startTime:4});t.clips[0].linkedVideo.pictureEnabled=false;expect(()=>planVideoExport([t],[],options)).toThrow(/enabled/);});
 it("retains explicit source offset and crop",()=>{const t=track();t.clips[0].offset=.3;t.clips[0].duration=1;const crop={left:.2,top:0,right:1,bottom:.8};Object.assign(t.clips[0].linkedVideo,{crop});expect(planVideoExport([t],[],options).pictures[0]).toMatchObject({offset:.3,duration:1,sourceDuration:2,crop});});
 it("rebases and clips subtitles to exported range",()=>{const p=planVideoExport([track()],[{id:"a",voiceId:"",kind:"speech",start:.5,end:1.5,text:"Hello"},{id:"b",voiceId:"",kind:"speech",start:2,end:4,text:"End"}],{...options,subtitles:true});expect(p.subtitles).toContain("00:00:00,000 --> 00:00:00,500");expect(p.subtitles).toContain("00:00:01,000 --> 00:00:02,000");});
 it("rounds the end up to one output frame without extending start",()=>{const p=planVideoExport([track()],[],{...options,end:2.99});expect(p.frames).toBe(50);expect(p.duration).toBe(2);expect(p.start).toBe(1);});
 it("accepts only full unchanged zero-PTS picture for copy",()=>{expect(planVideoExport([track()],[],{...options,pictureMode:"copy"}).pictures).toHaveLength(1);for(const t of [(()=>{const t=track();t.clips[0].offset=.1;return t;})(),(()=>{const t=track();t.clips[0].linkedVideo.startTimestamp=10;return t;})()])expect(()=>planVideoExport([t],[],{...options,pictureMode:"copy"})).toThrow(/Copy/);expect(()=>planVideoExport([track()],[],{...options,pictureMode:"copy",end:4})).toThrow(/Copy/);});
 it("rejects stale/duplicate stems and invalid bounds",()=>{for(const o of [{...options,stemIds:["missing"]},{...options,stemIds:["a","a"]},{...options,start:NaN},{...options,end:3600},{...options,width:1279},{...options,name:"../overwrite"}])expect(()=>planVideoExport([track()],[],o)).toThrow();});
 it("preserves explicit H264 controls without changing legacy plans",()=>{expect(planVideoExport([track()],[],options).videoCodec).toBeUndefined();expect(planVideoExport([track()],[],{...options,videoCodec:"h264"}).videoCodec).toBe("h264");expect(()=>planVideoExport([track()],[],{...options,format:"mkv",videoCodec:"h264"})).toThrow(/Matroska/);expect(()=>planVideoExport([track()],[],{...options,videoCodec:"unknown" as "h264"})).toThrow(/codec/);});
});
