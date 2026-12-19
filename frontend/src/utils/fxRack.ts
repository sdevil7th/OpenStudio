export interface RackControl { id:string; min:number; max:number; initial:number; configuration?:boolean }
const labels:Record<string,string>={gainDb:"Gain (dB)",pan:"Balance",gain:"Gain (dB)",delayL:"Left delay (samples)",delayR:"Right delay (samples)",drive:"Drive (dB)",mix:"Wet mix",toneFreq:"Tone cutoff (Hz)",outputGain:"Output level (dB)",threshold:"Threshold (dB)",ratio:"Ratio",attack:"Attack (ms)",release:"Release (ms)",makeupGain:"Makeup gain (dB)",delayTimeL:"Left delay (ms)",delayTimeR:"Right delay (ms)",feedback:"Feedback",rate:"Rate (Hz)",depth:"Depth",brightness:"Brightness",filterCutoff:"Filter cutoff (Hz)",filterQ:"Filter resonance (Q)",attackMs:"Attack (ms)",releaseMs:"Release (ms)",tone:"Tone",body:"Body",tuning:"Tuning (semitones)",ambience:"Room ambience",punch:"Punch",roomSize:"Room size",damping:"Damping",wetLevel:"Wet level",dryLevel:"Dry level",width:"Stereo width"};
["31 Hz","63 Hz","125 Hz","250 Hz","500 Hz","1 kHz","2 kHz","4 kHz","8 kHz","16 kHz"].forEach((frequency,i)=>{labels[`geq${i}`]=`${frequency} gain (dB)`;});
export const rackControlLabel=(id:string)=>labels[id]??id;
const c=(id:string,min:number,max:number,initial:number,configuration=false):RackControl=>({id,min,max,initial,...(configuration?{configuration:true}:{})});
export const RACK_DEVICES=[
 {name:"OpenStudio Gain Phase",instrument:false,controls:[c("gain",-60,24,0),c("delayL",0,2048,0,true),c("delayR",0,2048,0,true)]},
 {name:"OpenStudio Graphic EQ",instrument:false,controls:[...Array.from({length:10},(_,i)=>c(`geq${i}`,-12,12,0)),c("outputGain",-24,12,0)]},
 {name:"OpenStudio Reverb",instrument:false,controls:[c("roomSize",0,1,.5),c("damping",0,1,.5),c("wetLevel",0,1,.33),c("dryLevel",0,1,.7),c("width",0,1,1)]},
 {name:"OpenStudio Saturator",instrument:false,controls:[c("drive",0,30,6),c("mix",0,1,1),c("toneFreq",200,20000,20000),c("outputGain",-12,0,0)]},
 {name:"OpenStudio Compressor",instrument:false,controls:[c("threshold",-60,0,0),c("ratio",1,20,1),c("attack",.1,100,10),c("release",10,2000,100),c("makeupGain",0,36,0),c("mix",0,1,1)]},
 {name:"OpenStudio Delay",instrument:false,controls:[c("delayTimeL",1,2000,250),c("delayTimeR",1,2000,250),c("feedback",0,.95,.4),c("mix",0,1,.5)]},
 {name:"OpenStudio Chorus",instrument:false,controls:[c("rate",.01,20,1),c("depth",0,1,.5),c("mix",0,1,.5)]},
 {name:"OpenStudio Basic Synth",instrument:true,controls:[c("brightness",0,1,.62),c("filterCutoff",20,20000,4000),c("filterQ",.1,10,.707),c("attackMs",1,2000,8),c("releaseMs",10,5000,180),c("outputGain",-36,0,-15)]},
 {name:"OpenStudio Piano",instrument:true,controls:[c("tone",0,1,.58),c("body",0,1,.72),c("releaseMs",80,5000,950),c("outputGain",-36,0,-15)]},
 {name:"OpenStudio Drums",instrument:true,controls:[c("tuning",-12,12,0),c("ambience",0,1,.18),c("punch",0,1,.55),c("outputGain",-36,0,-10)]},
];
export interface RackNode {id:string;name:string;kind:"serial"|"parallel"|"device";gainDb:number;pan:number;bypass:boolean;keyLow:number;keyHigh:number;velocityLow:number;velocityHigh:number;channel:number;children?:RackNode[];device?:string;controls?:Record<string,number>}
export interface RackMapping {nodeId:string;control:string;macro:number;min:number;max:number;curve:number}
export interface RackDocument {version:1;name:string;root:RackNode;macros:Array<{name:string;value:number}>;mappings:RackMapping[]}
export function createRackNode(kind:RackNode["kind"]="serial",device?:string):RackNode{return{id:crypto.randomUUID(),name:kind==="device"?device?.replace("OpenStudio ","")||"Device":kind==="serial"?"Serial":"Parallel",kind,gainDb:0,pan:0,bypass:false,keyLow:0,keyHigh:127,velocityLow:1,velocityHigh:127,channel:0,...(kind==="device"?{device:device||RACK_DEVICES[0].name,controls:{}}:{children:[]})};}
export function createRack():RackDocument{return{version:1,name:"FX Rack",root:createRackNode(),macros:Array.from({length:8},(_,i)=>({name:`Macro ${i+1}`,value:0})),mappings:[]};}
const finite=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max;
const num=(v:unknown,min:number,max:number)=>{if(!finite(v,min,max))throw new Error("Rack value is outside its supported range.");return v;};
const integer=(v:unknown,min:number,max:number)=>{const n=num(v,min,max);if(!Number.isInteger(n))throw new Error("Rack ranges require whole numbers.");return n;};
const label=(v:unknown,max:number)=>{if(typeof v!=="string"||!v.trim()||v.length>max)throw new Error("Invalid rack name.");return v;};
const object=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=="object"||Array.isArray(v))throw new Error("Invalid rack document.");return v as Record<string,unknown>;};
export function rackNodes(root:RackNode):RackNode[]{return[root,...(root.children??[]).flatMap(rackNodes)];}
export function rackControls(node:RackNode):RackControl[]{return[c("gainDb",-60,12,0),c("pan",-1,1,0),...(RACK_DEVICES.find(d=>d.name===node.device)?.controls??[])];}
export function parseRack(value:unknown):RackDocument{
 const doc=object(value);if(doc.version!==1)throw new Error("Unsupported rack version.");let devices=0;const ids=new Map<string,RackNode>();const seen=new WeakSet<object>();
 const node=(raw:unknown,depth:number):RackNode=>{const v=object(raw);if(depth>4||ids.size>=32||seen.has(v))throw new Error("Rack supports 32 nodes, 16 devices and five levels without cycles.");seen.add(v);const id=label(v.id,128);if(ids.has(id))throw new Error("Rack node IDs must be unique.");const kind=v.kind;if(kind!=="serial"&&kind!=="parallel"&&kind!=="device")throw new Error("Invalid rack routing.");
  const n:RackNode={id,name:label(v.name,80),kind,gainDb:num(v.gainDb,-60,12),pan:num(v.pan,-1,1),bypass:v.bypass as boolean,keyLow:integer(v.keyLow,0,127),keyHigh:integer(v.keyHigh,0,127),velocityLow:integer(v.velocityLow,1,127),velocityHigh:integer(v.velocityHigh,1,127),channel:integer(v.channel,0,16)};
  if(typeof v.bypass!=="boolean"||n.keyHigh<n.keyLow||n.velocityHigh<n.velocityLow)throw new Error("Invalid rack layer range.");ids.set(id,n);
  if(kind==="device"){const device=RACK_DEVICES.find(d=>d.name===v.device);if(!device||++devices>16)throw new Error("Unsupported or too many rack devices.");n.device=device.name;n.controls={};for(const [id,value]of Object.entries(object(v.controls))){const control=device.controls.find(c=>c.id===id);if(!control)throw new Error("Unknown rack device control.");n.controls[id]=num(value,control.min,control.max);}}
  else{if(!Array.isArray(v.children)||v.children.length>8||kind==="parallel"&&!v.children.length)throw new Error("Containers support up to eight children; parallel needs at least one.");n.children=v.children.map(child=>node(child,depth+1));}return n;
 };
 const root=node(doc.root,0);if(!Array.isArray(doc.macros)||doc.macros.length!==8||!Array.isArray(doc.mappings)||doc.mappings.length>64)throw new Error("Rack supports eight macros and 64 assignments.");
 const targets=new Set<string>();const mappings=doc.mappings.map(raw=>{const v=object(raw),nodeId=label(v.nodeId,128),control=label(v.control,80),n=ids.get(nodeId),target=n&&rackControls(n).find(c=>c.id===control&&!c.configuration);const key=nodeId+":"+control;
  if(!target||targets.has(key))throw new Error("Macro targets must exist and have one owner. Delay configuration cannot be automated.");targets.add(key);return{nodeId,control,macro:integer(v.macro,0,7),min:num(v.min,target.min,target.max),max:num(v.max,target.min,target.max),curve:num(v.curve,.25,4)};
 });
 return{version:1,name:label(doc.name,80),root,macros:doc.macros.map(raw=>{const v=object(raw);return{name:label(v.name,40),value:num(v.value,0,1)};}),mappings};
}
// JUCE MemoryBlock uses a byte-count prefix and low-order bits first. The
// ordinary browser Base64 codec only applies to older frontend fixture data.
const memoryBlockAlphabet = ".ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+";
const maxRackStateLength = 1_500_000;

