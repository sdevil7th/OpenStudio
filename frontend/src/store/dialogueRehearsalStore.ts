import { create } from "zustand";
import { getProjectActivation } from "../utils/projectLifetime";
export const useDialogueRehearsal = create<{active:boolean;activation:number;cueId:string;phase:string;error:string}>(()=>({active:false,activation:-1,cueId:"",phase:"Stopped",error:""}));
export const isDialogueRehearsalActive=()=>{const s=useDialogueRehearsal.getState();return s.active&&s.activation===getProjectActivation();};
