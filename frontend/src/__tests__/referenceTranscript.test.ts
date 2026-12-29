import { afterEach, describe, expect, it, vi } from "vitest";
import { loadReferenceTranscript, normalizeReferenceTranscript, saveReferenceTranscript, transcribeReference, setupReferenceTranscription } from "../services/referenceTranscript";
import { installLanguageModel, languageModelStatus, whisperTarget } from "../services/languageSetup";
import { translationModels } from "../utils/cueTranslation";
import * as jobs from "../services/productionJobs";
import { parseCloneReference, parseSpeechResult, type CloneReference } from "../utils/speechSynthesis";
import { cloneReferenceSignature, cloneRequestSignature } from "../utils/characterVoice";
import { voiceTextDigest } from "../services/voiceTextDigest";
import { generateClonedSpeech } from "../services/speechSynthesis";
import { createFreshProjectDocumentState, useDAWStore } from "../store/useDAWStore";
import { emptyProductionDocument, parseProductionDocument } from "../utils/productionDocument";
import { commandManager } from "../store/commands";

const ref:CloneReference={id:"a".repeat(32),sha256:"b".repeat(64),label:"QA reference",rights:"permission",scope:"QA only",evidence:"Synthetic fixture",createdAt:1,start:0,duration:5,sampleRate:24000};
const initial=useDAWStore.getState();
const fingerprint=async(text:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,"0")).join("");
const reference=async(text="Private reference words",revision=1):Promise<CloneReference>=>({...ref,transcript:{version:1,revision,language:"en",sha256:text?await fingerprint(text):""}});
const cue={id:"cue",kind:"speech" as const,start:1,end:12,text:"New speech",voiceId:""};
const result=(clone:CloneReference)=>({version:1,provider:"qwen3-local",projectId:useDAWStore.getState().projectPersistentId,requestId:"c".repeat(32),voiceId:ref.id,voiceName:ref.label,language:"English",rate:1,cue,text:cue.text,createdAt:1,duration:3,sampleRate:24000,sha256:"d".repeat(64),filePath:"C:/result.wav",state:"done",clone,modelRevision:"5d83992436eae1d760afd27aff78a71d676296fc",endOfSpeech:true,generationPolicy:clone.transcript?.sha256?"qwen-reference-text-seed42-max250-v1":"qwen-default-seed42-max250-v1"});
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();useDAWStore.setState(initial);});

describe("AI Tools language setup", () => {
  it("checks availability without installing or sending the text and rejects malformed replies", async () => {
    const task = vi.spyOn(jobs, "runProductionTask");
    const status = { available: true, runtimeReady: false, ready: false };
    const library = vi.spyOn(jobs, "productionLibrary").mockResolvedValue(status);
    for (const target of ["whisper-en", "whisper-multi", "opus", "m2m100"] as const) {
      await expect(languageModelStatus(target)).resolves.toEqual(status);
      await expect(installLanguageModel(target, false)).rejects.toThrow(/Confirm/);
    }
    expect(library.mock.calls).toEqual([
      ["speechCloneAsrStatus", { language: "en" }],
      ["speechCloneAsrStatus", { language: "es" }],
      ["speechCloneTranslationStatus", { provider: "opus" }],
      ["speechCloneTranslationStatus", { provider: "m2m100" }],
    ]);
    library.mockResolvedValueOnce({ success: true, ready: "yes" });
    await expect(languageModelStatus("opus")).rejects.toThrow(/Invalid translation/);
    expect(task).not.toHaveBeenCalled();
  });

  it("routes English and multilingual alignment to separate verified Whisper packs", async () => {
    const task = vi.spyOn(jobs, "runProductionTask").mockResolvedValue({ success: true });
    const library = vi.spyOn(jobs, "productionLibrary").mockResolvedValue({ available: true, runtimeReady: true, ready: true });
    expect(whisperTarget("es")).toBe(whisperTarget("de"));
    await installLanguageModel(whisperTarget("en"), true);
    await installLanguageModel(whisperTarget("de"), true);
    expect(task.mock.calls).toEqual([
      ["speechCloneAsrSetup", { confirmed: true, language: "en" }],
      ["speechCloneAsrSetup", { confirmed: true, language: "es" }],
    ]);
    library.mockResolvedValueOnce({ available: true, runtimeReady: true, ready: false });
    await expect(installLanguageModel("whisper-multi", true)).rejects.toThrow(/verified/);
  });

  it("verifies the chosen translation pack and rejects another model's receipt", async () => {
    const task = vi.spyOn(jobs, "runProductionTask");
    for (const provider of ["opus", "m2m100"] as const) {
      const { id, revision } = translationModels[provider];
      task.mockResolvedValue({ success: true, model: id, revision });
      await installLanguageModel(provider, true);
      expect(task).toHaveBeenLastCalledWith("cueTranslationSetup", { confirmed: true, provider });
    }
    await expect(installLanguageModel("opus", true)).rejects.toThrow(/selected version/);
  });
});

