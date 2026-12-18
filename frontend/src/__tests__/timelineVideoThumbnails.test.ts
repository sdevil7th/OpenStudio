import {it,expect,vi} from "vitest";
import {TimelineVideoThumbnails,videoThumbnailRequest} from "../services/timelineVideoThumbnails";
import { linkedFrameStepTime, type LinkedVideo } from "../utils/linkedVideo";
const video:LinkedVideo={version:1,filePath:"C:/scene.mp4",sourceBytes:100,sourceModified:1,width:1920,height:1080,frameRate:{numerator:24000,denominator:1001},timeBase:{numerator:1,denominator:24000},startTimestamp:2,duration:60,videoStream:0,audioStream:1,audioStartTimestamp:2,hasAudio:true,audioRemoved:false,pictureEnabled:true};
const frame=(offset:number)=>videoThumbnailRequest(video,offset);
const image={naturalWidth:160,naturalHeight:90} as HTMLImageElement;
const decode=async()=>image;
const reply={success:true,image:"data:image/jpeg;base64,fixture"};
const flush=async()=>{for(let i=0;i<16;i++)await Promise.resolve();};
it("requests the last source frame strictly before each exclusive trim end", () => {
  for (const [offset, duration] of [[0, .105], [0, .1], [.102, .003], [.096, .009], [0, .071]]) {
    const end = offset + duration;
    const nextHead = videoThumbnailRequest(video, end, "head");
    const tail = videoThumbnailRequest(video, end, "tail");
    expect(Math.round(tail.time * 1e9)).toBe(Math.round((video.startTimestamp + end) * 1e9) - 1);
    expect(Math.round(nextHead.time * 1e9) - Math.round(tail.time * 1e9)).toBe(1);
    expect(nextHead.key).not.toBe(tail.key);
  }
  expect(videoThumbnailRequest(video, .0708).key).not.toBe(videoThumbnailRequest(video, .071).key);
  expect(videoThumbnailRequest(video, .0708, "visible").key).toBe(videoThumbnailRequest(video, .071, "visible").key);
});
it("places fractional-rate frame steps on an actual in-frame audio sample in either direction",()=>{
  const clip = { startTime: 1, offset: .5, duration: 1 }, rate = { numerator: 30000, denominator: 1001 };
  for (const sampleRate of [44100, 48000, 96000]) {
    const next = linkedFrameStepTime(clip, rate, 1.5, 1, sampleRate);
    const back = linkedFrameStepTime(clip, rate, next, -1, sampleRate);
    const actualFrame = (t: number) => Math.floor((Math.round(t * sampleRate) / sampleRate - .5) * 30000 / 1001 + 1e-7);
    expect(actualFrame(next)).toBe(30);
    expect(actualFrame(back)).toBe(29);
    expect(linkedFrameStepTime(clip, rate, 1, -1, sampleRate)).toBe(1);
    expect(linkedFrameStepTime(clip, rate, 2-1/sampleRate, 1, sampleRate)).toBeCloseTo(2-1/sampleRate, 10);
  }
});
it("maps trimmed endpoints to the source clock independently of viewport zoom",()=>{
 const start=frame(10),end=videoThumbnailRequest(video,20,"tail");expect(start.time).toBe(12);expect(end.time).toBeLessThan(22);
 expect(frame(10).key).toBe(start.key);expect(videoThumbnailRequest({...video,sourceModified:2},10).key).not.toBe(start.key);expect(videoThumbnailRequest({...video,videoStream:2},10).key).not.toBe(start.key);expect(videoThumbnailRequest({...video,startTimestamp:3},10).key).not.toBe(start.key);
});
it("deduplicates source frames across clips and cached zoom/scroll subscriptions",async()=>{
 const read=vi.fn(async()=>reply),owner=new TimelineVideoThumbnails({frame:read},decode);const a=vi.fn(),b=vi.fn();
 owner.subscribe(frame(0),a);owner.subscribe(frame(0),b);await flush();expect(read).toHaveBeenCalledTimes(1);expect(a).toHaveBeenCalledWith({image});expect(b).toHaveBeenCalledWith({image});
 owner.subscribe(frame(0),vi.fn());await flush();expect(read).toHaveBeenCalledTimes(1);owner.dispose();expect(owner.diagnostics().entries).toBe(0);
});
it("bounds concurrency and drops offscreen queued work before decoding",async()=>{
 const completions:Array<(r:unknown)=>void>=[],read=vi.fn(()=>new Promise(resolve=>completions.push(resolve))),owner=new TimelineVideoThumbnails({frame:read},decode);
 const releases=Array.from({length:10},(_,i)=>owner.subscribe(frame(i),vi.fn()));expect(read).toHaveBeenCalledTimes(2);expect(owner.diagnostics().queued).toBe(8);
 for(let i=2;i<10;i++)releases[i]();expect(owner.diagnostics().queued).toBe(0);completions.forEach(done=>done(reply));await flush();expect(read).toHaveBeenCalledTimes(2);expect(owner.diagnostics().active).toBe(0);owner.dispose();
});
it("rejects late publication on project retirement and old cleanup cannot delete a new request",async()=>{
 const completions:Array<(r:unknown)=>void>=[],read=vi.fn(()=>new Promise(resolve=>completions.push(resolve))),owner=new TimelineVideoThumbnails({frame:read},decode),old=vi.fn(),current=vi.fn();
 owner.subscribe(frame(0),old);owner.subscribe(frame(1),old);const release=owner.subscribe(frame(2),old);owner.clear();owner.subscribe(frame(2),current);release();
 completions[0](reply);completions[1](reply);await flush();expect(old).not.toHaveBeenCalled();expect(read).toHaveBeenCalledTimes(3);completions[2](reply);await flush();expect(current).toHaveBeenCalledWith({image});owner.dispose();
});
it("bounds retained payload and prevents error retry storms",async()=>{
 const read=vi.fn(async()=>reply),owner=new TimelineVideoThumbnails({frame:read},decode,65000);for(let i=0;i<5;i++){owner.subscribe(frame(i),vi.fn());await flush();}
 expect(owner.diagnostics().bytes).toBeLessThanOrEqual(65000);expect(owner.diagnostics().entries).toBe(1);owner.dispose();
 const bad=vi.fn(async()=>({success:false})),failures=new TimelineVideoThumbnails({frame:bad},decode),listener=vi.fn();failures.subscribe(frame(0),listener);await flush();failures.subscribe(frame(0),listener);expect(bad).toHaveBeenCalledTimes(1);expect(listener).toHaveBeenCalledWith({error:"Video thumbnail unavailable"});failures.dispose();
});
it("defers excess visible work without creating more native requests or polling timers",async()=>{
 const completions:Array<(r:unknown)=>void>=[],read=vi.fn(()=>new Promise(resolve=>completions.push(resolve))),owner=new TimelineVideoThumbnails({frame:read},decode);
 const releases=Array.from({length:90},(_,i)=>owner.subscribe(frame(i/2),vi.fn()));expect(owner.diagnostics()).toMatchObject({active:2,queued:64,waiting:24});
 releases[89]();completions[0](reply);await flush();expect(owner.diagnostics()).toMatchObject({active:2,queued:64,waiting:22});expect(read).toHaveBeenCalledTimes(3);owner.dispose();expect(owner.diagnostics()).toMatchObject({queued:0,waiting:0,entries:0});
});

