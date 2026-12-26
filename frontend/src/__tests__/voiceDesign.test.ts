import {useDAWStore} from "../store/useDAWStore";
import {commandManager} from "../store/commands";
import {emptyDialogue} from "../utils/dialogue";
import {afterEach,it,expect,vi} from "vitest";
import {parseVoiceDesignSample,retainDesignedCue,generateVoiceDesign,saveDesignedReference,setupVoiceDesign} from "../services/voiceDesign";
import {parseCloneReference,type CloneReference} from "../utils/speechSynthesis";
import {cloneReferenceSignature} from "../utils/characterVoice";
import {parseProductionDocument,emptyProductionDocument} from "../utils/productionDocument";
import {cloneLanguages} from "../utils/cloneLanguages";
import * as jobs from "../services/productionJobs";
const revision="5ecdb67327fd37bb2e042aab12ff7391903235d3";
const sample=()=>({version:1 as const,id:"a".repeat(32),label:"Original voice",descriptionHash:"b".repeat(64),sha256:"c".repeat(64),duration:5,sampleRate:24000 as const,createdAt:1,modelRevision:revision as typeof revision,policy:"qwen-design-seed42-max250-v1" as const,seed:42 as const,endOfSpeech:true as const,filePath:"C:/private/design/audio.wav"});
const reference=():CloneReference=>({id:"d".repeat(32),sha256:"e".repeat(64),label:sample().label,rights:"designed",scope:"Project narration",evidence:"Original synthetic sample",createdAt:1,start:0,duration:5,sampleRate:24000,origin:{version:1,provider:"qwen3-voice-design",modelRevision:revision,descriptionHash:sample().descriptionHash,sampleSha256:sample().sha256,designId:sample().id,seed:42}});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
it("verifies the original design and cue on WebKit pages without SubtleCrypto",async()=>{
 const generated={...sample(),language:"en",scriptHash:"e".repeat(64)};
 vi.spyOn(jobs,"runProductionTask").mockResolvedValue({success:true,sample:generated});
 const digest=vi.spyOn(jobs,"productionLibrary").mockImplementation(async(action,options)=>{
   if(action!=="speechCloneTextDigest")throw Error("Unexpected request");
   return {success:true,sha256:options.text==="Measured" ? generated.descriptionHash : generated.scriptHash};
 });
 vi.stubGlobal("crypto",{});
 await expect(generateVoiceDesign("Measured","Hello!",generated.label)).resolves.toEqual(generated);
 expect(digest).toHaveBeenCalledWith("speechCloneTextDigest",{text:"Measured"});
 expect(digest).toHaveBeenCalledWith("speechCloneTextDigest",{text:"Hello!"});
});
it.each(cloneLanguages)("binds saved $name controls to the language and exact script", async language=>{
 const sentence="おはようございます。";
 const digest=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),
   byte=>byte.toString(16).padStart(2,"0")).join("");
 const generated={...sample(),descriptionHash:await digest("Original delivery"),language:language.tag,scriptHash:await digest(sentence)};
 const run=vi.spyOn(jobs,"runProductionTask").mockResolvedValue({success:true,sample:generated});
 await expect(generateVoiceDesign("Original delivery",sentence,generated.label,language.tag)).resolves.toEqual(generated);
 expect(run).toHaveBeenCalledWith("speechVoiceDesign",expect.objectContaining({language:language.name,text:sentence}));
 await expect(generateVoiceDesign("Original delivery","Different script",generated.label,language.tag)).rejects.toThrow(/different design controls/);
});
it("requires pinned model identity, complete samples and bounded output",()=>{
 expect(parseVoiceDesignSample(sample())).toEqual(sample());for(const patch of [{modelRevision:"latest"},{seed:1},{duration:20},{endOfSpeech:false},{policy:"greedy"},{sampleRate:48000},{id:"../outside"}])expect(()=>parseVoiceDesignSample({...sample(),...patch})).toThrow();
});
it("preserves a designed origin and strips private description fields from portable references",async()=>{
 const original=reference(),parsed=parseCloneReference({...original,designPrompt:"PRIVATE_DESCRIPTION",audio:"PRIVATE_AUDIO"});expect(parsed).toEqual(original);expect(JSON.stringify(parsed)).not.toContain("PRIVATE_");
 expect(await cloneReferenceSignature(parsed)).not.toBe(await cloneReferenceSignature({...parsed,origin:{...parsed.origin!,descriptionHash:"f".repeat(64)}}));
 for(const patch of [{origin:undefined},{origin:{...original.origin,modelRevision:"latest"}},{rights:"permission"}])expect(()=>parseCloneReference({...original,...patch})).toThrow();
 const old={...original,rights:"permission" as const};delete old.origin;expect(parseCloneReference(old)).toEqual(old);
});
it("does not implicitly set up or download a model while generating",async()=>{
 const run=vi.spyOn(jobs,"runProductionTask").mockResolvedValue({success:true,sample:sample()});await expect(generateVoiceDesign("","Sample","Original voice")).rejects.toThrow();expect(run).not.toHaveBeenCalled();
 await expect(generateVoiceDesign("A different original description.","Sample","Original voice")).rejects.toThrow(/different design controls/);expect(run).toHaveBeenLastCalledWith("speechVoiceDesign",expect.objectContaining({description:"A different original description."}));
});
it("saves only a reviewed bounded interval and verifies reference/sample identity",async()=>{
 const library=vi.spyOn(jobs,"productionLibrary").mockResolvedValue({success:true,reference:reference()});const input={label:"Original voice",scope:"Project narration",start:0,duration:5,confirmed:true};
 for(const patch of [{confirmed:false},{duration:2},{start:3},{scope:""}])await expect(saveDesignedReference(sample(),{...input,...patch})).rejects.toThrow();expect(library).not.toHaveBeenCalled();
 expect(await saveDesignedReference(sample(),input)).toEqual(reference());library.mockResolvedValue({success:true,reference:{...reference(),origin:{...reference().origin,designId:"f".repeat(32)}}});await expect(saveDesignedReference(sample(),input)).rejects.toThrow(/does not match/);
});
it("keeps old production documents unchanged and round-trips designed-source metadata",()=>{
 expect(parseProductionDocument(emptyProductionDocument())).toEqual(emptyProductionDocument());const original=reference();expect(parseCloneReference(JSON.parse(JSON.stringify(original)))).toEqual(original);
});
it("starts optional setup only through its explicit setup task",async()=>{
 const run=vi.spyOn(jobs,"runProductionTask").mockResolvedValue({success:true});vi.spyOn(jobs,"productionLibrary").mockResolvedValue({success:true,available:true,runtimeReady:true,ready:true,downloadBytes:4520159099,presentBytes:4520159099});await setupVoiceDesign();expect(run).toHaveBeenCalledWith("speechDesignSetup",{confirmed:true});
});

