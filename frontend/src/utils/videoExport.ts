import { captionRange } from "./dialogueVariants";
import { deliveryAudio } from "./dialoguePlacement";
import type { VocalSource } from "./productionDocument";
import type { Track } from "../store/useDAWStore";
import { exportSubtitles, type LyricCue } from "./productionDocument";
import { fullVideoCrop, parseLinkedVideo, type LinkedVideo } from "./linkedVideo";

export function supportedCopyCodec(codec: string) {
  return ["h264","hevc","mpeg4"].includes(codec);
}

export function copyablePicture(tracks: Track[], start: number, end: number) {
  const enabled = tracks.flatMap(track => track.linkedVideoOwner
    ? track.clips.filter(clip => clip.linkedVideo?.pictureEnabled)
    : []);
  const intersecting = enabled.filter(clip => clip.startTime < end && clip.startTime + clip.duration > start);
  const clip = intersecting.length === 1 ? intersecting[0] : enabled.length === 1 ? enabled[0] : undefined;
  const video = clip?.linkedVideo;
  if (!clip || !video || video.startTimestamp !== 0 || clip.offset !== 0 || Math.abs(clip.duration-video.duration)>1/48000)
    return null;
  const crop = video.crop;
  if (crop && (crop.left!==0 || crop.top!==0 || crop.right!==1 || crop.bottom!==1)) return null;
  if (enabled.some(other => other !== clip && other.startTime < clip.startTime+clip.duration && other.startTime+other.duration > clip.startTime)) return null;
  if (!supportedDeliveryRate(video) || (video.videoCodec && !supportedCopyCodec(video.videoCodec))) return null;
  return {start:clip.startTime,end:clip.startTime+clip.duration,video};
}

export function supportedDeliveryRate(video: LinkedVideo) {
  const {numerator,denominator} = video.frameRate;
  return numerator <= 60000 && denominator <= 1001 && numerator/denominator >= 1 && numerator/denominator <= 60;
}

// Keep the user's edit range for switching back to encode mode. In copy mode
// validation, audition and publication must all use the full source bounds.
export function videoDeliveryRange(tracks: Track[], mode: VideoExportOptions["pictureMode"], start: number, end: number) {
  const copySource = copyablePicture(tracks, start, end);
  const range = mode === "copy" && copySource ? copySource : {start, end};
  return {copySource, start: range.start, end: range.end};
}

export function supportedEncodedCanvas(width:number,height:number,duration:number,fps:number) {
  const long=Math.max(width,height),short=Math.min(width,height);
  if (![width,height].every(n=>Number.isInteger(n)&&n>=16&&n%2===0) || long>3840 || short>2160) return false;
  return (long<=1920 && short<=1080) || (duration<=60 && fps<=30);
}

export function supportedHdr10Canvas(width: number, height: number, duration: number, fps: number) {
  return supportedEncodedCanvas(width, height, duration, fps)
    && Math.max(width, height) <= 1920 && Math.min(width, height) <= 1080
    && duration <= 60 && fps <= 30;
}

export function hdr10EditedPictureIssue(
  pictures: readonly { video: LinkedVideo; start: number; duration: number }[], start: number, end: number,
) {
  const source = pictures[0]?.video;
  if (!source?.displayGeometry?.hdr10 || pictures.some(({ video }) =>
    !video.displayGeometry?.hdr10 || video.filePath !== source.filePath || video.videoStream !== source.videoStream
      || video.sourceBytes !== source.sourceBytes || video.sourceModified !== source.sourceModified
  )) return "Choose a range with edited picture from one HDR10 source.";

  let covered = start;
  for (const segment of [...pictures].sort((a, b) => a.start - b.start)) {
    const { video } = segment;
    const g = video.displayGeometry;
    if (!g || g.fieldOrder !== "progressive" || g.rotation !== 0 || g.sarNumerator !== g.sarDenominator)
      return "Edited HDR10 needs progressive, unrotated picture with square pixels.";
    const crop = video.crop ?? fullVideoCrop;
    const [left, top, right, bottom] = [
      g.width * crop.left, g.height * crop.top, g.width * crop.right, g.height * crop.bottom,
    ].map(Math.round);
    if ([left, top, right, bottom].some(n => n % 2 !== 0) || left >= right || top >= bottom)
      return "Adjust the HDR10 crop to even source-pixel positions and dimensions.";
    if (segment.start > covered + 1e-8 && covered < end - 1e-8)
      return "Choose an HDR10 range without picture gaps or tail.";
    covered = Math.max(covered, segment.start + segment.duration);
  }
  if (covered < end - 1e-8) return "Choose an HDR10 range without picture gaps or tail.";
}

