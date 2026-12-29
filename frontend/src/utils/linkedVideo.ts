export interface VideoRatio { numerator: number; denominator: number; }
export interface VideoCrop { left: number; top: number; right: number; bottom: number; }
export interface VideoDisplayGeometry {
  width: number; height: number; rotation: 0 | 90 | 180 | 270;
  hdr10?: true;
  sarNumerator: number; sarDenominator: number; fieldOrder: "unknown" | "progressive" | "tt" | "bb" | "tb" | "bt";
}
export const fullVideoCrop: VideoCrop = { left: 0, top: 0, right: 1, bottom: 1 };
export function parseVideoCrop(raw: unknown): VideoCrop {
  const c = raw as VideoCrop;
  if (!c || ![c.left,c.top,c.right,c.bottom].every(n => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1)
    || c.right-c.left < .01-1e-12 || c.bottom-c.top < .01-1e-12) throw new Error("Crop must retain at least 1% of the picture in each dimension.");
  return { left:c.left, top:c.top, right:c.right, bottom:c.bottom };
}

export function editedVideoCrop(raw: VideoCrop, geometry: VideoDisplayGeometry | undefined): VideoCrop {
  const crop = parseVideoCrop(raw);
  if (!geometry?.hdr10 || geometry.width % 2 || geometry.height % 2) return crop;

  const snapAxis = (start: number, end: number, size: number) => {
    const nearest = (position: number) => Math.round(position * size / 2) * 2;
    const minimum = Math.ceil(size / 200) * 2;
    const left = Math.min(size - minimum, nearest(start));
    const right = Math.max(left + minimum, nearest(end));
    return [left / size, right / size];
  };
  const [left, right] = snapAxis(crop.left, crop.right, geometry.width);
  const [top, bottom] = snapAxis(crop.top, crop.bottom, geometry.height);
  return {left, top, right, bottom};
}
export interface LinkedVideo {
  version: 1; filePath: string; sourceBytes: number; sourceModified: number;
  width: number; height: number; frameRate: VideoRatio; timeBase: VideoRatio;
  startTimestamp: number; duration: number; videoStream: number; audioStream: number;
  audioStartTimestamp: number; hasAudio: boolean; audioRemoved: boolean; pictureEnabled: boolean;
  crop?: VideoCrop;
  videoCodec?: string;
  sourceSha256?: string;
  preparedAudioSha256?: string;
  audioChannels?: number;
  displayGeometry?: VideoDisplayGeometry;
}
export type LinkedVideoPart = "picture" | "audio";

export function showsLinkedAudio(clip: { linkedVideo?: LinkedVideo }) {
  return !!clip.linkedVideo?.hasAudio && !clip.linkedVideo.audioRemoved;
}

export function linkedFrameStepTime(clip: { startTime: number; duration: number; offset: number }, rate: VideoRatio,
  timelineTime: number, direction: -1 | 1, sampleRate: number) {
  const fps = rate.numerator / rate.denominator;
  const current = Math.floor((timelineTime - clip.startTime + clip.offset) * fps + 1e-7);
  const target = clip.startTime - clip.offset + (current + direction) / fps;
  // A nearest-sample seek can land in the preceding video frame at e.g. 30000/1001.
  const firstSample = (time: number) => Math.ceil(time * sampleRate - 1e-7);
  const start = firstSample(clip.startTime);
  const end = Math.max(start, firstSample(clip.startTime + clip.duration) - 1);
  return Math.max(start, Math.min(end, firstSample(target))) / sampleRate;
}

export const hasLinkedVideoAudio = (track: { linkedVideoOwner?: boolean; clips?: readonly { linkedVideo?: LinkedVideo }[] }) =>
  !!track.linkedVideoOwner && !!track.clips?.some(showsLinkedAudio);

