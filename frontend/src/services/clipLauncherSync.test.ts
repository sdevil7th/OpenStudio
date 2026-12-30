import { describe,it,expect,vi } from "vitest";
import { ClipLauncherSyncController, reconcileLauncherRuntime } from "./clipLauncherSync";
import { createLauncherDocument,emptyLauncherRuntime,resizeLauncher,type LauncherRuntime,type LauncherNativeState } from "../utils/clipLauncher";
import { createDefaultTrack } from "../store/useDAWStore";
function setup(){let runtime:LauncherRuntime=emptyLauncherRuntime();const changed=vi.fn((value:LauncherRuntime)=>{runtime=value;});const port={resetClipLauncher:vi.fn(async()=>true),setClipLauncherQuantize:vi.fn(async()=>true),configureClipLauncher:vi.fn(async()=>({success:true})),getClipLauncherState:vi.fn(async():Promise<LauncherNativeState>=>({revision:runtime.revision,slots:[],capturing:false,captureReady:false,captureId:"",captureOverflow:false,captureRows:0}))};return{port,changed,current:()=>runtime,controller:new ClipLauncherSyncController(port,()=>runtime,changed)};}
describe("native launcher synchronization",()=>{
 it("prepares stable routes and accepts only the current native revision",async()=>{const s=setup(),doc=resizeLauncher(createLauncherDocument(),1,2);doc.trackIds=["a"];await s.controller.update(doc,[createDefaultTrack("a","A")],1);expect(s.current().ready).toBe(true);expect(s.port.configureClipLauncher).toHaveBeenCalledTimes(1);s.port.getClipLauncherState.mockResolvedValue({...emptyLauncherRuntime(),revision:"retired",slots:[]});await s.controller.poll();expect(s.current().revision).not.toBe("retired");s.controller.dispose();});
 it("changes quantization without rebuilding or stopping a prepared grid",async()=>{const s=setup(),doc=createLauncherDocument();await s.controller.update(doc,[],1);await s.controller.update({...doc,quantize:"1/2"},[],1);expect(s.port.configureClipLauncher).toHaveBeenCalledTimes(1);expect(s.port.setClipLauncherQuantize).toHaveBeenLastCalledWith(2);s.controller.dispose();});
 it("drops late preparation and resets native state on project replacement",async()=>{const s=setup();let resolve!:(v:{success:boolean})=>void;s.port.configureClipLauncher.mockReturnValueOnce(new Promise(done=>{resolve=done;}));const first=s.controller.update(createLauncherDocument(),[],1);await Promise.resolve();await s.controller.update(createLauncherDocument(),[],2);const revision=s.current().revision;resolve({success:true});await first;expect(s.current().revision).toBe(revision);expect(s.port.resetClipLauncher).toHaveBeenCalledTimes(2);s.controller.dispose();});
 it("shows preparation/status failures without fabricated playing flags and supports retry",async()=>{const s=setup();s.port.configureClipLauncher.mockResolvedValueOnce({success:false,error:"Missing decoder"} as never);await s.controller.update(createLauncherDocument(),[],1);expect(s.current()).toMatchObject({ready:false,error:"Missing decoder",slots:[]});await s.controller.update(createLauncherDocument(),[],1,1);expect(s.current().ready).toBe(true);s.port.getClipLauncherState.mockRejectedValueOnce(new Error("Closed device"));await s.controller.poll();expect(s.current().ready).toBe(false);s.controller.dispose();});
});


describe("launcher publication identity", () => {
 it("does not publish identical native polls, including populated stopped slots", async () => {
  const s=setup();await s.controller.update(createLauncherDocument(),[],1);
  const slot={trackIndex:0,slotIndex:1,clipId:'a',state:'stopped' as const,position:0,error:''};
  s.port.getClipLauncherState.mockImplementation(async()=>({...emptyLauncherRuntime(),revision:s.current().revision,slots:[{...slot}]}));
  await s.controller.poll();const before=s.current();s.changed.mockClear();
  for(let i=0;i<100;i++)await s.controller.poll();
  expect(s.changed).not.toHaveBeenCalled();expect(s.current()).toBe(before);
  s.controller.dispose();
 });
 it("publishes every observable slot change and keeps unchanged neighbours", () => {
  const slot={trackIndex:0,slotIndex:1,clipId:'a',state:'playing' as const,position:1,error:'',stopQueued:false};
  const current={...emptyLauncherRuntime(),slots:[slot,{...slot,clipId:'b',slotIndex:2}],launchPending:true,captureEpoch:17};
  const changes={trackIndex:1,slotIndex:3,clipId:'c',state:'queued',position:1.00001,error:'Lost file',stopQueued:true};
  for(const [key,value] of Object.entries(changes)){
   const slots=current.slots.map(s=>({...s}));Object.assign(slots[0],{[key]:value});
   const next=reconcileLauncherRuntime(current,{slots});
   expect(next).not.toBe(current);expect(next.slots[0]).toEqual(slots[0]);expect(next.slots[1]).toBe(current.slots[1]);
   expect(next.launchPending).toBe(true);expect(next.captureEpoch).toBe(17);
  }
  expect(reconcileLauncherRuntime(current,{slots:[]}).slots).toEqual([]);
  expect(reconcileLauncherRuntime(current,{slots:[current.slots[1],current.slots[0]]}).slots).toEqual([current.slots[1],current.slots[0]]);
  expect(reconcileLauncherRuntime(current,{slots:[...current.slots,slot]}).slots).toHaveLength(3);
 });
 it("observes capture, readiness and action errors without clearing local ownership", () => {
  const current={...emptyLauncherRuntime(),ready:true,captureEpoch:42,launchPending:true};
  const changes={revision:'new',capturing:true,captureReady:true,captureId:'take',captureOverflow:true,captureRows:4,
   ready:false,loading:true,error:'Failed',key:'new-key',captureEpoch:43,retry:1,launchPending:false};
  for(const [key,value] of Object.entries(changes)) {
   const patch={[key]:value};const next=reconcileLauncherRuntime(current,patch);
   expect(next).toEqual({...current,...patch});expect(next).not.toBe(current);
   expect(reconcileLauncherRuntime(next,patch)).toBe(next);
  }
 });
 it("recovers status failures once and refuses work after disposal", async () => {
  const s=setup();await s.controller.update(createLauncherDocument(),[],1);
  s.port.getClipLauncherState.mockRejectedValueOnce(new Error('Unavailable'));await s.controller.poll();
  expect(s.current().ready).toBe(false);await s.controller.poll();expect(s.current()).toMatchObject({ready:true,error:''});
  s.changed.mockClear();await s.controller.poll();expect(s.changed).not.toHaveBeenCalled();
  s.controller.dispose();const count=s.port.configureClipLauncher.mock.calls.length;
  await s.controller.update(createLauncherDocument(),[],2);await s.controller.poll();
  expect(s.port.configureClipLauncher).toHaveBeenCalledTimes(count);expect(s.changed).not.toHaveBeenCalled();
 });
});
