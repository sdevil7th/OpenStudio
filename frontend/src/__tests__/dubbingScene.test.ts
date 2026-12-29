import {describe,expect,it} from "vitest";
import {createDefaultTrack,type AudioClip} from "../store/useDAWStore";
import {emptyProductionDocument,parseProductionDocument} from "../utils/productionDocument";
import {captionCues,revisionMatches,sourceRevision} from "../utils/dialogueVariants";
import {importScriptRows,parseDialogueCsv} from "../utils/dialogueCsv";
import {deliveryAudio,parsePlacement} from "../utils/dialoguePlacement";
import {parseValidatedProject} from "../utils/projectValidation";
import {planVideoExport,videoDeliveryRange,type VideoExportOptions} from "../utils/videoExport";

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
 function placedScene(){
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
   const picture=createDefaultTrack("video","Video");
   picture.linkedVideoOwner=true;
   picture.clips.push({...bed.clips[0],id:"picture",offset:0,linkedVideo:{
     version:1,filePath:"C:/station.mp4",sourceBytes:100,sourceModified:1000,width:160,height:90,
     frameRate:{numerator:25,denominator:1},timeBase:{numerator:1,denominator:1000},
     startTimestamp:0,duration:5,videoStream:0,audioStream:1,audioStartTimestamp:0,
     hasAudio:true,audioRemoved:false,pictureEnabled:true,videoCodec:"h264",
   }});
   const plan=(settings:Partial<VideoExportOptions>={})=>planVideoExport([...tracks,picture],document.cues,{
     parent:"C:/delivery",name:"Station",start:0,end:5,format:"mp4",pictureMode:"encode",
     fpsNumerator:25,fpsDenominator:1,width:160,height:90,stemIds:[],audioLanguage:"fr",
     subtitles:true,captionScope:"fr",...settings,
   },document.voices);
   return {document,actor,tracks,french,route,picture,plan};
 }
 it("admits only current approved placements and a declared bed, with an explicit partial preview",()=>{
   const {document,actor,tracks,french,route}=placedScene();
   expect(route().items.map(i=>i.clipId)).toEqual(["p0","p1","music"]);
   expect(parsePlacement(actor.clips[2].dialoguePlacement,"independent")).toBeUndefined();
   expect(parseValidatedProject(JSON.stringify({tracks,productionDocument:document})).productionDocument).toEqual(document);
   french[0].start+=.1;french[0].dialogue!.accepted!.start=french[0].start;
   expect(()=>route()).toThrow(/place/);expect(route(true).items.map(i=>i.clipId)).toEqual(["p1","music"]);
   expect(route(true).missing).toContain(french[0].text);
 });
 it("rejects stale translations after a source moves into range and accepts reviewed independent timing",()=>{
   const {document,french,route,plan}=placedScene();
   const second=french[1], link=second.translation!;
   const source=document.cues.find(c=>c.id===link.source.id)!;
   // The translation and its last-reviewed source were at 8s. Only the source moved to 2s.
   second.start=link.source.start=8;
   second.end=link.source.end=10;
   expect(()=>route()).toThrow(/Review/);
   expect(()=>plan()).toThrow(/Review/);
   expect(()=>plan({audioLanguage:undefined})).toThrow(/Review/);
   expect(route(true).missing).toEqual([second.text]);
   const partial=plan({partialPreview:true});
   expect(partial.missingLineCount).toBe(1);
   expect(partial.subtitles).toContain(french[0].text);
   expect(JSON.stringify(partial)).not.toContain(second.text);
   link.source=sourceRevision(source);
   expect(route().missing).toEqual([]);
   expect(plan().deliveryItems?.map(i=>i.clipId)).toEqual(["p0"]);
   source.start=12;source.end=14;
   expect(route().missing).toEqual([]); // Neither timing is in range.
 });
 it("leaves skipped text out of partial dub captions and sends only a missing count",()=>{
   const {actor,french,plan}=placedScene();
   actor.clips[1].muted=true;
   const partial=plan({partialPreview:true});
   expect(partial).toMatchObject({missingLineCount:1,deliveryItems:[{clipId:"p0"}]});
   expect(JSON.stringify(partial)).not.toContain(french[1].text);
   expect(partial).not.toHaveProperty("missingLines");
   expect(plan({partialPreview:true,captionScope:undefined})).toMatchObject({captionScope:"fr",subtitles:partial.subtitles});
 });
 it("uses a split microphone's retained mono digest for both preview and delivery",()=>{
   const {document,route,plan}=placedScene();
   const monoSha256="a".repeat(64);
   document.voices[0].channelSource={originalVoiceId:"stereo",channel:0,sourceSha256:"b".repeat(64),
     monoSha256,sampleRate:48000,sourceStartFrame:0,sourceFrameCount:96000};
   expect(route().items.map(i=>i.sourceSha256)).toEqual([monoSha256,undefined,undefined]);
   expect(plan().deliveryItems?.[0].sourceSha256).toBe(monoSha256);
 });
 it("uses the same full-picture range for copy audition and export, retaining the edited range",()=>{
   const {document,picture,tracks,plan}=placedScene();
   const range=(mode:"copy"|"encode")=>videoDeliveryRange([...tracks,picture],mode,0,.5);
   const {start,end}=range("copy");
   expect([start,end]).toEqual([0,5]);
   const preview=deliveryAudio(tracks,document.cues,document.voices,"fr",[],start,end);
   expect(preview.items.map(i=>i.clipId)).toEqual(["p0","p1"]);
   expect(plan({pictureMode:"copy",start,end}).deliveryItems).toEqual(preview.items);
   expect(range("encode")).toMatchObject({start:0,end:.5});
 });
});
