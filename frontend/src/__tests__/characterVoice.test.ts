import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { createFreshProjectDocumentState, useDAWStore } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { emptyProductionDocument, parseProductionDocument } from "../utils/productionDocument";
import { emptyDialogue } from "../utils/dialogue";
import { cloneReferenceSignature, parseCharacterVoiceBinding } from "../utils/characterVoice";
import { checkCharacterVoice, clearCharacterVoice, clearLineVoiceOverride, generateCharacterSpeech, saveCloneCharacterVoice, saveStockCharacterVoice } from "../services/characterVoice";
import { bindingFor } from "../utils/dialogueVariants";
import { changedSpeechCues } from "../services/dubbingPreparation";
import * as speech from "../services/speechSynthesis";
import { editProductionDocument } from "../services/productionWorkflows";
import { advanceProjectEpoch, retireProjectActivation } from "../utils/projectLifetime";
import { parseValidatedProject } from "../utils/projectValidation";
import { projectMediaInventory, relinkMediaDocument } from "../utils/projectMedia";
import type { CloneReference, SpeechResult } from "../utils/speechSynthesis";

const initial=useDAWStore.getState(),state=()=>useDAWStore.getState();
const voice={id:"installed-a",name:"Stock A",language:"en-US",isDefault:true};
const selection={voiceId:voice.id,language:voice.language,rate:1.25,pitch:.9};
const binding=()=>({version:1 as const,provider:"windows-local" as const,...selection,voiceName:voice.name});
const reference=():CloneReference=>({id:"a".repeat(32),sha256:"b".repeat(64),label:"Permitted speaker",rights:"permission",scope:"Test project only",evidence:"Explicit synthetic voice consent",createdAt:1,start:0,duration:5,sampleRate:24000});
const journalReference = () => ({ ...reference(), evidence: "sha256:bde7da9c9b330783a7d8c2e37937296bda8054f825c498eb8e31ead6d0076601" });
const cue=(id="cue-a",characterId="a")=>({id,start:1,end:10,text:"Hello Open Studio.",kind:"speech" as const,voiceId:"",dialogue:{...emptyDialogue(),characterId,language:"en"}});
const result=(cueId="cue-a"):SpeechResult=>({version:1,provider:"windows-local",requestId:"1".repeat(32),projectId:state().projectPersistentId,voiceId:voice.id,voiceName:voice.name,language:voice.language,rate:1.25,pitch:.9,text:cue().text,cue:cue(cueId),createdAt:1,duration:2,sampleRate:16000,sha256:"c".repeat(64),filePath:"C:/result.wav",state:"done"});
const character=()=>state().productionDocument.characters![0];
const undo=async()=>{commandManager.undo();await commandManager.whenIdle();};
const redo=async()=>{commandManager.redo();await commandManager.whenIdle();};
beforeEach(()=>{
  advanceProjectEpoch();commandManager.clear();
  useDAWStore.setState({...initial,...createFreshProjectDocumentState(),tracks:[],globalLocked:false,productionDocument:{...emptyProductionDocument(),characters:[{id:"a",name:"Mira",language:"en"},{id:"b",name:"Ravi",language:"hi"}],cues:[cue(),cue("cue-b"),cue("cue-c","b")]}});
  vi.spyOn(speech,"installedSpeechVoices").mockResolvedValue({available:true,reason:"",voices:[voice]});
  vi.spyOn(speech,"cloningReferences").mockResolvedValue({references:[reference()],issues:[]});
  vi.spyOn(speech,"cloningStatus").mockResolvedValue({available:true,ready:true,reason:"Ready"});
  vi.spyOn(speech,"generateSpeech").mockImplementation(async id=>result(id));
  vi.spyOn(speech,"generateClonedSpeech").mockImplementation(async id=>({...result(id),provider:"qwen3-local",voiceId:reference().id,voiceName:reference().label,language:"English",rate:1,pitch:1,clone:journalReference(),modelRevision:"5d83992436eae1d760afd27aff78a71d676296fc"}));
  vi.spyOn(speech,"setupCloningRuntime");
});
afterEach(()=>{commandManager.clear();vi.restoreAllMocks();useDAWStore.setState(initial);});

