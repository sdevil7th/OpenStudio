import { useLayoutEffect, useRef } from "react";
import { registerTransientOverlayShortcutScope } from "../../utils/modalShortcutScope";
import { placePopup } from "../../utils/popupPlacement";

/** Keep analyzer tools attached to the summary even when the toolbar wraps. */
export function useAnalyzerPopup() {
  const ref = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    const details = ref.current;
    const panel = details?.querySelector<HTMLElement>(":scope > div");
    const trigger = details?.querySelector("summary");
    if (!details || !panel || !trigger) return;

    // The analyzer scrolls between the editor toolbar and the output strip.
    // Constrain to its client box so neither the strip nor a scrollbar clips a tool.
    const scroller = details.closest<HTMLElement>(".eq-main");
    const place = () => {
      if (!details.open) return;
      const bounds = scroller?.getBoundingClientRect();
      const x = (bounds?.left ?? 0) + (scroller?.clientLeft ?? 0);
      const y = (bounds?.top ?? 0) + (scroller?.clientTop ?? 0);
      const left = Math.max(0, x);
      const top = Math.max(0, y);
      const right = Math.min(window.innerWidth, x + (scroller?.clientWidth ?? window.innerWidth));
      const bottom = Math.min(window.innerHeight, y + (scroller?.clientHeight ?? window.innerHeight));
      const viewport = { width: right - left, height: bottom - top };
      const anchor = details.getBoundingClientRect();
      const below = bottom - anchor.bottom - 12;
      const above = anchor.top - top - 12;
      panel.style.maxWidth = `${Math.max(0, viewport.width - 16)}px`;
      const flip = below < panel.scrollHeight && above > below;
      panel.style.maxHeight = `${Math.max(0, flip ? above : below)}px`;
      const rect = panel.getBoundingClientRect();
      const point = placePopup(viewport, rect, {
        x: anchor.right - left - rect.width,
        y: (flip ? anchor.top - rect.height - 4 : anchor.bottom + 4) - top,
      });
      panel.style.left = `${left + point.left - anchor.left}px`;
      panel.style.top = `${top + point.top - anchor.top}px`;
    };
    const outside = (event: PointerEvent) => {
      if (!details.contains(event.target as Node)) details.open = false;
    };
    const observer = new ResizeObserver(place);
    let release: (() => void) | undefined;
    const stop = () => {
      release?.();
      release = undefined;
      observer.disconnect();
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
    const toggle = () => {
      stop();
      if (!details.open) return;
      release = registerTransientOverlayShortcutScope(() => {
        details.open = false;
        trigger.focus({ preventScroll: true });
      });
      place();
      if (scroller) observer.observe(scroller);
      observer.observe(details);
      observer.observe(panel);
      document.addEventListener("pointerdown", outside);
      window.addEventListener("resize", place);
      window.addEventListener("scroll", place, true);
    };
    details.addEventListener("toggle", toggle);
    return () => {
      details.removeEventListener("toggle", toggle);
      stop();
    };
  }, []);
  return ref;
}
