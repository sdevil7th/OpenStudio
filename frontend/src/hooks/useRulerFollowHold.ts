import { useCallback, useEffect, useRef } from "react";
import { useDAWStore } from "../store/useDAWStore";

// Horizontal drags release zoom protection so waveform updates continue,
// but playback must not scroll the ruler underneath the pressed pointer.
export function useRulerFollowHold() {
  const ownsHold = useRef(false);
  const setHeld = useCallback((held: boolean) => {
    if (ownsHold.current === held) return;
    ownsHold.current = held;
    useDAWStore.setState({ isTimelineRulerHeld: held });
  }, []);
  useEffect(() => () => setHeld(false), [setHeld]);
  return setHeld;
}