describe("reusable project character voices",()=>{
  it("retains stock delivery controls with the binding and passes them to new generation",async()=>{
    const delivery={emphasis:"strong" as const,pauseMs:250};await saveStockCharacterVoice("cue-a",{...selection,delivery});
    expect(parseProductionDocument(state().productionDocument).characters![0].voiceBinding).toMatchObject({delivery});await generateCharacterSpeech("cue-b");expect(speech.generateSpeech).toHaveBeenCalledWith("cue-b",voice.id,1.25,.9,"en-US",delivery);
    for(const patch of [{emphasis:"angry",pauseMs:0},{emphasis:"none",pauseMs:2500},{emphasis:"none",pauseMs:.5}])expect(()=>parseCharacterVoiceBinding({...binding(),delivery:patch})).toThrow();
  });
  it("keeps old documents unchanged and validates only supported controls",()=>{
    const old=emptyProductionDocument();expect(parseProductionDocument(old)).toEqual(old);
    expect(parseCharacterVoiceBinding({...binding(),filePath:"private",token:"secret"})).toEqual(binding());
    for(const patch of [{version:2},{provider:"other"},{voiceId:""},{rate:2},{pitch:0},{language:"invalid tag"},{rate:"1"}])expect(()=>parseCharacterVoiceBinding({...binding(),...patch})).toThrow();
  });
  it("saves one character binding with Undo/Redo without editing cues or another character",async()=>{
    const before=structuredClone(state().productionDocument);await saveStockCharacterVoice("cue-a",selection);
    expect(character().voiceBinding).toEqual(binding());expect(state().productionDocument.cues).toEqual(before.cues);expect(state().productionDocument.characters![1]).toEqual(before.characters![1]);
    expect(commandManager.getUndoStack()).toHaveLength(1);await undo();expect(state().productionDocument).toEqual(before);await redo();expect(character().voiceBinding).toEqual(binding());
  });
  it("reuses exact controls for another cue of the same character",async()=>{
    await saveStockCharacterVoice("cue-a",selection);const before=state().productionDocument;await generateCharacterSpeech("cue-b");
    expect(speech.generateSpeech).toHaveBeenCalledWith("cue-b",voice.id,1.25,.9,"en-US");expect(state().productionDocument).toBe(before);expect(speech.generateClonedSpeech).not.toHaveBeenCalled();
  });
  it("never substitutes a default voice when a saved voice disappears",async()=>{
    await saveStockCharacterVoice("cue-a",selection);vi.mocked(speech.installedSpeechVoices).mockResolvedValue({available:true,reason:"",voices:[{...voice,id:"another-default"}]});
    await expect(checkCharacterVoice("cue-a")).rejects.toThrow(/unavailable/);await expect(generateCharacterSpeech("cue-a")).rejects.toThrow(/unavailable/);expect(speech.generateSpeech).not.toHaveBeenCalled();expect(character().voiceBinding).toEqual(binding());
  });
  it("rechecks availability when generating after a successful check",async()=>{
    await saveStockCharacterVoice("cue-a",selection);expect((await checkCharacterVoice("cue-a")).ready).toBe(true);vi.mocked(speech.installedSpeechVoices).mockResolvedValue({available:false,reason:"Not installed",voices:[]});
    await expect(generateCharacterSpeech("cue-a")).rejects.toThrow();expect(speech.generateSpeech).not.toHaveBeenCalled();
  });
  it("casts an additional cue language without rewriting the character or existing cues",async()=>{
    await saveStockCharacterVoice("cue-c",selection);expect(state().productionDocument.characters![1].voicesByLanguage?.en).toEqual(binding());await saveStockCharacterVoice("cue-a",selection);
    editProductionDocument({...state().productionDocument,characters:state().productionDocument.characters!.map(c=>c.id==="a"?{...c,language:"fr"}:c)},"Change default language");
    expect((await checkCharacterVoice("cue-a")).ready).toBe(true);expect(character().voiceBinding).toEqual(binding());expect(state().productionDocument.cues[0].dialogue?.language).toBe("en");
  });
  it("clears and restores a binding while preserving accepted takes",async()=>{
    const document=state().productionDocument,c=cue();const take={id:"take",voiceId:"source",label:"Accepted",offset:0,duration:2};
    useDAWStore.setState({productionDocument:{...document,voices:[{id:"source",name:"Source",filePath:"C:/original.wav",rights:"self",evidence:"Own recording"}],cues:[{...c,voiceId:"source",dialogue:{...c.dialogue,status:"approved",takes:[take],accepted:{takeId:take.id,text:c.text,start:c.start,end:c.end,characterId:"a",language:"en"}}}]}});
    const accepted=structuredClone(state().productionDocument.cues);await saveStockCharacterVoice("cue-a",selection);clearCharacterVoice("cue-a");expect(character().voiceBinding).toBeUndefined();expect(state().productionDocument.cues).toEqual(accepted);await undo();expect(character().voiceBinding).toEqual(binding());
  });
  it("rejects late catalogue replies after document edits or project retirement",async()=>{
    vi.mocked(speech.installedSpeechVoices).mockImplementationOnce(async()=>{retireProjectActivation();return{available:true,reason:"",voices:[voice]};});await expect(saveStockCharacterVoice("cue-a",selection)).rejects.toThrow(/changed/);expect(character().voiceBinding).toBeUndefined();
    vi.mocked(speech.installedSpeechVoices).mockImplementationOnce(async()=>{useDAWStore.setState(s=>({productionDocument:{...s.productionDocument}}));return{available:true,reason:"",voices:[voice]};});await expect(saveStockCharacterVoice("cue-a",selection)).rejects.toThrow(/changed/);
  });
  it("honors document locking even if it changes during availability checking",async()=>{
    vi.mocked(speech.installedSpeechVoices).mockImplementationOnce(async()=>{useDAWStore.setState({globalLocked:true});return{available:true,reason:"",voices:[voice]};});await expect(saveStockCharacterVoice("cue-a",selection)).rejects.toThrow(/unlock/);expect(character().voiceBinding).toBeUndefined();
  });
  it("validates and recalls binding metadata through project save and relinking",async()=>{
    await saveStockCharacterVoice("cue-a",selection);const recalled=parseProductionDocument(parseValidatedProject(JSON.stringify({tracks:[],productionDocument:state().productionDocument})).productionDocument);
    expect(recalled.characters![0].voiceBinding).toEqual(binding());expect(projectMediaInventory(state())).toEqual([]);expect(relinkMediaDocument(state(),[]).productionDocument?.characters).toEqual(recalled.characters);
  });
  it("requires a saved character and a live exact voice when saving controls",async()=>{
    await expect(saveStockCharacterVoice("missing",selection)).rejects.toThrow(/assigned/);await expect(saveStockCharacterVoice("cue-a",{...selection,voiceId:"missing"})).rejects.toThrow(/unavailable/);await expect(saveStockCharacterVoice("cue-a",{...selection,language:"en-GB"})).rejects.toThrow(/language/);
  });
  it("rejects incorrect generation attribution and late project completion",async()=>{
    await saveStockCharacterVoice("cue-a",selection);vi.mocked(speech.generateSpeech).mockResolvedValueOnce({...result(),voiceId:"wrong"});await expect(generateCharacterSpeech("cue-a")).rejects.toThrow(/captured character voice/);
    vi.mocked(speech.generateSpeech).mockImplementationOnce(async()=>{const r=result();retireProjectActivation();return r;});await expect(generateCharacterSpeech("cue-a")).rejects.toThrow(/original project/);
  });
});
describe("line voice overrides", () => {
  function unassigned(language = "en") {
    const line = cue("line", "");
    line.dialogue.language = language;
    line.dialogue.notes = "Hold the last word.";
    useDAWStore.setState({ productionDocument: { ...emptyProductionDocument(), cues: [line] } });
    return line;
  }
  it("saves a protected reference without inventing a character, changes only future takes and survives recall", async () => {
    const line = unassigned();
    await expect(saveCloneCharacterVoice(line.id, reference())).rejects.toThrow(/assigned/);
    await saveCloneCharacterVoice(line.id, reference(), "en", true);
    const doc = state().productionDocument;
    const saved = bindingFor(doc.cues[0]);
    expect(saved).toMatchObject({ provider: "qwen3-local", referenceSignature: await cloneReferenceSignature(reference()) });
    expect(doc.cues[0]).toEqual({ ...line, voiceOverride: saved });
    expect(doc.characters).toBeUndefined();
    expect(await changedSpeechCues(doc)).toEqual([line.id]);
    const encoded = JSON.stringify({ tracks: [], productionDocument: doc });
    expect(encoded).not.toContain(reference().evidence);
    expect(encoded).not.toContain(reference().scope);
    const recalled = parseProductionDocument(parseValidatedProject(encoded).productionDocument);
    expect(bindingFor(recalled.cues[0])).toEqual(saved);
    await generateCharacterSpeech(line.id);
    expect(speech.generateClonedSpeech).toHaveBeenCalledWith(line.id, reference(), "en", "qwen3-local");
    expect(state().productionDocument).toBe(doc);
    clearLineVoiceOverride(line.id);
    await expect(checkCharacterVoice(line.id)).rejects.toThrow(/Save a voice/);
    await undo();
    expect(bindingFor(state().productionDocument.cues[0])).toEqual(saved);
    await redo();
    expect(state().productionDocument.cues[0]).toEqual(line);
  });
  it("compares JUCE's permission digest and keeps legacy line bindings usable", async () => {
    const line = unassigned();
    await saveCloneCharacterVoice(line.id, reference(), "en", true);
    const doc = state().productionDocument;
    const binding = doc.cues[0].voiceOverride!;
    expect(binding).toMatchObject({ requestSignature: await cloneReferenceSignature(journalReference()) });
    const take = await generateCharacterSpeech(line.id);
    take.cue = { ...line, assignment: {characterId:"",language:"en"} };
    expect(await changedSpeechCues({...doc, voices:[{id:"v", name:"v", filePath:"v.wav", rights:"synthetic", evidence:"test", speech:take}]})).toEqual([]);
    for (const clone of [reference(), {...journalReference(), evidence:"sha256:"+"e".repeat(64)}, {...journalReference(), scope:"other"}]) {
      vi.mocked(speech.generateClonedSpeech).mockResolvedValueOnce({...take,clone});
      await expect(generateCharacterSpeech(line.id)).rejects.toThrow(/captured character voice/);
    }
    expect(() => parseCharacterVoiceBinding({...binding,requestSignature:"bad"})).toThrow();
    const legacy = parseCharacterVoiceBinding({...binding,requestSignature:undefined});
    useDAWStore.setState({productionDocument:{...doc,cues:[{...line,voiceOverride:legacy}]}});
    await expect(generateCharacterSpeech(line.id)).resolves.toMatchObject({clone:journalReference()});
    expect(state().productionDocument.cues[0].voiceOverride).toEqual(legacy);
  });
  it("supports unassigned stock delivery and rejects mismatched languages or unsaved edits", async () => {
    const line = unassigned();
    const delivery = { emphasis: "moderate" as const, pauseMs: 180 };
    await expect(saveStockCharacterVoice(line.id, selection)).rejects.toThrow(/assigned/);
    await expect(saveCloneCharacterVoice(line.id, reference(), "ja", true)).rejects.toThrow(/language/);
    await saveStockCharacterVoice(line.id, { ...selection, delivery }, true);
    await generateCharacterSpeech(line.id);
    expect(speech.generateSpeech).toHaveBeenCalledWith(line.id, voice.id, 1.25, .9, voice.language, delivery);
    const before = state().productionDocument;
    useDAWStore.setState({ cueDrafts: new Map([[line.id, { base: line, value: { ...line, text: "Pending" } }]]) });
    await expect(saveCloneCharacterVoice(line.id, reference(), "en", true)).rejects.toThrow(/Save the dialogue/);
    expect(() => clearLineVoiceOverride(line.id)).toThrow(/Save the dialogue/);
    expect(state().productionDocument).toBe(before);
  });
  it("requires a reviewed Hindi reference and rechecks the saved transcript version before generation", async () => {
    const line = unassigned("hi");
    const ref: CloneReference = { ...reference(), transcript: {
      version: 1, language: "hi", revision: 1, sha256: "c".repeat(64),
    } };
    await expect(saveCloneCharacterVoice(line.id, reference(), "hi", true, "indicf5-local")).rejects.toThrow(/transcript/);
    vi.mocked(speech.cloningReferences).mockResolvedValue({ references: [ref], issues: [] });
    await saveCloneCharacterVoice(line.id, ref, "hi", true, "indicf5-local");
    expect((await checkCharacterVoice(line.id)).binding).toMatchObject({ provider: "indicf5-local", language: "hi" });
    const changed = { ...ref, transcript: { ...ref.transcript!, revision: 2 } };
    vi.mocked(speech.cloningReferences).mockResolvedValue({ references: [changed], issues: [] });
    await expect(generateCharacterSpeech(line.id)).rejects.toThrow(/changed/);
    expect(speech.generateClonedSpeech).not.toHaveBeenCalled();
  });
  it("keeps approvals, the character default and siblings intact when an override is saved and cleared twice", async () => {
    await saveStockCharacterVoice("cue-a", selection);
    const doc = state().productionDocument, line = doc.cues[0];
    const take = { id: "take", voiceId: "source", label: "Accepted", offset: 0, duration: 2 };
    const accepted = { takeId: take.id, text: line.text, start: line.start, end: line.end, characterId: "a", language: "en" };
    const approved = { ...line, voiceId: "source", dialogue: {
      ...line.dialogue!, status: "approved" as const, takes: [take], accepted,
    } };
    useDAWStore.setState({ productionDocument: { ...doc, cues: [approved, doc.cues[1]],
      voices: [{ id: "source", name: "Original", filePath: "take.wav", rights: "self", evidence: "Recording" }] } });
    await saveCloneCharacterVoice(line.id, reference(), "en", true);
    expect((await checkCharacterVoice(line.id)).provider).toBe("qwen3-local");
    expect((await checkCharacterVoice("cue-b")).binding).toEqual(binding());
    expect(state().productionDocument.cues[0].dialogue).toEqual(approved.dialogue);
    clearLineVoiceOverride(line.id);
    const reset = state().productionDocument;
    clearLineVoiceOverride(line.id);
    expect(state().productionDocument).toBe(reset);
    expect(reset.cues).toEqual([approved, doc.cues[1]]);
    expect((await checkCharacterVoice(line.id)).binding).toEqual(binding());
    await undo();
    expect((await checkCharacterVoice(line.id)).provider).toBe("qwen3-local");
  });
  it("rejects a result after the effective default changed during generation", async () => {
    await saveStockCharacterVoice("cue-a", selection);
    vi.mocked(speech.generateSpeech).mockImplementationOnce(async () => {
      await saveStockCharacterVoice("cue-b", { ...selection, rate: 1 });
      return result();
    });
    await expect(generateCharacterSpeech("cue-a")).rejects.toThrow(/saved voice changed/);
    expect(state().productionDocument.voices).toEqual([]);
  });
});
describe("protected reference bindings",()=>{
  it("recalls a non-English binding with Undo, exact reuse and no English substitution",async()=>{
    useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,characters:[{id:"a",name:"Mira",language:"ja"}],cues:[{...cue(),dialogue:{...cue().dialogue,language:"ja-JP"}}]}}));
    await saveCloneCharacterVoice("cue-a",reference(),"ja");
    const b=character().voiceBinding;expect(b?.language).toBe("ja");
    expect(parseProductionDocument(parseValidatedProject(JSON.stringify({tracks:[],productionDocument:state().productionDocument})).productionDocument).characters![0].voiceBinding).toEqual(b);
    await undo();expect(character().voiceBinding).toBeUndefined();await redo();expect(character().voiceBinding).toEqual(b);
    await expect(generateCharacterSpeech("cue-a")).rejects.toThrow(/captured character voice/);
    expect(speech.generateClonedSpeech).toHaveBeenCalledWith("cue-a",reference(),"ja","qwen3-local");
    vi.mocked(speech.generateClonedSpeech).mockResolvedValueOnce({...result(),provider:"qwen3-local",voiceId:reference().id,voiceName:reference().label,language:"Japanese",rate:1,pitch:1,clone:journalReference()});
    expect((await generateCharacterSpeech("cue-a")).language).toBe("Japanese");
  });
  it("pins reference and permission identity without retaining private paths or records",async()=>{
    await saveCloneCharacterVoice("cue-a",reference());const b=character().voiceBinding!;expect(b).toMatchObject({provider:"qwen3-local",voiceId:reference().id,referenceHash:reference().sha256,referenceSignature:await cloneReferenceSignature(reference()),rate:1,pitch:1,language:"en"});
    const json=JSON.stringify(b);expect(json).not.toContain(reference().evidence);expect(json).not.toContain(reference().scope);expect(projectMediaInventory(state())).toEqual([]);expect(parseProductionDocument(state().productionDocument).characters![0].voiceBinding).toEqual(b);
  });
  it("does not start setup or generation when a valid reference lacks a ready runtime",async()=>{
    await saveCloneCharacterVoice("cue-a",reference());vi.mocked(speech.cloningStatus).mockResolvedValue({available:true,ready:false,reason:"Explicit setup needed"});expect((await checkCharacterVoice("cue-a")).ready).toBe(false);await expect(generateCharacterSpeech("cue-a")).rejects.toThrow(/setup/);expect(speech.generateClonedSpeech).not.toHaveBeenCalled();expect(speech.setupCloningRuntime).not.toHaveBeenCalled();
  });
  it("uses the exact current protected reference and normal controls",async()=>{
    await saveCloneCharacterVoice("cue-a",reference());await generateCharacterSpeech("cue-b");expect(speech.generateClonedSpeech).toHaveBeenCalledWith("cue-b",reference(),"en","qwen3-local");expect(speech.generateSpeech).not.toHaveBeenCalled();
  });
  it("rejects missing, changed audio or changed permission instead of rebinding",async()=>{
    await saveCloneCharacterVoice("cue-a",reference());const b=character().voiceBinding;
    for(const refs of [[],[{...reference(),sha256:"d".repeat(64)}],[{...reference(),scope:"Different scope"}]]){vi.mocked(speech.cloningReferences).mockResolvedValue({references:refs,issues:[]});await expect(generateCharacterSpeech("cue-a")).rejects.toThrow(/missing, changed/);}
    expect(character().voiceBinding).toEqual(b);expect(speech.generateClonedSpeech).not.toHaveBeenCalled();
  });
  it("rejects stale references while saving and malformed clone bindings on recall",async()=>{
    await expect(saveCloneCharacterVoice("cue-a",{...reference(),evidence:"Unreviewed"})).rejects.toThrow(/changed/);await saveCloneCharacterVoice("cue-a",reference());
    for(const patch of [{language:"hi"},{rate:1.25},{referenceSignature:"bad"},{referenceHash:""},{voiceId:"not-a-reference"}])expect(()=>parseCharacterVoiceBinding({...character().voiceBinding,...patch})).toThrow();
  });
});
