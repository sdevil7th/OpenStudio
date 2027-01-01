import { EventEmitter } from "node:events";
import type { Page } from "@playwright/test";
import { expect, it, vi } from "vitest";
import { openPluginEditor } from "../../e2e/support/openWorkspace";

const annotations = vi.hoisted(() => [] as { type: string; description: string }[]);
vi.mock("@playwright/test", () => ({ test: { info: () => ({ annotations }) } }));

const origin = "http://127.0.0.1:5183";
const request = {
  resourceType: () => "script",
  url: () => origin + "/src/main.tsx",
  frame: () => "top",
  serviceWorker: () => null,
  failure: () => ({ errorText: "net::ERR_NO_BUFFER_SPACE" }),
};

function editor(overrides = {}, status = 200) {
  const events = new EventEmitter();
  const load = async () => {
    events.emit("requestfailed", { ...request, ...overrides });
    return { ok: () => status === 200, status: () => status };
  };
  const page = Object.assign(events, {
    url: () => origin + "/?window=pluginEditor",
    mainFrame: () => "top",
    goto: vi.fn(load),
    reload: vi.fn(load),
  });
  return { page, open: () => openPluginEditor(page as unknown as Page, "/?window=pluginEditor") };
}

it("records and recovers a dropped entry script at most once, even on repeated transport failure", async () => {
  const { page, open } = editor();
  await open();
  expect(page.goto).toHaveBeenCalledTimes(1);
  expect(page.reload).toHaveBeenCalledTimes(1);
  expect(page.listenerCount("requestfailed")).toBe(0);
  expect(annotations).toEqual([{ type: "loopback script failure", description: "net::ERR_NO_BUFFER_SPACE loading /src/main.tsx" }]);
});

it("never repeats a failed navigation or HTTP error", async () => {
  const { page, open } = editor({}, 500);
  await expect(open()).rejects.toThrow("500");
  page.goto.mockRejectedValueOnce(new Error("navigation failed"));
  await expect(open()).rejects.toThrow("navigation failed");
  expect(page.reload).not.toHaveBeenCalled();
  expect(page.listenerCount("requestfailed")).toBe(0);
});

it.each([
  { url: () => origin + "/src/feature.ts" },
  { url: () => "http://127.0.0.1:8080/src/main.tsx" },
  { resourceType: () => "image" },
  { frame: () => "child" },
  { serviceWorker: () => ({}), frame: () => { throw new Error("no frame"); } },
  { failure: () => ({ errorText: "net::ERR_FAILED" }) },
  { failure: () => ({ errorText: "WebKit encountered an internal error" }) },
])("leaves unrelated request failures alone (%#)", async overrides => {
  const { page, open } = editor(overrides);
  await open();
  expect(page.reload).not.toHaveBeenCalled();
  expect(page.listenerCount("requestfailed")).toBe(0);
});
