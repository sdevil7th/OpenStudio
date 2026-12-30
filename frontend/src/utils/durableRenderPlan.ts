import type { DAWState, RenderJob } from "../store/useDAWStore";
import { joinNativePath } from "./nativePath";
import { reserveUniqueRenderPath, resolveRenderWildcards, type RenderWildcardContext } from "./renderJobPlanning";
import { renderMetadataForFormat } from "./renderMetadata";
import { activeDitherType } from "./renderDither";
export interface DurableOutput { filePath:string; format:string; bits:number; ditherMode:number; metadata:Record<string,string> }
export interface DurablePlan { source:string; startTime:number; endTime:number; outputs:DurableOutput[] }
type RenderRange={start:number;end:number;name?:string};
type PlannedRender={source:string;startTime:number;endTime:number;filePath:string};
export function planDurableRender(options:RenderJob["options"],currentState:DAWState,now=new Date()):DurablePlan[] {
  if(!options.directory||!options.fileName)throw new Error("Choose an output directory and filename.");
  if(options.secondaryOutputEnabled&&options.secondaryOutputFormat===options.format)throw new Error("Secondary output must use a different format.");
  if(options.bounds==="project_regions"&&!(options.regions??currentState.regions).length)throw new Error("The queued render has no project regions.");
  const reservedPaths=new Set<string>();
  const tracks = options.tracks ?? currentState.tracks.map(({ id, name }) => ({ id, name }));
  const regions = options.regions ?? currentState.regions;
  const selectedRegionIds = options.selectedRegionIds ?? currentState.selectedRegionIds;
  const ranges: RenderRange[] = options.bounds === "project_regions" && regions.length > 0
    ? regions.map((region) => ({
        start: region.startTime,
        end: region.endTime,
        name: region.name,
      }))
    : options.bounds === "selected_regions"
      ? regions
          .filter((region) => selectedRegionIds.includes(region.id))
          .map((region) => ({
    start: region.startTime,
    end: region.endTime,
    name: region.name,
          }))
      : [{ start: options.startTime, end: options.endTime }];
  if (ranges.length === 0) {
    throw new Error("The queued render no longer has any selected regions.");
  }

  const renderDate = now;
  const outputPath = (
    context: RenderWildcardContext,
    suffix: string,
    format: string = options.format,
  ) => {
    const desired = joinNativePath(
      options.directory,
      `${resolveRenderWildcards(options.fileName, {
        projectName: options.projectName ?? currentState.projectName,
        ...context,
      }, renderDate)}.${format}`,
    );
    return reserveUniqueRenderPath(desired, suffix, reservedPaths);
  };

  const plannedRenders: PlannedRender[] = [];
  if (options.source === "razor") {
    const razorEdits = options.razorEdits ?? currentState.razorEdits;
    if (razorEdits.length === 0) {
      throw new Error("The queued render has no razor edit areas.");
    }
    razorEdits.forEach((razor, index) => {
      const track = tracks.find((candidate) => candidate.id === razor.trackId);
      plannedRenders.push({
        source: `stem:${razor.trackId}`,
        startTime: razor.start,
        endTime: razor.end,
        filePath: outputPath(
          { trackName: track?.name, index: index + 1 },
          `${track?.name || "track"}-${index + 1}`,
        ),
      });
    });
  } else {
    ranges.forEach((range, rangeIndex) => {
      const regionContext = range.name ? { regionName: range.name } : {};
      if (options.source === "stems") {
        plannedRenders.push({
          source: "master",
          startTime: range.start,
          endTime: range.end,
          filePath: outputPath(
    { index: 0, ...regionContext },
    range.name ? `${range.name}-master-${rangeIndex + 1}` : "master",
          ),
        });
        tracks.forEach((track, index) => {
          plannedRenders.push({
    source: `stem:${track.id}`,
    startTime: range.start,
    endTime: range.end,
    filePath: outputPath(
      { trackName: track.name, index: index + 1, ...regionContext },
      `${track.name}-${index + 1}${range.name ? `-${range.name}-${rangeIndex + 1}` : ""}`,
    ),
          });
        });
      } else if (options.source === "selected_tracks") {
        const selectedTracks = tracks.filter((track) =>
          (options.selectedTrackIds ?? currentState.selectedTrackIds).includes(track.id),
        );
        if (selectedTracks.length === 0) {
          throw new Error("The queued render has no selected tracks.");
        }
        selectedTracks.forEach((track, index) => {
          plannedRenders.push({
    source: `stem:${track.id}`,
    startTime: range.start,
    endTime: range.end,
    filePath: outputPath(
      { trackName: track.name, index: index + 1, ...regionContext },
      `${track.name}-${index + 1}${range.name ? `-${range.name}-${rangeIndex + 1}` : ""}`,
    ),
          });
        });
      } else {
        plannedRenders.push({
          source: options.source,
          startTime: range.start,
          endTime: range.end,
          filePath: outputPath(
    regionContext,
    range.name ? `${range.name}-${rangeIndex + 1}` : "master",
          ),
        });
      }
    });
  }


  if(!plannedRenders.length||plannedRenders.length>64)throw new Error("Queue jobs support at most 64 ranges / 128 output files.");
  const output=(filePath:string,format:string):DurableOutput=>{
    const bits=format==="mp3"?options.mp3Bitrate:format==="ogg"?options.oggQuality:format===options.format?options.bitDepth:options.secondaryOutputBitDepth??options.bitDepth;
    const dither=options.dither&&!["mp3","ogg"].includes(format)&&bits!==32?activeDitherType(options.ditherType??currentState.ditherType):"none";
    return {filePath,format,bits,ditherMode:["none","tpdf","shaped","rpdf","shaped2"].indexOf(dither),metadata:options.metadata?renderMetadataForFormat(options.metadata,format):{}};
  };
  return plannedRenders.map(plan=>{
    if(!Number.isFinite(plan.startTime)||!Number.isFinite(plan.endTime)||plan.startTime<0||plan.endTime<=plan.startTime||plan.endTime-plan.startTime>3600)throw new Error("Queued ranges must be finite and at most one hour each.");
    if(plan.source.startsWith("selected_items")&&!(options.selectedClipIds??currentState.selectedClipIds).length)throw new Error("Select audio clips before queueing selected items.");
    const outputs=[output(plan.filePath,options.format)];
    if(options.secondaryOutputEnabled){const format=options.secondaryOutputFormat??currentState.secondaryOutputFormat;outputs.push(output(reserveUniqueRenderPath(plan.filePath.replace(/\.[^.]+$/,`.${format}`),"secondary",reservedPaths),format));}
    return {source:plan.source,startTime:plan.startTime,endTime:plan.endTime,outputs};
  });
}
