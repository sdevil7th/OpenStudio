import {afterEach,beforeEach,expect,it,vi} from "vitest";

const project={projectPath:"/studio/original.osproj",projectPersistentId:"fixed",transport:{},showToast:vi.fn()};
vi.mock("../store/useDAWStore",()=>({useDAWStore:{getState:()=>project}}));
vi.mock("../store/commands",()=>({commandManager:{isBusy:()=>false,getRevision:()=>0}}));
const bridge=vi.hoisted(()=>({fileExists:vi.fn(async()=>false),renderProject:vi.fn(async()=>true)}));
vi.mock("./NativeBridge",()=>({nativeBridge:bridge}));
vi.mock("../utils/renderBatch",()=>({beginRenderBatch:()=>({assertCurrent:vi.fn(),release:vi.fn()}),isRenderBatchActive:()=>false}));
vi.mock("../utils/renderPreparation",()=>({prepareForManualRender:async()=>{}}));
vi.mock("../platform/project/phoneMix",()=>({phoneMixRange:()=>({endTime:1,tailLength:0})}));
const path="/studio/original.osproj";
beforeEach(()=>{
  project.projectPath=path;
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.stubGlobal("navigator",{onLine:true});
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()});

async function session(fail:"check"|"send"|"retryHistory"|"adopt"){
  const calls:string[]=[];
  const link={provider:"google",synced:true,queued:false,pending:false};
  let throttled=false;
  const desktopCloud=async(raw:string)=>{
    const item=JSON.parse(raw);
    if(item.path!==path)return {ok:true,google:"signed",huggingface:"off"};
    const op=item.op;
    if(op==="status")return {ok:true,google:"signed",huggingface:"off",link:{...link}};
    if(op==="mark"){link.queued=true;return {ok:true,link:{...link}}}
    calls.push(op);
    if(op==="prepare")return {ok:true,id:"a",path:"/studio/.OpenStudioMix-a.wav"};
    if(op==="send")link.pending=true;
    if(op===fail&&!throttled){
      throttled=true;
      return {ok:false,error:"Storage requested a pause",retry:3600000};
    }
    if(op==="retry"||op==="send"){link.pending=false;link.queued=false}
    return {ok:true,link:{...link}};
  };
  const win=Object.assign(new EventTarget(),{__JUCE__:{backend:{desktopCloud}},setInterval,clearInterval});
  vi.stubGlobal("window",win);
  const {watchCloud,runCloud}=await import("./desktopCloud");
  const stop=watchCloud();
  if(!stop)throw Error("Expected a desktop cloud watcher in the native fixture.");
  const time=(ms:number)=>vi.advanceTimersByTimeAsync(ms);
  const save=()=>win.dispatchEvent(new Event("openstudio:desktop-saved"));
  await time(1500);
  return {calls,stop,time,save,runCloud};
}

it("keeps provider backoff for checks through a same-ID tab switch and manual retry",async()=>{
  const {calls,time,stop,runCloud}=await session("check");
  await time(1500);
  expect(calls).toEqual(["check"]);
  project.projectPath="/studio/copy.osproj";
  await time(3000);
  project.projectPath=path;
  await time(3000);
  await runCloud("check","google");
  await time(3500000);
  expect(calls).toEqual(["check"]);
  await time(100000);
  stop();
  expect(calls).toEqual(["check","check"]);
});

it.each([false,true])("verifies the handed-off mix exactly once, newer save %s",async newer=>{
  const {calls,time,stop,save}=await session("send");
  save();
  await time(3000);
  expect(calls).toEqual(["prepare","send"]);
  project.projectPath="/studio/copy.osproj";
  save();
  await time(3000);
  project.projectPath=path;
  await time(3000);
  if(newer)save();
  await time(3500000);
  expect(calls).toEqual(["prepare","send"]);
  await time(100000);
  stop();
  expect(calls).toEqual(["prepare","send","retry",...(newer?["prepare","send"]:[])]);
});

it("keeps a setup pause on the original file and provider after cancel, reopen and a wall-clock jump", async()=>{
  const calls:string[]=[];
  const desktopCloud=async(raw:string)=>{
    const {op,path,provider}=JSON.parse(raw);
    if(op==="status")return {ok:true,google:"signed",huggingface:"signed"};
    calls.push([op,provider,path].join(" "));
    return op==="create"?{ok:false,error:"Please wait",retry:10000}:{ok:true};
  };
  vi.stubGlobal("window",{__JUCE__:{backend:{desktopCloud}}});
  const {runCloud,cancelSetupRetry,setupWait}=await import("./desktopCloud");
  await runCloud("status");
  const create=()=>runCloud("create","google",{id:"reserved"});
  await Promise.all([create(),create()]);
  await create();
  cancelSetupRetry();
  vi.setSystemTime(Date.now()+86400000);
  await runCloud("status");
  await runCloud("setup","google");
  await create();
  expect(setupWait("google")).toBe(10000);
  expect(calls).toEqual(["create google "+path]);
  await runCloud("setup","huggingface");
  project.projectPath="/studio/copy.osproj";
  await runCloud("setup","google");
  project.projectPath=path;
  await vi.advanceTimersByTimeAsync(9999);
  await create();
  expect(calls).toEqual(["create google "+path,"setup huggingface "+path,"setup google /studio/copy.osproj"]);
  await vi.advanceTimersByTimeAsync(1);
  await create();
  expect(calls).toHaveLength(4);
});

it.each(["retryHistory","adopt"] as const)("honors %s throttling across linked actions without replaying consent",async action=>{
  const {calls,time,stop,runCloud}=await session(action);
  await runCloud(action,"google");
  for(const op of ["retryHistory","adopt","sync","check","discover","open"] as const) await runCloud(op,"google");
  await time(3599999);
  expect(calls).toEqual([action]);
  // Only ordinary polling may resume. Retry the consented action explicitly.
  await time(3000);
  expect(calls.filter(op=>op!=="check")).toEqual([action]);
  await runCloud(action,"google");
  expect(calls.filter(op=>op!=="check")).toEqual([action,action]);
  stop();
});

it("cancels the reservation before rendering when the target file already exists",async()=>{
  const {calls,stop,save,time}=await session("send");
  try{
    bridge.fileExists.mockResolvedValueOnce(true);
    save();
    await time(3000);
    expect(calls).toEqual(["prepare","cancel"]);
    expect(bridge.renderProject).not.toHaveBeenCalled();
  }finally{stop()}
});
