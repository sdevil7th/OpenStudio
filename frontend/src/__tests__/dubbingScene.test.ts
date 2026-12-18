import {describe,expect,it} from "vitest";
import {createDefaultTrack,type AudioClip} from "../store/useDAWStore";
import {emptyProductionDocument,parseProductionDocument} from "../utils/productionDocument";
import {captionCues,revisionMatches} from "../utils/dialogueVariants";
import {importScriptRows,parseDialogueCsv} from "../utils/dialogueCsv";
import {deliveryAudio,parsePlacement} from "../utils/dialoguePlacement";
import {parseValidatedProject} from "../utils/projectValidation";

const script='speaker,start,end,source,language,target,targetLanguage\nMira,1,3,"Meet me, Mira.",en,Rendez-vous.,fr\nRavi,2,4,Which platform?,en,Quel quai ?,fr';
const doc=()=>parseProductionDocument(importScriptRows(emptyProductionDocument(),parseDialogueCsv(script)));
describe("language-specific scene delivery",()=>{
 it("links overlapping CSV lines independently, retains their speakers and excludes superseded revisions and lyrics",()=>{
   const original=doc(),first=original.cues.find(c=>c.translation)!,source=original.cues.find(c=>c.id===first.translation!.source.id)!;
   const cues=[...original.cues,{...first,id:"old",text:"Superseded",translation:{...first.translation!,selected:false}},
     {...source,id:"lyric",kind:"lyric" as const,dialogue:undefined,text:"Song"}];
   expect(original.version).toBe(2);expect(first.dialogue?.characterId).toBe(source.dialogue?.characterId);
   expect(captionCues(cues,"fr").map(c=>c.text)).toEqual(["Rendez-vous.","Quel quai ?"]);
   expect(captionCues(cues,"@lyrics").map(c=>c.text)).toEqual(["Song"]);
   expect(()=>parseProductionDocument({...original,cues:cues.filter(c=>c.id!==source.id)})).toThrow(/Unlink/);
   expect(()=>parseProductionDocument({...original,cues:[...original.cues,{...first,id:"duplicate"}]})).toThrow(/one translation/);
   const edited=cues.map(c=>c===source?{...c,text:"New line"}:c);
   expect(revisionMatches(edited.find(c=>c.id===source.id),first.translation!)).toBe(false);
   expect(()=>captionCues(edited,"fr")).toThrow(/Review/);
   expect(parseDialogueCsv(script.replace("Which platform?",'"Which\nplatform?"'))[1].source).toContain("\n");
 });
 it("admits only current approved placements and a declared bed, with an explicit partial preview",()=>{
   const document=doc(), actor=createDefaultTrack("actor","Voices"),bed=createDefaultTrack("bed","Music");
   const french=captionCues(document.cues,"fr");
   french.forEach((c,i)=>{
     const voice={id:"v"+i,name:"Voice",filePath:i+".wav",rights:"self" as const,evidence:"Fixture"};
     document.voices.push(voice);
     const take={id:"t"+i,voiceId:voice.id,label:"Reading",duration:1,offset:.1};
     c.voiceId=voice.id;c.dialogue={...c.dialogue!,status:"approved",takes:[take],accepted:{takeId:take.id,text:c.text,start:c.start,end:c.end,language:c.dialogue!.language,characterId:c.dialogue!.characterId}};
     actor.clips.push({id:"p"+i,filePath:voice.filePath,startTime:c.start,duration:1,offset:.1,dialoguePlacement:{clipId:"p"+i,cueId:c.id,takeId:take.id,voiceId:voice.id,start:c.start,offset:.1,duration:1},
       name:"Line",volumeDB:0,fadeIn:0,fadeOut:0,color:"red"} satisfies AudioClip);
   });
   actor.clips.push({...actor.clips[0],id:"independent"});
   bed.clips.push({...actor.clips[0],id:"music",dialoguePlacement:undefined,filePath:"music.wav",startTime:0,duration:5});
   const tracks=[actor,bed];
   const route=(partial=false)=>deliveryAudio(tracks,document.cues,document.voices,"fr",["bed"],0,5,partial);
   expect(route().items.map(i=>i.clipId)).toEqual(["p0","p1","music"]);
   expect(parsePlacement(actor.clips[2].dialoguePlacement,"independent")).toBeUndefined();
   expect(parseValidatedProject(JSON.stringify({tracks,productionDocument:document})).productionDocument).toEqual(document);
   french[0].start+=.1;french[0].dialogue!.accepted!.start=french[0].start;
   expect(()=>route()).toThrow(/place/);expect(route(true).items.map(i=>i.clipId)).toEqual(["p1","music"]);
   expect(route(true).missing).toContain(french[0].text);
 });
});