export function encodeRack(doc: RackDocument): string {
  const bytes = new TextEncoder().encode(JSON.stringify(parseRack(doc)));
  let encoded = `${bytes.length}.`, pending = 0, bits = 0;
  for (const byte of bytes) {
    pending |= byte << bits;
    bits += 8;
    while (bits >= 6) {
      encoded += memoryBlockAlphabet[pending & 63];
      pending >>= 6;
      bits -= 6;
    }
  }
  return bits ? encoded + memoryBlockAlphabet[pending] : encoded;
}

function decodeRackState(state: string): Uint8Array {
  if (!state || state.length > maxRackStateLength) throw new Error("Rack state is unavailable or oversized. Use the current desktop app.");
  const separator = state.indexOf(".");
  if (separator === -1) return Uint8Array.from(atob(state), character => character.charCodeAt(0));

  const prefix = state.slice(0, separator);
  const size = Number(prefix);
  const start = separator + 1;
  if (!/^(?:0|[1-9][0-9]{0,7})$/.test(prefix) || state.length - start !== Math.ceil(size * 8 / 6)) {
    throw new Error("Invalid native rack state length.");
  }
  const bytes = new Uint8Array(size);
  let pending = 0, bits = 0, next = 0;
  for (let i = start; i < state.length; i++) {
    const value = memoryBlockAlphabet.indexOf(state[i]);
    if (value < 0) throw new Error("Invalid native rack state character.");
    pending |= value << bits;
    bits += 6;
    if (bits >= 8) {
      bytes[next++] = pending & 255;
      pending >>= 8;
      bits -= 8;
    }
  }
  if (pending !== 0) throw new Error("Invalid native rack state padding.");
  return bytes;
}

export function decodeRack(state: string): RackDocument {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(decodeRackState(state));
  return parseRack(JSON.parse(text));
}
export const rackHasInstrument=(doc:RackDocument)=>rackNodes(doc.root).some(n=>RACK_DEVICES.find(d=>d.name===n.device)?.instrument);
export function removeRackNode(doc:RackDocument,id:string){const next=structuredClone(doc);const remove=(n:RackNode)=>{n.children=n.children?.filter(child=>child.id!==id);n.children?.forEach(remove);};remove(next.root);const ids=new Set(rackNodes(next.root).map(n=>n.id));next.mappings=next.mappings.filter(m=>ids.has(m.nodeId));return next;}
