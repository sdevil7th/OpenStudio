import { useEffect } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import "./AccessibilitySettings.css";
/** Main-window presentation preferences; plugin DSP/state is untouched. */
export function AccessibilitySettings() {
  const { scale, motion, comfortable } = useDAWStore(
    useShallow((s) => ({
      scale: s.uiFontScale,
      motion: s.motionPreference,
      comfortable: s.comfortableControls,
    })),
  );
  useEffect(() => {
    const root = document.documentElement;
    root.style.fontSize = `${16 * scale}px`;
    root.dataset.osMotion = motion;
    root.dataset.osControls = comfortable ? "comfortable" : "standard";
    return () => {
      root.style.removeProperty("font-size");
      delete root.dataset.osMotion;
      delete root.dataset.osControls;
    };
  }, [scale, motion, comfortable]);
  return null;
}
