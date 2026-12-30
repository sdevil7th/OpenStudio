import { getProjectEpoch } from "./projectLifetime";

export interface ProjectFXInstance { id:string; trackId:string; chain:string; index:number; path:string; type:string }
let activeEpoch=-1, activeAliases=new Map<string,string>(), activeInstances=new Set<string>();
const historyInstances=new WeakMap<object,Set<string>>();
const capturedHistory=new WeakSet<object>();
function current(){if(activeEpoch!==getProjectEpoch()){activeAliases.clear();activeInstances.clear();activeEpoch=getProjectEpoch();}}
export function activateProjectFXInstances(aliases:Map<string,string>,slots:ProjectFXInstance[]) {activeEpoch=getProjectEpoch();activeAliases=new Map(aliases);activeInstances=new Set(slots.map(slot=>slot.id));}
export function recordProjectFXHistory(command:object){current();historyInstances.set(command,new Set(activeInstances));}
export function projectFXHistoryInstances(commands:object[],slots:ProjectFXInstance[]):Set<string>{
  const result=new Set<string>();
  for(const command of commands){let ids=historyInstances.get(command);if(!capturedHistory.has(command)){ids=new Set([...(ids??[]),...slots.map(slot=>slot.id)]);historyInstances.set(command,ids);capturedHistory.add(command);}for(const id of ids??[])result.add(id);}
  return result;
}
export function restoredProjectFXInstance(id:string):string {
  current();
  return activeAliases.get(id)??id;
}
export function retainProjectFXInstances(aliases:Map<string,string>,slots:ProjectFXInstance[],historyIDs?:Set<string>):Map<string,string> {
  const ids=new Set(slots.map(slot=>slot.id)), next=new Map([...aliases].filter(([key,id])=>ids.has(id)&&(!historyIDs||historyIDs.has(key))));
  for(const id of ids)next.set(id,id);return next;
}
export function remapProjectFXInstances(aliases:Map<string,string>,before:ProjectFXInstance[]|undefined,after:ProjectFXInstance[]):Map<string,string> {
  if(!before)return retainProjectFXInstances(new Map(),after);
  if(before.length!==after.length)throw new Error("The restored FX chain differs from the retained document.");
  const direct=new Map<string,string>();
  for(const old of before){
    const next=after.find(slot=>slot.trackId===old.trackId&&slot.chain===old.chain&&slot.index===old.index);
    if(!next||next.path!==old.path||next.type!==old.type)throw new Error("A restored FX slot changed identity. The previous tab will be retained.");
    direct.set(old.id,next.id);
  }
  const mapped=new Map<string,string>();
  for(const [original,current] of aliases){const next=direct.get(current);if(next)mapped.set(original,next);}
  for(const [original,next] of direct)mapped.set(original,next);
  return retainProjectFXInstances(mapped,after);
}
