import { useState } from "react";
import { nativeBridge } from "../services/NativeBridge";
import { setupStockSpeech } from "../services/speechSynthesis";
import { Button } from "./ui";

export function StockVoiceSetup({catalog, blocked, run, refresh}:{
  catalog?: {available: boolean; canSetup?: boolean; reason: string; installPath?: string};
  blocked: boolean;
  run: (action: () => Promise<unknown> | unknown) => void;
  refresh: () => Promise<unknown>;
}) {
  const [parent, setParent] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  if (!catalog?.canSetup) return null;
  const choose = (path: string) => { setParent(path); setConfirmed(false); };
  return <details open={!catalog.available} className="space-y-2 rounded border border-daw-border p-3 text-xs">
    <summary className="cursor-pointer">Offline stock voices · {catalog.available ? "Installed" : "Setup"}</summary>
    {catalog.reason && <p role="status">{catalog.reason}</p>}
    <p>Studio A and Studio B use eSpeak NG. Setup requires 64-bit Python 3.10 or later and 64 MiB of free space.
      Speech runs offline without a reference recording.</p>
    {catalog.available && <p className="break-all">Installed in {catalog.installPath}</p>}
    <p className="break-all">Setup destination · {parent || "OpenStudio application data"}</p>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={blocked} onClick={() => run(async () => {
        const path = await nativeBridge.browseForFolder("Choose stock voice installation folder");
        if (path) choose(path);
      })}>Choose stock voice folder</Button>
      {parent && <Button size="sm" disabled={blocked} onClick={() => choose("")}>Use application data</Button>}
    </div>
    <label className="flex items-start gap-2">
      <input type="checkbox" disabled={blocked} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
      Download eSpeak NG and language data from PyPI (about 10 MB, GPLv3+).
    </label>
    <Button disabled={blocked || !confirmed} onClick={() => run(async () => {
      setConfirmed(false);
      await setupStockSpeech(parent);
      await refresh();
    })}>Install stock voices</Button>
  </details>;
}
