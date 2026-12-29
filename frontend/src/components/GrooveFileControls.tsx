import { useEffect, useRef, useState } from "react";
import { nativeBridge } from "../services/NativeBridge";
import { useDAWStore } from "../store/useDAWStore";
import type { TimingGroove } from "../utils/audioWarp";
import { serializeGrooveDocument } from "../utils/grooveExchange";
import { getProjectEpoch } from "../utils/projectLifetime";
import { Button } from "./ui";

export function GrooveFileControls({ groove, disabled, onImported, importDocument }: {
  groove?: TimingGroove; disabled?: boolean; onImported?: (id: string) => void; importDocument?: (json: string) => string;
}) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = async (kind: "import" | "export") => {
    if (busy || disabled) return;
    const epoch = getProjectEpoch(), current = () => alive.current && epoch === getProjectEpoch();
    setBusy(true); setMessage("");
    try {
      if (kind === "import") {
        const file = await nativeBridge.showOpenDialog("Import OpenStudio Groove", "*.osgroove;*.json");
        if (!file || !current()) return;
        const json = await nativeBridge.readGrooveDocument(file);
        if (!current()) return;
        const id = (importDocument ?? useDAWStore.getState().importTimingGrooveDocument)(json);
        onImported?.(id); setMessage("Imported into this project. Undo removes the imported entry.");
      } else if (groove) {
        const snapshot = serializeGrooveDocument(groove);
        const name = (groove.name || "Groove").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 80);
        const file = await nativeBridge.showSaveDialog(`${name}.osgroove`, "Export OpenStudio Groove", "*.osgroove", true);
        if (!file || !current()) return;
        if (!await nativeBridge.saveJsonDocumentToFile(file, snapshot)) throw new Error("The groove file could not be saved.");
        if (current()) setMessage("Groove exported. No project or media paths are included.");
      }
    } catch (error) { if (current()) setMessage(`Error: ${String(error)}`); }
    finally { if (current()) setBusy(false); }
  };
  return <div className="space-y-1" aria-label="Groove file exchange">
    <div className="flex flex-wrap gap-2">
      <Button disabled={disabled || busy} onClick={() => void run("import")}>Import groove…</Button>
      <Button disabled={disabled || busy || !groove} onClick={() => void run("export")}>Export groove…</Button>
    </div>
    {message && <p role={message.startsWith("Error:") ? "alert" : "status"} className="break-words text-xs text-daw-text-muted">{message}</p>}
  </div>;
}
