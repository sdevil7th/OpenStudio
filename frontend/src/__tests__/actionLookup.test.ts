import { afterEach, expect, it } from "vitest";
import { getRegisteredAction } from "../store/actionRegistry";
import { useDAWStore } from "../store/useDAWStore";

const initial = useDAWStore.getState();
afterEach(() => useDAWStore.setState(initial, true));

it("reuses definitions without freezing command availability", () => {
  useDAWStore.setState({ isProjectLoading: false, historyBusy: false });
  const action = getRegisteredAction("insert.audioTrack");
  expect(action?.canHandleShortcut?.()).toBe(true);
  useDAWStore.setState({ isProjectLoading: true });
  expect(getRegisteredAction("insert.audioTrack")).toBe(action);
  expect(action?.canHandleShortcut?.()).toBe(false);
});

it("refreshes indexed macros on add, rename and deletion", () => {
  const macro = { id: "test-rename", name: "One", steps: ["edit.duplicateClips"] };
  useDAWStore.setState({ customActions: [macro] });
  expect(getRegisteredAction("custom.test-rename")?.name).toBe("One");
  useDAWStore.setState({ customActions: [{ ...macro, name: "Two" }] });
  expect(getRegisteredAction("custom.test-rename")?.name).toBe("Two");
  useDAWStore.setState({ customActions: [] });
  expect(getRegisteredAction("custom.test-rename")).toBeUndefined();
});
