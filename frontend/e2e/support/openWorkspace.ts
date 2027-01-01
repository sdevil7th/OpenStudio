import { test, type Page, type Request } from "@playwright/test";

// Only a failed loopback script transport can restart boot. Never retry an
// app error, HTTP error, missing control, feature assertion or user action.
export async function openWorkspace(page: Page, url = "/") {
  await page.addInitScript(() => {
    window.addEventListener("openstudio:app-ready", () => {
      document.documentElement.dataset.workspaceReady = "1";
    }, { once: true });
  });

  const ready = () => page.locator('html[data-workspace-ready="1"]').waitFor({ state: "attached" });
  await loadWindow(page, url, ready);
  await page.locator("#openstudio-boot-overlay").waitFor({ state: "hidden" });
}

// Detached editors do not emit openstudio:app-ready. Only the entry module
// can trigger recovery here, before the editor or its assertions start.
export function openPluginEditor(page: Page, url: string) {
  return loadWindow(page, url);
}

async function loadWindow(page: Page, url: string, ready?: () => Promise<void>) {
  let failure: string | undefined;
  let signal!: () => void;
  const unavailable = new Promise<void>(resolve => { signal = resolve; });
  const failed = (request: Request) => {
    if (request.resourceType() !== "script" || request.serviceWorker()) return;
    const { hostname, pathname, origin } = new URL(request.url());
    if (!ready && (pathname !== "/src/main.tsx" || origin !== new URL(page.url()).origin
      || request.frame() !== page.mainFrame())) return;
    if (hostname !== "127.0.0.1" || !/^\/(src\/|node_modules\/\.vite\/|@vite\/client$)/.test(pathname)) return;
    const reason = request.failure()?.errorText;
    if (reason === "net::ERR_NO_BUFFER_SPACE" || (ready && reason === "WebKit encountered an internal error")) {
      failure = reason + " loading " + pathname;
      signal();
    }
  };
  page.on("requestfailed", failed);
  try {
    const response = await page.goto(url);
    // The module script in index.html completes or fails before window.load.
    // A failed navigation or HTTP response must surface without a reload.
    if (!response?.ok()) throw new Error(`Window navigation failed (${response?.status() ?? "no response"})`);
    if (ready) await Promise.race([unavailable, ready()]);
  } finally {
    page.off("requestfailed", failed);
  }
  if (failure) {
    test.info().annotations.push({ type: "loopback script failure", description: failure });
    const response = await page.reload();
    if (!response?.ok()) throw new Error(`Window reload failed (${response?.status() ?? "no response"})`);
    await ready?.();
  }
}
