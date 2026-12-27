import { nativeBridge, type MissingMediaEntry } from "./NativeBridge";
import { productionLibrary, runProductionTask } from "./productionJobs";
import { mediaPathKey, projectMediaInventory, type ProjectMediaItem } from "../utils/projectMedia";
import type { LinkedVideo } from "../utils/linkedVideo";
import type { DAWState } from "../store/useDAWStore";
import { collectNAMProjectAssetReferences, isNAMRackPluginPath } from "../utils/namProjectState";

export interface LinkedFileIdentity { filePath: string; sourceSha256: string; sourceBytes: number; sourceModified: number; }

export async function identifyLinkedFile(filePath: string, expectedSha256?: string): Promise<LinkedFileIdentity> {
  const raw=await runProductionTask("linkedVideoImport",{filePath,identifyOnly:true,...(expectedSha256?{expectedSha256}:{})});
  if(typeof raw.filePath!=="string" || mediaPathKey(raw.filePath)!==mediaPathKey(filePath) ||
    typeof raw.sourceSha256!=="string" || !/^[a-f0-9]{64}$/.test(raw.sourceSha256) ||
    (expectedSha256 && expectedSha256!==raw.sourceSha256) || typeof raw.sourceBytes!=="number" || !Number.isSafeInteger(raw.sourceBytes) ||
    raw.sourceBytes<=0 || typeof raw.sourceModified!=="number" || !Number.isSafeInteger(raw.sourceModified) || raw.sourceModified<0) {
    throw new Error("The selected file could not be verified.");
  }
  return {filePath:raw.filePath,sourceSha256:raw.sourceSha256,sourceBytes:raw.sourceBytes,sourceModified:raw.sourceModified};
}

export async function verifiedPictureHash(source: LinkedVideo): Promise<string> {
  if(source.sourceSha256)return source.sourceSha256;
  if(await nativeBridge.fileExists(source.filePath)) {
    const current=await identifyLinkedFile(source.filePath);
    if(current.sourceBytes===source.sourceBytes && current.sourceModified===source.sourceModified)return current.sourceSha256;
  }
  throw new Error("This older project has no picture fingerprint and its original is unavailable or changed. Use Replace footage in Video & Export to review this source explicitly.");
}

export async function verifyLinkedRelocation(item: ProjectMediaItem, filePath: string) {
  const pictures=item.uses.filter(use=>use.linkedKind==="linked-picture");
  const audio=item.uses.filter(use=>use.linkedKind==="linked-audio");
  if(!pictures.length && !audio.length)return undefined;
  const hashes=new Set<string>();
  if(pictures.length){
    const originals=new Map(pictures.map(use=>[JSON.stringify([use.linkedSource!.sourceSha256,use.linkedSource!.sourceBytes,use.linkedSource!.sourceModified]),use.linkedSource!]));
    for(const original of originals.values())hashes.add(await verifiedPictureHash(original));
  }
  for(const use of audio){
    const hash=use.linkedSource?.preparedAudioSha256;
    if(!hash)throw new Error("This older project has no fingerprint for the prepared audio. Rebuild it from the original picture.");
    hashes.add(hash);
  }
  if(hashes.size!==1)throw new Error("These segments refer to different saved contents. Repair each imported video in Video & Export.");
  return identifyLinkedFile(filePath,[...hashes][0]);
}

export async function missingProjectAsset(item: ProjectMediaItem, strict=false): Promise<MissingMediaEntry | null> {
  const picture=item.uses.find(use=>use.linkedKind==="linked-picture");
  let exists: boolean, changed=false;
  if(picture && nativeBridge.hasNativeBackend()) {
    const stat=await productionLibrary("linkedPictureStat",{filePath:item.path});
    if(typeof stat.exists!=="boolean")throw new Error("Could not check the saved picture.");
    exists=stat.exists;
    changed=exists && item.uses.some(use=>use.linkedKind==="linked-picture" && (use.linkedSource!.sourceBytes!==stat.sourceBytes || use.linkedSource!.sourceModified!==stat.sourceModified));
  } else {
    const check=nativeBridge.fileExists(item.path);
    exists=await (strict?check:check.catch(()=>true));
  }
  if(exists&&!changed)return null;
  return {path:item.path,kind:picture?"linked-picture":item.uses.some(use=>use.linkedKind==="linked-audio")?"linked-audio":"media",
    ...(changed?{affectedPictureChanged:true}:{}),clipIds:[...new Set(item.uses.flatMap(use=>use.clipId?[use.clipId]:[]))]};
}

// A loaded rack can still play after its drive is disconnected. Restoring
// that graph requires the original files, including both comparison snapshots.
async function requireRackFiles(state: DAWState) {
  const checked = new Set<string>();
  async function check(trackId: string, chain: "input" | "track" | "master",
    effects: { pluginPath?: string; name?: string; instanceId?: string }[]) {
    for (const [fxIndex, effect] of effects.entries()) {
      if (!isNAMRackPluginPath(effect.pluginPath || (chain === "master" ? effect.name : undefined))) continue;
      const rack = await nativeBridge.getBuiltInPluginState({ trackId, chain, fxIndex, instanceId: effect.instanceId });
      if (!rack || typeof rack !== "object") throw new Error("Could not verify NAM Rack files in the active project.");
      for (const { path } of collectNAMProjectAssetReferences(rack, {})) {
        if (checked.has(path)) continue;
        if (!await nativeBridge.fileExists(path)) throw new Error(`Relink the missing NAM Rack file in the active project first: ${path}`);
        checked.add(path);
      }
    }
  }
  for (const track of state.tracks) {
    if (track.inputFxCount) await check(track.id, "input", await nativeBridge.getTrackInputFX(track.id));
    if (track.trackFxCount) await check(track.id, "track", await nativeBridge.getTrackFX(track.id));
  }
  if (state.masterFxCount) await check("", "master", await nativeBridge.getMasterFX());
}

// Restoring a tab or a queued render is strict. A normal project may already
// be open with offline assets that cannot pass that stricter restore. Check
// before replacing the live graph, including files disconnected since Open.
export async function requireRestorableProject(state: DAWState): Promise<void> {
  if (state.tracks.some(track => track.unavailableInstrument || track.unavailableFX?.length)
    || state.unavailableFXStages?.master?.length || state.unavailableFXStages?.monitor?.length)
    throw new Error("The active project has unavailable plug-ins. Restore them or save your work and open a different project first.");
  await requireRackFiles(state);
  const media = projectMediaInventory(state);
  for (let index = 0; index < media.length; index += 8) {
    const batch = await Promise.all(media.slice(index, index + 8).map(item => missingProjectAsset(item, true)));
    const missing = batch.find(entry => entry !== null);
    if (missing) throw new Error(`Relink missing or changed media in the active project first: ${missing.path}`);
  }
}
