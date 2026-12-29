import {useMemo,useState} from "react";
import {maxStockWordCues,parseStockWordCues,stockWordTokens,type StockWordCue} from "../utils/speechPreparation";
import {Button,Input,NativeSelect} from "./ui";

interface Props {
  spoken: string;
  cues: StockWordCue[];
  disabled: boolean;
  onChange: (cues: StockWordCue[], pending: boolean) => void;
}

export function StockWordControls({spoken,cues,disabled,onChange}:Props) {
  const tokens=useMemo(()=>stockWordTokens(spoken),[spoken]);
  const [selected,setSelected]=useState("");
  const [ipa,setIpa]=useState("");
  const [pause,setPause]=useState("");
  const token=selected===""?undefined:tokens[Number(selected)];
  const matches=(cue:StockWordCue)=>cue.word===token?.word && cue.occurrence===token.occurrence;
  const applied=cues.find(matches);
  const oldIpa=applied?.ipa??"";
  const oldPause=applied?.pauseAfterMs?.toString()??"";
  const dirty=ipa!==oldIpa || pause!==oldPause;
  let next:StockWordCue[] | undefined;
  let error="";
  if (token && dirty && (ipa || pause)) {
    try {
      next=parseStockWordCues([...cues.filter(cue=>!matches(cue)),{
        ...token,...(ipa?{ipa}:{}),...(pause?{pauseAfterMs:Number(pause)}:{})
      }],spoken);
    } catch (err) { error=err instanceof Error?err.message:String(err); }
  }
  function select(value:string) {
    const target=value===""?undefined:tokens[Number(value)];
    const existing=cues.find(c=>target && c.word===target.word && c.occurrence===target.occurrence);
    setSelected(value);
    setIpa(existing?.ipa??"");
    setPause(existing?.pauseAfterMs?.toString()??"");
  }
  function reset() {
    setIpa(oldIpa);
    setPause(oldPause);
    onChange(cues,false);
  }
  const options=tokens.map((t,i)=>{
    const configured=cues.some(c=>c.word===t.word && c.occurrence===t.occurrence);
    return {value:String(i),label:[String(i+1)+".",t.word,configured?"✓":""].filter(Boolean).join(" ")};
  });
  return <details className="space-y-2">
    <summary className="cursor-pointer py-1 text-sm">Word pronunciation &amp; pauses</summary>
    <NativeSelect label="Spoken word" value={selected} disabled={disabled||!tokens.length||dirty}
      options={[{value:"",label:tokens.length?"Choose a word from the cue":"No eligible English words"},...options]}
      onChange={v=>select(String(v))} fullWidth/>
    {token && <>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2">
        <Input label="IPA pronunciation" placeholder="lɛd" maxLength={64} disabled={disabled} value={ipa}
          onChange={e=>{setIpa(e.target.value);onChange(cues,e.target.value!==oldIpa || pause!==oldPause);}} fullWidth/>
        <Input label="Pause after word (ms)" type="number" min={1} max={2000} step={1} placeholder="Optional"
          disabled={disabled} value={pause} onChange={e=>{setPause(e.target.value);onChange(cues,ipa!==oldIpa || e.target.value!==oldPause);}} fullWidth/>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={disabled||!next} onClick={()=>{if(next){setPause(next.find(matches)?.pauseAfterMs?.toString()??"");onChange(next,false);}}}>Apply word controls</Button>
        {dirty && <Button size="sm" variant="ghost" disabled={disabled} onClick={reset}>Cancel word edit</Button>}
        {applied && <Button size="sm" variant="ghost" disabled={disabled} onClick={()=>{
          setIpa("");setPause("");onChange(cues.filter(c=>!matches(c)),false);
        }}>Remove word controls</Button>}
      </div>
      {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
      {dirty && !error && <p role="status" className="text-xs text-daw-text-secondary">Apply or cancel this edit before generating.</p>}
    </>}
    {cues.length>0 && <ul aria-label="Applied word controls" className="space-y-1 break-words text-xs text-daw-text-secondary">
      {cues.map(c=><li key={c.word+"-"+c.occurrence}>{c.word} · occurrence {c.occurrence}{c.ipa && " · /"+c.ipa+"/"}{c.pauseAfterMs && " · "+c.pauseAfterMs+" ms pause"}</li>)}
      {cues.length===maxStockWordCues && <li>All eight word controls are in use.</li>}
    </ul>}
  </details>;
}
