import {expect,test} from "@playwright/test";
import {loadDubbingScene} from "./support/dubbingScene";
import {cloneEngines} from "../src/utils/cloneLanguages";
import type {CloneReference,SpeechCue,SpeechResult} from "../src/utils/speechSynthesis";

test("compares two Bengali readings and casts the selected voice on a saved line",async({page})=>{
  const editor=await loadDubbingScene(page,false);
  const reference:CloneReference={id:"b".repeat(32),sha256:"c".repeat(64),label:"My recording",rights:"self",scope:"My scene",evidence:"Own voice",createdAt:1,start:0,duration:4,sampleRate:24000,
    transcript:{version:1,revision:1,language:"bn",sha256:"e".repeat(64)}};
  await page.evaluate(({reference,engines})=>{
    const store=window.__dubbingEditorStore, bridge=window.__dubbingEditorBridge,doc=store.getState().productionDocument;
    const source=doc.cues[0];
    store.setState({productionPanel:"dialogue",productionDocument:{...doc,voices:[],characters:[{id:"mira",name:"Mira",language:"bn"}],
      cues:[{...source,text:"তোমার কণ্ঠে এই লাইনটি শুনি।",dialogue:{...source.dialogue!,takes:[],language:"bn"}}]}});
    type Engine="indicf5-local"|"banglabox-local";
    type Request={requestId:string;projectId:string;mode:string;provider:Engine;text:string;modelRevision:string;cue:SpeechCue;language:string};
    const jobs=new Map<string,SpeechResult>();
    let removed:Engine|undefined;
    const ownership=new Map<string,Engine>();
    bridge.productionLibrary=async(action,options)=>{
      const input=options as Request;
      if(action==="speechCloneStatus")return {success:true,available:true,ready:removed!==input.provider,installed:removed!==input.provider,device:"cpu",modelRevision:engines[input.provider].revision,reason:"Test runtime",installPath:"C:/packs/"+input.provider};
      if(action==="speechCloneList")return {success:true,references:[reference],issues:[]};
      if(action==="speechHistory")return {success:true,jobs:[...jobs.values()].map(j=>({...j,error:""}))};
      if(action==="speechVoices")return {success:true,available:false,reason:"Fixture",voices:[]};
      if(action==="speechGet")return {success:true,job:jobs.get(input.requestId)};
      throw Error(action);
    };
    bridge.sessionInterchange=async(action,options)=>{
      const input=options as Request;
      if(action==="start"&&input.mode==="speechSynthesize"){
        const provider=input.provider;
        jobs.set(input.requestId,{...input,version:1,state:"done",voiceId:reference.id,voiceName:reference.label,rate:1,sampleRate:24000,duration:4,
          cue:{...input.cue,assignment:{characterId:"mira",language:"bn"}},sha256:"f".repeat(64),filePath:"C:/fixture/"+input.requestId+".wav",createdAt:Date.now(),clone:reference,completed:true,
          generationPolicy:provider==="indicf5-local"?"indicf5-reference-text-v1":"banglabox-reference-audio-v1"});
        return {started:true,requestId:input.requestId};
      }
      if(action==="start"&&input.mode==="speechCloneUninstall"){ownership.set(input.requestId,input.provider);return {started:true,requestId:input.requestId};}
      if(action==="status"&&ownership.has(input.requestId)){removed=ownership.get(input.requestId);return {state:"done",requestId:input.requestId,result:{success:true}};}
      if(action==="status")return {state:"done",requestId:input.requestId,result:{success:true,job:jobs.get(input.requestId)}};
      throw Error(action);
    };
  },{reference,engines:cloneEngines});
  await editor.getByRole("button",{name:"Generate takes for this line"}).click();
  const speech=editor.getByRole("region",{name:"Local speech synthesis"});
  await speech.getByRole("button",{name:"Voice reference",exact:true}).click();
  const engine=speech.getByLabel("Voice engine"),language=speech.getByLabel("Output language");
  await expect(engine).toHaveValue("indicf5-local");
  await expect(language).toHaveValue("bn");
  await speech.getByLabel("Saved voice",{exact:true}).selectOption(reference.id);
  const generate=speech.getByRole("button",{name:"Generate saved cue with this reference"});
  await generate.click();
  await speech.getByRole("button",{name:"Pin this reading as A"}).click();
  await engine.selectOption("banglabox-local");
  await expect(language.locator("option")).toHaveCount(1);
  await generate.click();
  await expect(speech.getByRole("button",{name:/Play A.*IndicF5/})).toBeVisible();
  await expect(speech.getByRole("button",{name:/Play B.*BanglaBox/})).toBeVisible();
  await speech.getByRole("button",{name:"Cast voice B for character"}).click();
  await expect.poll(()=>page.evaluate(()=>window.__dubbingEditorStore.getState().productionDocument.characters?.[0].voiceBinding?.provider)).toBe("banglabox-local");
  await speech.getByText("Manage BanglaBox installation",{exact:true}).click();
  const setup = page.getByRole("dialog", {name:"AI Tools Setup", exact:true});
  await setup.locator("summary").filter({hasText:"Manage BanglaBox installation"}).click();
  await expect(setup.getByRole("button",{name:"Reinstall BanglaBox"})).toBeDisabled();
  await setup.getByLabel("Inference device").selectOption("cuda");
  await expect(setup.getByText(/Allow 14.23 GB/)).toBeVisible();
  await setup.getByRole("button",{name:"Remove BanglaBox pack"}).click();
  await setup.getByRole("button",{name:"Keep pack"}).click();
  await expect(setup.getByRole("button",{name:"Confirm removal"})).toHaveCount(0);
  await setup.getByRole("button",{name:"Remove BanglaBox pack"}).click();
  await setup.getByRole("button",{name:"Confirm removal"}).click();
  await expect(setup.getByText("BanglaBox · Needs setup", {exact:true})).toBeVisible();
  await setup.getByRole("button", {name:"Close", exact:true}).click();
  await expect(generate).toBeDisabled();
  await expect(speech.getByRole("button",{name:/Play A.*IndicF5/})).toBeVisible();
});