export function linkedSegmentSelection(
  clips: readonly { id: string; startTime: number; duration: number; linkedVideo?: LinkedVideo }[],
  selection: { selectedClipId: string | null; selectedClipIds: readonly string[] },
  part: LinkedVideoPart, time: number, explicitId?: string,
) {
  const eligible = (clip: typeof clips[number]) => !!clip.linkedVideo && (part === "picture" || showsLinkedAudio(clip));
  const chosen = clips.find(c => eligible(c) && c.id === explicitId)
    ?? clips.find(c => eligible(c) && c.id === selection.selectedClipId && selection.selectedClipIds.includes(c.id))
    ?? clips.find(c => eligible(c) && selection.selectedClipIds.includes(c.id))
    ?? clips.find(c => eligible(c) && c.startTime <= time && time < c.startTime + c.duration)
    ?? clips.find(eligible);
  return { selectedClipId: chosen?.id ?? null, selectedClipIds: chosen ? [chosen.id] : [], selectedLinkedVideoPart: part };
}
export function linkedVideoPlacement(clip: { startTime:number;offset:number;duration:number;linkedVideo?:LinkedVideo }, kind:"move"|"left"|"right", delta:number) {
  if (!clip.linkedVideo || !Number.isFinite(delta)) throw new Error("Invalid linked video gesture.");
  const fps=clip.linkedVideo.frameRate.numerator/clip.linkedVideo.frameRate.denominator, step=1/fps;
  const d=Math.round(delta*fps)/fps;
  if(kind==="move") return {start:Math.max(0,clip.startTime+d),offset:clip.offset,duration:clip.duration};
  if(kind==="left") { const shift=Math.max(-clip.offset,-clip.startTime,Math.min(clip.duration-step,d));return {start:clip.startTime+shift,offset:clip.offset+shift,duration:clip.duration-shift}; }
  return {start:clip.startTime,offset:clip.offset,duration:Math.max(Math.min(step,clip.duration),Math.min(clip.linkedVideo.duration-clip.offset,clip.duration+d))};
}
export const isVideoPath = (path: string) => /\.(mp4|mov|m4v|mkv|avi|webm|wmv|flv|mpeg|mpg)$/i.test(path);
export function parseLinkedVideo(raw: unknown): LinkedVideo {
  if (!raw || typeof raw !== "object") throw new Error("Missing linked video metadata.");
  const v = raw as Record<string, unknown>;
  const n = (key: string, min: number, max: number, integer = false) => {
    const x = v[key]; if (typeof x !== "number" || !Number.isFinite(x) || x < min || x > max || integer && !Number.isInteger(x)) throw new Error(`Invalid video ${key}.`); return x;
  };
  const b = (key: string) => { if (typeof v[key] !== "boolean") throw new Error(`Invalid video ${key}.`); return v[key] as boolean; };
  const ratio = (key: string): VideoRatio => {
    const r = v[key] as VideoRatio;
    if (!r || ![r.numerator, r.denominator].every(x => Number.isInteger(x) && x >= 1 && x <= 1e9)) throw new Error("Invalid video time base.");
    return { numerator: r.numerator, denominator: r.denominator };
  };
  if (v.version !== 1 || typeof v.filePath !== "string" || !v.filePath.trim() || v.filePath.length > 32768) throw new Error("Invalid video source.");
  const result: LinkedVideo = { version: 1, filePath: v.filePath, sourceBytes: n("sourceBytes", 1, 8 * 1024 ** 3, true), sourceModified: n("sourceModified", 0, 1e15, true),
    width: n("width", 1, 8192, true), height: n("height", 1, 8192, true), frameRate: ratio("frameRate"), timeBase: ratio("timeBase"),
    startTimestamp: n("startTimestamp", 0, 86400), duration: n("duration", 1 / 48000, 3600), videoStream: n("videoStream", 0, 1024, true), audioStream: n("audioStream", -1, 1024, true),
    audioStartTimestamp: n("audioStartTimestamp", -86400, 86400), hasAudio: b("hasAudio"), audioRemoved: b("audioRemoved"), pictureEnabled: b("pictureEnabled") };
  const fps = result.frameRate.numerator / result.frameRate.denominator;
  if (v.displayGeometry !== undefined) {
    const g = v.displayGeometry as VideoDisplayGeometry;
    if (!g || ![g.width,g.height].every(x => Number.isInteger(x) && x>=1 && x<=8192)
      || ![g.sarNumerator,g.sarDenominator].every(x => Number.isInteger(x) && x>=1 && x<=1e9)
      || ![0,90,180,270].includes(g.rotation) || !["unknown","progressive","tt","bb","tb","bt"].includes(g.fieldOrder))
      throw new Error("Invalid source display geometry.");
    const squareWidth=result.width*g.sarNumerator/g.sarDenominator, quarterTurn=g.rotation===90||g.rotation===270;
    if ((quarterTurn?g.width:g.height)!==result.height || Math.abs((quarterTurn?g.height:g.width)-squareWidth)>.500000001)
      throw new Error("Inconsistent source display geometry.");
    if (g.hdr10!==undefined && g.hdr10!==true) throw new Error("Invalid HDR10 reference metadata.");
    result.displayGeometry={width:g.width,height:g.height,sarNumerator:g.sarNumerator,sarDenominator:g.sarDenominator,rotation:g.rotation,fieldOrder:g.fieldOrder,...(g.hdr10?{hdr10:true}:{})};
  }
  if(v.crop !== undefined) result.crop=parseVideoCrop(v.crop);
  for (const key of ["sourceSha256","preparedAudioSha256"] as const) {
    const digest=v[key];
    if (digest!==undefined) {
      if(typeof digest!=="string" || !/^[a-f0-9]{64}$/.test(digest)) throw new Error("Invalid linked media identity.");
      result[key]=digest;
    }
  }
  if(v.audioChannels!==undefined)result.audioChannels=n("audioChannels",1,2,true);
  if (v.videoCodec !== undefined) {
    if (typeof v.videoCodec !== "string" || !/^[a-z0-9_]{1,40}$/i.test(v.videoCodec)) throw new Error("Invalid picture codec.");
    result.videoCodec = v.videoCodec;
  }
  if (fps < 1 || fps > 240 || result.startTimestamp + result.duration > 86400 || result.hasAudio !== (result.audioStream >= 0) || !result.hasAudio && !result.audioRemoved) throw new Error("Inconsistent video streams.");
  return result;
}