describe("protected editable reference transcripts",()=>{
  it("keeps transcripts and casting signatures compatible on WebViews without SubtleCrypto",async()=>{
    const words="Café, two.\nLet’s go!", saved=await reference(words);
    const subtle=crypto.subtle;
    const task=vi.spyOn(jobs,"runProductionTask");
    const library=vi.spyOn(jobs,"productionLibrary").mockImplementation(async(action,options)=>{
      if(action==="speechCloneTranscript")return {success:true,reference:saved,transcriptText:words};
      if(action!=="speechCloneTextDigest"||typeof options.text!=="string")throw Error("Unexpected request");
      const digest=await subtle.digest("SHA-256",new TextEncoder().encode(options.text));
      return {success:true,sha256:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")};
    });
    const signature=await cloneReferenceSignature(saved), request=await cloneRequestSignature(saved);
    expect(library).not.toHaveBeenCalled();
    vi.stubGlobal("crypto",{});
    expect(await loadReferenceTranscript(saved)).toEqual({reference:saved,transcriptText:words});
    expect(library).toHaveBeenCalledWith("speechCloneTextDigest",{text:words});
    expect(await cloneReferenceSignature(saved)).toBe(signature);
    expect(await cloneRequestSignature(saved)).toBe(request);
    expect(task).not.toHaveBeenCalled();
  });
  it("rejects invalid or missing native fingerprints without downgrading verification",async()=>{
    vi.stubGlobal("crypto",{});
    const library=vi.spyOn(jobs,"productionLibrary").mockResolvedValue({success:true,sha256:"invalid"});
    for(const text of ["a".repeat(16385),"a\0b"])await expect(voiceTextDigest(text)).rejects.toThrow(/input/);
    expect(library).not.toHaveBeenCalled();
    await expect(voiceTextDigest("words")).rejects.toThrow(/fingerprint/);
    library.mockRejectedValueOnce(Error("Missing service"));
    await expect(voiceTextDigest("words")).rejects.toThrow(/Missing service/);
  });
  it("requires explicit optional-model setup and never places recognized words in shared task options",async()=>{
    const task=vi.spyOn(jobs,"runProductionTask").mockResolvedValue({success:true,draftEnvelope:"ciphertext"});
    const library=vi.spyOn(jobs,"productionLibrary").mockResolvedValue({success:true,reference:ref,model:"whisper-tiny-en-cpu-v1",transcriptText:"Recognized private words"});
    await expect(setupReferenceTranscription(false)).rejects.toThrow(/Confirm/);expect(task).not.toHaveBeenCalled();
    const before=useDAWStore.getState().productionDocument;
    expect(await transcribeReference({reference:ref,transcriptText:""})).toBe("Recognized private words");
    expect(task).toHaveBeenCalledWith("speechCloneTranscribe",{referenceId:ref.id,referenceHash:ref.sha256,transcriptRevision:0});
    expect(library).toHaveBeenCalledWith("speechCloneReadDraft",expect.objectContaining({draftEnvelope:"ciphertext"}));
    expect(useDAWStore.getState().productionDocument).toBe(before);expect(JSON.stringify(task.mock.calls)).not.toContain("Recognized private words");
  });
  it("rejects stale, empty and corrupt automatic drafts without saving",async()=>{
    const task=vi.spyOn(jobs,"runProductionTask").mockResolvedValue({success:true,draftEnvelope:"ciphertext"});
    const library=vi.spyOn(jobs,"productionLibrary");
    for(const patch of [{reference:await reference("Saved later",1)},{transcriptText:""},{model:"other"}]){
      library.mockResolvedValue({success:true,reference:ref,model:"whisper-tiny-en-cpu-v1",transcriptText:"Words",...patch});
      await expect(transcribeReference({reference:ref,transcriptText:""})).rejects.toThrow();
    }
    task.mockResolvedValue({success:true,draftEnvelope:"x".repeat(60001)});library.mockClear();await expect(transcribeReference({reference:ref,transcriptText:""})).rejects.toThrow();expect(library).not.toHaveBeenCalled();
    task.mockRejectedValue(new Error("Cancelled"));await expect(transcribeReference({reference:ref,transcriptText:""})).rejects.toThrow(/Cancelled/);
  });
  it("normalizes plain text with explicit bounds",()=>{
    expect(normalizeReferenceTranscript("  First.\r\nSecond.\r  ")).toBe("First.\nSecond.");
    for(const text of ["x".repeat(1001),"\u0000word","\u000b"])expect(()=>normalizeReferenceTranscript(text)).toThrow();
  });
  it("keeps only transcript metadata in portable reference provenance",async()=>{
    const r=await reference();expect(parseCloneReference({...r,transcript:{...r.transcript,text:"Private words"}})).toEqual(r);
    for(const patch of [{revision:0},{revision:1.2},{language:"fr"},{version:2},{sha256:"bad"}])expect(()=>parseCloneReference({...r,transcript:{...r.transcript,...patch}})).toThrow();
  });
  it("loads legacy references as empty and verifies saved words against a fingerprint",async()=>{
    const call=vi.spyOn(jobs,"productionLibrary").mockResolvedValueOnce({success:true,reference:ref,transcriptText:""});
    expect(await loadReferenceTranscript(ref)).toEqual({reference:ref,transcriptText:""});
    const r=await reference();call.mockResolvedValue({success:true,reference:r,transcriptText:"Private reference words"});
    expect((await loadReferenceTranscript(r)).reference).toEqual(r);
    call.mockResolvedValue({success:true,reference:r,transcriptText:"Changed"});await expect(loadReferenceTranscript(r)).rejects.toThrow(/fingerprint/);
  });
  it("requires explicit review and uses compare-and-save revision without project Undo",async()=>{
    const before=useDAWStore.getState().productionDocument,undo=commandManager.getUndoStack().length;
    const r=await reference(),call=vi.spyOn(jobs,"productionLibrary").mockResolvedValue({success:true,reference:r,transcriptText:"Private reference words"});
    await expect(saveReferenceTranscript({reference:ref,transcriptText:""},"Private reference words",false)).rejects.toThrow(/Review/);expect(call).not.toHaveBeenCalled();
    await saveReferenceTranscript({reference:ref,transcriptText:""}," Private reference words ",true);
    expect(call).toHaveBeenCalledWith("speechCloneSaveTranscript",{referenceId:ref.id,referenceHash:ref.sha256,transcriptRevision:0,transcriptText:"Private reference words",confirmed:true});
    expect(useDAWStore.getState().productionDocument).toBe(before);expect(commandManager.getUndoStack()).toHaveLength(undo);
  });
  it.each([["hi","यह मेरा नमूना है।"],["bn","এটি আমার নমুনা।"]] as const)("retains a reviewed %s reference transcript for IndicF5",async(language,words)=>{
    const r:CloneReference={...ref,transcript:{version:1,revision:1,language,sha256:await fingerprint(words)}};
    const call=vi.spyOn(jobs,"productionLibrary").mockResolvedValue({success:true,reference:r,transcriptText:words});
    expect((await saveReferenceTranscript({reference:ref,transcriptText:""},words,true,language)).reference.transcript?.language).toBe(language);
    expect(call).toHaveBeenCalledWith("speechCloneSaveTranscript",expect.objectContaining({language,transcriptText:words,transcriptRevision:0}));
    expect(parseSpeechResult({...result(r),generationPolicy:"qwen-default-seed42-max250-v1"}).endOfSpeech).toBe(true);
    expect(()=>parseSpeechResult({...result(r),generationPolicy:"qwen-reference-text-seed42-max250-v1"})).toThrow();
  });
  it("clears using the loaded revision and retains the audio reference",async()=>{
    const old=await reference(),cleared=await reference("",2);vi.spyOn(jobs,"productionLibrary").mockResolvedValue({success:true,reference:cleared,transcriptText:""});
    expect(await saveReferenceTranscript({reference:old,transcriptText:"Private reference words"},"",true)).toEqual({reference:cleared,transcriptText:""});
    expect(jobs.productionLibrary).toHaveBeenCalledWith("speechCloneSaveTranscript",expect.objectContaining({transcriptRevision:1,transcriptText:""}));
  });
  it("does not hide stale-edit or missing-reference failures",async()=>{
    vi.spyOn(jobs,"productionLibrary").mockRejectedValue(new Error("Reference transcript changed"));
    await expect(saveReferenceTranscript({reference:ref,transcriptText:""},"Words",true)).rejects.toThrow(/changed/);
  });
  it("rejects changed audio identity in a private editor reply",async()=>{
    vi.spyOn(jobs,"productionLibrary").mockResolvedValue({success:true,reference:{...ref,sha256:"e".repeat(64)},transcriptText:""});await expect(loadReferenceTranscript(ref)).rejects.toThrow(/reference changed/);
  });
  it("retires saved character signatures on every transcript revision including clear",async()=>{
    const legacy=await cloneReferenceSignature(ref),r=await reference(),edited=await reference("Other words",2),cleared=await reference("",3);
    expect(new Set(await Promise.all([ref,r,edited,cleared].map(cloneReferenceSignature))).size).toBe(4);
    expect(await cloneReferenceSignature(parseCloneReference(ref))).toBe(legacy);
  });
  it("dispatches only transcript revision, never private words, to generation",async()=>{
    useDAWStore.setState({...createFreshProjectDocumentState(),globalLocked:false,productionDocument:{...emptyProductionDocument(),cues:[cue]}});
    const r=await reference();vi.spyOn(jobs,"runProductionTask").mockResolvedValue({success:true,job:result(r)});await generateClonedSpeech(cue.id,r);
    expect(jobs.runProductionTask).toHaveBeenCalledWith("speechSynthesize",expect.objectContaining({transcriptRevision:1,referenceHash:ref.sha256}));expect(JSON.stringify(vi.mocked(jobs.runProductionTask).mock.calls)).not.toContain("Private reference words");
  });
  it("retains the bounded retry policy only for matching, complete Qwen output",async()=>{
    for (const [r,mode] of [[await reference(),"reference-text"],[ref,"default"]] as const) {
      const policy = `qwen-${mode}-seed43-max250-v1`;
      const retry = {...result(r),generationPolicy:policy};
      expect(parseSpeechResult(retry).generationPolicy).toBe(policy);
      for (const invalid of [
        {endOfSpeech:false},{duration:20},{generationPolicy:policy.replace("43","44")},
        {generationPolicy:policy.replace("250","500")},
        {generationPolicy:policy.replace(mode,mode==="default"?"reference-text":"default")},
      ]) expect(()=>parseSpeechResult({...retry,...invalid})).toThrow();
    }
  });
  it("requires matching transcript mode and revision in completed provenance",async()=>{
    const r=await reference();expect(parseSpeechResult(result(r)).clone?.transcript).toEqual(r.transcript);
    expect(()=>parseSpeechResult({...result(r),generationPolicy:"qwen-default-seed42-max250-v1"})).toThrow();
    expect(parseSpeechResult(result(ref)).clone?.transcript).toBeUndefined();
    useDAWStore.setState({...createFreshProjectDocumentState(),globalLocked:false,productionDocument:{...emptyProductionDocument(),cues:[cue]}});
    vi.spyOn(jobs,"runProductionTask").mockResolvedValue({success:true,job:result(await reference("Changed",2))});await expect(generateClonedSpeech(cue.id,r)).rejects.toThrow(/transcript revision/);
  });
  it("keeps accepted transcript attribution readable without the private vault",async()=>{
    const speech=parseSpeechResult(result(await reference()));
    const document={...emptyProductionDocument(),voices:[{id:"voice",name:"Accepted speech",filePath:speech.filePath,rights:"synthetic" as const,evidence:"QA",speech}]};
    const recalled=parseProductionDocument(JSON.parse(JSON.stringify(document)));
    expect(recalled.voices[0].speech?.clone?.transcript).toEqual(speech.clone?.transcript);expect(JSON.stringify(recalled)).not.toContain("Private reference words");
  });
});
