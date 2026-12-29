import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {useDAWStore,createDefaultTrack,createFreshProjectDocumentState} from "../store/useDAWStore";
import {commandManager} from "../store/commands";
import {nativeBridge} from "../services/NativeBridge";
import * as jobs from "../services/productionJobs";
import {setupStockSpeech,generateNarration,insertNarration,generateSpeech,adoptSpeechResult,inspectSpeechResult,installedSpeechVoices,speechHistory,forgetSpeechRequest,fitSpeechResult} from "../services/speechSynthesis";
import {parseSpeechProvenance,parseSpeechResult,parseSpeechHistory,parseSpeechVoices,type SpeechResult} from "../utils/speechSynthesis";
import {parseProductionDocument,emptyProductionDocument} from "../utils/productionDocument";
import {parseValidatedProject} from "../utils/projectValidation";
import {projectMediaInventory,relinkMediaDocument} from "../utils/projectMedia";
import {acceptDialogueTake, alignDialogueWords, locateEstimatedWord, setDialogueWordStart, setEstimatedWordStart} from "../services/dialogue";
import {alignmentWords, englishAlignmentRevision, multilingualAlignmentRevision, parseWordAlignment} from "../utils/speechWordTiming";
import {emptyDialogue} from "../utils/dialogue";
import {deliveryAudio} from "../utils/dialoguePlacement";
import {editProductionDocument,insertDialogueScene,insertVocalCue} from "../services/productionWorkflows";
import {launcherAudioSnapshot} from "../utils/clipLauncher";
import {languageMatches,speechTimingPlan,stockReadingWordControls,voicesForLanguage} from "../utils/speechControls";
import {advanceProjectEpoch,retireProjectActivation} from "../utils/projectLifetime";
import {resetSyncCache} from "../store/actions/clipBackendSync";
const initial=useDAWStore.getState(),state=()=>useDAWStore.getState();
const projectId="11111111-1111-4111-8111-111111111111",requestId="22222222-2222-4222-8222-222222222222";
const cue=()=>({id:"cue",start:1,end:3,text:"Hello Open Studio.",kind:"speech" as const,voiceId:""});
const result=():SpeechResult=>({version:1,provider:"windows-local",projectId,requestId,voiceId:"installed-voice",voiceName:"Microsoft stock",language:"en-US",rate:1,text:cue().text,cue:cue(),createdAt:123456,duration:4,sampleRate:22050,sha256:"a".repeat(64),filePath:"C:/speech.wav",state:"done"});
const undo=async()=>{commandManager.undo();await commandManager.whenIdle();};const redo=async()=>{commandManager.redo();await commandManager.whenIdle();};
beforeEach(async()=>{
  commandManager.clear();await resetSyncCache();useDAWStore.setState({...initial,...createFreshProjectDocumentState(),projectPersistentId:projectId,tracks:[createDefaultTrack("audio","Audio")],productionDocument:{...emptyProductionDocument(),cues:[cue()]},syncClipsWithBackend:vi.fn(async()=>{}),transport:{...initial.transport,isPlaying:false,isRecording:false}});
  vi.spyOn(jobs,"productionLibrary").mockImplementation(async action=>action==="speechVoices"?{success:true,available:true,reason:"",voices:[{id:"installed-voice",name:"Microsoft stock",language:"en-US",isDefault:true}]}:action==="speechHistory"?{success:true,jobs:[{...result(),error:""}]}:{success:true,job:result()});
  vi.spyOn(jobs,"runProductionTask").mockResolvedValue({success:true,job:result()});
  vi.spyOn(nativeBridge,"importMediaFile").mockResolvedValue({filePath:"C:/speech.wav",duration:4,sampleRate:22050,numChannels:1,format:"wav"});
  vi.spyOn(nativeBridge,"addPlaybackClip").mockResolvedValue(true);vi.spyOn(nativeBridge,"removePlaybackClipById").mockResolvedValue(true);
});
afterEach(async()=>{await resetSyncCache();commandManager.clear();vi.restoreAllMocks();useDAWStore.setState(initial);});
describe("bounded local stock speech",()=>{
 it("confirms a portable offline engine on the chosen drive and retains the legacy discriminator",async()=>{
   const stock={id:"espeak-ng:en-US",name:"Studio A · English (US)",language:"en-US",isDefault:true};
   const catalog={success:true,canSetup:true,installPath:"/Volumes/External/OpenStudio/stock",available:true,reason:"",voices:[stock]};
   vi.mocked(jobs.runProductionTask).mockResolvedValueOnce(catalog);
   expect(await setupStockSpeech("/Volumes/External")).toMatchObject({voices:[stock],canSetup:true,installPath:catalog.installPath});
   expect(jobs.runProductionTask).toHaveBeenCalledWith("speechStockSetup",{confirmed:true,installParent:"/Volumes/External"});
   const job={...result(),voiceId:stock.id,voiceName:stock.name,wordOnsets:[{at:0,word:"Hello"},{at:.4,word:"Open"}]};
   vi.mocked(jobs.runProductionTask).mockResolvedValueOnce({success:true,job});
   expect(await generateSpeech("cue",stock.id,1,1,"en-US")).toMatchObject(job);
   vi.mocked(jobs.productionLibrary).mockResolvedValueOnce({success:true,job});
   await adoptSpeechResult(requestId,true);
   expect(state().productionDocument.voices[0].evidence).toContain("eSpeak NG");
   expect(parseSpeechResult(result()).voiceName).toBe("Microsoft stock");
 });
 it("rejects an engine substituting a new stock ID for an unavailable voice",async()=>{
   vi.mocked(jobs.runProductionTask).mockResolvedValueOnce({success:true,job:{...result(),voiceId:"espeak-ng:en-US"}});
   await expect(generateSpeech("cue","legacy-voice",1)).rejects.toThrow(/different voice/);
   expect(state().productionDocument.voices).toHaveLength(0);
 });
 it("extends the cue to the verified reading in one undo while preserving the earlier approval for review",async()=>{
   const first = {id:"first",name:"First",filePath:"C:/first.wav",rights:"self" as const,evidence:"Own recording"};
   const dialogue = {...emptyDialogue(),takes:[{id:"take-a",voiceId:first.id,label:"First",offset:0,duration:1.5}]};
   const line = {...cue(),voiceId:first.id,dialogue};
   useDAWStore.setState({productionCueId:line.id,productionDocument:{...emptyProductionDocument(),voices:[first],cues:[line]}});
   acceptDialogueTake(line.id,"take-a");
   const before = state().productionDocument;
   const retained = await adoptSpeechResult(requestId,"extend");
   const updated = state().productionDocument.cues[0];
   expect(updated.end).toBe(5);
   expect(updated.dialogue).toMatchObject({status:"needs-review",accepted:{takeId:"take-a"}});
   expect(updated.dialogue!.takes.map(t=>t.voiceId)).toEqual([first.id,retained.id]);
   expect(state().tracks[0].clips).toHaveLength(0);
   await undo();expect(state().productionDocument).toEqual(before);
   await redo();expect(state().productionDocument.cues[0]).toEqual(updated);
 });
 it("refuses to extend stale readings or overwrite a cue being rewritten",async()=>{
   const line = cue();
   useDAWStore.setState({productionCueId:line.id,cueDrafts:new Map([[line.id,{base:line,value:{...line,text:"In progress"}}]])});
   await expect(adoptSpeechResult(requestId,"extend")).rejects.toThrow(/Save or discard/);
   expect(state().cueDrafts.get(line.id)?.value.text).toBe("In progress");
   useDAWStore.setState({cueDrafts:new Map(),productionDocument:{...emptyProductionDocument(),cues:[{...line,end:2.5}]}});
   await expect(adoptSpeechResult(requestId,"extend")).rejects.toThrow(/original cue changed/);
   expect(commandManager.canUndo()).toBe(false);
 });
 it("restores the inspected reading's word controls for another delivery and flags changed spoken text",()=>{
   const base = {spokenText:cue().text,emphasis:"none" as const,pauseMs:0,substitutions:[]};
   const controls = [{word:"Studio",occurrence:1,pauseAfterMs:200}];
   const modern:SpeechResult = {...result(),script:{...base,version:2,wordCues:controls}};
   expect(stockReadingWordControls(modern)).toEqual({spoken:cue().text,wordCues:controls,message:""});
   const legacy:SpeechResult = {...result(),script:{...base,version:1,phoneme:{word:"Hello",ipa:"helo"}}};
   expect(stockReadingWordControls(legacy).wordCues).toEqual([{word:"Hello",occurrence:1,ipa:"helo"}]);
   const changed = stockReadingWordControls(modern,{version:1,dictionary:[{language:"en",from:"Studio",to:"Music"}]});
   expect(changed.spoken).toContain("Music");
   expect(changed.wordCues).toEqual([]);
   expect(changed.message).toMatch(/dictionary changed/);
 });
 it("inserts standalone speech at the captured playhead with one undo and no timed cue",async()=>{
   const job={...result(),cue:undefined,narration:{paragraphId:"33333333-3333-4333-8333-333333333333"}};
   vi.mocked(jobs.runProductionTask).mockResolvedValue({success:true,job});
   vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,job});
   useDAWStore.setState({productionDocument:emptyProductionDocument(),transport:{...state().transport,currentTime:18}});
   expect((await generateNarration("33333333-3333-4333-8333-333333333333",job.text,job.voiceId,job.language)).narration).toEqual(job.narration);
   expect(vi.mocked(jobs.runProductionTask).mock.calls[0][1]).not.toHaveProperty("cue");
   await insertNarration(requestId,"audio");
   const clip=state().tracks[0].clips[0];
   expect(clip).toMatchObject({startTime:18,duration:4,speechSynthesis:{narration:job.narration}});
   expect(state().productionDocument.cues).toEqual([]);
   await undo();expect(state().tracks[0].clips).toEqual([]);
   await redo();expect(state().tracks[0].clips[0].id).toBe(clip.id);
   vi.mocked(jobs.runProductionTask).mockResolvedValue({success:true,job:{...job,rate:1.2}});
   await expect(generateNarration("33333333-3333-4333-8333-333333333333",job.text,job.voiceId,job.language)).rejects.toThrow(/controls/);
 });
 it.each([true,false])("adopts pre-existing readings in either order and keeps their captured source (%s)",async reverse=>{
   const ids=[requestId,"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
   if(reverse)ids.reverse();
   const original={...cue(),dialogue:emptyDialogue()};
   useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,cues:[original]}}));
   vi.mocked(jobs.productionLibrary).mockImplementation(async (_action,opts)=>({success:true,job:{...result(),requestId:opts.requestId,cue:original}}));
   await adoptSpeechResult(ids[0],true);
   const first=state().productionDocument.cues[0].dialogue!.takes[0];
   acceptDialogueTake(original.id,first.id);
   await adoptSpeechResult(ids[1],true);await adoptSpeechResult(ids[1],true);
   expect(state().productionDocument.cues[0].dialogue).toMatchObject({accepted:{takeId:first.id},takes:[{id:first.id},{}]});
   await undo();expect(state().productionDocument.cues[0].dialogue?.takes).toHaveLength(1);
   await redo();expect(state().productionDocument.voices.map(v=>v.speech!.requestId)).toEqual(ids);
 });
 it("retains old document defaults and validates generated source provenance",()=>{
  expect(parseProductionDocument(emptyProductionDocument())).toEqual(emptyProductionDocument());
  expect(parseSpeechResult(result())).toEqual(result());
  expect(()=>parseProductionDocument({...emptyProductionDocument(),voices:[{id:"v",name:"Speech",filePath:"C:/a.wav",rights:"synthetic",evidence:"Generated"}]})).toThrow();
  for(const patch of [{provider:"cloud"},{rate:9},{duration:61},{sampleRate:192000},{text:"x".repeat(1001)},{sha256:"bad"},{cue:{...cue(),kind:"lyric"}},{cue:{...cue(),end:.5}}])expect(()=>parseSpeechProvenance({...result(),...patch})).toThrow();
 });
 it("validates provider starts and retains independent, undoable reviewed word timing",async()=>{
  const generated={...result(),wordOnsets:[{word:"Hello",at:.1},{word:"Open",at:.424},{word:"Studio",at:1.6}]};
  expect(parseSpeechResult(generated).wordOnsets).toEqual(generated.wordOnsets);
  for(const words of [[],[{word:"x",at:4}],[{word:"x",at:NaN}],[{word:"x",at:.1},{word:"x",at:.1}]]) {
    expect(()=>parseSpeechResult({...generated,wordOnsets:words})).toThrow();
  }
  const voice={id:"v",name:"Local voice",rights:"synthetic" as const,evidence:"Local",filePath:"C:/speech.wav",speech:generated};
  const take={id:"take",label:"Stock",voiceId:"v",duration:4,offset:0};
  const document={...emptyProductionDocument(), voices:[voice],cues:[{...cue(),dialogue:{...emptyDialogue(),takes:[take]}}]};
  useDAWStore.setState({productionDocument:document});
  const read=()=>state().productionDocument.cues[0].dialogue!.takes[0];
  expect(()=>setDialogueWordStart("cue","take",requestId,1,0)).toThrow(/between/);
  expect(()=>setDialogueWordStart("cue","take","wrong",1,.5)).toThrow(/original/);
  setDialogueWordStart("cue","take",requestId,1,.5);
  expect(read().reviewedWordStarts).toEqual([.1,.5,1.6]);
  expect(state().productionDocument.voices[0].speech!.wordOnsets![1].at).toBe(.424);
  expect(parseProductionDocument(JSON.parse(JSON.stringify(state().productionDocument))).cues[0].dialogue!.takes[0].reviewedWordStarts).toEqual([.1,.5,1.6]);
  await undo();expect(read().reviewedWordStarts).toBeUndefined();
  await redo();expect(read().reviewedWordStarts?.[1]).toBe(.5);
  setDialogueWordStart("cue","take",requestId,1,.424);expect(read().reviewedWordStarts).toBeUndefined();
  expect(()=>parseProductionDocument({...document,cues:[{...cue(),dialogue:{...emptyDialogue(),takes:[{...take,offset:.5,reviewedWordStarts:[.1,.5,1.6]}]}}]})).toThrow();
 });
 it("binds alignment to the captured audio and script, verifying the source on later use",async()=>{
  const voice={id:"v",name:"Recording",rights:"self" as const,evidence:"Self",filePath:"C:/recording.wav"};
  const take={id:"take",label:"Take",voiceId:voice.id,duration:2,offset:.4};
  const doc={...emptyProductionDocument(),voices:[voice],cues:[{...cue(),dialogue:{...emptyDialogue(),language:"en-US",takes:[take]}}]};
  const estimated={algorithm:"whisper-tiny-en-cross-attention-dtw-v1",modelRevision:englishAlignmentRevision,
    language:"en",sourceSha256:"b".repeat(64),sourceSampleRate:16000,sourceStartFrame:6400,sourceFrameCount:32000,
    offset:.4,duration:2,text:cue().text,words:[{word:"Hello",at:.1,confidence:.48},{word:"Open",at:.53,confidence:.9},{word:"Studio",at:1.2,confidence:.95}]};
  for(const patch of [{sourceFrameCount:1},{text:"Wrong script"},{modelRevision:"unknown"},
    {words:[...estimated.words.slice(0,2),{word:"Studio",at:1.2,confidence:2}]}]) {
    expect(()=>parseWordAlignment({...estimated,...patch},take)).toThrow();
  }
  expect(()=>alignmentWords("five 5")).toThrow();
  expect(()=>alignmentWords("I say café")).toThrow();
  expect(alignmentWords("¿Quién llegó?".normalize("NFD"),"es")).toEqual(["Quién","llegó"]);
  expect(alignmentWords("König und Bürger","de")).toEqual(["König","und","Bürger"]);
  expect(()=>alignmentWords("hola мир","es")).toThrow();
  const spanish={...estimated,language:"es",algorithm:"whisper-tiny-multilingual-cross-attention-dtw-v1",
    modelRevision:multilingualAlignmentRevision,text:"Sí.",words:[{word:"Sí",at:.5,confidence:.9}]};
  expect(parseWordAlignment(spanish,take).words).toEqual(spanish.words);
  for(const patch of [{language:"fr"},{modelRevision:englishAlignmentRevision},{language:"en"},{text:"Si."}]) {
    expect(()=>parseWordAlignment({...spanish,...patch},take)).toThrow();
  }
  expect(()=>parseWordAlignment(estimated,take,"e".repeat(64))).toThrow();
  useDAWStore.setState({productionDocument:doc});
  vi.mocked(jobs.runProductionTask).mockResolvedValue(estimated);
  await alignDialogueWords("cue","take");const read=()=>state().productionDocument.cues[0].dialogue!.takes[0];
  expect(read().alignment).toEqual(estimated);
  vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true});
  await setEstimatedWordStart("cue","take",estimated.sourceSha256,1,.8);
  expect(jobs.productionLibrary).toHaveBeenCalledWith("speechAlignmentVerify",{filePath:voice.filePath,sourceSha256:estimated.sourceSha256});
  expect(read().reviewedWordStarts).toEqual([.1,.8,1.2]);
  vi.mocked(jobs.productionLibrary).mockRejectedValue(new Error("Changed audio."));
  await expect(setEstimatedWordStart("cue","take",estimated.sourceSha256,1,.7)).rejects.toThrow(/Changed/);
  await expect(locateEstimatedWord("cue","take",1)).rejects.toThrow(/Changed/);
  expect(read().reviewedWordStarts?.[1]).toBe(.8);
  await undo();expect(read().reviewedWordStarts).toBeUndefined();
  await undo();expect(read().alignment).toBeUndefined();
  let complete!:(r:Record<string,unknown>)=>void;
  vi.mocked(jobs.runProductionTask).mockImplementation(()=>new Promise(resolve=>{complete=resolve;}));
  const pending=alignDialogueWords("cue","take");retireProjectActivation();complete(estimated);
  await expect(pending).rejects.toThrow(/project or take changed/);
  expect(read().alignment).toBeUndefined();
 });
 it("validates installed voices and bounded history without fabricating availability",async()=>{
  expect((await installedSpeechVoices()).voices).toHaveLength(1);expect(await speechHistory()).toHaveLength(1);
  expect(()=>parseSpeechVoices({available:true,reason:"",voices:[]})).toThrow();
  expect(()=>parseSpeechVoices({available:true,reason:"",voices:[{id:"x",name:"v",language:"en",isDefault:true},{id:"x",name:"v",language:"en",isDefault:false}]})).toThrow();
  expect(()=>parseSpeechHistory([{...result(),state:"unknown",error:""}])).toThrow();expect(()=>parseSpeechHistory(Array(65).fill({...result(),error:""}))).toThrow();
 });
 it("captures the saved cue and local voice request without altering project data",async()=>{
  const before=state().productionDocument;await generateSpeech("cue","installed-voice",1);
  expect(jobs.runProductionTask).toHaveBeenCalledWith("speechSynthesize",{projectId,cue:cue(),text:cue().text,voiceId:"installed-voice",rate:1,pitch:1});
  expect(state().productionDocument).toBe(before);expect(commandManager.canUndo()).toBe(false);
 });
 it("sends only the script and assignment to stock speech, keeping director notes and prior takes local", async () => {
   const line = { ...cue(), dialogue: {
     ...emptyDialogue(), language: "en", notes: "Private review notes", direction: "Quiet at the end.",
     takes: [{ id: "t", label: "Private alternate", voiceId: "source", offset: 0, duration: 1 }],
   } };
   useDAWStore.setState(s => ({ productionDocument: { ...s.productionDocument, cues: [line],
     voices: [{ id: "source", filePath: "source.wav", name: "Original", rights: "self", evidence: "Fixture recording" }],
   } }));
   await generateSpeech("cue", "installed-voice", 1);
   expect(jobs.runProductionTask).toHaveBeenCalledWith("speechSynthesize", {
     projectId, cue: { ...cue(), dialogue: { characterId: "", language: "en" } },
     text: line.text, voiceId: "installed-voice", rate: 1, pitch: 1,
   });
   expect(state().productionDocument.cues[0]).toEqual(line);
 });
 it("rejects lyric, oversized, missing-voice and unsupported-rate requests before starting",async()=>{
  await expect(generateSpeech("cue","",1)).rejects.toThrow();await expect(generateSpeech("cue","v",2)).rejects.toThrow();
  useDAWStore.setState({productionDocument:{...state().productionDocument,cues:[{...cue(),kind:"lyric"}]}});await expect(generateSpeech("cue","v",1)).rejects.toThrow();
  useDAWStore.setState({productionDocument:{...state().productionDocument,cues:[{...cue(),text:"x".repeat(1001)}]}});await expect(generateSpeech("cue","v",1)).rejects.toThrow();expect(jobs.runProductionTask).not.toHaveBeenCalled();
 });
 it("preserves real provider errors without attaching a source",async()=>{
  vi.mocked(jobs.runProductionTask).mockRejectedValue(new Error("Selected voice was removed"));await expect(generateSpeech("cue","v",1)).rejects.toThrow(/removed/);expect(state().productionDocument.voices).toEqual([]);
 });
 it("rejects a delayed generation result after project replacement",async()=>{
  let resolve!:(v:Record<string,unknown>)=>void;vi.mocked(jobs.runProductionTask).mockReturnValue(new Promise(done=>{resolve=done;}));
  const pending=generateSpeech("cue","v",1);advanceProjectEpoch();resolve({success:true,job:result()});await expect(pending).rejects.toThrow(/original project/);expect(state().productionDocument.voices).toEqual([]);
 });
 it("adopts a generated file and links the original cue with one Undo/Redo",async()=>{
  await adoptSpeechResult(requestId,true);const record=state().productionDocument.voices[0];expect(record).toMatchObject({rights:"synthetic",filePath:"C:/speech.wav",speech:{requestId,text:cue().text}});expect(state().productionDocument.cues[0].voiceId).toBe(record.id);expect(commandManager.getUndoStack()).toHaveLength(1);
  await undo();expect(state().productionDocument.voices).toEqual([]);await redo();expect(state().productionDocument.voices[0].id).toBe(record.id);
  expect(parseValidatedProject(JSON.stringify({tracks:state().tracks,productionDocument:state().productionDocument}))).toMatchObject({productionDocument:{voices:[{speech:{requestId}}]}});
 });
 it("retains a generated dialogue alternative without replacing the accepted take",async()=>{
  useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,cues:[{...cue(),dialogue:emptyDialogue()}]}}));
  await adoptSpeechResult(requestId,true);const c=state().productionDocument.cues[0],take=c.dialogue!.takes[0];acceptDialogueTake("cue",take.id);
  const next="44444444-4444-4444-8444-444444444444";
  vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,job:{...result(),requestId:next,cue:{...cue(),voiceId:c.voiceId}}});
  await adoptSpeechResult(next,true);const after=state().productionDocument.cues[0];expect(after.dialogue!.takes).toHaveLength(2);expect(after.dialogue!.accepted?.takeId).toBe(take.id);expect(after.voiceId).toBe(take.voiceId);expect(after.dialogue!.status).toBe("approved");
 });
 it("keeps sources without linking, deduplicates adoption and preserves unrelated cue edits",async()=>{
  useDAWStore.setState({productionDocument:{...state().productionDocument,cues:[cue(),{...cue(),id:"other",text:"Other"}]}});
  await adoptSpeechResult(requestId,false);await adoptSpeechResult(requestId,false);expect(state().productionDocument.voices).toHaveLength(1);expect(state().productionDocument.cues[0].voiceId).toBe("");expect(state().productionDocument.cues[1].text).toBe("Other");expect(commandManager.getUndoStack()).toHaveLength(1);
 });
 it("refuses stale cue linkage while allowing an explicit retained source",async()=>{
  useDAWStore.setState({productionDocument:{...state().productionDocument,cues:[{...cue(),text:"Edited later"}]}});await expect(adoptSpeechResult(requestId,true)).rejects.toThrow(/original cue changed/);await adoptSpeechResult(requestId,false);expect(state().productionDocument.cues[0].text).toBe("Edited later");
 });
 it("rejects changed media and mismatched request/project identities",async()=>{
  vi.mocked(nativeBridge.importMediaFile).mockResolvedValue({filePath:"C:/speech.wav",duration:5,sampleRate:22050,numChannels:1,format:"wav"});await expect(adoptSpeechResult(requestId,true)).rejects.toThrow(/changed/);expect(commandManager.canUndo()).toBe(false);
  vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,job:{...result(),projectId:"33333333-3333-4333-8333-333333333333"}});await expect(inspectSpeechResult(requestId)).rejects.toThrow(/another project/);
 });
 it("rejects a project change or lock acquired during media probing",async()=>{
  let resolve!:(v:Awaited<ReturnType<typeof nativeBridge.importMediaFile>>)=>void;vi.mocked(nativeBridge.importMediaFile).mockReturnValue(new Promise(done=>{resolve=done;}));
  const pending=adoptSpeechResult(requestId,true);for(let i=0;i<8;++i)await Promise.resolve();useDAWStore.setState({globalLocked:true});resolve({filePath:"C:/speech.wav",duration:4,sampleRate:22050,numChannels:1,format:"wav"});await expect(pending).rejects.toThrow(/unlock/);expect(state().productionDocument.voices).toEqual([]);
 });
 it("inserts through the existing native-confirmed cue path and retains attribution",async()=>{
  await adoptSpeechResult(requestId,true);await expect(insertVocalCue("cue","audio")).rejects.toThrow(/never cut/);useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,cues:s.productionDocument.cues.map(c=>({...c,end:5}))}}));await insertVocalCue("cue","audio");const clip=state().tracks[0].clips[0];expect(clip).toMatchObject({startTime:1,duration:4,sampleRate:22050,speechSynthesis:{requestId,duration:4}});expect(nativeBridge.addPlaybackClip).toHaveBeenCalled();
  await undo();expect(state().tracks[0].clips).toEqual([]);await redo();expect(state().tracks[0].clips[0].id).toBe(clip.id);expect(launcherAudioSnapshot(clip).speechSynthesis?.requestId).toBe(requestId);
 });
 it("collects/relinks generated source paths while preserving request provenance",async()=>{
  await adoptSpeechResult(requestId,true);const inventory=projectMediaInventory(state());expect(inventory.some(i=>i.path==="C:/speech.wav")).toBe(true);
  const moved=relinkMediaDocument(state(),[{originalPath:"C:/speech.wav",newPath:"D:/collected.wav"}]);expect(moved.productionDocument?.voices[0]).toMatchObject({filePath:"D:/collected.wav",speech:{requestId,sha256:"a".repeat(64)}});
 });
 it("hides a speech entry without changing project or Undo references",async()=>{
  await adoptSpeechResult(requestId,true);const before=state().productionDocument;await forgetSpeechRequest(requestId);expect(jobs.productionLibrary).toHaveBeenLastCalledWith("speechForget",{projectId,requestId});expect(state().productionDocument).toBe(before);expect(commandManager.getUndoStack()).toHaveLength(1);
 });
 it("keeps a hidden locked narration usable through project recall and Undo", async () => {
   const id = "33333333-3333-4333-8333-333333333333";
   const job = { ...result(), cue: undefined, narration: { paragraphId: id } };
   const paragraph = { id, text: job.text, locked: true, requestId, takeIds: [requestId], review: { requestId, at: 1 } };
   let hidden = false;
   vi.mocked(jobs.productionLibrary).mockImplementation(async (action, options) => {
     if (action === "speechForget") hidden = true;
     if (action === "speechHistory") return { success:true, jobs:hidden ? [] : [job] };
     if (action === "speechGet") expect(options).toEqual({projectId, requestId});
     return { success:true, job };
   });
   editProductionDocument({ ...emptyProductionDocument(), narration: [paragraph] }, "Save narration");
   await forgetSpeechRequest(requestId);
   expect(await speechHistory()).toEqual([]);
   await undo(); expect(state().productionDocument.narration).toBeUndefined();
   await redo();
   const recalled = parseProductionDocument(JSON.parse(JSON.stringify(state().productionDocument)));
   expect(recalled.narration).toEqual([paragraph]);
   useDAWStore.setState({productionDocument:recalled});
   await insertNarration(recalled.narration![0].requestId!, "audio");
   expect(state().tracks[0].clips[0].speechSynthesis?.requestId).toBe(requestId);
   expect(await speechHistory()).toEqual([]);
 });
 it("verifies generated audio before individual placement, replacement and replay", async () => {
   const original = { ...cue(), end:5, dialogue:emptyDialogue() };
   const first = { ...result(), cue:original };
   const second = { ...first, filePath:"C:/second.wav", sha256:"b".repeat(64), requestId:"33333333-3333-4333-8333-333333333333" };
   useDAWStore.setState({ productionDocument: { ...emptyProductionDocument(), cues:[original] } });
   vi.mocked(nativeBridge.importMediaFile).mockImplementation(async filePath =>
     ({filePath, duration:4, sampleRate:22050, numChannels:1, format:"wav"}));
   let changed = first.filePath;
   vi.mocked(jobs.productionLibrary).mockImplementation(async (action, options) => {
     if (action === "speechAlignmentVerify") {
       if (options.filePath === changed) throw Error("Changed WAV");
       return {success:true};
     }
     return {success:true, job:options.requestId === requestId ? first : second};
   });
   await adoptSpeechResult(requestId,true);
   const take = (i:number) => state().productionDocument.cues[0].dialogue!.takes[i].id;
   acceptDialogueTake("cue",take(0));
   await expect(insertVocalCue("cue","audio")).rejects.toThrow(/Changed WAV/);
   expect(jobs.productionLibrary).toHaveBeenLastCalledWith("speechAlignmentVerify",{filePath:first.filePath,sourceSha256:first.sha256});
   expect(nativeBridge.addPlaybackClip).not.toHaveBeenCalled();
   changed = second.filePath;
   await insertVocalCue("cue","audio");
   const before = state().tracks[0].clips[0];
   await adoptSpeechResult(second.requestId,true);
   acceptDialogueTake("cue",take(1));
   await expect(insertVocalCue("cue","audio")).rejects.toThrow(/Changed WAV/);
   expect(jobs.productionLibrary).toHaveBeenLastCalledWith("speechAlignmentVerify",{filePath:second.filePath,sourceSha256:second.sha256});
   expect(state().tracks[0].clips).toEqual([before]);
   expect(nativeBridge.addPlaybackClip).toHaveBeenCalledTimes(1);
   changed = "";
   await insertVocalCue("cue","audio");
   const approvedDigest = () => {
     const {tracks,productionDocument:{cues,voices}}=state();
     return deliveryAudio(tracks,cues,voices,cues[0].dialogue!.language.toLowerCase(),[],0,5).items[0].sourceSha256;
   };
   expect(approvedDigest()).toBe(second.sha256);
   await undo();
   expect(state().tracks[0].clips).toEqual([before]);
   changed = second.filePath;
   await redo();
   expect(state().tracks[0].clips).toEqual([before]);
   expect(nativeBridge.addPlaybackClip).toHaveBeenCalledTimes(3);
 });
});

