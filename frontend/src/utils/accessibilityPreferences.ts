export type MotionPreference = "system" | "reduce" | "full";
export interface AccessibilityPreferences {
  fontScale: number;
  motion: MotionPreference;
  comfortableControls: boolean;
}
export const ACCESSIBILITY_KEY = "openstudio_accessibility_v1";
export const DEFAULT_ACCESSIBILITY: AccessibilityPreferences = {
  fontScale: 1,
  motion: "system",
  comfortableControls: false,
};
export function normalizeAccessibility(
  value: unknown,
): AccessibilityPreferences {
  const v =
    value && typeof value === "object"
      ? (value as Partial<AccessibilityPreferences>)
      : {};
  return {
    fontScale:
      typeof v.fontScale === "number" && Number.isFinite(v.fontScale)
        ? Math.max(0.75, Math.min(1.5, v.fontScale))
        : 1,
    motion: v.motion === "reduce" || v.motion === "full" ? v.motion : "system",
    comfortableControls: v.comfortableControls === true,
  };
}
export function readAccessibilityPreferences(): AccessibilityPreferences {
  try {
    return normalizeAccessibility(
      JSON.parse(localStorage.getItem(ACCESSIBILITY_KEY) || "null"),
    );
  } catch {
    return { ...DEFAULT_ACCESSIBILITY };
  }
}
export function writeAccessibilityPreferences(
  value: AccessibilityPreferences,
): void {
  try {
    localStorage.setItem(
      ACCESSIBILITY_KEY,
      JSON.stringify(normalizeAccessibility(value)),
    );
  } catch {
    /* Unavailable storage must not prevent session use. */
  }
}
