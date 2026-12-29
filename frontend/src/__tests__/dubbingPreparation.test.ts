import {cloneEngines} from "../utils/cloneLanguages";
import {cloneReferenceSignature} from "../utils/characterVoice";
import type {CloneReference} from "../utils/speechSynthesis";
import {translationModels, translationLanguages, supportsTranslation} from "../utils/cueTranslation";
import {beforeEach,afterEach,it,expect,vi} from "vitest";
import {useDAWStore,createFreshProjectDocumentState} from "../store/useDAWStore";
import {commandManager} from "../store/commands";
import {emptyProductionDocument,parseProductionDocument} from "../utils/productionDocument";
import {emptyDialogue} from "../utils/dialogue";
import {parseSpeechPreparation,prepareSpeech,parseSpeechScript,substituteSpeech,suggestStockVoices,planSpeechPhrases,validatePhraseAnchors} from "../utils/speechPreparation";
import {runSpeechGroups,changedSceneQueue,prepareSpeechGroups,savePronunciations,applyPhraseAnchors,createReviewedTranslation,draftCueTranslation,draftSpanishTranslation,translationModel,prepareSpeechBatch,runSpeechBatch,parseSpeechBatch} from "../services/dubbingPreparation";
import * as character from "../services/characterVoice";
import * as jobs from "../services/productionJobs";
import {retireProjectActivation} from "../utils/projectLifetime";
const initial=useDAWStore.getState(),state=()=>useDAWStore.getState();
const binding={version:1 as const,provider:"windows-local" as const,voiceId:"installed",voiceName:"Stock",language:"en-US",rate:1,pitch:1};
const cue=()=>({id:"cue",start:1,end:21,text:"Hello OpenStudio. One, two, three.",voiceId:"",kind:"speech" as const,dialogue:{...emptyDialogue(),characterId:"speaker",language:"en"}});
const requestId="22222222-2222-4222-8222-222222222222";
it("queues changed lines against completed, unadopted history across pages",async()=>{
 const c=cue(), untouched={...cue(),id:"other"};
 const job={...binding,requestId,createdAt:1,duration:4,sampleRate:22050,sha256:"a".repeat(64),text:c.text,
   cue:{...c,assignment:{characterId:"speaker",language:"en"}}};
 vi.mocked(jobs.productionLibrary).mockImplementation(async(_action,opts)=>opts.cursor?{jobs:[job]}:{jobs:[],nextCursor:"page-2"});
 const document={...state().productionDocument,cues:[{...c,dialogue:{...c.dialogue,notes:"Check later",direction:"Quiet delivery."}},untouched]};
 useDAWStore.setState({productionDocument:document});
 expect(await changedSceneQueue(document)).toEqual(["other"]);
 const revised={...document,cues:[{...c,text:"A different line."},untouched]};
 useDAWStore.setState({productionDocument:revised});
 expect(await changedSceneQueue(revised)).toEqual(["cue","other"]);
});
it("reopens the interrupted group and resumes without repeating completed groups",async()=>{
 const projectId=state().projectPersistentId,groupId=crypto.randomUUID();
 const group=(i:number,status:string)=>({version:1 as const,projectId,batchId:crypto.randomUUID(),createdAt:1,groupId,groupIndex:i,groupCount:3,
   entries:[{options:{projectId,requestId},snapshot:{cue:cue(),binding,dictionary:null},state:status,error:""}]});
 const groups=[group(0,"done"),group(1,"queued"),group(2,"queued")];
 vi.mocked(jobs.productionLibrary).mockImplementation(async(action,opts)=>action==="speechBatchList"?{batches:groups}:{batch:groups.find(g=>g.batchId===opts.batchId)});
 const runs:string[]=[],progress:string[]=[];
 vi.mocked(jobs.runProductionTask).mockImplementation(async(_mode,opts)=>{
   const g=groups.find(g=>g.batchId===opts.batchId)!;runs.push(g.batchId);
   if(runs.length===1){g.entries[0].state="cancelled";throw Error("Cancelled");}
   g.entries[0].state="done";return {batch:g};
 });
 await expect(runSpeechGroups(groups[0],g=>progress.push(g.entries[0].state))).rejects.toThrow(/Cancelled/);
 expect(progress[progress.length-1]).toBe("cancelled");
 groups[1].entries[0].state="queued";
 await runSpeechGroups(groups[1]);
 expect(runs).toEqual([groups[1].batchId,groups[1].batchId,groups[2].batchId]);
});
it("checks journal space before creating any part of a large selection",async()=>{
 vi.mocked(jobs.productionLibrary).mockResolvedValue({batches:Array(31).fill({batchId:requestId})});
 await expect(prepareSpeechGroups(Array.from({length:17},(_,i)=>String(i)))).rejects.toThrow(/32 retained/);
 expect(jobs.productionLibrary).toHaveBeenCalledTimes(1);
});
beforeEach(()=>{commandManager.clear();useDAWStore.setState({...initial,...createFreshProjectDocumentState(),productionDocument:{...emptyProductionDocument(),characters:[{id:"speaker",name:"Speaker",language:"en",voiceBinding:binding}],cues:[cue()]}});
vi.spyOn(character,"checkCharacterVoice").mockResolvedValue({provider:"windows-local",binding,voices:[],ready:true,reason:""});
vi.spyOn(jobs,"productionLibrary").mockImplementation(async(_action,options)=>({success:true,batch:{version:1,projectId:state().projectPersistentId,batchId:options.batchId,createdAt:1,entries:(options.entries as Array<{options:object;snapshot:object}>).map(e=>({...e,options:{...e.options,requestId,projectId:state().projectPersistentId},state:"queued",error:""}))}}));
vi.spyOn(jobs,"runProductionTask").mockImplementation(async(_mode,options)=>({success:true,batch:{version:1,createdAt:1,...options,entries:(options.entries as object[]).map(e=>({...e,state:"done"}))}}));
});
afterEach(()=>{commandManager.clear();vi.restoreAllMocks();useDAWStore.setState(initial);});
const undo=async()=>{commandManager.undo();await commandManager.whenIdle();};
it("round-trips old documents and a dictionary through Undo without private reference data",async()=>{
 const old=emptyProductionDocument();expect(parseProductionDocument(old)).toEqual(old);savePronunciations("en | OpenStudio | Open Stoodio\nund | DAW | dee ay double you");
 const saved=structuredClone(state().productionDocument);expect(parseProductionDocument(JSON.parse(JSON.stringify(saved)))).toEqual(saved);await undo();expect(state().productionDocument.speechPreparation).toBeUndefined();commandManager.redo();await commandManager.whenIdle();expect(state().productionDocument).toEqual(saved);
});
it("rejects duplicate, unsupported, oversized and markup dictionary entries",()=>{
 for(const lines of ["en | x | y\nen | x | z","English words | x | y","en | x | <break/>","en | | y","en | x",Array(65).fill(0).map((_,i)=>`en | x${i} | y`).join("\n")])expect(()=>savePronunciations(lines)).toThrow();
});
it("substitutes once, longest first and case sensitively without recursively applying replacements",()=>{
 const entries=[{from:"Open",to:"Closed"},{from:"OpenStudio",to:"Open Stage"},{from:"Stage",to:"Space"}];
 expect(substituteSpeech("OpenStudio Open open",entries)).toBe("Open Stage Closed open");
 const dictionary=parseSpeechPreparation({version:1,dictionary:[{language:"fr",from:"OpenStudio",to:"French"},{language:"en",from:"OpenStudio",to:"Open Stoodio"}]});
 expect(prepareSpeech("OpenStudio","en-US","qwen3-local",dictionary)?.spokenText).toBe("Open Stoodio");expect(prepareSpeech("OpenStudio","ja","qwen3-local",dictionary)).toBeUndefined();
 expect(prepareSpeech("word","en-US","qwen3-local",{version:1,dictionary:[{language:"und",from:"word",to:"generic"},{language:"en",from:"word",to:"primary"},{language:"en-us",from:"word",to:"regional"}]})?.spokenText).toBe("regional");
});
it("keeps SSML controls provider-specific and rejects changed previews or expansion beyond model limits",()=>{
 const script=prepareSpeech("OpenStudio\nHello","en","windows-local",{version:1,dictionary:[{language:"en",from:"OpenStudio",to:"Open Stoodio"}]},"strong",250)!;
 expect(parseSpeechScript(script,"OpenStudio\nHello","windows-local")).toEqual(script);expect(()=>parseSpeechScript({...script,spokenText:"tampered"},"OpenStudio\nHello","windows-local")).toThrow();expect(()=>parseSpeechScript(script,"OpenStudio\nHello","qwen3-local")).toThrow();
 expect(()=>prepareSpeech("x ".repeat(80),"en","qwen3-local",{version:1,dictionary:[{language:"en",from:"x",to:"extra"}]})).toThrow();
});
it("suggests only installed matching-language voices with explicit attribute ranking",()=>{
 const voices=[{id:"a",name:"David",language:"en-US",isDefault:true,gender:"male" as const},{id:"b",name:"Zira",language:"en-US",isDefault:false,gender:"female" as const},{id:"c",name:"Zira",language:"fr-FR",isDefault:true}];
 expect(suggestStockVoices(voices,"en","female").map(v=>v.id)).toEqual(["b","a"]);expect(suggestStockVoices(voices,"hi","male")).toEqual([]);expect(suggestStockVoices(voices,"und","")).toEqual([]);
});
it("plans bounded phrases and rejects lost words, overlap, reordered or invalid anchors",()=>{
 const source={text:"This is a longer sentence. Another sentence follows. The final words.",start:1,end:10};const anchors=planSpeechPhrases(source.text,source.start,source.end,25);
 expect(anchors.every(a=>a.text.length<=25)).toBe(true);expect(validatePhraseAnchors(anchors,source)).toEqual(anchors);expect(anchors[anchors.length-1]?.end).toBe(10);
 for(const bad of [[...anchors].reverse(),anchors.map((a,i)=>i?{...a,start:1}:a),anchors.map((a,i)=>i?{...a,text:"lost"}:a)])expect(()=>validatePhraseAnchors(bad,source)).toThrow();
});
it("plans unspaced East Asian text without adding words or splitting Unicode characters",()=>{
 const text="这是一个用于检查长文本分句的测试。".repeat(8),anchors=planSpeechPhrases(text,1,30,25);
 expect(anchors.map(a=>a.text).join("")).toBe(text);expect(validatePhraseAnchors(anchors,{text,start:1,end:30})).toEqual(anchors);
});
it("applies phrase cues with one Undo and retains original source/takes when Undo restores",async()=>{
 const before=state().productionDocument;applyPhraseAnchors("cue",planSpeechPhrases(cue().text,1,21,20));expect(state().productionDocument.cues.length).toBe(2);expect(state().productionDocument.cues.every(c=>c.dialogue?.characterId==="speaker")).toBe(true);await undo();expect(state().productionDocument).toEqual(before);
 useDAWStore.setState({productionDocument:{...before,cues:[{...cue(),voiceId:"retained"}]}});expect(()=>applyPhraseAnchors("cue",[{start:1,end:21,text:cue().text}])).toThrow(/unrecorded/);
});
it("retains the original cue and voice binding when creating a reviewed translation",async()=>{
 const original=cue();createReviewedTranslation("cue",original.text,"Bonjour.","fr");expect(state().productionDocument.cues[0]).toEqual(original);expect(state().productionDocument.cues[1]).toMatchObject({text:"Bonjour.",voiceId:"",translation:{selected:true,source:{id:"cue"}},dialogue:{characterId:"speaker",language:"fr",accepted:null}});expect(state().productionDocument.characters![0].voiceBinding).toEqual(binding);await undo();expect(state().productionDocument.cues).toEqual([original]);
 expect(()=>createReviewedTranslation("cue","stale","Bonjour.","fr")).toThrow();
});
it("preserves the user's later cue choice when undoing or redoing a translation", async () => {
 const source = cue(), another = { ...cue(), id: "another", start: 24, end: 28 };
 useDAWStore.setState({ productionDocument: { ...state().productionDocument, cues: [source, another] }, productionCueId: source.id });
 const id = createReviewedTranslation(source.id, source.text, "Hola.", "es", { provider: "opus", source: "en", target: "es" });
 expect(state().productionCueId).toBe(id);
 useDAWStore.setState({ productionCueId: another.id });
 await undo();
 expect(state().productionCueId).toBe(another.id);
 await commandManager.redo();
 expect(state().productionCueId).toBe(another.id);
 useDAWStore.setState({ productionCueId: source.id });
 await undo();
 await commandManager.redo();
 expect(state().productionCueId).toBe(source.id);
 useDAWStore.setState({ productionCueId: id });
 await undo();
 expect(state().productionCueId).toBe(source.id);
 useDAWStore.setState({ productionCueId: another.id });
 await commandManager.redo();
 expect(state().productionCueId).toBe(another.id);
});
it("requires an English source and the pinned model before accepting a Spanish draft",async()=>{
 const run=vi.mocked(jobs.runProductionTask);
 run.mockResolvedValueOnce({success:true,sourceLanguage:"en",targetLanguage:"es",model:translationModel.id,revision:translationModel.revision,text:"Hola."});
 expect(await draftSpanishTranslation("cue")).toBe("Hola.");
 expect(state().productionDocument.cues).toHaveLength(1);
 run.mockResolvedValueOnce({success:true,sourceLanguage:"en",targetLanguage:"es",model:translationModel.id,revision:"other",text:"Hola."});
 await expect(draftSpanishTranslation("cue")).rejects.toThrow("verified");
 const original=cue();
 createReviewedTranslation(original.id,original.text,"Hola.","es",{provider:"opus",source:"en",target:"es"});
 const alternative=state().productionDocument.cues[1];
 expect(alternative.dialogue?.notes).toContain(translationModel.revision);
 await expect(draftSpanishTranslation(alternative.id)).rejects.toThrow("English");
 await undo();expect(state().productionDocument.cues).toEqual([original]);
});
it("checks multilingual direction, returned model identity and attribution on acceptance",async()=>{
 const run=vi.mocked(jobs.runProductionTask);
 const model=translationModels.m2m100;
 expect(new Set(translationLanguages).size).toBe(100);
 expect(supportsTranslation("m2m100","en-US","hi")).toBe(true);
 for(const target of ["en","und","xx"]) await expect(draftCueTranslation("cue","m2m100",target)).rejects.toThrow();
 expect(run).not.toHaveBeenCalled();
 const reply={success:true,sourceLanguage:"en",targetLanguage:"hi",model:model.id,revision:model.revision,text:"नमस्ते"};
 run.mockResolvedValueOnce({...reply,targetLanguage:"es"});await expect(draftCueTranslation("cue","m2m100","hi")).rejects.toThrow("verified");
 run.mockResolvedValueOnce(reply);expect(await draftCueTranslation("cue","m2m100","hi")).toBe(reply.text);
 const provenance={provider:"m2m100",source:"en",target:"hi"} as const;
 expect(()=>createReviewedTranslation("cue",cue().text,reply.text,"ja",provenance)).toThrow();
 createReviewedTranslation("cue",cue().text,reply.text,"hi",provenance);
 expect(state().productionDocument.cues[1].dialogue?.notes).toContain(model.revision);
});
it("discards a translation returned after the active project changed",async()=>{
 vi.mocked(jobs.runProductionTask).mockImplementationOnce(async()=>{
   retireProjectActivation();
   return {success:true,sourceLanguage:"en",targetLanguage:"es",model:translationModel.id,revision:translationModel.revision,text:"Hola."};
 });
 await expect(draftSpanishTranslation("cue")).rejects.toThrow("cue changed");
});
it.each(["indicf5-local","banglabox-local"] as const)("pins %s and the same protected reference through batch resume",async provider=>{
  const reference:CloneReference={id:"a".repeat(32),sha256:"b".repeat(64),label:"Speaker",rights:"self",scope:"Test project",evidence:"Own voice",createdAt:1,start:0,duration:4,sampleRate:24000,transcript:{version:1,language:"bn",revision:2,sha256:"c".repeat(64)}};
  const cast={...binding,provider,voiceId:reference.id,voiceName:reference.label,referenceHash:reference.sha256,referenceSignature:await cloneReferenceSignature(reference),modelRevision:cloneEngines[provider].revision,language:"bn" as const,rate:1 as const,pitch:1 as const};
  const line=cue();
  useDAWStore.setState({productionDocument:{...state().productionDocument,cues:[{...line,dialogue:{...line.dialogue,language:"bn"}}],characters:[{id:"speaker",name:"Speaker",language:"bn",voiceBinding:cast}]}});
  vi.mocked(character.checkCharacterVoice).mockResolvedValue({provider,binding:cast,reference,ready:true,reason:""});
  const batch=await prepareSpeechBatch(["cue"]);
  expect(batch.entries[0].options).toMatchObject({provider,language:"Bengali",modelRevision:cast.modelRevision,referenceId:reference.id,referenceHash:reference.sha256,transcriptRevision:2});
  expect(batch.entries[0].snapshot.binding).toEqual(cast);
  expect((await runSpeechBatch(batch)).entries[0].state).toBe("done");
});
it("captures exact batch controls and resumes without adopting results or changing the document",async()=>{
 savePronunciations("en | OpenStudio | Open Stoodio");const before=state().productionDocument;const batch=await prepareSpeechBatch(["cue"]);
 expect(batch.entries[0].options).toMatchObject({provider:"windows-local",language:"en-US",script:{spokenText:"Hello Open Stoodio. One, two, three."}});expect((await runSpeechBatch(batch)).entries[0].state).toBe("done");expect(state().productionDocument).toEqual(before);
});
it("keeps a queued reading valid after approval metadata or an unused pronunciation changes",async()=>{
 useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,cues:s.productionDocument.cues.map(c=>({...c,dialogue:{...c.dialogue!,notes:"Private notes",direction:"Private direction"}}))}}));
 const batch=await prepareSpeechBatch(["cue"]);savePronunciations("en | Unused | Other");
 expect(JSON.stringify(batch)).not.toContain("Private");
 useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,cues:s.productionDocument.cues.map(c=>({...c,dialogue:{...c.dialogue!,notes:"Listen again",direction:"Revised direction"}}))}}));
 expect((await runSpeechBatch(batch)).entries[0].state).toBe("done");
});
it("rejects changed cues, dictionaries and bindings before batch resume",async()=>{
 const batch=await prepareSpeechBatch(["cue"]);savePronunciations("en | Hello | Hi");await expect(runSpeechBatch(batch)).rejects.toThrow(/changed/);expect(jobs.runProductionTask).not.toHaveBeenCalled();
});
it("rejects retirement or document edits during preparation and never starts late batches",async()=>{
 vi.mocked(character.checkCharacterVoice).mockImplementationOnce(async()=>{retireProjectActivation();return{provider:"windows-local",binding,voices:[],ready:true,reason:""};});await expect(prepareSpeechBatch(["cue"])).rejects.toThrow(/changed/);expect(jobs.productionLibrary).not.toHaveBeenCalled();
});
it("bounds batches, enforces provider readiness and rejects duplicate request identities",async()=>{
 await expect(prepareSpeechBatch(["cue","cue"])).rejects.toThrow();vi.mocked(character.checkCharacterVoice).mockRejectedValueOnce(Error("missing"));await expect(prepareSpeechBatch(["cue"])).rejects.toThrow(/missing/);
 const batch=await prepareSpeechBatch(["cue"]);expect(()=>parseSpeechBatch({...batch,entries:[...batch.entries,...batch.entries]})).toThrow();
});
