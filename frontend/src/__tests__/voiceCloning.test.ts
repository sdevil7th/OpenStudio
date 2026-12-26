import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {useDAWStore,createFreshProjectDocumentState} from "../store/useDAWStore";
import {commandManager} from "../store/commands";
import {nativeBridge} from "../services/NativeBridge";
import * as jobs from "../services/productionJobs";
import {generateClonedSpeech,adoptSpeechResult,cloningReferences,cloningStatus,loadCloningPanel,addCloningReference,deleteCloningReference,setupCloningRuntime,uninstallCloningRuntime,generateClonedNarration} from "../services/speechSynthesis";
import {parseCloneReference,parseSpeechResult,type CloneReference,type SpeechResult} from "../utils/speechSynthesis";
import {emptyProductionDocument,parseProductionDocument} from "../utils/productionDocument";
import {projectMediaInventory} from "../utils/projectMedia";
import {advanceProjectEpoch} from "../utils/projectLifetime";
import {cloneLanguages,cloneEngines,enginesForLanguage, type IndicEngine} from "../utils/cloneLanguages";
import {emptyDialogue} from "../utils/dialogue";
import {speechTimingPlan,comparableIndicReadings} from "../utils/speechControls";
const initial=useDAWStore.getState(),state=()=>useDAWStore.getState();
const projectId="11111111-1111-4111-8111-111111111111",requestId="22222222-2222-4222-8222-222222222222";
const cue=()=>({id:"cue",start:1,end:12,text:"Hello. One, two, three.",kind:"speech" as const,voiceId:""});
const ref=():CloneReference=>({id:"a".repeat(32),sha256:"b".repeat(64),label:"Permitted speaker",rights:"permission",scope:"This test project only",evidence:"Explicit speaker synthesis consent record",createdAt:123,start:2,duration:5,sampleRate:24000});
const result=():SpeechResult=>({version:1,provider:"qwen3-local",projectId,requestId,voiceId:ref().id,voiceName:ref().label,language:"English",rate:1,text:cue().text,cue:cue(),createdAt:123456,duration:4,sampleRate:24000,sha256:"c".repeat(64),filePath:"C:/generated.wav",state:"done",clone:ref(),modelRevision:"5d83992436eae1d760afd27aff78a71d676296fc",endOfSpeech:true,generationPolicy:"qwen-default-seed42-max250-v1"});
beforeEach(()=>{
  commandManager.clear();useDAWStore.setState({...initial,...createFreshProjectDocumentState(),projectPersistentId:projectId,tracks:[],productionDocument:{...emptyProductionDocument(),cues:[cue()]},transport:{...initial.transport,isPlaying:false,isRecording:false}});
  vi.spyOn(jobs,"productionLibrary").mockImplementation(async action=>action==="speechCloneList"?{success:true,references:[ref()],issues:[]}:action==="speechCloneStatus"?{success:true,available:true,ready:true,reason:"Local CPU"}:action==="speechCloneAdd"?{success:true,reference:ref()}:{success:true,job:result()});
  vi.spyOn(jobs,"runProductionTask").mockResolvedValue({success:true,job:result()});
  vi.spyOn(nativeBridge,"importMediaFile").mockResolvedValue({filePath:"C:/generated.wav",duration:4,sampleRate:24000,numChannels:1,format:"wav"});
});
afterEach(()=>{commandManager.clear();vi.restoreAllMocks();useDAWStore.setState(initial);});
const transcript:CloneReference["transcript"]={version:1,revision:1,language:"bn",sha256:"a".repeat(64)};
const permitted=():CloneReference=>({...ref(),transcript});
const indicResult=(provider:IndicEngine,language="Bengali"):SpeechResult=>{
  const {endOfSpeech:_,...base}=result();
  return {...base,provider,language,clone:permitted(),modelRevision:cloneEngines[provider].revision,completed:true,
    generationPolicy:provider==="indicf5-local"?"indicf5-reference-text-v1":"banglabox-reference-audio-v1"};
};
describe("Indic speech engines",()=>{
  it.each([false,true])("keeps pack status separate from locked voice data (installed %s)",async installed=>{
    const status={available:true,ready:installed,installed,reason:"Local CPU",installPath:"/packs/indicf5-local"};
    const lookup=vi.mocked(jobs.productionLibrary);
    const pack={success:true,...status,modelRevision:cloneEngines["indicf5-local"].revision};
    lookup.mockResolvedValueOnce(pack).mockRejectedValueOnce(new Error("Unlock the default desktop keyring."));
    const locked=await loadCloningPanel("indicf5-local");
    expect(locked.status).toEqual(status);
    expect(locked.references).toEqual([]);
    expect(locked.issues).toEqual([]);
    expect(locked.referenceError).toContain("keyring");
    expect(jobs.runProductionTask).not.toHaveBeenCalled();
    lookup.mockResolvedValueOnce(pack).mockResolvedValueOnce({success:true,references:[permitted()],issues:[]});
    expect(await loadCloningPanel("indicf5-local")).toEqual({status,references:[permitted()],issues:[],referenceError:""});
    expect(lookup).not.toHaveBeenCalledWith("speechCloneDelete",expect.anything());
  });
  it("does not offer model management or deletion when the protected pack status cannot be read",async()=>{
    const lookup=vi.mocked(jobs.productionLibrary).mockRejectedValueOnce(new Error("Keyring unavailable"));
    await expect(loadCloningPanel("banglabox-local")).rejects.toThrow("Keyring unavailable");
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(jobs.runProductionTask).not.toHaveBeenCalled();
  });
  it("reopens both BanglaBox boundary policies only on the Bengali engine", () => {
    const legacy = indicResult("banglabox-local");
    const generationPolicy = "banglabox-reference-audio-v2";
    expect(parseSpeechResult(legacy).generationPolicy).toBe("banglabox-reference-audio-v1");
    expect(parseSpeechResult({...legacy, generationPolicy}).generationPolicy).toBe(generationPolicy);
    expect(() => parseSpeechResult({...indicResult("indicf5-local"), generationPolicy})).toThrow();
    expect(() => parseSpeechResult({...legacy, language:"Hindi", generationPolicy})).toThrow();
  });
  it("preserves legacy takes and limits revised Hindi timing to reviewed English references", async () => {
    const clone = { ...permitted(), transcript: { ...transcript, language: "en" as const } };
    const legacy = { ...indicResult("indicf5-local", "Hindi"), clone };
    const adjusted = { ...legacy, generationPolicy: "indicf5-reference-text-hi-v2" };
    expect(parseSpeechResult(legacy).generationPolicy).toBe("indicf5-reference-text-v1");
    expect(parseSpeechResult(adjusted).generationPolicy).toBe(adjusted.generationPolicy);
    vi.mocked(jobs.productionLibrary).mockResolvedValue({ success: true, job: adjusted });
    await adoptSpeechResult(requestId, true);
    const saved = parseProductionDocument(JSON.parse(JSON.stringify(state().productionDocument)));
    expect(saved.voices[0].speech?.generationPolicy).toBe(adjusted.generationPolicy);
    for (const patch of [
      { language: "Bengali" },
      { clone: ref() },
      { clone: permitted() },
      { clone: { ...clone, transcript: { ...clone.transcript, language: "hi" } } },
      { clone: { ...clone, transcript: { ...clone.transcript, sha256: "" } } },
      { generationPolicy: "indicf5-reference-text-hi-v3" },
      { completed: false },
    ]) expect(() => parseSpeechResult({ ...adjusted, ...patch })).toThrow();
    for (const other of [indicResult("banglabox-local"), result()])
      expect(() => parseSpeechResult({ ...other, clone, generationPolicy: adjusted.generationPolicy })).toThrow();
  });
  it.each([
    ["indicf5-local","hi","Hindi"],["indicf5-local","bn","Bengali"],["banglabox-local","bn","Bengali"],
  ] as const)("renders %s/%s using the selected model and owned reference",async(provider,tag,language)=>{
    const original=indicResult(provider,language);
    vi.mocked(jobs.runProductionTask).mockResolvedValue({success:true,job:original});
    const generated=await generateClonedSpeech("cue",permitted(),tag,provider);
    expect(generated).toEqual(original);
    expect(jobs.runProductionTask).toHaveBeenCalledWith("speechSynthesize",expect.objectContaining({
      provider,language,modelRevision:cloneEngines[provider].revision,referenceHash:ref().sha256,transcriptRevision:1,
    }));
    vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,job:original});
    await adoptSpeechResult(requestId,true);
    const saved=parseProductionDocument(JSON.parse(JSON.stringify(state().productionDocument)));
    expect(saved.voices[0].speech).toMatchObject({provider,language,completed:true,modelRevision:cloneEngines[provider].revision});
  });
  it("keeps every supported Qwen narration language inside the 160 character contract",async()=>{
    for(const {name,tag} of cloneLanguages){
      vi.mocked(jobs.runProductionTask).mockResolvedValue({success:true,job:{...result(),language:name,cue:undefined,narration:{paragraphId:projectId}}});
      const take=await generateClonedNarration(projectId,cue().text,ref(),tag,"qwen3-local");
      expect(take.language).toBe(name);
      expect(take.narration?.paragraphId).toBe(projectId);
    }
    await expect(generateClonedNarration(projectId,"x".repeat(161),ref(),"en","qwen3-local")).rejects.toThrow(/160/);
    await expect(generateClonedNarration(projectId,"x",ref(),"hi","qwen3-local")).rejects.toThrow();
  });
  it("generates either engine without a saved cue for a paragraph",async()=>{
    for(const provider of ["indicf5-local","banglabox-local"] as const){
      vi.mocked(jobs.runProductionTask).mockResolvedValue({success:true,job:{...indicResult(provider),cue:undefined,narration:{paragraphId:projectId}}});
      const reading=await generateClonedNarration(projectId,cue().text,permitted(),"bn",provider);
      expect(reading.narration?.paragraphId).toBe(projectId);
      expect(jobs.runProductionTask).toHaveBeenLastCalledWith("speechSynthesize",expect.objectContaining({provider,narration:{paragraphId:projectId},modelRevision:cloneEngines[provider].revision}));
    }
  });
  it("requires reviewed words for IndicF5 and prevents Hindi output from BanglaBox",async()=>{
    await expect(generateClonedSpeech("cue",ref(),"hi","indicf5-local")).rejects.toThrow(/exact words/);
    await expect(generateClonedSpeech("cue",permitted(),"hi","banglabox-local")).rejects.toThrow(/language/);
    expect(jobs.runProductionTask).not.toHaveBeenCalled();
    const noWords={...indicResult("banglabox-local"),clone:ref()};
    expect(parseSpeechResult(noWords)).toEqual(noWords);
    expect(enginesForLanguage("hi")).toEqual(["indicf5-local"]);
    expect(enginesForLanguage("bn")).toEqual(["indicf5-local","banglabox-local"]);
  });
  it("validates revisions, completion, fit language and matching comparisons",()=>{
    const a=indicResult("indicf5-local"),b=indicResult("banglabox-local");
    for(const change of [{completed:undefined,endOfSpeech:true},{modelRevision:"wrong"},{generationPolicy:"qwen-default-seed42-max250-v1"},{rate:1.25}])
      expect(()=>parseSpeechResult({...a,...change})).toThrow();
    const line={...cue(),end:5,dialogue:{...emptyDialogue(),language:"bn-IN"}};
    expect(speechTimingPlan({...a,cue:{...a.cue,end:5}},line).canFit).toBe(true);
    expect(speechTimingPlan({...a,cue:{...a.cue,end:5}},{...line,dialogue:{...line.dialogue,language:"hi"}}).canFit).toBe(false);
    expect(comparableIndicReadings(a,b)).toBe(true);
    for(const change of [{text:"different"},{clone:ref()},{provider:a.provider},{projectId:"elsewhere"},{language:"Hindi"}])
      expect(comparableIndicReadings(a,{...b,...change})).toBe(false);
  });
  it("validates installed pack revision and never silently switches device or source",async()=>{
    vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,available:true,ready:true,reason:"test",modelRevision:"latest"});
    await expect(cloningStatus("banglabox-local")).rejects.toThrow(/revision/);
    vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,available:true,ready:true,reason:"test",modelRevision:cloneEngines["banglabox-local"].revision});
    await expect(uninstallCloningRuntime("banglabox-local",false)).rejects.toThrow(/Confirm/);
    expect(jobs.runProductionTask).not.toHaveBeenCalled();
    await uninstallCloningRuntime("banglabox-local",true);
    expect(jobs.runProductionTask).toHaveBeenCalledWith("speechCloneUninstall",{provider:"banglabox-local",confirmed:true});
    await setupCloningRuntime("banglabox-local","cpu","C:/pack");
    expect(jobs.runProductionTask).toHaveBeenCalledWith("speechCloneSetup",{provider:"banglabox-local",confirmed:true,device:"cpu",sourcePath:"C:/pack"});
  });
});

