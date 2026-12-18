import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {startLinkedVideoPreview} from "../services/linkedVideoPreview";
import * as jobs from "../services/productionJobs";
import {useDAWStore,type AudioClip} from "../store/useDAWStore";
const original=useDAWStore.getState();
const clip={id:"picture",startTime:2,duration:20,offset:1,linkedVideo:{pictureEnabled:true,frameRate:{numerator:30,denominator:1},filePath:"C:/picture.mp4",width:640,height:360,duration:30}} as AudioClip;
let stop:undefined|(()=>void),visible:EventTarget&{hidden:boolean};
beforeEach(()=>{vi.useFakeTimers();visible=Object.assign(new EventTarget(),{hidden:false});vi.stubGlobal("document",visible);useDAWStore.setState({transport:{...original.transport,currentTime:3,isPlaying:false,isRecording:false}});});
afterEach(()=>{stop?.();stop=undefined;vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();useDAWStore.setState(original);});
const ready=(time=2)=>({success:true,ready:true,image:"data:image/jpeg;base64,fixture",frameTime:time,transportTime:3,decoderStarts:1});
const seek=(time:number)=>useDAWStore.setState(s=>({transport:{...s.transport,currentTime:time}}));
describe("linked video preview demand",()=>{
 it("settles an ordinary fractional-rate seek at the actual native audio sample",async()=>{
   const cursor=1.501,nativeTime=Math.round(cursor*44100)/44100;
   useDAWStore.setState({projectSampleRate:44100,transport:{...original.transport,currentTime:cursor,isPlaying:false,isRecording:false}});
   const fractional={...clip,startTime:1,offset:.5,linkedVideo:{...clip.linkedVideo!,frameRate:{numerator:30000,denominator:1001}}};
   const sourceSample=nativeTime-1+.5;
   const reply={...ready(sourceSample),transportTime:nativeTime};
   const request=vi.spyOn(jobs,"productionLibrary").mockResolvedValue(reply), frame=vi.fn();
   stop=startLinkedVideoPreview([[fractional]],frame,vi.fn()).stop;await vi.advanceTimersByTimeAsync(500);
   expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({time:sourceSample,clock:nativeTime}));
   expect(request).toHaveBeenCalledTimes(1);expect(vi.getTimerCount()).toBe(0);
 });
 it("prepares an aligned stopped 60fps picture on the playback grid",async()=>{
   const fast={...clip,linkedVideo:{...clip.linkedVideo!,frameRate:{numerator:60,denominator:1}}};
   const request=vi.spyOn(jobs,"productionLibrary").mockResolvedValue(ready());
   stop=startLinkedVideoPreview([[fast]],vi.fn(),vi.fn()).stop;await vi.advanceTimersByTimeAsync(1);
   expect(request).toHaveBeenCalledWith("videoPlaybackFrame",expect.objectContaining({fps:30}));
   useDAWStore.setState(s=>({transport:{...s.transport,currentTime:3+1/30,isPlaying:true}}));
   request.mockResolvedValue(ready(2+1/30));await vi.advanceTimersByTimeAsync(40);
   expect(request).toHaveBeenLastCalledWith("videoPlaybackFrame",expect.objectContaining({fps:30}));
   useDAWStore.setState(s=>({transport:{...s.transport,currentTime:3+1/60,isPlaying:false}}));
   request.mockResolvedValue(ready(2+1/60));await vi.advanceTimersByTimeAsync(50);
   expect(request).toHaveBeenLastCalledWith("videoPlaybackFrame",expect.objectContaining({fps:60}));
 });
 it("sleeps when stopped and does not decode for zoom or unrelated state",async()=>{
   const request=vi.spyOn(jobs,"productionLibrary").mockResolvedValue(ready()),frame=vi.fn();stop=startLinkedVideoPreview([[clip]],frame,vi.fn()).stop;await vi.advanceTimersByTimeAsync(1);
   expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({time:2}));expect(vi.getTimerCount()).toBe(0);
   useDAWStore.setState({pixelsPerSecond:1000,scrollX:9000});await vi.advanceTimersByTimeAsync(10000);expect(request).toHaveBeenCalledTimes(1);
   seek(3+1/30);request.mockResolvedValue(ready(2+1/30));await vi.advanceTimersByTimeAsync(1);expect(request).toHaveBeenCalledTimes(2);
 });
 it("polls only until the requested stopped frame is ready",async()=>{
   const request=vi.spyOn(jobs,"productionLibrary").mockResolvedValueOnce({success:true,ready:false}).mockResolvedValue(ready());stop=startLinkedVideoPreview([[clip]],vi.fn(),vi.fn()).stop;
   await vi.advanceTimersByTimeAsync(100);expect(request).toHaveBeenCalledTimes(2);expect(vi.getTimerCount()).toBe(0);
 });
 it("keeps the current frame and decoder through crop, source mute and undo",async()=>{
   const request=vi.spyOn(jobs,"productionLibrary").mockResolvedValue(ready());
   const frame=vi.fn();
   const preview=startLinkedVideoPreview([[clip]],frame,vi.fn());
   stop=preview.stop;
   await vi.advanceTimersByTimeAsync(1);
   const cropped={...clip,linkedVideo:{...clip.linkedVideo!,crop:{left:.1,top:.1,right:.9,bottom:.9}}};
   const muted={...cropped,muted:true,linkedVideo:{...cropped.linkedVideo,audioRemoved:true}};
   preview.updateBanks([[cropped]]);
   preview.updateBanks([[muted]]);
   preview.updateBanks([[cropped]]);
   await vi.advanceTimersByTimeAsync(100);
   expect(request).toHaveBeenCalledTimes(1);
   expect(frame.mock.calls.map(([value])=>value?.clip)).toEqual([undefined,clip,cropped,muted,cropped]);
   expect(vi.getTimerCount()).toBe(0);
   preview.updateBanks([[{...cropped,offset:2}]]);
   request.mockResolvedValue(ready(3));
   await vi.advanceTimersByTimeAsync(1);
   expect(request).toHaveBeenCalledTimes(2);
   expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({time:3}));
 });
 it("rejects a stale stopped frame even inside the old two-frame tolerance",async()=>{
   const request=vi.spyOn(jobs,"productionLibrary").mockResolvedValueOnce(ready(2-1/30)).mockResolvedValue(ready()),frame=vi.fn();stop=startLinkedVideoPreview([[clip]],frame,vi.fn()).stop;
   await vi.advanceTimersByTimeAsync(1);expect(frame).toHaveBeenCalledTimes(1);await vi.advanceTimersByTimeAsync(40);expect(request).toHaveBeenCalledTimes(2);expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({time:2}));
 });
 it("resolves new stopped samples within one nominal frame and retires a late seek reply",async()=>{
   const seekTime=(n:number)=>3+n/48000;
   useDAWStore.setState({projectSampleRate:48000});
   seek(seekTime(3398));
   let resolve!:(r:Record<string,unknown>)=>void;
   const request=vi.spyOn(jobs,"productionLibrary").mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
   const frame=vi.fn();stop=startLinkedVideoPreview([[clip]],frame,vi.fn()).stop;await vi.advanceTimersByTimeAsync(1);
   seek(seekTime(3408));request.mockResolvedValue({...ready(2+.071),transportTime:seekTime(3408)});
   resolve({...ready(2+3398/48000),transportTime:seekTime(3398)});await vi.advanceTimersByTimeAsync(50);
   expect(frame.mock.calls.filter(([v])=>v).map(([v])=>v.time)).toEqual([2+.071]);expect(vi.getTimerCount()).toBe(0);
   seek(seekTime(3398));request.mockResolvedValue({...ready(2+3398/48000),transportTime:seekTime(3398)});
   await vi.advanceTimersByTimeAsync(50);expect(request).toHaveBeenCalledTimes(3);expect(vi.getTimerCount()).toBe(0);
   expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({time:2+3398/48000}));
 });
 it("closes once while hidden and resumes on visibility without idle polling",async()=>{
   const request=vi.spyOn(jobs,"productionLibrary").mockResolvedValue(ready());stop=startLinkedVideoPreview([[clip]],vi.fn(),vi.fn()).stop;await vi.advanceTimersByTimeAsync(1);
   visible.hidden=true;visible.dispatchEvent(new Event("visibilitychange"));await vi.advanceTimersByTimeAsync(10000);
   expect(request.mock.calls.map(c=>c[0])).toEqual(["videoPlaybackFrame","videoPlaybackClose"]);expect(vi.getTimerCount()).toBe(0);
   visible.hidden=false;visible.dispatchEvent(new Event("visibilitychange"));await vi.advanceTimersByTimeAsync(1);expect(request.mock.calls[request.mock.calls.length-1]?.[0]).toBe("videoPlaybackFrame");
 });
 it("rejects late replies after close and stops transport subscriptions",async()=>{
   let resolve!:(r:Record<string,unknown>)=>void;const request=vi.spyOn(jobs,"productionLibrary").mockImplementation(action=>action==="videoPlaybackFrame"?new Promise(r=>{resolve=r;}):Promise.resolve({success:true})),frame=vi.fn();
   stop=startLinkedVideoPreview([[clip]],frame,vi.fn()).stop;await vi.advanceTimersByTimeAsync(1);stop();stop=undefined;resolve(ready());await vi.advanceTimersByTimeAsync(1);seek(5);await vi.advanceTimersByTimeAsync(1000);
   expect(frame).toHaveBeenCalledTimes(1);expect(request.mock.calls.map(c=>c[0])).toEqual(["videoPlaybackFrame","videoPlaybackClose","videoPlaybackClose"]);
 });
 it("clears picture on leaving the linked interval",async()=>{
   const request=vi.spyOn(jobs,"productionLibrary").mockResolvedValue(ready()),frame=vi.fn();stop=startLinkedVideoPreview([[clip]],frame,vi.fn()).stop;await vi.advanceTimersByTimeAsync(1);seek(25);await vi.advanceTimersByTimeAsync(1);
   expect(frame).toHaveBeenLastCalledWith(null);expect(request.mock.calls[request.mock.calls.length-1]?.[0]).toBe("videoPlaybackClose");
 });
 it("keeps at most one request in flight during transport bursts",async()=>{
   let resolve!:(r:Record<string,unknown>)=>void;const request=vi.spyOn(jobs,"productionLibrary").mockImplementationOnce(()=>new Promise(r=>{resolve=r;})).mockResolvedValue(ready(5));
   const frame=vi.fn();stop=startLinkedVideoPreview([[clip]],frame,vi.fn()).stop;await vi.advanceTimersByTimeAsync(1);for(let i=0;i<20;i++){seek(4+i/10);await vi.advanceTimersByTimeAsync(1);}expect(request).toHaveBeenCalledTimes(1);
   seek(6);resolve(ready());await vi.advanceTimersByTimeAsync(40);expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({time:5}));expect(vi.getTimerCount()).toBe(0);
 });
 it("caps moving preview rate and rejects a late moving frame after pause",async()=>{
   const fast={...clip,linkedVideo:{...clip.linkedVideo!,frameRate:{numerator:120,denominator:1}}};
   useDAWStore.setState({projectSampleRate:48000});
   useDAWStore.setState(s=>({transport:{...s.transport,isPlaying:true}}));
   let resolve!:(r:Record<string,unknown>)=>void;const request=vi.spyOn(jobs,"productionLibrary").mockImplementationOnce(()=>new Promise(r=>{resolve=r;})).mockResolvedValue(ready(2+1/120)),frame=vi.fn();
   stop=startLinkedVideoPreview([[fast]],frame,vi.fn()).stop;await vi.advanceTimersByTimeAsync(1);expect(request).toHaveBeenCalledWith("videoPlaybackFrame",expect.objectContaining({fps:30}));
   useDAWStore.setState(s=>({transport:{...s.transport,currentTime:3+1/120,isPlaying:false}}));resolve(ready());await vi.advanceTimersByTimeAsync(1);
   expect(frame.mock.calls.filter(([f])=>f?.time===2)).toHaveLength(0);await vi.advanceTimersByTimeAsync(40);
   expect(request).toHaveBeenLastCalledWith("videoPlaybackFrame",expect.objectContaining({fps:120}));expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({time:2+1/120}));
 });
 it("keeps bounded playback cadence and returns to sleep on pause",async()=>{
   useDAWStore.setState(s=>({transport:{...s.transport,isPlaying:true}}));
   useDAWStore.setState({projectSampleRate:48000});
   const request=vi.spyOn(jobs,"productionLibrary").mockImplementation(async()=>{
     const {isPlaying,currentTime}=useDAWStore.getState().transport;
     return {...ready(isPlaying?Math.floor((currentTime-1)*30+1e-7)/30:currentTime-1),transportTime:currentTime};
   });
   stop=startLinkedVideoPreview([[clip]],vi.fn(),vi.fn()).stop;
   for(let i=0;i<12;i++){seek(3+i/60);await vi.advanceTimersByTimeAsync(1000/60);}
   expect(request.mock.calls.length).toBeGreaterThanOrEqual(5);expect(request.mock.calls.length).toBeLessThanOrEqual(8);
   useDAWStore.setState(s=>({transport:{...s.transport,isPlaying:false}}));await vi.advanceTimersByTimeAsync(100);
   const count=request.mock.calls.length;expect(vi.getTimerCount()).toBe(0);await vi.advanceTimersByTimeAsync(1000);expect(request).toHaveBeenCalledTimes(count);
 });
 it("presents advancing native pictures while the timeline position has not refreshed",async()=>{
   useDAWStore.setState(s=>({transport:{...s.transport,isPlaying:true}}));
   vi.spyOn(jobs,"productionLibrary").mockResolvedValueOnce(ready(2)).mockResolvedValue(ready(2+1/30));
   const frame=vi.fn();
   stop=startLinkedVideoPreview([[clip]],frame,vi.fn()).stop;
   await vi.advanceTimersByTimeAsync(100);
   expect(frame.mock.calls.filter(([value])=>value?.time===2+1/30)).toHaveLength(1);
 });
});