it.each([
  [undefined, "Original direction"],
  ["  A whispered ending.  ", "A whispered ending."],
  ["   ", undefined],
] as const)("keeps the performance and direction in one undoable edit for %s", async (direction, expected) => {
 const initial = useDAWStore.getState();
 commandManager.clear();
 try {
  const take = { id: "accepted", label: "First take", voiceId: "first", offset: 0, duration: 2 };
  const accepted = { takeId: take.id, text: "A line.", start: 1, end: 7, characterId: "", language: "en" };
  const cue = { id: "cue", kind: "speech" as const, text: "A line.", start: 1, end: 7, voiceId: "first",
    dialogue: { ...emptyDialogue(), language: "en", direction: "Original direction", notes: "Private notes",
      status: "approved" as const, takes: [take], accepted } };
  const before = { ...emptyProductionDocument(), cues: [cue], voices: [{
    id: "first", name: "First take", rights: "self" as const, evidence: "Own recording", filePath: "first.wav",
  }] };
  useDAWStore.setState({ productionDocument: before, cueDrafts: new Map() });
  const lib = vi.spyOn(jobs, "productionLibrary").mockResolvedValue({ success: true, sample: sample(), filePath: "C:/retained/line.wav" });
  await expect(retainDesignedCue(cue.id, sample(), "x".repeat(451))).rejects.toThrow(/direction/);
  expect(lib).not.toHaveBeenCalled();
  const id = await retainDesignedCue(cue.id, sample(), direction);
  const after = useDAWStore.getState().productionDocument;
  const updated = after.cues[0];
  expect(updated.dialogue?.direction).toBe(expected);
  expect(updated.dialogue).toMatchObject({ status: "approved", accepted, notes: cue.dialogue.notes });
  expect(updated.voiceId).toBe("first");
  expect(updated.dialogue?.takes.map(t => t.id)).toEqual([take.id, id]);
  expect(commandManager.getUndoStack()).toHaveLength(1);
  expect(lib).toHaveBeenCalledWith("speechDesignRetainCue", {
    projectId: initial.projectPersistentId, designId: sample().id, sampleSha256: sample().sha256,
    language: "English", descriptionHash: sample().descriptionHash, text: cue.text,
  });
  commandManager.undo();
  await commandManager.whenIdle();
  expect(useDAWStore.getState().productionDocument).toEqual(before);
  commandManager.redo();
  await commandManager.whenIdle();
  expect(useDAWStore.getState().productionDocument).toEqual(after);
 } finally { commandManager.clear(); useDAWStore.setState(initial); }
});
it("does not publish direction or a new take when a cue edit interrupts retention", async () => {
 const initial = useDAWStore.getState();
 commandManager.clear();
 try {
  const cue = { id: "cue", kind: "speech" as const, text: "A line.", start: 1, end: 7, voiceId: "", dialogue: emptyDialogue() };
  const before = { ...emptyProductionDocument(), cues: [cue] };
  useDAWStore.setState({ productionDocument: before, cueDrafts: new Map() });
  vi.spyOn(jobs, "productionLibrary").mockImplementation(async () => {
   useDAWStore.setState({ cueDrafts: new Map([[cue.id, { base: cue, value: { ...cue, text: "Changed" } }]]) });
   return { success: true, sample: sample(), filePath: "retained.wav" };
  });
  await expect(retainDesignedCue(cue.id, sample(), "Should not publish")).rejects.toThrow(/changed/);
  expect(commandManager.canUndo()).toBe(false);
  expect(useDAWStore.getState().productionDocument).toBe(before);
 } finally { commandManager.clear(); useDAWStore.setState(initial); }
});
it("retains separate performance audio, provenance and one undoable unaccepted take",async()=>{
 const initial=useDAWStore.getState();commandManager.clear();
 try {
  const cue={id:"cue",kind:"speech" as const,text:"A line.",start:1,end:3,voiceId:"",dialogue:emptyDialogue()};
  useDAWStore.setState({productionDocument:{...emptyProductionDocument(),cues:[cue]},cueDrafts:new Map()});
  const lib=vi.spyOn(jobs,"productionLibrary").mockResolvedValue({success:true,sample:sample(),filePath:"C:/retained/line.wav"});
  await retainDesignedCue(cue.id,sample());
  const updated=useDAWStore.getState().productionDocument;
  expect(lib).toHaveBeenCalledWith("speechDesignRetainCue",expect.objectContaining({text:"A line.",sampleSha256:sample().sha256}));
  expect(parseProductionDocument(updated).voices[0]).toMatchObject({rights:"synthetic",filePath:"C:/retained/line.wav",design:{text:"A line.",origin:{descriptionHash:sample().descriptionHash}}});
  expect(updated.cues[0].dialogue?.takes).toHaveLength(1);expect(updated.cues[0].dialogue?.accepted).toBeNull();
  await expect(retainDesignedCue(cue.id,sample())).rejects.toThrow(/already/);
  commandManager.undo();await commandManager.whenIdle();expect(useDAWStore.getState().productionDocument.voices).toHaveLength(0);
  lib.mockResolvedValue({success:true,sample:sample(),filePath:sample().filePath});
  await expect(retainDesignedCue(cue.id,sample())).rejects.toThrow(/does not match/);
 } finally {commandManager.clear();useDAWStore.setState(initial);}
});
