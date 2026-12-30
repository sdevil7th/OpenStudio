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
  let signal!: (message: string) => void;
  const unavailable = new Promise<string>(resolve => { signal = resolve; });
  const failed = (request: Request) => {
    if (request.resourceType() !== "script") return;
    const { hostname, pathname } = new URL(request.url());
    if (hostname !== "127.0.0.1" || !/^\/(src\/|node_modules\/\.vite\/|@vite\/client$)/.test(pathname)) return;
    const reason = request.failure()?.errorText;
    if (reason === "net::ERR_NO_BUFFER_SPACE" || reason === "WebKit encountered an internal error") {
      signal(reason + " loading " + pathname);
    }
  };
  page.on("requestfailed", failed);
  let failure: string | void;
  try {
    await page.goto(url);
    failure = await Promise.race([unavailable, ready()]);
  } finally {
    page.off("requestfailed", failed);
  }
  if (failure) {
    test.info().annotations.push({ type: "loopback script failure", description: failure });
    await page.reload();
    await ready();
  }
  await page.locator("#openstudio-boot-overlay").waitFor({ state: "hidden" });
}
