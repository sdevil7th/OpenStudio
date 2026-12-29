import { nativeBridge } from "./NativeBridge";
import { useDAWStore } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { getProjectEpoch } from "../utils/projectLifetime";
import { restoredProjectFXInstance } from "../utils/projectFXInstances";
import { decodeRack,encodeRack,parseRack,rackHasInstrument,type RackDocument } from "../utils/fxRack";
import { getFXChainSlots,notifyFXChainChanged,type FXChainType } from "../utils/fxChain";
import { pluginAutomationParamId,automationParameterMetadata } from "../store/automationParams";

export interface RackAddress {trackId:string;chain:FXChainType;fxIndex:number;instanceId?:string}
let pending:Promise<unknown>=Promise.resolve();
const enqueue=<T,>(work:()=>Promise<T>):Promise<T>=>{const result=pending.then(work,work);pending=result.catch(()=>undefined);return result;};
export class RackSession {
 private epoch=getProjectEpoch();
 constructor(readonly address:RackAddress){}
 current(){return this.epoch===getProjectEpoch();}
 private async route(){if(!this.current())throw new Error("The project changed.");const slots=await getFXChainSlots(this.address.trackId,this.address.chain);if(!this.current())throw new Error("The project changed.");const slot=this.address.instanceId?slots.find(s=>s.instanceId===restoredProjectFXInstance(this.address.instanceId!)):slots[this.address.fxIndex];if(!slot||slot.name!=="OpenStudio FX Rack"||(!this.address.instanceId&&slot.index!==this.address.fxIndex))throw new Error("The rack was removed or replaced. Reopen its editor.");return slot.index as number;}
 private editable(){const s=useDAWStore.getState(),track=s.tracks.find(t=>t.id===this.address.trackId);if(!this.current()||s.isProjectLoading||s.transport.isRecording||s.globalLocked||s.automationRecoveryBusy||track?.frozen)throw new Error("Stop recording and unlock/unfreeze the destination before editing a rack.");}
 private async operation(operation:string,payload:unknown=null){if(!this.current())throw new Error("The project changed.");const address=this.address.instanceId?{...this.address,instanceId:restoredProjectFXInstance(this.address.instanceId)}:this.address;const result=await nativeBridge.fxRackOperation(address,operation,payload);if(!this.current())throw new Error("The project changed.");if(!result?.success)throw new Error(result?.error||"The rack operation failed.");return result;}
 private async state(_index:number){return (await this.operation("read")).state??"";}
 private async restore(_index:number,state:string){this.editable();await this.operation("apply",state);if(!this.current())throw new Error("The project changed.");useDAWStore.setState({isModified:true});notifyFXChainChanged({trackId:this.address.trackId,chainType:this.address.chain});}
 async read(){return enqueue(async()=>decodeRack(await this.state(await this.route())));}
 async values(){return enqueue(async()=>{await this.route();return (await this.operation("values")).values??Array(8).fill(0);});}
 async apply(value:RackDocument,preserveMacros=true){return enqueue(async()=>{this.editable();if(useDAWStore.getState().transport.isPlaying)throw new Error("Stop playback before applying rack routing or presets. Macros remain live.");const index=await this.route(),before=await this.state(index);if(!this.current())return false;const previous=decodeRack(before),doc=parseRack(value),track=useDAWStore.getState().tracks.find(t=>t.id===this.address.trackId);
  if(rackHasInstrument(doc)&&(this.address.chain!=="track"||!track||track.type!=="instrument"&&track.type!=="midi"))throw new Error("Instrument layers require a MIDI or Instrument track's Track FX chain.");
  if(preserveMacros)doc.macros.forEach((m,i)=>{m.value=previous.macros[i].value;});const after=encodeRack(doc);if(encodeRack(previous)===after)return false;await this.restore(index,after);
  const replay=(state:string)=>enqueue(async()=>{if(!this.current())return false;const daw=useDAWStore.getState();if(daw.transport.isPlaying&&!daw.transport.isRecording)await daw.stop();if(!this.current())return false;await this.restore(await this.route(),state);return true;});
  commandManager.push({type:"FX_RACK_EDIT",description:"Edit FX rack routing and assignments",timestamp:Date.now(),execute:()=>replay(after),undo:()=>replay(before)});useDAWStore.setState({canUndo:commandManager.canUndo(),canRedo:commandManager.canRedo()});return true;
 });}
 async macro(macro:number,value:number){return enqueue(async()=>{this.editable();if(!Number.isInteger(macro)||macro<0||macro>7||!Number.isFinite(value)||value<0||value>1)throw new Error("Invalid macro value.");const index=await this.route();const params=(await this.operation("parameters")).parameters??[],parameter=params.find(p=>p.hostParamId===`macro${macro+1}`);if(!parameter)throw new Error("The macro parameter is unavailable.");const before=parameter.value;if(before===value)return;
  const write=async(v:number)=>{this.editable();await this.route();await this.operation("macro",{macro,value:v});if(this.current())useDAWStore.setState({isModified:true});};
  const state=useDAWStore.getState(),id=parameter.automationId??pluginAutomationParamId(this.address.chain==="input",index,parameter.index);state.beginAutomationParamTouch(this.address.trackId,id);
  try{await write(value);if(this.current())useDAWStore.getState().setAutomationWriteValue(this.address.trackId,id,value);}finally{if(this.current())useDAWStore.getState().endAutomationParamTouch(this.address.trackId,id);}
  if(!this.current())return;const replay=(v:number)=>enqueue(async()=>{if(!this.current())return false;await write(v);return true;});commandManager.push({type:"FX_RACK_MACRO",description:`Set rack Macro ${macro+1}`,timestamp:Date.now(),execute:()=>replay(value),undo:()=>replay(before)});useDAWStore.setState({canUndo:commandManager.canUndo(),canRedo:commandManager.canRedo()});
 });}
 async automate(macro:number){this.editable();const index=await this.route(),params=(await this.operation("parameters")).parameters??[];if(!this.current())return;const p=params.find(p=>p.hostParamId===`macro${macro+1}`);if(!p)throw new Error("The macro parameter is unavailable.");const id=p.automationId??pluginAutomationParamId(this.address.chain==="input",index,p.index),state=useDAWStore.getState();if(this.address.chain==="master"){if(!p.automationId)throw new Error("Stable master automation is unavailable.");state.addMasterAutomationLane(id,p.name,automationParameterMetadata(p));}else state.addAutomationLane(this.address.trackId,id,p.name,automationParameterMetadata(p));}
}
