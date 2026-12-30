import type { Page } from "@playwright/test";
import { readdir } from "node:fs/promises";
import path from "node:path";
import type { useDAWStore } from "../../src/store/useDAWStore";

declare global {interface Window {__dubbingEditorStore:typeof useDAWStore; __dubbingEditorBridge:typeof import("../../src/services/NativeBridge").nativeBridge}}
export async function loadDubbingScene(page: Page, showEditor: boolean) {
  const assets=process.env.OPENSTUDIO_DUBBING_WEBUI;
  const bridgeAsset=assets && (await readdir(path.join(assets,"assets"))).find(file=>/^NativeBridge-.*\.js$/.test(file));
  if(assets){
    if(!bridgeAsset)throw Error("Build the frontend first.");
    await page.route("https://studio.test/**",async route=>{
      const url=new URL(route.request().url()), file=path.resolve(assets,"."+decodeURIComponent(url.pathname==="/"?"/index.html":url.pathname));
      if(!file.startsWith(path.resolve(assets)+path.sep))return route.abort();
      await route.fulfill({path:file}).catch(()=>route.abort());
    });
  }
  await page.goto(assets?"https://studio.test/":"/");
  await page.locator('[aria-label="Main workspace"]').waitFor();
  await page.locator('[data-qa="app-startup-loading"]').waitFor({ state: "hidden" });
  // Let the document own module resolution. A long-running CDP evaluation can
  // lose its dynamic-import promise during collection on a busy renderer.
  if (bridgeAsset) {
    const entry = await page.locator('script[type="module"][src]').first().evaluate(el => (el as HTMLScriptElement).src);
    const bridge = new URL("./" + bridgeAsset, entry).href;
    await page.addScriptTag({ type: "module", content: `
      import * as app from ${JSON.stringify(entry)};
      import * as bridge from ${JSON.stringify(bridge)};
      window.__dubbingEditorStore = Object.values(app).find(v => typeof v?.getState === "function" && Array.isArray(v.getState().tracks));
      window.__dubbingEditorBridge = Object.values(bridge).find(v => typeof v?.productionLibrary === "function");
    ` });
  } else {
    // WebKit on Windows can lose a reused Vite connection during bootstrap.
    // Retry only the idempotent module read on ECONNRESET.
    const code = await (await page.request.get("/src/App.tsx", { maxRetries: 1, failOnStatusCode: true })).text();
    const url = code.match(/from "([^"]*useDAWStore\.ts[^"]*)"/)?.[1];
    if (!url) throw Error("Missing store module.");
    await page.addScriptTag({ type: "module", content: `
      import { useDAWStore } from ${JSON.stringify(url)};
      import { nativeBridge } from "/src/services/NativeBridge.ts";
      window.__dubbingEditorStore = useDAWStore;
      window.__dubbingEditorBridge = nativeBridge;
    ` });
  }
  await page.waitForFunction(() =>
    typeof window.__dubbingEditorStore?.getState === "function"
    && typeof window.__dubbingEditorBridge?.productionLibrary === "function",
  );
  await page.evaluate(showEditor => {
    const store = window.__dubbingEditorStore;
    const nativeBridge = window.__dubbingEditorBridge;
    nativeBridge.addPlaybackClip=async()=>true;
    store.setState({tracks:[]});
    store.getState().addTrack({id:"actor",name:"Actor"});
    nativeBridge.importMediaFile=async filePath=>({filePath,duration:4,sampleRate:48000,numChannels:1,format:"wav"});

    store.setState({showGettingStarted:false,inputProfileOnboardingSeen:true,autoBackupEnabled:false,globalLocked:false,projectRestoreError:"",
      productionPanel:showEditor ? "dialogue" : null,productionCueId:"source",syncClipsWithBackend:async()=>{},
      productionDocument:{version:1,video:null,reviews:[],characters:[{id:"mira",name:"Mira",language:"en"}],
        cues:[{id:"source",kind:"speech",voiceId:"",text:"Meet me at the station.",start:1,end:5,
          dialogue:{notes:"",accepted:null,status:"draft",characterId:"mira",language:"en",takes:[{id:"a",label:"First reading",offset:0,duration:2,voiceId:"v1"},
            {id:"b",label:"Second reading",offset:.25,duration:1.5,voiceId:"v2"}]}}],
        voices:["v1","v2"].map(id=>({id,name:id,rights:"self",evidence:"Fixture recording",filePath:"C:/"+id+".wav"}))}});
  }, showEditor);
  return page.getByRole("dialog",{name:"Dialogue & Dubbing"});
}