const fitted=():SpeechResult=>({...result(),requestId:"33333333-3333-4333-8333-333333333333",filePath:"C:/fitted.wav",sha256:"b".repeat(64),duration:3.6,cue:{...state().productionDocument.cues[0],kind:"speech"},fit:{version:1,algorithm:"signalsmith-stretch-v1",sourceRequestId:requestId,sourceSha256:"a".repeat(64),sourceDuration:4,targetDuration:3.6,ratio:.9}});
const fitCue=()=>useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,cues:[{...s.productionDocument.cues[0],end:4.6}]}}));
describe("speech controls and measured timing fit",()=>{
 it("never reassigns an old take to another speaker through timing fit", async () => {
   const assignment = { characterId: "actor", language: "en" };
   const old = { ...result(), cue: { ...cue(), assignment } };
   vi.mocked(jobs.productionLibrary).mockResolvedValue({ success: true, job: old });
   const line = { ...cue(), end: 4.6, dialogue: { ...emptyDialogue(), language: "en", notes: "Private note", direction: "Soft." } };
   useDAWStore.setState(s => ({ productionDocument: { ...s.productionDocument, cues: [line] } }));
   await expect(fitSpeechResult(requestId)).rejects.toThrow(/speaker/);
   expect(jobs.runProductionTask).not.toHaveBeenCalled();
   const current = { ...line, dialogue: { ...line.dialogue, ...assignment } };
   useDAWStore.setState(s => ({ productionDocument: { ...s.productionDocument, cues: [current] } }));
   vi.mocked(jobs.runProductionTask).mockResolvedValue({ success: true, job: { ...fitted(), cue: { ...current, assignment } } });
   await fitSpeechResult(requestId);
   expect(jobs.runProductionTask).toHaveBeenCalledWith("speechFit", expect.objectContaining({
     cue: { ...cue(), end: current.end, dialogue: assignment },
   }));
 });
 it("filters actual installed languages and matches language tags without inventing support",()=>{const voices=[{id:"en",name:"English",language:"en-US",isDefault:true},{id:"fr",name:"French",language:"fr-FR",isDefault:false}];expect(voicesForLanguage(voices,"fr-FR")).toEqual([voices[1]]);expect(voicesForLanguage(voices,"hi")).toEqual([]);expect(languageMatches("en-GB","en-US")).toBe(true);expect(languageMatches("hi","en-US")).toBe(false);});
 it("passes supported rate, pitch and selected language and rejects invalid controls",async()=>{await generateSpeech("cue","installed-voice",1.25,.9,"en-US");expect(jobs.runProductionTask).toHaveBeenLastCalledWith("speechSynthesize",expect.objectContaining({pitch:.9,language:"en-US",rate:1.25}));await expect(generateSpeech("cue","installed-voice",1,2)).rejects.toThrow();useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,cues:[{...cue(),dialogue:{...emptyDialogue(),language:"hi"}}]}}));await expect(generateSpeech("cue","installed-voice",1,1,"en-US")).rejects.toThrow();});
 it("calculates measured duration and limits rather than promising model duration",()=>{fitCue();const plan=speechTimingPlan(result(),state().productionDocument.cues[0]);expect(plan).toMatchObject({canFit:true,quantized:3.6,suggestedRate:1.11});expect(plan.delta).toBeCloseTo(.4);expect(speechTimingPlan(result(),cue()).canFit).toBe(false);expect(speechTimingPlan({...result(),text:"Other",cue:{...cue(),text:"Other"}},cue()).canFit).toBe(false);});
 it("creates an alternative without editing cues, tracks or acceptance",async()=>{fitCue();const before=structuredClone(state().productionDocument);vi.mocked(jobs.runProductionTask).mockResolvedValue({success:true,job:fitted()});const output=await fitSpeechResult(requestId);expect(output.fit?.sourceRequestId).toBe(requestId);expect(jobs.runProductionTask).toHaveBeenLastCalledWith("speechFit",expect.objectContaining({sourceRequestId:requestId,sourceSha256:"a".repeat(64)}));expect(state().productionDocument).toEqual(before);expect(commandManager.canUndo()).toBe(false);});
 it("rejects chained fits and oversized changes before starting native work",async()=>{await expect(fitSpeechResult(requestId)).rejects.toThrow(/80/);fitCue();vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,job:fitted()});await expect(fitSpeechResult(fitted().requestId)).rejects.toThrow(/original generation/);expect(jobs.runProductionTask).not.toHaveBeenCalled();});
 it("validates derived provenance, duration, parent identity and control bounds",()=>{fitCue();const good=fitted();expect(parseSpeechResult(good)).toEqual(good);for(const patch of [{ratio:2},{sourceSha256:"bad"},{targetDuration:3},{sourceRequestId:good.requestId}])expect(()=>parseSpeechResult({...good,fit:{...good.fit,...patch}})).toThrow();expect(()=>parseSpeechResult({...good,pitch:2})).toThrow();});
 it("does not publish a fit response into a retired project",async()=>{fitCue();vi.mocked(jobs.runProductionTask).mockImplementation(async()=>{const r=fitted();retireProjectActivation();return{success:true,job:r};});await expect(fitSpeechResult(requestId)).rejects.toThrow(/original project/);expect(commandManager.canUndo()).toBe(false);});
 it("rejects a response for a different original source",async()=>{fitCue();vi.mocked(jobs.runProductionTask).mockResolvedValue({success:true,job:{...fitted(),fit:{...fitted().fit,sourceSha256:"c".repeat(64)}}});await expect(fitSpeechResult(requestId)).rejects.toThrow(/different source/);});
 it("tolerates native JSON rounding of cue time but rejects a real timing edit",async()=>{useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,cues:[{...cue(),end:3+Number.EPSILON*2}]}}));await adoptSpeechResult(requestId,true);await undo();useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,cues:[{...cue(),end:3.001}]}}));await expect(adoptSpeechResult(requestId,true)).rejects.toThrow(/original cue changed/);});
 it("rechecks dialogue assignment before adopting a completed result",async()=>{useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,cues:[{...cue(),dialogue:{...emptyDialogue(),language:"fr"}}]}}));vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,job:{...result(),cue:{...cue(),assignment:{characterId:"",language:"en"}}}});await expect(adoptSpeechResult(requestId,true)).rejects.toThrow(/original cue changed/);});
 it("retains fitted alternatives, acceptance, Undo and portable attribution",async()=>{useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,cues:[{...cue(),end:4.6,dialogue:emptyDialogue()}]}}));vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,job:{...result(),cue:state().productionDocument.cues[0]}});await adoptSpeechResult(requestId,true);acceptDialogueTake("cue",state().productionDocument.cues[0].dialogue!.takes[0].id);const accepted=state().productionDocument.cues[0].dialogue!.accepted;const output=fitted();vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,job:output});vi.mocked(nativeBridge.importMediaFile).mockResolvedValue({filePath:output.filePath,duration:3.6,sampleRate:22050,numChannels:1,format:"wav"});await adoptSpeechResult(output.requestId,true);expect(state().productionDocument.cues[0].dialogue?.accepted).toEqual(accepted);expect(state().productionDocument.cues[0].dialogue?.takes).toHaveLength(2);expect(parseProductionDocument(parseValidatedProject(JSON.stringify({tracks:state().tracks,productionDocument:state().productionDocument})).productionDocument).voices[1].speech?.fit).toEqual(output.fit);const moved=relinkMediaDocument(state(),[{originalPath:output.filePath,newPath:"D:/collected.wav"}]);expect(moved.productionDocument?.voices[1]).toMatchObject({filePath:"D:/collected.wav",speech:{fit:output.fit}});await undo();expect(state().productionDocument.cues[0].dialogue?.takes).toHaveLength(1);await redo();expect(state().productionDocument.cues[0].dialogue?.takes).toHaveLength(2);});
});

