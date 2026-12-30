import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { useDAWStore, createFreshProjectDocumentState, getEffectiveTrackHeight, getTrackAtY, getTrackYPositions } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { nativeBridge } from "../services/NativeBridge";
import * as jobs from "../services/productionJobs";
import { importLinkedVideo, editLinkedVideo } from "../services/linkedVideo";
import { verifiedPictureHash, verifyLinkedRelocation } from "../services/linkedMediaRecovery";
import { applyFootageReplacement, inspectFootageReplacement, validateConform } from "../services/linkedVideoReplacement";
import { projectMediaInventory } from "../utils/projectMedia";
import { parseLinkedVideo, parseVideoCrop, fullVideoCrop, linkedVideoPlacement } from "../utils/linkedVideo";
import { parseValidatedProject } from "../utils/projectValidation";
import { relinkAudioClipPaths } from "../utils/takeComp";
import { advanceProjectEpoch, retireProjectActivation } from "../utils/projectLifetime";
import { resetSyncCache } from "../store/actions/clipBackendSync";
import { canTrackAcceptTimelineClip, resolveTimelinePasteTargets } from "../utils/timelineClipboard";

const initial = useDAWStore.getState(), state = () => useDAWStore.getState();
const metadata = () => ({ version: 1, filePath: "C:/picture.mp4", sourceBytes: 12345, sourceModified: 1700000000000,
  width: 160, height: 90, frameRate: { numerator: 30000, denominator: 1001 }, timeBase: { numerator: 1, denominator: 30000 },
  startTimestamp: 10, duration: 2, videoStream: 0, audioStream: 1, audioStartTimestamp: 10.5, hasAudio: true, audioRemoved: false, pictureEnabled: true });
