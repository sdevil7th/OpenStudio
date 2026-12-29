import { ACE_MUSIC_FLASH_MODEL_ID, ACE_STEP_MODEL_ID, MINIMAX_MUSIC_3_MODEL_ID, STABLE_AUDIO_3_MODEL_ID, type AiMusicModelId } from "../data/aiWorkflows";
import type { AiToolsStatus } from "../services/NativeBridge";
import type { AIModelVariant } from "./AIModelVariantSelector";

// Decimal GB. The first download uses original sources, even when setup then
// prepares a saved INT8 variant. Shared runtimes and working space are separate.
const musicStorage = {
  [ACE_STEP_MODEL_ID]: { source: 11.11, original: 11.11, int8: 6.94, freeOriginal: 29, freeInt8: 35 },
  [STABLE_AUDIO_3_MODEL_ID]: { source: 10.44, original: 5.21, int8: 3.76, freeOriginal: 27, freeInt8: 30 },
  [MINIMAX_MUSIC_3_MODEL_ID]: { source: 28.52, original: 28.52, int8: 20.76, freeOriginal: 91, freeInt8: 91 },
} satisfies Record<Exclude<AiMusicModelId, typeof ACE_MUSIC_FLASH_MODEL_ID>, { source: number; original: number; int8: number; freeOriginal: number; freeInt8: number }>;

type Props = { modelId?: AiMusicModelId; variant: AIModelVariant; status?: Pick<AiToolsStatus, "storage" | "musicModels" | "runtimeInstalled" | "modelInstalled"> };

function destination(path: string, bytes?: number) {
  return (
    <span className="block select-text break-all text-daw-text">
      <bdi>{path}</bdi>
      <span className="ml-2 whitespace-nowrap font-semibold">
        {bytes == null ? "Free space unknown" : `${(bytes / 1e9).toFixed(2)} GB free`}
      </span>
    </span>
  );
}

export function AIStorageEstimate({ modelId, variant, status }: Props) {
  if (modelId === ACE_MUSIC_FLASH_MODEL_ID) return null; // Storage is managed by the ACE Music app.
  const storage = status?.storage;
  const aceOriginal = modelId === ACE_STEP_MODEL_ID && variant === "original";
  const model = modelId ? status?.musicModels?.[modelId] : undefined;
  const selected = variant === "int8" ? model?.variants?.int8 : model;
  const models = aceOriginal ? storage?.ace : storage?.models;
  const runtime = modelId && !aceOriginal ? storage?.diffusers : storage?.runtime;
  const runtimeReady = modelId ? selected?.runtimeReady : status?.runtimeInstalled;
  const installed = modelId ? selected?.installed : status?.modelInstalled;
  const music = modelId && musicStorage[modelId];
  const figures = music
    ? [
        ["Model download", `${music.source} GB`],
        ["Installed model", modelId === MINIMAX_MUSIC_3_MODEL_ID && variant === "int8"
          ? `15.90 GB prepared / ${music.int8} GB legacy`
          : modelId === MINIMAX_MUSIC_3_MODEL_ID ? "33.38 GB prepared / 28.52 GB without preparation"
          : `${music[variant]} GB`],
        ["Suggested free space", `${variant === "int8" ? music.freeInt8 : music.freeOriginal} GB`],
      ]
    : [
        ["Model download", "0.70 GB"],
        ["Installed with runtime", "2.00 GB CPU / 6.16 GB CUDA"],
        ["Extra for a 5-minute job", "2.34 GB"],
      ];
  return (
    <details open className="rounded border border-daw-border px-3 py-2 text-xs text-daw-text-secondary">
      <summary className="cursor-pointer font-medium text-daw-text">Estimated Windows SSD space</summary>
      <dl className="mt-2 grid gap-x-3 gap-y-1 sm:grid-cols-3">
        {figures.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="font-medium text-daw-text">{value}</dd></div>)}
      </dl>
      {models && runtime && storage ? (
        <dl className="mt-3 space-y-2 border-t border-daw-border pt-2">
          <div>
            <dt>{installed ? "Installed model" : "Model destination"}</dt>
            <dd>{destination(selected?.modelPath || models.path, models.freeBytes)}</dd>
          </div>
          <div>
            <dt>{runtimeReady ? "Shared runtime available" : "Runtime destination"}</dt>
            <dd>{destination(runtime.path, runtime.freeBytes)}</dd>
          </div>
          <div>
            <dt className="inline">Space checked </dt>
            <dd className="inline">{new Date(storage.checkedAt).toLocaleTimeString()}</dd>
          </div>
        </dl>
      ) : <p className="mt-2">Free space unavailable. Recheck local AI to refresh the storage estimate.</p>}
      <p className="mt-2">{music
        ? "These estimates assume a fresh install. Setup can reuse cached files. The download excludes shared runtime dependencies. Suggested space includes temporary setup files and cached weights."
        : "The shared runtime is downloaded separately. Long songs and retained stem files need additional space."}</p>
    </details>
  );
}
