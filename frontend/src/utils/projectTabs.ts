import type { DAWState } from "../store/useDAWStore";
import { parseValidatedProject } from "./projectValidation";

export const MAX_PROJECT_TABS=8, MAX_TAB_SESSION_BYTES=64*1024*1024;
export interface ProjectTab { id: string; name: string; isActive: boolean; isModified?: boolean; projectPath?: string | null }
const viewKeys=["selectedTrackId","selectedTrackIds","lastSelectedTrackId","selectedClipId","selectedClipIds","selectedRegionIds",
  "selectedNoteIds","timeSelection","scrollX","scrollY","pixelsPerSecond","trackHeight","showClipLauncher"] as const;
export type ProjectTabView=Partial<Pick<DAWState,typeof viewKeys[number]>> & {currentTime?:number;loop?:Pick<DAWState["transport"],"loopEnabled"|"loopStart"|"loopEnd">};
export interface SavedProjectTab { id:string; name:string; projectPath:string|null; isModified:boolean; data:Record<string,unknown>; view:ProjectTabView }
export interface ProjectTabSession { version:1; activeTabId:string; documents:SavedProjectTab[] }
export function projectTabView(state: DAWState): ProjectTabView {
  return {...structuredClone(Object.fromEntries(viewKeys.map(key=>[key,state[key]]))),currentTime:state.transport.currentTime,
    loop:{loopEnabled:state.transport.loopEnabled,loopStart:state.transport.loopStart,loopEnd:state.transport.loopEnd}} as ProjectTabView;
}
function parseView(value:unknown):ProjectTabView {
  if (!value || typeof value!=="object" || Array.isArray(value)) throw new Error("Invalid tab view.");
  const raw=value as Record<string,unknown>, view:Record<string,unknown>={};
  if(raw.loop!==undefined){const loop=raw.loop as ProjectTabView["loop"];if(!loop||typeof loop.loopEnabled!=="boolean"||!Number.isFinite(loop.loopStart)||!Number.isFinite(loop.loopEnd)||loop.loopStart<0||loop.loopEnd<loop.loopStart)throw new Error("Invalid tab loop.");view.loop={loopEnabled:loop.loopEnabled,loopStart:loop.loopStart,loopEnd:loop.loopEnd};}
  for(const key of [...viewKeys,"currentTime"]){
    const entry=raw[key]; if(entry===undefined)continue;
    if(["scrollX","scrollY","pixelsPerSecond","trackHeight","currentTime"].includes(key)){
      if(typeof entry!=="number"||!Number.isFinite(entry)||entry<0||entry>1e9)throw new Error("Invalid tab position/zoom.");
      view[key]=key==="pixelsPerSecond"?Math.max(1,Math.min(1000,entry)):entry;
    }else if(key==="showClipLauncher") {if(typeof entry!=="boolean")throw new Error("Invalid tab view flag.");view[key]=entry;}
    else if(key==="timeSelection") {const range=entry as {start:number;end:number}|null;if(range!==null&&(!range||!Number.isFinite(range.start)||!Number.isFinite(range.end)||range.start<0||range.end<range.start))throw new Error("Invalid tab time selection.");view[key]=entry;}
    else if(key.endsWith("Ids")){if(!Array.isArray(entry)||entry.length>100000||entry.some(id=>typeof id!=="string"||id.length>256))throw new Error("Invalid tab selection.");view[key]=entry;}
    else {if(entry!==null&&(typeof entry!=="string"||entry.length>256))throw new Error("Invalid tab selection.");view[key]=entry;}
  }
  return view as ProjectTabView;
}
export function parseProjectTabSession(json:string):ProjectTabSession {
  if(!json.trim())throw new Error("No usable tab session was found. Save a tab session first, or open your saved project files.");
  if(new TextEncoder().encode(json).byteLength>MAX_TAB_SESSION_BYTES)throw new Error("Tab snapshots exceed the 64 MiB limit. Close or save fewer tabs first.");
  const raw=JSON.parse(json) as ProjectTabSession;
  if(raw?.version!==1||!Array.isArray(raw.documents)||raw.documents.length<1||raw.documents.length>MAX_PROJECT_TABS)throw new Error("Invalid tab session or more than eight projects.");
  const documents=raw.documents.map(tab=>{
    if(!tab||typeof tab.id!=="string"||!/^[a-zA-Z0-9_-]{1,128}$/.test(tab.id)||typeof tab.name!=="string"||tab.name.length>256
      ||typeof tab.isModified!=="boolean"||tab.projectPath!==null&&(typeof tab.projectPath!=="string"||tab.projectPath.length>4096))throw new Error("Invalid project-tab identity.");
    return {...tab,data:parseValidatedProject(JSON.stringify(tab.data)),view:parseView(tab.view)};
  });
  if(new Set(documents.map(tab=>tab.id)).size!==documents.length||!documents.some(tab=>tab.id===raw.activeTabId))throw new Error("Invalid or duplicate active project tab.");
  return {version:1,activeTabId:raw.activeTabId,documents};
}
