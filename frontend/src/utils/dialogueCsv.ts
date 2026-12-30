import { emptyDialogue, isDialogueLanguage } from "./dialogue";
import { languageOf, sourceRevision } from "./dialogueVariants";
import type { LyricCue, ProductionDocument } from "./productionDocument";

export interface ScriptRow {speaker:string;start:number;end:number;source:string;language:string;target:string;targetLanguage:string}
export function parseDialogueCsv(input:string):ScriptRow[] {
  if(input.length>1024*1024)throw Error("CSV must fit in 1 MiB.");
  const rows:string[][]=[];let row:string[]=[],field="",quoted=false,closed=false;
  const text=input.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quoted){
      if(ch!=='"'){field+=ch;continue;}
      if(text[i+1]==='"'){field+='"';i++;continue;}
      quoted=false;closed=true;continue;
    }
    if(closed&&ch!==","&&ch!=="\n")throw Error("Unexpected text after a quoted CSV field.");
    if(ch==='"'){if(field)throw Error("Invalid CSV quote.");quoted=true;}
    else if(ch===","||ch==="\n"){row.push(field.trim());field="";closed=false;if(ch==="\n"){if(row.some(Boolean))rows.push(row);row=[];}}
    else field+=ch;
  }
  if(quoted)throw Error("Unclosed CSV quote.");
  row.push(field.trim());if(row.some(Boolean))rows.push(row);
  const header=rows.shift()??[];
  const required=["speaker","start","end","source","language"];
  if(new Set(header).size!==header.length||required.some(k=>!header.includes(k))||!rows.length||rows.length>2048)throw Error("Expected speaker,start,end,source,language with optional target,targetLanguage.");
  return rows.map((columns,i)=>{
    const cell=(k:string)=>columns[header.indexOf(k)]??"";
    const r={speaker:cell("speaker"),start:Number(cell("start")),end:Number(cell("end")),source:cell("source"),language:cell("language"),target:cell("target"),targetLanguage:cell("targetLanguage")};
    if(columns.length!==header.length||!r.speaker||r.speaker.length>200||!r.source||r.source.length>8000||!cell("start")||!cell("end")||!Number.isFinite(r.start)||!Number.isFinite(r.end)||r.start<0||r.end<=r.start||r.end>86400||
       !isDialogueLanguage(r.language)||r.target.length>8000||Boolean(r.target)!==Boolean(r.targetLanguage)||r.target&&(!isDialogueLanguage(r.targetLanguage)||r.targetLanguage.toLowerCase()===r.language.toLowerCase()))throw Error("Check CSV row "+(i+2)+".");
    return r;
  });
}
export function importScriptRows(document:ProductionDocument, rows:ScriptRow[]):ProductionDocument {
  const characters=[...(document.characters??[])],cues=[...document.cues];
  for(const r of rows){
    const matches=characters.filter(c=>c.name===r.speaker);
    if(matches.length>1)throw Error("More than one character is named "+r.speaker+". Rename one before importing.");
    const character=matches[0]??(r.speaker?{id:crypto.randomUUID(),name:r.speaker,language:r.language}:undefined);
    if(!matches.length&&character)characters.push(character);
    const root:LyricCue={id:crypto.randomUUID(),start:r.start,end:r.end,text:r.source,kind:"speech",voiceId:"",dialogue:{...emptyDialogue(),characterId:character?.id??"",language:r.language}};
    cues.push(root);
    if(r.target && languageOf(root)!==r.targetLanguage.toLowerCase())cues.push({...root,id:crypto.randomUUID(),text:r.target,dialogue:{...root.dialogue!,language:r.targetLanguage},translation:{source:sourceRevision(root),selected:true}});
  }
  return {...document,cues,characters};
}
