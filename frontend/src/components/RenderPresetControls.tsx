import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { appDialogs } from "../services/appDialogs";
import { useDAWStore } from "../store/useDAWStore";
import { applyRenderPreset, captureRenderPreset, deleteRenderPreset, readRenderPresets,
  renderPresetName, RENDER_PRESETS_KEY, saveRenderPreset, writeRenderPresets,
  type RenderPreset } from "../utils/renderPresets";
import { Button, NativeSelect } from "./ui";

export function RenderPresetControls({ disabled }: { disabled: boolean }) {
  const settings = useDAWStore(useShallow(state => ({
    renderDialogOptions: state.renderDialogOptions, ditherType: state.ditherType,
    secondaryOutputEnabled: state.secondaryOutputEnabled,
    secondaryOutputFormat: state.secondaryOutputFormat,
    secondaryOutputBitDepth: state.secondaryOutputBitDepth,
  })));
  const [presets, setPresets] = useState<RenderPreset[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");
  const [unreadable, setUnreadable] = useState(true);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true), blocked = useRef(disabled);
  blocked.current = disabled;
  const report = (cause: unknown) => {
    if (alive.current) setError(cause instanceof Error ? cause.message : "Could not update saved presets.");
  };
  const reload = () => {
    try { setPresets(readRenderPresets(localStorage)); setUnreadable(false); setError(""); }
    catch (cause) { setUnreadable(true); report(cause); }
  };
  useEffect(() => {
    alive.current = true; reload();
    const changed = (event: StorageEvent) => { if (event.key === RENDER_PRESETS_KEY || event.key === null) reload(); };
    window.addEventListener("storage", changed);
    return () => { alive.current = false; window.removeEventListener("storage", changed); };
  }, []);
  const selected = presets.find(preset => preset.id === selectedId);
  let modified = false;
  if (selected) {
    try { modified = JSON.stringify(selected.settings) !== JSON.stringify(captureRenderPreset(settings)); }
    catch { modified = true; }
  }
  const apply = (id: string) => {
    if (disabled || busy || unreadable) return;
    try {
      // Re-read before using an entry that another window might have changed.
      const latest = readRenderPresets(localStorage);
      const preset = latest.find(entry => entry.id === id);
      if (id && !preset) throw new Error("This preset was removed. Reload the preset list.");
      if (preset) useDAWStore.setState(applyRenderPreset(useDAWStore.getState(), preset.settings));
      setPresets(latest); setSelectedId(id); setError("");
    } catch (cause) { report(cause); }
  };
  const save = async () => {
    if (disabled || busy || unreadable) return;
    setBusy(true); setError("");
    try {
      const captured = captureRenderPreset(useDAWStore.getState());
      const answer = await appDialogs.prompt("Name this output preset", selected?.name ?? "");
      if (answer === null || !alive.current || blocked.current) return;
      const name = renderPresetName(answer);
      const existing = readRenderPresets(localStorage).find(entry => entry.name.toLowerCase() === name.toLowerCase());
      if (existing && !await appDialogs.confirm(`Replace the saved output settings in “${existing.name}”?`)) return;
      if (!alive.current || blocked.current) return;
      const updated = saveRenderPreset(localStorage, name, captured, existing?.id);
      setPresets(updated); setSelectedId(updated.find(entry => entry.name === name)?.id ?? "");
      useDAWStore.getState().showToast("Output preset saved", "success");
    } catch (cause) { report(cause); }
    finally { if (alive.current) setBusy(false); }
  };
  const remove = async () => {
    if (!selected || disabled || busy || unreadable) return;
    setBusy(true); setError("");
    try {
      if (!await appDialogs.confirm(`Delete the saved output preset “${selected.name}”?`)) return;
      if (!alive.current || blocked.current) return;
      setPresets(deleteRenderPreset(localStorage, selected.id)); setSelectedId("");
    } catch (cause) { report(cause); }
    finally { if (alive.current) setBusy(false); }
  };
  const reset = async () => {
    if (disabled || busy) return;
    setBusy(true);
    try {
      if (!await appDialogs.confirm("Reset the unreadable output preset library? All saved output presets will be removed.")) return;
      if (!alive.current || blocked.current) return;
      writeRenderPresets(localStorage, []); setSelectedId(""); reload();
    } catch (cause) { report(cause); }
    finally { if (alive.current) setBusy(false); }
  };
  return <section aria-label="Saved output presets" className="space-y-2 rounded border border-daw-border p-3">
    <div className="flex flex-wrap items-end gap-2">
      <div className="min-w-0 flex-1 basis-48">
        <NativeSelect label="Output preset" fullWidth size="sm" showPlaceholder={false}
          value={selected?.id ?? ""} disabled={disabled || busy || unreadable}
          options={[{ value: "", label: "Current settings" }, ...presets.map(preset => ({ value: preset.id, label: preset.name }))]}
          onChange={value => apply(String(value))} />
      </div>
      <Button size="sm" disabled={disabled || busy || unreadable} onClick={() => void save()}>Save preset…</Button>
      <Button size="sm" disabled={disabled || busy || unreadable || !selected || !modified}
        onClick={() => apply(selectedId)}>Apply preset</Button>
      <Button size="sm" disabled={disabled || busy || unreadable || !selected} onClick={() => void remove()}>Delete preset</Button>
    </div>
    <p className="text-xs text-daw-text-muted">Saves format, quality, tail, normalization, dither and secondary output in this app profile.</p>
    {modified && <p role="status" className="text-xs text-daw-text-muted">Current settings differ from this preset.</p>}
    {error && <p role="alert" className="break-words text-xs text-daw-record">{error}</p>}
    {unreadable && <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={disabled || busy} onClick={reload}>Reload presets</Button>
      <Button size="sm" disabled={disabled || busy} onClick={() => void reset()}>Reset saved presets…</Button>
    </div>}
  </section>;
}