it("groups dense requests by source, timestamp span and frame count", async () => {
  const pending: Array<(value: unknown) => void> = [];
  const single = vi.fn(() => new Promise(resolve => pending.push(resolve)));
  const batch = vi.fn(async (request: { times: number[] }) => ({
    success: true, frames: request.times.map(time => ({ time, image: reply.image })),
  }));
  const owner = new TimelineVideoThumbnails({ frame: single, batch }, decode);
  owner.subscribe(frame(40), vi.fn());
  owner.subscribe(frame(50), vi.fn());
  await Promise.resolve();
  const listeners = Array.from({ length: 10 }, (_, i) => {
    const listener = vi.fn();
    owner.subscribe(frame(3 - i / 4), listener);
    return listener;
  });
  const differentFile = vi.fn(), far = vi.fn();
  owner.subscribe(videoThumbnailRequest({ ...video, filePath: "other.mp4" }, 1), differentFile);
  owner.subscribe(frame(22), far);
  pending[0](reply);
  await flush();
  expect(batch.mock.calls.map(([r]) => r.times.length)).toEqual([8, 2]);
  for (const [request] of batch.mock.calls) {
    expect(request.times).toEqual([...request.times].sort((a, b) => a - b));
    expect(request.times[request.times.length - 1] - request.times[0]).toBeLessThanOrEqual(4);
    expect(request).toMatchObject({ filePath: video.filePath, stream: video.videoStream, sourceModified: video.sourceModified });
  }
  expect(listeners.every(fn => fn.mock.calls.length === 1 && fn.mock.calls[0][0].image === image)).toBe(true);
  expect(differentFile).not.toHaveBeenCalled();
  expect(far).not.toHaveBeenCalled();
  owner.dispose();
});

