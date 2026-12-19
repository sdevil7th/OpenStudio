import { useId, useRef, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "./ui";
import type { LyricCue } from "../utils/productionDocument";

interface Props {
  cue?: LyricCue;
  expanded: boolean;
  toggle: () => void;
  action: string;
  unsaved?: boolean;
  children: ReactNode;
}

export function WorkflowCueSidebar({cue, expanded, toggle, action, unsaved, children}: Props) {
  const id = useId();
  const toggleButton = useRef<HTMLButtonElement>(null);
  return <aside className="workflow-cues" data-cue-collapsed={!!cue && !expanded}>
    {cue && <div className="workflow-cue-switcher">
      <Button variant="ghost" aria-label={action} aria-expanded={expanded} aria-controls={id}
        className="w-full min-w-0 gap-2" onClick={toggle} ref={toggleButton} aria-describedby={id+"-selection"}>
        {expanded ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
        <span id={id+"-selection"} className="min-w-0 flex-1 truncate text-left">{cue.text}</span>
        {unsaved && <span className="shrink-0 text-xs text-daw-text-secondary">Unsaved</span>}
        <span className="shrink-0 text-xs text-daw-text-secondary">{action}</span>
      </Button>
    </div>}
    <div id={id} className="workflow-cue-browser" onClickCapture={event => {
      if (!(event.target instanceof Element) || !event.target.closest(".workflow-cue-row")) return;
      // A narrow layout hides the focused cue row after selection.
      requestAnimationFrame(() => {
        if (toggleButton.current?.getClientRects().length) toggleButton.current.focus({preventScroll:true});
      });
    }}>{children}</div>
  </aside>;
}
