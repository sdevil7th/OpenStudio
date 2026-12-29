import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {nativeBridge} from "../services/NativeBridge";
import {createDefaultRenderDialogOptions,createDefaultTrack,useDAWStore,type RenderJob} from "../store/useDAWStore";
import {planDurableRender} from "../utils/durableRenderPlan";
import {advanceProjectEpoch} from "../utils/projectLifetime";
import {parseDurableRenderJobs} from "../store/actions/renderQueue";
import {appDialogs} from "../services/appDialogs";
const initial=useDAWStore.getState(),s=()=>useDAWStore.getState();
const options=(extra:Partial<RenderJob["options"]>={})=>({...createDefaultRenderDialogOptions(),directory:"C:/Exports",fileName:"$project",bounds:"custom" as const,startTime:0,endTime:2,addTail:false,...extra});
let retained:RenderJob[]=[],snapshots=new Map<string,string>(),calls:Array<{action:string;request:Record<string,unknown>}>=[],transactions:Array<string|null>=[];
let renderFailure=false,prepareFailure=false,finishGate:Promise<void>|null=null,renderStarted=false;
describe("durable render queue",()=>{
  beforeEach(()=>{
    retained=[];snapshots=new Map();calls=[];transactions=[];renderFailure=false;prepareFailure=false;finishGate=null;renderStarted=false;
    useDAWStore.setState({...initial,renderQueue:[],projectName:"A",projectTabBusy:false,projectRestoreError:"",renderQueueBusy:false,
      runRenderQueueTransaction:async(source,work)=>{transactions.push(typeof source==="function"?await source():source);await work(JSON.stringify({projectName:s().projectName,tracks:[]}));}});
    vi.spyOn(nativeBridge,"cancelDurableRender").mockResolvedValue();
    vi.spyOn(nativeBridge,"durableRenderQueue").mockImplementation(async(action,request={})=>{
      calls.push({action,request});const job=retained.find(j=>j.id===request.id);
      if(action==="list")return {success:true,jobs:structuredClone(retained)};
      if(action==="enqueue"){
        const plans=request.plans as Array<{outputs:unknown[]}>;
        const item:RenderJob={id:String(request.id),durable:true,options:request.options as RenderJob["options"],status:"pending",warnings:[],projectName:JSON.parse(String(request.json)).projectName,
          completedFiles:[],outputCount:plans.reduce((sum,p)=>sum+p.outputs.length,0)};
        retained.push(item);snapshots.set(item.id,String(request.json));return {success:true,job:structuredClone(item)};
      }
      if(!job)throw new Error("Unknown job");
      if(action==="prepare") {if(prepareFailure)throw new Error("Dependency changed");job.status="rendering";return {success:true,job:structuredClone(job),json:snapshots.get(job.id)};}
      if(action==="render") {renderStarted=true;if(finishGate)await finishGate;if(renderFailure){job.completedFiles=["C:/Exports/A.wav"];throw new Error("Secondary encoding failed");}}
      if(action==="finish")job.status="done";
      if(action==="fail"){job.status="error";job.error=String(request.error);}
      if(action==="retry")job.status="pending";
      if(action==="cancel")job.status="cancelled";
      if(action==="remove")retained=retained.filter(j=>j!==job);
      return {success:true,job:structuredClone(job)};
    });
  });
  afterEach(()=>{vi.restoreAllMocks();useDAWStore.setState(initial);});
  it("captures immutable options and renders A after it is closed and B replaces it",async()=>{
    const opts=options({selectedClipIds:["old"]});const adding=s().addToRenderQueue(opts);opts.fileName="later";opts.selectedClipIds!.push("new");
    expect(await adding).toBe(true);expect(retained[0].options).toMatchObject({fileName:"$project",selectedClipIds:["old"]});
    advanceProjectEpoch();useDAWStore.setState({projectName:"B"});await s().executeRenderQueue();
    expect(JSON.parse(transactions[1]!)).toMatchObject({projectName:"A"});expect(s().projectName).toBe("B");expect(s().renderQueue[0].status).toBe("done");
  });
  it("loads retained jobs without executing them and requires Retry for interrupted jobs",async()=>{
    await s().addToRenderQueue(options());retained[0].status="interrupted";useDAWStore.setState({renderQueue:[]});await s().refreshRenderQueue();
    expect(s().renderQueue[0].status).toBe("interrupted");await s().executeRenderQueue();expect(transactions).toEqual([null]);
    await s().retryRenderQueueJob(retained[0].id);await s().executeRenderQueue();expect(s().renderQueue[0].status).toBe("done");
  });
  it("uses one native range operation for primary and secondary output",async()=>{
    await s().addToRenderQueue(options({secondaryOutputEnabled:true,secondaryOutputFormat:"flac"}));await s().executeRenderQueue();
    expect(calls.filter(c=>c.action==="render")).toHaveLength(1);expect(s().renderQueue[0].outputCount).toBe(2);
  });
  it("reports dependency rejection before installing a captured graph",async()=>{
    await s().addToRenderQueue(options());prepareFailure=true;await s().executeRenderQueue();expect(transactions).toEqual([null]);expect(s().renderQueue[0]).toMatchObject({status:"error",error:expect.stringContaining("Dependency changed")});
  });
  it.each(["isPlaying","isRecording"] as const)("leaves all jobs pending when %s blocks the project transaction",async flag=>{
    for (const fileName of ["first","second"]) expect(await s().addToRenderQueue(options({fileName}))).toBe(true);
    useDAWStore.setState({runRenderQueueTransaction:initial.runRenderQueueTransaction,transport:{...initial.transport,[flag]:true}});
    await s().executeRenderQueue();
    expect(calls.some(c=>c.action==="prepare"||c.action==="fail")).toBe(false);
    expect(s().renderQueue.map(job=>job.status)).toEqual(["pending","pending"]);
    expect(s().renderQueueError).toMatch(/playback|recording/i);
    expect(s().renderQueueBusy).toBe(false);
  });
  it("retains completed paths if secondary encoding fails",async()=>{
    await s().addToRenderQueue(options({secondaryOutputEnabled:true,secondaryOutputFormat:"flac"}));renderFailure=true;await s().executeRenderQueue();
    expect(s().renderQueue[0]).toMatchObject({status:"error",completedFiles:["C:/Exports/A.wav"]});
  });
  it("serializes competing executions/removal and accepts cancellation while native work runs",async()=>{
    await s().addToRenderQueue(options());let resolve!:()=>void;finishGate=new Promise(done=>{resolve=done;});const run=s().executeRenderQueue();
    await vi.waitFor(()=>expect(renderStarted).toBe(true));await s().executeRenderQueue();await s().removeFromRenderQueue(retained[0].id);
    await s().cancelRenderQueueJob(retained[0].id);expect(nativeBridge.cancelDurableRender).toHaveBeenCalledOnce();resolve();await run;
    expect(calls.filter(c=>c.action==="render")).toHaveLength(1);expect(calls.some(c=>c.action==="remove")).toBe(false);
  });
  it("requires explicit external-resource acknowledgement before running",async()=>{
    await s().addToRenderQueue(options());retained[0].warnings=["Opaque library remains external"];
    vi.spyOn(appDialogs,"confirm").mockResolvedValue(false);await s().executeRenderQueue();expect(calls.some(c=>c.action==="prepare")).toBe(false);
  });
  it("preserves the dialog and reports a failed snapshot publication",async()=>{
    vi.mocked(nativeBridge.durableRenderQueue).mockRejectedValue(new Error("Disk full"));expect(await s().addToRenderQueue(options())).toBe(false);expect(s().renderQueueError).toContain("Disk full");expect(s().renderQueueBusy).toBe(false);
  });
  it("rejects corrupt and legacy native queue summaries",()=>{
    expect(()=>parseDurableRenderJobs([{id:"legacy",options:{},status:"pending"}])).toThrow();expect(()=>parseDurableRenderJobs(Array(9).fill({}))).toThrow();
  });
  it.each(["input","track","master"] as const)("keeps jobs pending when a loaded %s rack loses a file", async chain => {
    expect(await s().addToRenderQueue(options())).toBe(true);
    const track=createDefaultTrack("guitar","Guitar");
    track.inputFxCount=Number(chain==="input");
    track.trackFxCount=Number(chain==="track");
    useDAWStore.setState({tracks:[track],masterFxCount:Number(chain==="master")});
    const rack={index:0,name:"OpenStudio NAM Rack",pluginPath:"OpenStudio NAM Rack",instanceId:"rack"};
    vi.spyOn(nativeBridge,"getTrackInputFX").mockResolvedValue([rack]);
    vi.spyOn(nativeBridge,"getTrackFX").mockResolvedValue([rack]);
    vi.spyOn(nativeBridge,"getMasterFX").mockResolvedValue([rack]);
    const read=vi.spyOn(nativeBridge,"getBuiltInPluginState").mockResolvedValue({
      modelState:{ampModelPath:"/amps/active.nam"},
      uiState:{namRackCompare:{snapshots:{B:{modelState:{cabIRPath:"/external/room.wav"}}}}},
    });
    const exists=vi.spyOn(nativeBridge,"fileExists").mockImplementation(async p=>p!=="/external/room.wav");
    await s().executeRenderQueue();
    expect(read).toHaveBeenCalledWith({trackId:chain==="master"?"":"guitar",chain,fxIndex:0,instanceId:"rack"});
    expect(calls.some(c=>c.action==="prepare"||c.action==="fail")).toBe(false);
    expect(retained[0].status).toBe("pending");
    expect(s().renderQueueError).toContain("/external/room.wav");
    exists.mockResolvedValue(true);
    await s().executeRenderQueue();
    expect(retained[0].status).toBe("done");
  });
  it("leaves saved jobs pending when the active project could not be restored after rendering", async () => {
    expect(await s().addToRenderQueue(options())).toBe(true);
    useDAWStore.setState({ unavailableFXStages: { master: [{ name: "Old AU" } as never] } });
    await s().executeRenderQueue();
    expect(calls.some(call => call.action === "prepare" || call.action === "fail")).toBe(false);
    expect(retained[0].status).toBe("pending");
    expect(s().renderQueueError).toContain("active project");
    useDAWStore.setState({ unavailableFXStages: {} });
    await s().executeRenderQueue();
    expect(retained[0].status).toBe("done");
  });
  it.each(["tpdf","shaped","rpdf","shaped2"] as const)("freezes %s dither and independent primary/secondary precision",mode=>{
    const plan=planDurableRender(options({dither:true,ditherType:mode,bitDepth:18,secondaryOutputEnabled:true,secondaryOutputFormat:"flac",secondaryOutputBitDepth:22}),s());
    expect(plan[0].outputs.map(o=>o.bits)).toEqual([18,22]);expect(plan[0].outputs.map(o=>o.ditherMode)).toEqual(Array(2).fill(["none","tpdf","shaped","rpdf","shaped2"].indexOf(mode)));
  });
  it("keeps metadata field support and codec quality per output",()=>{
    const plan=planDurableRender(options({format:"mp3",mp3Bitrate:192,secondaryOutputEnabled:true,secondaryOutputFormat:"ogg",oggQuality:4,metadata:{enabled:true,title:"Queued",artist:"",album:"",genre:"",year:"2026",description:"",isrc:"GB-AAA-26-12345"}}),s());
    expect(plan[0].outputs[0]).toMatchObject({format:"mp3",bits:192,metadata:{title:"Queued",isrc:"GBAAA2612345"}});
    expect(plan[0].outputs[1]).toMatchObject({format:"ogg",bits:4,metadata:{title:"Queued"}});expect(plan[0].outputs[1].metadata.isrc).toBeUndefined();
  });
  it("expands stems/regions with stable noncolliding paths and literal wildcard replacements",()=>{
    const plan=planDurableRender(options({source:"stems",bounds:"project_regions",tracks:[{id:"a",name:"$project"},{id:"b",name:"Bass"}],regions:[{id:"r1",name:"Verse",startTime:0,endTime:1,color:""},{id:"r2",name:"Verse",startTime:1,endTime:2,color:""}]}),s());
    expect(plan.map(p=>p.source)).toEqual(["master","stem:a","stem:b","master","stem:a","stem:b"]);expect(new Set(plan.map(p=>p.outputs[0].filePath)).size).toBe(6);
  });
  it.each([options({endTime:0}),options({source:"selected_items",selectedClipIds:[]}),options({bounds:"project_regions",regions:[]}),options({endTime:3601}),options({secondaryOutputEnabled:true,secondaryOutputFormat:"wav"})])("rejects invalid or unbounded planning",opts=>{expect(()=>planDurableRender(opts,s())).toThrow();});
});
