import { useCallback, useRef, useState } from "react";
import { observeElementVisibility } from "../utils/elementVisibility";

export function useElementVisibility<T extends Element>(enabled = true) {
  const [visible, setVisible] = useState(false);
  const stop = useRef<(() => void) | undefined>(undefined);
  const ref = useCallback((element: T | null) => {
    stop.current?.(); stop.current = undefined;
    if (element && enabled) stop.current = observeElementVisibility(element, setVisible);
  }, [enabled]);
  return { ref, visible };
}