describe("bounded local voice cloning",()=>{
 it("keeps direction, take labels and saved voice settings out of the cloning request", async () => {
   const dialogue = { ...emptyDialogue(), language: "en", notes: "Not part of the script", direction: "Warm and calm." };
   const line = { ...cue(), dialogue, voiceOverride: {
     version: 1 as const, provider: "windows-local" as const, voiceId: "stock", voiceName: "Prior stock voice",
     language: "en-US", rate: 1, pitch: 1,
   } };
   useDAWStore.setState(s => ({ productionDocument: { ...s.productionDocument, cues: [line] } }));
   await generateClonedSpeech("cue", ref());
   expect(jobs.runProductionTask).toHaveBeenCalledWith("speechSynthesize", expect.objectContaining({
     text: line.text, cue: { ...cue(), dialogue: { characterId: "", language: "en" } },
   }));
   expect(state().productionDocument.cues[0]).toEqual(line);
 });
 it.each(cloneLanguages)("keeps $name generation, history, project recall and fit in the selected language",async({tag,name})=>{
  const localizedCue={...cue(),end:5,dialogue:{...emptyDialogue(),language:tag+"-XX"}};
  useDAWStore.setState({productionDocument:{...state().productionDocument,cues:[localizedCue]}});
  const localized={...result(),language:name,cue:{...localizedCue,assignment:{characterId:"",language:tag+"-XX"}}};
  vi.mocked(jobs.runProductionTask).mockResolvedValue({success:true,job:localized});
  expect((await generateClonedSpeech("cue",ref(),tag)).language).toBe(name);
  expect(jobs.runProductionTask).toHaveBeenCalledWith("speechSynthesize",expect.objectContaining({language:name}));
  expect(speechTimingPlan(localized,localizedCue).canFit).toBe(true);
  expect(speechTimingPlan(localized,{...localizedCue,dialogue:{...localizedCue.dialogue,language:"hi"}}).canFit).toBe(false);
  vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,job:localized});await adoptSpeechResult(requestId,true);
  const recalled=parseProductionDocument(JSON.parse(JSON.stringify(state().productionDocument)));
  expect(recalled.voices[0].speech?.language).toBe(name);
  expect(()=>parseSpeechResult({...localized,cue:{...localized.cue,assignment:{characterId:"",language:"hi"}}})).toThrow(/language/);
 });
 it("rejects unsupported selection and provider language substitution before adoption",async()=>{
  await expect(generateClonedSpeech("cue",ref(),"hi" as "en")).rejects.toThrow(/language/);
  expect(jobs.runProductionTask).not.toHaveBeenCalled();
  await expect(generateClonedSpeech("cue",ref(),"es")).rejects.toThrow(/different/);
  expect(state().productionDocument.voices).toHaveLength(0);
 });
 it("rejects a conflicting cue before running any model",async()=>{
  useDAWStore.setState({productionDocument:{...state().productionDocument,cues:[{...cue(),dialogue:{...emptyDialogue(),language:"ja"}}]}});
  await expect(generateClonedSpeech("cue",ref(),"es")).rejects.toThrow(/language/);expect(jobs.runProductionTask).not.toHaveBeenCalled();
 });
 it("requires synthesis-specific reference rights and canonical bounds",()=>{
  expect(parseCloneReference({...ref(),audio:"private",filePath:"C:/private.wav"})).toEqual(ref());
  for(const patch of [{rights:"licensed"},{scope:""},{evidence:""},{duration:2},{duration:16},{sampleRate:192000},{sha256:"bad"},{id:"../x"}])expect(()=>parseCloneReference({...ref(),...patch})).toThrow();
 });
 it("validates exact model, reference identity and output language bounds",()=>{
  expect(parseSpeechResult(result())).toEqual(result());
  for(const patch of [{clone:undefined},{voiceId:"other"},{modelRevision:"latest"},{language:"Hindi"},{rate:1.5},{sampleRate:48000},{duration:20},{text:"x".repeat(161)},{endOfSpeech:false},{endOfSpeech:undefined},{generationPolicy:"greedy"}])expect(()=>parseSpeechResult({...result(),...patch})).toThrow();
 });
 it("reads actual runtime availability and reference catalogue without fabricating readiness",async()=>{
  expect((await cloningStatus()).ready).toBe(true);expect((await cloningReferences()).references).toEqual([ref()]);
  vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,available:true,ready:"yes",reason:""});await expect(cloningStatus()).rejects.toThrow();
 });
 it("rejects duplicate or malformed reference catalogue identities",async()=>{
  vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,references:[ref(),ref()],issues:[]});await expect(cloningReferences()).rejects.toThrow(/Duplicate/);
  vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,references:[],issues:[{id:"../x"}]});await expect(cloningReferences()).rejects.toThrow();
 });
 it("never registers a reference without explicit permission or edits the project when registering",async()=>{
  const options={filePath:"C:/private.wav",start:0,duration:5,label:ref().label,rights:ref().rights,scope:ref().scope,evidence:ref().evidence,confirmed:false};
  await expect(addCloningReference(options)).rejects.toThrow(/permission/);expect(jobs.productionLibrary).not.toHaveBeenCalled();
  const before=state().productionDocument;await addCloningReference({...options,confirmed:true});expect(state().productionDocument).toBe(before);expect(commandManager.canUndo()).toBe(false);
 });
 it("starts setup only through the explicit owned setup action",async()=>{
  await setupCloningRuntime();expect(jobs.runProductionTask).toHaveBeenCalledWith("speechCloneSetup",{confirmed:true});
  expect(jobs.productionLibrary).toHaveBeenCalledWith("speechCloneStatus",{});
 });
 it.each(["/Volumes/External SSD/Models","/mnt/external/speech","D:/Models"])("checks and installs Qwen on the same drive at %s",async installParent=>{
   const destination={provider:"qwen3-local",installParent};
   const location={installed:false,available:true,ready:false,reason:"Local CPU",freeDiskBytes:12*1024**3,installPath:installParent+"/OpenStudio/Qwen"};
   vi.mocked(jobs.productionLibrary).mockResolvedValueOnce({success:true,...location});
   expect(await cloningStatus("qwen3-local",installParent)).toEqual(location);
   expect(jobs.productionLibrary).toHaveBeenCalledWith("speechCloneStatus",destination);
   expect(jobs.runProductionTask).not.toHaveBeenCalled();
   await setupCloningRuntime("qwen3-local","cpu","",installParent);
   expect(jobs.runProductionTask).toHaveBeenCalledWith("speechCloneSetup",{confirmed:true,...destination});
   expect(jobs.productionLibrary).toHaveBeenLastCalledWith("speechCloneStatus",{});
 });
 it("rejects Qwen snapshot and CUDA requests and inconsistent capability reports",async()=>{
   await expect(setupCloningRuntime("qwen3-local","cuda")).rejects.toThrow(/CPU/);
   await expect(setupCloningRuntime("qwen3-local","cpu","D:/snapshot")).rejects.toThrow(/CPU/);
   expect(jobs.runProductionTask).not.toHaveBeenCalled();
   vi.mocked(jobs.productionLibrary).mockResolvedValueOnce({success:true,available:false,ready:true,reason:"Unavailable"});
   await expect(cloningStatus()).rejects.toThrow(/status/);
 });
 it("captures selected reference hash and saved cue without attaching audio",async()=>{
  const before=state().productionDocument;await generateClonedSpeech("cue",ref());
  expect(jobs.runProductionTask).toHaveBeenCalledWith("speechSynthesize",{provider:"qwen3-local",interactive:true,language:"English",projectId,cue:cue(),text:cue().text,voiceId:ref().id,rate:1,referenceId:ref().id,referenceHash:ref().sha256});expect(state().productionDocument).toBe(before);
 });
 it("rejects unsupported or unsaved cue identity before launching",async()=>{
  await expect(generateClonedSpeech("missing",ref())).rejects.toThrow();useDAWStore.setState({productionDocument:{...state().productionDocument,cues:[{...cue(),text:"x".repeat(161)}]}});await expect(generateClonedSpeech("cue",ref())).rejects.toThrow();expect(jobs.runProductionTask).not.toHaveBeenCalled();
 });
 it("rejects changed/deleted reference failures without changing the project",async()=>{
  vi.mocked(jobs.runProductionTask).mockRejectedValue(new Error("Owned reference was deleted"));await expect(generateClonedSpeech("cue",ref())).rejects.toThrow(/deleted/);expect(state().productionDocument.voices).toEqual([]);
 });
 it("rejects a result for another reference or project",async()=>{
  vi.mocked(jobs.runProductionTask).mockResolvedValue({success:true,job:{...result(),clone:{...ref(),sha256:"d".repeat(64)}}});await expect(generateClonedSpeech("cue",ref())).rejects.toThrow(/different/);
  vi.mocked(jobs.runProductionTask).mockResolvedValue({success:true,job:{...result(),projectId:"33333333-3333-4333-8333-333333333333"}});await expect(generateClonedSpeech("cue",ref())).rejects.toThrow(/different/);
 });
 it("rejects late completion after document retirement",async()=>{
  let resolve!:(v:Record<string,unknown>)=>void;vi.mocked(jobs.runProductionTask).mockReturnValue(new Promise(done=>{resolve=done;}));const pending=generateClonedSpeech("cue",ref());advanceProjectEpoch();resolve({success:true,job:result()});await expect(pending).rejects.toThrow(/original project/);
 });
 it("requires confirmation and sends only the reviewed deletion identity",async()=>{
  const reference={...ref(),transcript};
  await expect(deleteCloningReference(reference,false)).rejects.toThrow(/Confirm/);
  await expect(deleteCloningReference({id:reference.id,error:"Access unavailable"},true)).rejects.toThrow(/Reopen/);
  expect(jobs.productionLibrary).not.toHaveBeenCalled();
  await deleteCloningReference(reference,true);
  expect(jobs.productionLibrary).toHaveBeenLastCalledWith("speechCloneDelete",{referenceId:reference.id,confirmed:true,
    referenceHash:reference.sha256,previousLabel:reference.label,transcriptRevision:1});
 });
 it("only enables recovery deletion when an unreadable record has a valid fingerprint",async()=>{
  const id="d".repeat(32),damagedHash="e".repeat(64);
  vi.mocked(jobs.productionLibrary).mockResolvedValueOnce({success:true,references:[],issues:[{id,damagedHash}]});
  const catalog=await cloningReferences();
  await deleteCloningReference(catalog.issues[0],true);
  expect(jobs.productionLibrary).toHaveBeenLastCalledWith("speechCloneDelete",{referenceId:id,confirmed:true,damagedHash});
  vi.mocked(jobs.productionLibrary).mockResolvedValueOnce({success:true,references:[],issues:[{id,damagedHash:"bad"}]});
  await expect(cloningReferences()).rejects.toThrow(/fingerprint/);
  vi.mocked(jobs.productionLibrary).mockRejectedValueOnce(new Error("Unlock the desktop keyring"));
  await expect(cloningReferences()).rejects.toThrow(/Unlock/);
 });
 it("adopts with one Undo/Redo and recalls provenance without requiring a retained reference",async()=>{
  await adoptSpeechResult(requestId,true);expect(state().productionDocument.voices[0]).toMatchObject({rights:"synthetic",speech:{provider:"qwen3-local",clone:ref()}});expect(commandManager.getUndoStack()).toHaveLength(1);
  commandManager.undo();await commandManager.whenIdle();expect(state().productionDocument.voices).toEqual([]);commandManager.redo();await commandManager.whenIdle();
  expect(parseProductionDocument(state().productionDocument).voices[0].speech?.clone).toEqual(ref());
  const before=state().productionDocument;await deleteCloningReference(ref(),true);expect(jobs.productionLibrary).toHaveBeenLastCalledWith("speechCloneDelete",{referenceId:ref().id,referenceHash:ref().sha256,previousLabel:ref().label,transcriptRevision:0,confirmed:true});expect(state().productionDocument).toBe(before);
  expect(projectMediaInventory(state()).map(v=>v.path)).toEqual(["C:/generated.wav"]);expect(JSON.stringify(state().productionDocument)).not.toContain("C:/private");
 });
});
