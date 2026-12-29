import { getProjectActivation } from "./projectLifetime";
import { currentRecordingStop, recordingInProgress } from "./recordingStop";

// One frontend export batch at a time, including gaps between native renders.
// Native rendering has its own transaction lock; this protects UI ownership.
let active: symbol | null = null;
export const isRenderBatchActive=()=>active!==null;
export function beginRenderBatch(readState?: () => Parameters<typeof recordingInProgress>[0]) {
  if (active) throw new Error("Another export is already running.");
  const assertIdle = () => {
    if (readState ? recordingInProgress(readState()) : currentRecordingStop())
      throw new Error("Finish recording before rendering.");
  };
  assertIdle();
  const token = Symbol("render"), activation = getProjectActivation();
  active = token;
  return {
    assertCurrent() {
      if (activation !== getProjectActivation()) throw new Error("The project changed; the remaining exports were stopped.");
      assertIdle();
    },
    release() { if (active === token) active = null; },
  };
}
