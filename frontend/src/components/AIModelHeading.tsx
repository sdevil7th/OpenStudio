import type { ReactNode } from "react";
import { Monitor } from "lucide-react";
import type { HubRuntimeInfo } from "../services/hubModels";
import { useDAWStore } from "../store/useDAWStore";
import { deviceFacts, hardwareGuidance, type SetupModel } from "../utils/aiHardwareGuidance";

export type SetupCatalogState = "ready" | "installing" | "checking" | "failed" | "blocked" | "available";

export function statusDotClass(state: SetupCatalogState) {
  switch (state) {
    case "ready":
      return "bg-green-400 shadow-[0_0_12px_rgba(74,222,128,0.85)]";
    case "checking":
    case "installing":
      return "animate-pulse bg-daw-accent shadow-[0_0_12px_rgba(0,120,212,0.7)]";
    case "failed":
      return "bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.65)]";
    case "blocked":
      return "bg-neutral-600";
    default:
      return "bg-yellow-400 shadow-[0_0_10px_rgba(250,204,21,0.45)]";
  }
}

export function AISetupBadge({ state, label }: { state: SetupCatalogState; label: string }) {
  return <span role="status" className="inline-flex items-center gap-2 rounded-full border border-daw-border px-3 py-1 text-xs font-medium">
    <span className={"h-2 w-2 rounded-full " + statusDotClass(state)}/>
    {label}
  </span>;
}

export function AIModelHeading({ model, title, description, badge, variant, runtime }: {
  model: SetupModel; title: string; description: string; badge?: ReactNode;
  variant?: "original" | "int8"; runtime?: HubRuntimeInfo;
}) {
  const hardware = useDAWStore(s => s.aiToolsStatus.hardware);
  const checking = useDAWStore(s => s.aiToolsStatusLoading);
  const facts = deviceFacts(hardware);
  return <>
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xl font-semibold text-daw-text">{title}</h3>
        {badge}
      </div>
      <p className="max-w-2xl text-sm leading-6 text-daw-text-secondary">{description}</p>
    </div>
    <section aria-label="Hardware and performance" data-model={model}
      className="min-w-0 space-y-1.5 rounded border border-daw-border bg-daw-dark/50 p-3 text-xs leading-5">
      <div className="flex flex-wrap items-center gap-x-2">
        <Monitor aria-hidden="true" size={15} className="text-daw-text-secondary"/>
        <h4 className="font-semibold">This computer</h4>
        <span className="min-w-0 break-words text-daw-text-secondary">{facts.length ? facts.join(" · ")
          : checking ? "Checking hardware…" : "Hardware details unavailable"}</span>
      </div>
      <p className="break-words text-daw-text-secondary">{hardwareGuidance(model, hardware, variant, runtime)}</p>
    </section>
  </>;
}
