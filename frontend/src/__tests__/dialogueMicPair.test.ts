import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { acceptDialogueTake, dialogueTakeAudition } from "../services/dialogue";
import { createDialogueMicTakes, type DialogueMicRequest } from "../services/dialogueMicPair";
import * as jobs from "../services/productionJobs";
import { commandManager } from "../store/commands";
import { useDAWStore } from "../store/useDAWStore";
import { emptyDialogue } from "../utils/dialogue";
import { emptyProductionDocument, parseProductionDocument, type LyricCue, type ProductionDocument } from "../utils/productionDocument";
import { advanceProjectEpoch, retireProjectActivation } from "../utils/projectLifetime";
import { timingSpeakerName } from "../services/overlappingDialogue";

const initial = useDAWStore.getState(), doc = () => useDAWStore.getState().productionDocument;
const request: DialogueMicRequest = {cueId: "first", otherCueId: "second", stereoTakeId: "stereo-take", anchor: 3, firstChannel: 1, confirmed: true};
const reply = {success: true, sourceSha256: "1".repeat(64), sampleRate: 16000, stems: [
  {channel: 0, sourceStartFrame: 20000, sourceFrameCount: 38400, filePath: "C:/qa/left.wav", monoSha256: "a".repeat(64)},
  {channel: 1, sourceStartFrame: 4000, sourceFrameCount: 41600, filePath: "C:/qa/right.wav", monoSha256: "b".repeat(64)},
]};
function fixture(): ProductionDocument {
  const characters = [{id: "A", name: "Alex", language: "en"}, {id: "B", name: "Alex", language: "en"}];
  const original = {id: "original", name: "Stereo mics", rights: "self" as const, evidence: "Owned recording", filePath: "C:/qa/stereo.wav"};
  const cues: LyricCue[] = [
    {id: "first", kind: "speech", text: "Good morning", start: 3, end: 5.6, voiceId: "",
      dialogue: {...emptyDialogue(), characterId: "A", language: "en", takes: [{id:"stereo-take", label:"Two microphones",
        voiceId:original.id, offset:.25, duration:4}]}},
    {id: "second", kind: "speech", text: "Yes", start: 4, end: 6.4, voiceId: "",
      dialogue: {...emptyDialogue(), characterId: "B", language: "en"}},
  ];
  return parseProductionDocument({...emptyProductionDocument(), cues, voices: [original], characters});
}
beforeEach(() => {
  advanceProjectEpoch(); commandManager.clear();
  useDAWStore.setState({...initial, productionDocument: fixture(), globalLocked: false, isProjectLoading: false,
    projectRestoreError: "", cueDrafts: new Map(), productionCueId: "first"});
  vi.spyOn(jobs, "runProductionTask").mockResolvedValue(reply);
});
afterEach(async () => {
  await commandManager.whenIdle(); commandManager.clear(); vi.restoreAllMocks(); useDAWStore.setState(initial);
});
it("captures the assigned opposite channels and exact offsets once and retains the prior accepted take", async () => {
  acceptDialogueTake("first", "stereo-take");
  const before = doc(), ids = await createDialogueMicTakes(request), after = doc();
  const options = vi.mocked(jobs.runProductionTask).mock.calls[0][1];
  expect(options.windows).toEqual([{channel:1, offset:.25, duration:5.6-3}, {channel:0, offset:1.25, duration:6.4-4}]);
  expect(timingSpeakerName(after, after.cues[0])).toBe("Alex (1)");
  expect(timingSpeakerName(after, after.cues[1])).toBe("Alex (2)");
  expect(after.voices.map(v => v.filePath)).toEqual(["C:/qa/stereo.wav","C:/qa/right.wav","C:/qa/left.wav"]);
  expect(after.voices[2].channelSource).toMatchObject({originalVoiceId:"original", channel:0, sourceStartFrame:20000, sourceSha256:reply.sourceSha256});
  expect(after.cues[0].dialogue?.accepted).toEqual(before.cues[0].dialogue?.accepted);
  expect(after.cues[0].dialogue?.status).toBe("approved");
  expect(after.cues[1].dialogue?.takes[0]).toMatchObject({id:ids[1], offset:0, duration:2.4});
  expect(parseProductionDocument(JSON.parse(JSON.stringify(after)))).toEqual(after);
  expect(await createDialogueMicTakes(request)).toEqual(ids);
  expect(jobs.runProductionTask).toHaveBeenLastCalledWith("dialogueSplitMicrophones", expect.objectContaining({expectedSha256:reply.sourceSha256}));
  commandManager.undo(); await commandManager.whenIdle(); expect(doc()).toEqual(before);
  commandManager.redo(); await commandManager.whenIdle(); expect(doc()).toEqual(after);
});
it("requires complete retained windows and two independently identified outputs", async () => {
  const before = doc();
  await expect(createDialogueMicTakes({...request, anchor:4})).rejects.toThrow(/fit in this retained take/);
  await expect(createDialogueMicTakes({...request, confirmed:false})).rejects.toThrow(/Assign/);
  expect(jobs.runProductionTask).not.toHaveBeenCalled();
  vi.mocked(jobs.runProductionTask).mockResolvedValueOnce({...reply, stems: [reply.stems[0], {...reply.stems[1], sourceStartFrame:5}]});
  await expect(createDialogueMicTakes(request)).rejects.toThrow(/different source interval/);
  vi.mocked(jobs.runProductionTask).mockResolvedValueOnce({...reply, stems: [reply.stems[0], {...reply.stems[1], monoSha256:reply.stems[0].monoSha256}]});
  await expect(createDialogueMicTakes(request)).rejects.toThrow(/distinct/);
  expect(doc()).toBe(before);
});
it("rejects orphaned source metadata and changed derived audio on audition", async () => {
  const ids = await createDialogueMicTakes(request);
  const updated = doc();
  expect(() => parseProductionDocument({...updated, voices: updated.voices.filter(v => v.id !== "original")})).toThrow(/retained stereo source/);
  vi.spyOn(jobs,"productionLibrary").mockRejectedValue(new Error("The retained audio changed"));
  await expect(dialogueTakeAudition("first", ids[0])).rejects.toThrow(/changed/);
  expect(jobs.productionLibrary).toHaveBeenCalledWith("speechAlignmentVerify", {filePath:"C:/qa/right.wav", sourceSha256:reply.stems[1].monoSha256});
});
it("keeps a late native result out of a substituted project or closed pair", async () => {
  const before = doc();
  vi.mocked(jobs.runProductionTask).mockImplementationOnce(async () => {retireProjectActivation(); return reply;});
  await expect(createDialogueMicTakes(request)).rejects.toThrow(/changed/);
  await expect(createDialogueMicTakes(request, () => false)).rejects.toThrow(/changed/);
  expect(doc()).toBe(before);
});