export interface VideoExportOptions {
  parent: string; name: string; start: number; end: number;
  format: "mp4" | "mkv"; pictureMode: "encode" | "copy";
  videoCodec?: "h264" | "mpeg4";
  colorMode?: "hdr10";
  fpsNumerator: number; fpsDenominator: number; width: number; height: number;
  stemIds: string[]; subtitles: boolean; captionScope?: string; additionalCaptions?: string[];
  audioLanguage?: string; bedTrackIds?: string[]; partialPreview?: boolean;
}
export function planVideoExport(tracks: Track[], cues: LyricCue[], options: VideoExportOptions, voices: VocalSource[] = []) {
  const o = options, fps = o.fpsNumerator / o.fpsDenominator;
  if (o.colorMode !== undefined && (o.colorMode !== "hdr10" || o.pictureMode !== "encode" || o.format !== "mkv"))
    throw new Error("Edited HDR10 requires lossless Matroska.");
  if (o.videoCodec!==undefined&&o.videoCodec!=="h264"&&o.videoCodec!=="mpeg4") throw new Error("Choose a supported video codec.");
  if(o.format==="mkv"&&o.videoCodec!==undefined)throw new Error("Matroska uses FFV1; MP4 codec controls do not apply.");
  if (!o.parent.trim() || !/^[\w -]{1,80}$/.test(o.name) || o.name.endsWith(" ")) throw new Error("Choose a destination and a new delivery folder name using letters, numbers, spaces, - or _.");
  if (![o.start,o.end,fps].every(Number.isFinite) || o.start < 0 || o.end > 86400 || o.end <= o.start || o.end-o.start > (o.pictureMode==="copy"?3600:1800) || fps < 1 || fps > 60
    || ![o.fpsNumerator,o.fpsDenominator,o.width,o.height].every(Number.isInteger) || o.fpsNumerator<1 || o.fpsNumerator>60000 || o.fpsDenominator<1 || o.fpsDenominator>1001
    || (o.pictureMode==="encode" ? !supportedEncodedCanvas(o.width,o.height,o.end-o.start,fps)
      : o.width<1 || o.width>8192 || o.height<1 || o.height>8192)) throw new Error("Choose up to 30 minutes of edited picture or one hour of original-picture copy, and 1–60 fps. Encoded canvases above Full HD support up to 3840×2160 in either orientation for 60 seconds at up to 30 fps.");
  // Same precedence as LinkedVideoPlayback: upper track, last overlapping clip.
  const pictures = tracks.filter(t=>t.linkedVideoOwner).flatMap(t=>[...t.clips].reverse().flatMap(c=>{
    if (!c.linkedVideo?.pictureEnabled || c.startTime >= o.end || c.startTime+c.duration <= o.start) return [];
    const v = parseLinkedVideo(c.linkedVideo);
    return [{...v,start:c.startTime,offset:c.offset,duration:c.duration,sourceDuration:v.duration}];
  }));
  if (!pictures.length || pictures.length > 256) throw new Error("Choose a range containing 1–256 enabled linked picture segments.");
  if (o.colorMode === "hdr10") {
    if (!supportedHdr10Canvas(o.width, o.height, o.end - o.start, fps))
      throw new Error("Edited HDR10 supports up to Full HD, 30 fps and 60 seconds.");
    const issue = hdr10EditedPictureIssue(pictures.map(p => ({ video: p, start: p.start, duration: p.duration })), o.start, o.end);
    if (issue) throw new Error(issue);
  } else if (o.pictureMode === "encode" && pictures.some(p => p.displayGeometry?.hdr10))
    throw new Error("Choose HDR10 Matroska for edited HDR10 picture.");
  if (o.pictureMode === "copy") {
    const p = pictures[0], crop = p.crop;
    if (pictures.length !== 1 || o.format !== "mp4" || (p.videoCodec && !supportedCopyCodec(p.videoCodec)) || p.startTimestamp !== 0 || p.offset !== 0 || Math.abs(p.start-o.start)>1e-7 || Math.abs(p.duration-p.sourceDuration)>1/48000
      || Math.abs(o.end-o.start-p.duration)>1/48000 || crop && (crop.left!==0||crop.top!==0||crop.right!==1||crop.bottom!==1)
      || Math.abs(p.frameRate.numerator/p.frameRate.denominator-fps)>1e-7) throw new Error("Copy needs one complete, uncropped picture at its original frame rate, zero source PTS and no tail. Choose encoding for edits.");
  }
  if (new Set(o.stemIds).size !== o.stemIds.length || o.stemIds.length > 16 || o.stemIds.some(id=>!tracks.some(t=>t.id===id))) throw new Error("Choose at most 16 existing track stems.");
  const frames = Math.ceil((o.end-o.start)*fps-1e-7), duration = frames/fps;
  if(o.audioLanguage && o.stemIds.length)throw Error("Track stems include the arrangement. Clear them for target-language delivery.");
  const selection=o.audioLanguage?deliveryAudio(tracks,cues,voices,o.audioLanguage,o.bedTrackIds??[],o.start,o.end,o.partialPreview):undefined;
  const captions=(scope?:string)=>{
    const partialDub = !!o.partialPreview && !!selection && scope === o.audioLanguage;
    const selected = scope ? captionRange(cues,scope,o.start,o.end,partialDub).lines
      : cues.filter(c=>c.end>o.start&&c.start<o.end);
    const clipped=selected.filter(c=>!partialDub || selection?.selectedCueIds.has(c.id))
      .map(c=>({...c,start:Math.max(0,c.start-o.start),end:Math.min(o.end,c.end)-o.start}));
    return clipped.length?exportSubtitles(clipped):"";
  };
  const captionScope=o.captionScope || o.audioLanguage;
  const subtitles=o.subtitles?captions(captionScope):"";
  const sidecars=o.subtitles?(o.additionalCaptions??[]).filter(scope=>scope!==captionScope).map(scope=>({scope,text:captions(scope)})).filter(s=>s.text):[];
  const {stemIds: _ids, subtitles: _subtitles, ...settings} = o;
  return {
    ...settings, ...(o.subtitles && captionScope ? {captionScope} : {}),
    ...(sidecars.length ? {sidecars} : {}),
    ...(selection ? {deliveryItems:selection.items, missingLineCount:selection.missing.length} : {}),
    pictures, stems:o.stemIds.map(id=>({id,name:tracks.find(t=>t.id===id)!.name})), subtitles, frames, duration,
  };
}