describe("one-command dialogue scene placement",()=>{
  function scene(){
    const voice={id:"v",name:"Guide",filePath:"C:/speech.wav",rights:"self" as const,evidence:"Authorised speaker"};
    const cues=[1,2].map((start,i)=>{
      const spoken={...cue(),voiceId:"v",id:"c"+i,start,end:start+2};
      const characterId="actor"+i;
      const take={id:"t"+i,label:"Reading",voiceId:voice.id,offset:.3,duration:1.8};
      const dialogue={...emptyDialogue(),characterId,language:"en",status:"approved" as const,takes:[take],
        accepted:{takeId:take.id,text:spoken.text,characterId,language:"en",start,end:spoken.end}};
      return {...spoken,dialogue};
    });
    useDAWStore.setState({productionDocument:parseProductionDocument({...emptyProductionDocument(),voices:[voice],cues,
      characters:cues.map((c,i)=>({id:c.dialogue.characterId,name:"Speaker "+i,language:"en"}))})});
    vi.spyOn(nativeBridge,"addTrack").mockImplementation(async id=>id??"");
    vi.spyOn(nativeBridge,"removeTrack").mockResolvedValue(true);
  }
  it("places both overlapping speakers, prevents duplicates and undoes the whole track",async()=>{
    scene();
    await insertDialogueScene("en");
    expect(state().tracks[1].clips.map(c=>[c.startTime,c.dialoguePlacement?.takeId])).toEqual([[1,"t0"],[2,"t1"]]);
    const id=state().tracks[1].id;
    await expect(insertDialogueScene("en")).rejects.toThrow(/placement/);
    await undo();expect(state().tracks).toHaveLength(1);
    await redo();expect(state().tracks[1].id).toBe(id);
    expect(state().tracks[1].clips).toHaveLength(2);
  });
  it("rolls back a native failure on the second clip without an Undo entry",async()=>{
    scene();
    vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(insertDialogueScene("en")).rejects.toThrow();
    expect(nativeBridge.removeTrack).toHaveBeenCalledTimes(1);
    expect(state().tracks).toHaveLength(1);expect(commandManager.canUndo()).toBe(false);
  });
});