const result = () => ({ success: true, video: metadata(), filePath: "C:/prepared.wav", sampleRate: 48000, channels: 2, duration: 2 });
const current = () => state().tracks[0].clips[0];
const edit = (value: Parameters<typeof editLinkedVideo>[2]) => editLinkedVideo(state().tracks[0].id, current().id, value);
beforeEach(async () => {
  commandManager.clear(); await resetSyncCache(); advanceProjectEpoch();
  useDAWStore.setState({ ...initial, ...createFreshProjectDocumentState(), tracks: [], transport: { ...initial.transport, isPlaying: false, isRecording: false } });
  vi.spyOn(jobs, "runProductionTask").mockResolvedValue(result());
  vi.spyOn(nativeBridge, "addTrack").mockImplementation(async id => id!);
  vi.spyOn(nativeBridge, "removeTrack").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "setTrackRecordSafe").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "addPlaybackClip").mockResolvedValue(true);
  vi.spyOn(nativeBridge, "removePlaybackClipById").mockResolvedValue(true);
});
afterEach(async () => { await commandManager.whenIdle(); await resetSyncCache(); commandManager.clear(); vi.restoreAllMocks(); useDAWStore.setState(initial); });
describe("linked video ownership", () => {
  it("adopts a legacy identity only from its unchanged original, and requires rebuild for unverified audio",async()=>{
    await importLinkedVideo("C:/picture.mp4");
    const source=current().linkedVideo!,digest="a".repeat(64);
    vi.spyOn(nativeBridge,"fileExists").mockResolvedValue(true);
    vi.mocked(jobs.runProductionTask).mockResolvedValue({success:true,...metadata(),sourceSha256:digest});
    expect(await verifiedPictureHash(source)).toBe(digest);
    await expect(verifiedPictureHash({...source,sourceModified:1})).rejects.toThrow(/older project/);
    vi.mocked(nativeBridge.fileExists).mockResolvedValue(false);
    await expect(verifiedPictureHash(source)).rejects.toThrow(/older project/);
    const wav=projectMediaInventory(state()).find(i=>i.uses.some(u=>u.linkedKind==="linked-audio"))!;
    await expect(verifyLinkedRelocation(wav,"C:/copy.wav")).rejects.toThrow(/Rebuild/);
  });
  it("requires compatible timing, visible geometry and audio presence for footage replacement",async()=>{
    await importLinkedVideo("C:/picture.mp4");
    const clip=current(),source=clip.linkedVideo!;
    const silent={...source,hasAudio:false,audioStream:-1};
    expect(()=>validateConform([{...clip,linkedVideo:silent}],silent)).not.toThrow();
    expect(()=>validateConform([clip],silent)).toThrow(/audio channel/);
    expect(()=>validateConform([clip],{...source,duration:1})).toThrow(/shorter/);
    expect(()=>validateConform([clip],{...source,frameRate:{numerator:24,denominator:1}})).toThrow(/frame rate/);
    expect(()=>validateConform([clip],{...source,displayGeometry:{width:90,height:160,sarNumerator:1,sarDenominator:1,rotation:90,fieldOrder:"progressive"}})).toThrow(/dimensions/);
  });
  it("restores the old picture and PCM binding when replacement voice publication fails",async()=>{
    await importLinkedVideo("C:/picture.mp4");const previous=current(),track=state().tracks[0];
    vi.spyOn(nativeBridge,"fileExists").mockResolvedValue(true);
    const filePath="C:/replacement.mp4",video={...metadata(),filePath,sourceSha256:"a".repeat(64),preparedAudioSha256:"b".repeat(64),audioChannels:2};
    vi.mocked(jobs.runProductionTask).mockResolvedValue({...result(),video,filePath:"C:/replacement.wav"});
    const proposal=await inspectFootageReplacement(track.id,previous.id,filePath);
    vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValueOnce(false);
    await expect(applyFootageReplacement(proposal)).rejects.toThrow();
    expect(current()).toBe(previous);expect(state().projectRestoreError).toBeFalsy();
    const calls = vi.mocked(nativeBridge.addPlaybackClip).mock.calls;
    expect(calls[calls.length - 1]).toContain(previous.filePath);
  });
  it("provides separate video and audio rows and retires the audio row after removal", async()=>{
    await importLinkedVideo("C:/picture.mp4");let track=state().tracks[0];expect(getEffectiveTrackHeight(track,80)).toBe(160);
    expect(getTrackAtY(120,[track],[0],80)?.isInClipArea).toBe(true);
    await edit({kind:"audio",removed:true});track=state().tracks[0];expect(getEffectiveTrackHeight(track,80)).toBe(80);
    commandManager.undo();await commandManager.whenIdle();expect(getTrackYPositions(state().tracks,80).totalHeight).toBe(160);
  });
  it("stores crop nondestructively with Undo, validation and project recall",async()=>{
    await importLinkedVideo("C:/picture.mp4");const old=current();const crop={left:.1,top:.2,right:.9,bottom:.8};
    await edit({kind:"crop",crop});expect(current()).toMatchObject({startTime:old.startTime,offset:old.offset,duration:old.duration,filePath:old.filePath,linkedVideo:{crop}});
    expect(parseValidatedProject(JSON.stringify({tracks:state().tracks})).tracks).toMatchObject([{clips:[{linkedVideo:{crop}}]}]);
    commandManager.undo();await commandManager.whenIdle();expect(current()).toEqual(old);commandManager.redo();await commandManager.whenIdle();expect(current().linkedVideo?.crop).toEqual(crop);
    for(const c of [{...fullVideoCrop,left:NaN},{...fullVideoCrop,right:.001},{...fullVideoCrop,top:.9,bottom:.1}])expect(()=>parseVideoCrop(c)).toThrow();
  });
  it("snaps linked gestures to source frames and clamps both rows to the same source bounds",async()=>{
    await importLinkedVideo("C:/picture.mp4",1);const c=current(),fps=30000/1001;
    expect(linkedVideoPlacement(c,"move",.051).start).toBeCloseTo(1+2/fps,10);
    const left=linkedVideoPlacement(c,"left",.2);expect(left.start-1).toBeCloseTo(left.offset,10);expect(left.offset+left.duration).toBeCloseTo(2,10);
    expect(linkedVideoPlacement(c,"right",10).duration).toBe(2);expect(linkedVideoPlacement(c,"move",-100).start).toBe(0);
    expect(()=>linkedVideoPlacement(c,"move",NaN)).toThrow();
  });
  it("routes selected audio Delete to audio removal and picture Delete to segment removal",async()=>{
    await importLinkedVideo("C:/picture.mp4");useDAWStore.setState({selectedLinkedVideoPart:"audio"});state().deleteSelectedClips();await vi.waitFor(()=>expect(current().linkedVideo?.audioRemoved).toBe(true));await commandManager.whenIdle();
    expect(current().linkedVideo?.audioRemoved).toBe(true);expect(current().linkedVideo?.pictureEnabled).toBe(true);
    commandManager.undo();await commandManager.whenIdle();useDAWStore.setState({selectedLinkedVideoPart:"picture"});state().deleteSelectedClips();await vi.waitFor(()=>expect(state().tracks[0].clips).toHaveLength(0));await commandManager.whenIdle();
  });
  it("routes the normal split command through linked publication and preserves crop",async()=>{
    await importLinkedVideo("C:/picture.mp4");await edit({kind:"crop",crop:{...fullVideoCrop,left:.2}});
    state().splitClipAtPosition(current().id,1);await vi.waitFor(()=>expect(state().tracks[0].clips).toHaveLength(2));await commandManager.whenIdle();expect(state().tracks[0].clips[1].linkedVideo?.crop?.left).toBe(.2);
  });
  it("deletes all source-audio segments from the audio header with one Undo",async()=>{
    await importLinkedVideo("C:/picture.mp4");await edit({kind:"split",time:1});const track=state().tracks[0];
    useDAWStore.setState({selectedTrackId:track.id,selectedTrackIds:[track.id],selectedClipIds:[],selectedLinkedVideoPart:"audio"});
    await state().deleteSelectedTracks();expect(state().tracks).toHaveLength(1);expect(state().tracks[0].clips.every(c=>c.muted&&c.linkedVideo?.pictureEnabled)).toBe(true);
    expect(getEffectiveTrackHeight(state().tracks[0],80)).toBe(80);commandManager.undo();await commandManager.whenIdle();expect(state().tracks[0].clips.every(c=>!c.muted)).toBe(true);
  });
  it("imports two videos as two owners, with one shared picture/audio interval per clip", async () => {
    await importLinkedVideo("C:/first.mp4", 3); await state().importExternalMediaAtTimeline({ filePath: "C:/second.mp4", startTime: 7 });
    expect(state().tracks).toHaveLength(2);
    expect(state().tracks.every(t => t.linkedVideoOwner && t.recordSafe && t.clips.length === 1 && t.clips[0].locked)).toBe(true);
    expect(state().tracks.map(t => t.clips[0].startTime)).toEqual([3, 7]);
    expect(nativeBridge.addPlaybackClip).toHaveBeenCalledTimes(2);
    commandManager.undo(); await commandManager.whenIdle(); expect(state().tracks).toHaveLength(1);
    commandManager.redo(); await commandManager.whenIdle(); expect(state().tracks).toHaveLength(2);
  });
  it("tracks the clicked picture/audio owner and preserves the selected eligible split segment", async () => {
    const first = await importLinkedVideo("C:/first.mp4");
    await edit({ kind: "split", time: 1 });
    const [, secondClip] = state().tracks[0].clips;
    const other = await importLinkedVideo("C:/other.mp4");
    state().selectTrack(first, { linkedVideoPart: "picture", linkedClipId: secondClip.id });
    state().selectTrack(first, { linkedVideoPart: "audio" });
    expect(state()).toMatchObject({ selectedTrackIds: [first], selectedClipId: secondClip.id, selectedClipIds: [secondClip.id], selectedLinkedVideoPart: "audio" });
    await editLinkedVideo(first, secondClip.id, { kind: "audio", removed: true });
    state().selectTrack(first, { linkedVideoPart: "audio" });
    expect(state().selectedClipId).toBe(current().id);
    state().selectTrack(other, { linkedVideoPart: "picture" });
    expect(state()).toMatchObject({ selectedTrackIds: [other], selectedClipIds: [state().tracks[1].clips[0].id], selectedLinkedVideoPart: "picture" });
    state().selectTrack(first, { ctrl: true });
    expect(state().selectedTrackIds).toEqual([other, first]);
  });
  it("keeps Undo/Redo usable after reactivating the same project tab", async () => {
    await importLinkedVideo("C:/picture.mp4"); retireProjectActivation();
    await edit({ kind: "placement", start: 4, offset: .5, duration: 1 }); retireProjectActivation();
    commandManager.undo(); await commandManager.whenIdle(); expect(current().startTime).toBe(0);
    commandManager.undo(); await commandManager.whenIdle(); expect(state().tracks).toHaveLength(0);
    commandManager.redo(); await commandManager.whenIdle(); commandManager.redo(); await commandManager.whenIdle(); expect(current()).toMatchObject({ startTime: 4, offset: .5, duration: 1 });
  });
  it("splits picture and audio together and keeps both segments on the same header", async () => {
    await importLinkedVideo("C:/picture.mp4", 3); await edit({ kind: "split", time: 3.75 });
    expect(state().tracks).toHaveLength(1); expect(state().tracks[0].clips.map(c => [c.startTime, c.offset, c.duration])).toEqual([[3, 0, .75], [3.75, .75, 1.25]]);
    expect(state().tracks[0].clips.every(c => c.linkedVideo?.filePath === metadata().filePath && c.locked)).toBe(true);
    commandManager.undo(); await commandManager.whenIdle(); expect(state().tracks[0].clips).toHaveLength(1); commandManager.redo(); await commandManager.whenIdle(); expect(state().tracks[0].clips).toHaveLength(2);
  });
  it("removes and restores audio without deleting picture or original media", async () => {
    await importLinkedVideo("C:/picture.mp4"); const original = current(); await edit({ kind: "audio", removed: true });
    expect(current()).toMatchObject({ filePath: original.filePath, muted: true, linkedVideo: { audioRemoved: true, pictureEnabled: true } });
    expect(nativeBridge.removePlaybackClipById).toHaveBeenCalledWith(state().tracks[0].id, original.id);
    commandManager.undo(); await commandManager.whenIdle(); expect(current()).toEqual(original);
    await edit({ kind: "picture", enabled: false }); expect(current().muted).toBe(false);
  });
  it("retains native audio on picture-only edits and their Undo", async () => {
    await importLinkedVideo("C:/picture.mp4");
    vi.mocked(nativeBridge.addPlaybackClip).mockClear();
    await edit({ kind: "crop", crop: { ...fullVideoCrop, left: .1 } });
    await edit({ kind: "picture", enabled: false });
    commandManager.undo(); await commandManager.whenIdle();
    commandManager.undo(); await commandManager.whenIdle();
    expect(nativeBridge.addPlaybackClip).not.toHaveBeenCalled();
    expect(nativeBridge.removePlaybackClipById).not.toHaveBeenCalled();
    await edit({ kind: "split", time: 1 });
    expect(nativeBridge.addPlaybackClip).toHaveBeenCalledTimes(2);
  });
  it("keeps source audio removed after a rejected restore and permits retry", async () => {
    await importLinkedVideo("C:/picture.mp4");
    await edit({ kind: "audio", removed: true });
    vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValueOnce(false);
    await expect(edit({ kind: "audio", removed: false })).rejects.toThrow(/publication failed/);
    expect(current().linkedVideo?.audioRemoved).toBe(true);
    expect(state().projectRestoreError).toBeFalsy();
    await edit({ kind: "audio", removed: false });
    expect(current().linkedVideo?.audioRemoved).toBe(false);
  });
  it("allows silent video without publishing a phantom audio voice", async () => {
    vi.mocked(jobs.runProductionTask).mockResolvedValue({ ...result(), video: { ...metadata(), hasAudio: false, audioStream: -1, audioRemoved: true } });
    await importLinkedVideo("C:/silent.mp4"); expect(current().muted).toBe(true); expect(nativeBridge.addPlaybackClip).not.toHaveBeenCalled();
    await edit({ kind: "delete" }); expect(state().tracks[0].clips).toHaveLength(0); commandManager.undo(); await commandManager.whenIdle(); expect(current().linkedVideo?.pictureEnabled).toBe(true);
    await expect(edit({ kind: "audio", removed: false })).rejects.toThrow(/no original audio/);
  });
  it("does not publish a partial header when native track/voice creation fails", async () => {
    vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValueOnce(false);
    await expect(importLinkedVideo("C:/picture.mp4")).rejects.toThrow(); expect(state().tracks).toHaveLength(0); expect(commandManager.canUndo()).toBe(false); expect(nativeBridge.removeTrack).toHaveBeenCalled();
  });
  it("restores all old audio after a partly applied split fails", async () => {
    await importLinkedVideo("C:/picture.mp4"); const old = current(); vi.mocked(nativeBridge.addPlaybackClip).mockClear().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(edit({ kind: "split", time: 1 })).rejects.toThrow(); expect(state().tracks[0].clips).toEqual([old]);
    expect(vi.mocked(nativeBridge.addPlaybackClip).mock.calls.slice(-1)[0]?.slice(2, 5)).toEqual([0, 2, 0]); expect(state().projectRestoreError).toBeFalsy();
  });
  it("fails closed when rollback cannot restore the audio graph", async () => {
    await importLinkedVideo("C:/picture.mp4"); vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValue(false);
    await expect(edit({ kind: "placement", start: 1, offset: 0, duration: 2 })).rejects.toThrow(); expect(state().projectRestoreError).toMatch(/rollback/); expect(current().startTime).toBe(0);
  });
  it("rejects a retired project's prepared result before adding a track", async () => {
    vi.mocked(jobs.runProductionTask).mockImplementationOnce(async () => { advanceProjectEpoch(); return result(); });
    await expect(importLinkedVideo("C:/picture.mp4")).rejects.toThrow(/project changed/); expect(nativeBridge.addTrack).not.toHaveBeenCalled();
  });
  it("rejects playback edits, out of source trims and malformed metadata", async () => {
    await importLinkedVideo("C:/picture.mp4"); await expect(edit({ kind: "placement", start: 0, offset: 1, duration: 2 })).rejects.toThrow(/exceeds/);
    useDAWStore.setState({ transport: { ...state().transport, isPlaying: true } }); await expect(edit({ kind: "delete" })).rejects.toThrow(/Stop playback/);
    for (const patch of [{ duration: Infinity }, { frameRate: { numerator: 0, denominator: 1 } }, { hasAudio: false }, { startTimestamp: 86400 }]) expect(() => parseLinkedVideo({ ...metadata(), ...patch })).toThrow();
  });
  it("round trips linked ownership and relinks both original picture and prepared audio", async () => {
    await importLinkedVideo("C:/picture.mp4"); const project = parseValidatedProject(JSON.stringify({ tracks: state().tracks }));
    expect(project.tracks).toMatchObject([{ clips: [{ linkedVideo: metadata() }] }]);
    const relocated = relinkAudioClipPaths(current(), path => "copy/" + path.split("/").pop());
    expect(relocated.filePath).toBe("copy/prepared.wav"); expect(relocated.linkedVideo?.filePath).toBe("copy/picture.mp4");
    for (const patch of [{ locked: false }, { muted: true }, { offset: 2 }, { reversed: true }]) expect(() => parseValidatedProject(JSON.stringify({ tracks: [{ ...state().tracks[0], clips: [{ ...current(), ...patch }] }] }))).toThrow();
  });
  it("blocks audio-only mute, recording, freeze and foreign imports on a video owner", async () => {
    await importLinkedVideo("C:/picture.mp4"); const t = state().tracks[0]; expect(state().toggleClipMute(current().id)).toBe(false);
    state().setTrackRecordSafe(t.id, false); await state().toggleTrackArmed(t.id); expect(state().tracks[0].armed).toBe(false); expect(state().tracks[0].recordSafe).toBe(true);
    expect(await state().toggleSelectedTracksFreeze([t.id])).toBe(false);
    await expect(state().importExternalMediaAtTimeline({ filePath: "C:/other.wav", trackId: t.id, startTime: 0 })).rejects.toThrow(/separate audio track/);
    expect(canTrackAcceptTimelineClip(t, false)).toBe(false);
    expect(resolveTimelinePasteTargets([{ id: "other", type: "audio" }], ["other"], [{ clip: current(), trackId: t.id }])).toEqual([]);
    state().updateTrack(t.id, { type: "instrument", recordSafe: false }); expect(state().tracks[0].type).toBe("audio");
    expect(state().addMIDIClip(t.id, 0)).toBe("");
  });
});
