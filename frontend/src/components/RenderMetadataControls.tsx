import { useId } from "react";
import { useShallow } from "zustand/react/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { renderMetadataForFormat, supportsRenderMetadata } from "../utils/renderMetadata";
import { Checkbox, Input, Textarea } from "./ui";

export function RenderMetadataControls({ format, secondaryFormat, disabled = false }: {
  format: string; secondaryFormat?: string; disabled?: boolean;
}) {
  const { metadata, update } = useDAWStore(useShallow(s => ({ metadata: s.renderMetadata, update: s.setRenderMetadata })));
  const helpId = useId();
  const outputs = [format, ...(secondaryFormat ? [secondaryFormat] : [])];
  const available = outputs.some(supportsRenderMetadata);
  const isrcAvailable = outputs.some(value => ["wav", "mp3"].includes(value));
  const showFormatHelp = metadata.enabled || !available;
  let error = "";
  try { outputs.forEach(output => renderMetadataForFormat(metadata, output)); }
  catch (failure) { error = failure instanceof Error ? failure.message : String(failure); }
  return <section className="space-y-3 border-t border-daw-border pt-3" aria-label="File metadata">
    <Checkbox label="Embed file metadata" checked={Boolean(metadata.enabled)} disabled={disabled || !available}
      onChange={event => update({ enabled: event.target.checked })} aria-describedby={showFormatHelp ? helpId : undefined} />
    {showFormatHelp && <p id={helpId} className="text-xs text-daw-text-secondary">
      WAV and MP3 support all fields. Ogg supports all except ISRC. FLAC, AIFF and RAW outputs omit these tags.
      {metadata.enabled && outputs.some(output => !supportsRenderMetadata(output)) && " Some selected outputs will have no metadata."}
    </p>}
    {metadata.enabled && available && <fieldset disabled={disabled} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <legend className="sr-only">Metadata fields</legend>
      {([['title', 'Title'], ['artist', 'Artist'], ['album', 'Album'], ['genre', 'Genre']] as const).map(([key, label]) =>
        <Input key={key} label={label} fullWidth value={metadata[key]} maxLength={256}
          onChange={event => update({ [key]: event.target.value })} />)}
      <Input label="Year" fullWidth value={metadata.year} maxLength={4} inputMode="numeric"
        onChange={event => update({ year: event.target.value })} />
      <Input label="ISRC" fullWidth value={metadata.isrc} maxLength={15} disabled={!isrcAvailable}
        placeholder="GB-AAA-26-12345" onChange={event => update({ isrc: event.target.value })} />
      <Textarea label="Comment" fullWidth rows={2} maxLength={4096} value={metadata.description}
        className="sm:col-span-2" onChange={event => update({ description: event.target.value })} />
    </fieldset>}
    {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
  </section>;
}
