import { expect, test } from "@playwright/test";
import { loadDubbingScene } from "./support/dubbingScene";

for (const mode of ["narrate", "dialogue"] as const) {
  test(`install offline stock voices in ${mode} with explicit drive confirmation`, async ({ page }) => {
    await loadDubbingScene(page, false);
    await page.evaluate(mode => {
      const bridge = window.__dubbingEditorBridge;
      let ready = false;
      const catalog = () => ({
        success: true, available: ready, reason: ready ? "" : "Stock setup required.", canSetup: true,
        voices: ready ? [{id:"espeak-ng:en-US", name:"Studio A · English (US)", language:"en-US", isDefault:true}] : [],
      });
      bridge.browseForFolder = async () => "/Volumes/Audio";
      bridge.productionLibrary = async action => {
        if (action === "speechVoices") return catalog();
        if (action === "speechCloneStatus") return {success:true, available:false, ready:false, reason:"Unavailable"};
        if (action === "speechCloneList") return {success:true, references:[], issues:[]};
        if (action === "speechHistory") return {success:true, jobs:[]};
        throw Error("Unexpected speech action " + action);
      };
      bridge.sessionInterchange = async (action, options) => {
        const request = options as Record<string,unknown>;
        if (action === "start") {
          if (request.mode !== "speechStockSetup" || request.confirmed !== true ||
              request.installParent !== "/Volumes/Audio" || ready) throw Error("Unconfirmed stock setup.");
          ready = true;
          return {started:true,requestId:request.requestId};
        }
        return {state:"done",requestId:request.requestId,result:catalog()};
      };
      window.__dubbingEditorStore.setState({productionPanel:mode});
    }, mode);
    if (mode === "narrate") {
      await page.getByRole("button",{name:"Voice library",exact:true}).click();
    } else {
      await page.getByRole("button",{name:"Generate takes for this line"}).click();
      await page.getByRole("button",{name:"Installed voice",exact:true}).click();
    }
    await expect(page.getByRole("checkbox",{name:/Download eSpeak NG/})).toHaveCount(0);
    await page.getByRole("button", {name:"Set up stock voices", exact:true}).click();
    const setup = page.getByRole("dialog", {name:"AI Tools Setup", exact:true});
    const checkbox = setup.getByRole("checkbox",{name:/Download eSpeak NG/});
    const install = setup.getByRole("button",{name:"Install stock voices",exact:true});
    await expect(install).toBeDisabled();
    await checkbox.check();
    await setup.getByRole("button",{name:"Choose stock voice folder"}).click();
    await expect(checkbox).not.toBeChecked();
    await expect(install).toBeDisabled();
    await checkbox.check();
    await install.click();
    await expect(setup.getByText("Stock voices ready", {exact:true})).toBeVisible();
    await setup.getByRole("button", {name:"Close", exact:true}).click();
    if (mode === "narrate") {
      await page.getByRole("button",{name:/Studio A · English/}).click();
      await expect(page.getByLabel("Speech model")).toHaveValue("windows-local");
    } else {
      await expect(page.getByLabel("Installed speech voice")).toHaveValue("espeak-ng:en-US");
    }
  });
}