it("cancels a retired batch and rejects an incorrect timestamp on the next document", async () => {
  const pending: Array<(r: unknown) => void> = [], batches: Array<(r: unknown) => void> = [];
  const batch = vi.fn((_request: { times: number[]; requestId: string }) => new Promise(resolve => batches.push(resolve)));
  const cancel = vi.fn(async () => {});
  const owner = new TimelineVideoThumbnails({ frame: () => new Promise(resolve => pending.push(resolve)), batch, cancel }, decode);
  const old = vi.fn(), current = vi.fn();
  for (const t of [30, 40]) owner.subscribe(frame(t), old);
  await Promise.resolve();
  for (const t of [1, 2]) owner.subscribe(frame(t), old);
  pending[0](reply); await flush();
  expect(batch).toHaveBeenCalledTimes(1);
  owner.clear();
  expect(cancel).toHaveBeenCalledWith(batch.mock.calls[0][0].requestId);
  for (const t of [1, 2]) owner.subscribe(frame(t), current);
  batches[0]({ success: true, frames: batch.mock.calls[0][0].times.map(time => ({ time, image: reply.image })) });
  await flush();
  expect(old).toHaveBeenCalledTimes(1);
  expect(batch).toHaveBeenCalledTimes(2);
  batches[1]({ success: true, frames: [frame(2), frame(1)].map(({ time }) => ({ time, image: reply.image })) });
  await flush();
  expect(current.mock.calls.map(([value]) => value)).toEqual([{ error: "Video thumbnail unavailable" }, { error: "Video thumbnail unavailable" }]);
  owner.dispose();
});

it("shares initial viewport work and retires an abandoned batch without poisoning a returning frame", async () => {
  const batches: Array<(r: unknown) => void> = [];
  const batch = vi.fn((_request: { requestId: string }) => new Promise(resolve => batches.push(resolve)));
  const cancel = vi.fn(async () => {});
  const single = vi.fn(async () => reply);
  const owner = new TimelineVideoThumbnails({ frame: single, batch, cancel }, decode);
  const leaveFirst = owner.subscribe(frame(1), vi.fn()), leaveSecond = owner.subscribe(frame(2), vi.fn());
  await flush();
  expect(batch).toHaveBeenCalledTimes(1);
  expect(single).not.toHaveBeenCalled();
  leaveFirst();
  await flush();
  expect(cancel).not.toHaveBeenCalled();
  leaveSecond();
  await flush();
  expect(cancel).toHaveBeenCalledWith(batch.mock.calls[0][0].requestId);
  const visible = vi.fn();
  owner.subscribe(frame(1), visible);
  batches[0]({ success: false });
  await flush();
  expect(single).toHaveBeenCalledTimes(1);
  expect(visible.mock.calls).toEqual([[{ image }]]);
  owner.dispose();
});
