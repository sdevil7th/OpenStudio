import {useState} from "react";
import {useDAWStore} from "../store/useDAWStore";
import {getProjectActivation} from "../utils/projectLifetime";
import {nativeBridge} from "../services/NativeBridge";
import {readProductionText} from "../services/productionJobs";
import {editProductionDocument} from "../services/productionWorkflows";
import {parseDialogueCsv,importScriptRows,type ScriptRow} from "../utils/dialogueCsv";
import {Button} from "./ui";

export function DialogueCsvImport({disabled,run}:{disabled:boolean;run:(fn:()=>Promise<unknown>|unknown)=>void}){
 const [preview,setPreview]=useState<{activation:number;rows:ScriptRow[]}|null>(null);
 const active=preview?.activation===getProjectActivation()?preview:null;
 return <details><summary>Import dialogue CSV</summary>
  <p className="text-xs">Columns: speaker, start, end, source, language. Add target and targetLanguage for reviewed translations. Times are seconds.</p>
  <Button disabled={disabled} onClick={()=>run(async()=>{
    const activation=getProjectActivation(),path=await nativeBridge.showOpenDialog("Import dialogue CSV","*.csv");
    if(!path)return;
    const rows=parseDialogueCsv(await readProductionText(path));
    if(getProjectActivation()!==activation)throw Error("Project changed during script import.");
    setPreview({activation,rows});
  })}>Preview CSV</Button>
  {active&&<><div className="max-h-56 overflow-auto"><table className="text-xs"><caption>{active.rows.length} script rows</caption>
  <thead><tr>{["Speaker","Start","End","Source","Translation"].map(k=><th key={k}>{k}</th>)}</tr></thead>
  <tbody>{active.rows.map((r,i)=><tr key={i}><td>{r.speaker}</td><td>{r.start}</td><td>{r.end}</td><td>{r.language}: {r.source}</td><td>{r.targetLanguage} {r.target}</td></tr>)}</tbody></table></div>
  <Button disabled={disabled} onClick={()=>run(()=>{if(active.activation!==getProjectActivation())throw Error("Preview the CSV again.");editProductionDocument(importScriptRows(useDAWStore.getState().productionDocument,active.rows),"Import reviewed dialogue script");setPreview(null);})}>Import reviewed rows</Button></>}
 </details>;
}
