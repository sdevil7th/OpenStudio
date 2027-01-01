import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openstudio.inputProfiles.v1', JSON.stringify({ schemaVersion: 1,
      keyboardProfileId: 'openstudio', mouseProfileId: 'openstudio', onboardingSeen: true }));
    localStorage.setItem('openstudio_essentialControlsDismissed', 'true');
  });
  await page.goto('/');
  await expect(page.getByText('Starting OpenStudio...', { exact: true })).toBeHidden({ timeout: 20000 });
  await page.evaluate(async () => {
    const { nativeBridge } = await import('/src/services/NativeBridge.ts');
    (window as any).__pickerCalls = [];
    nativeBridge.showOpenDialog = async (...args) => { (window as any).__pickerCalls.push(args); return ''; };
  });
});

for (const surface of ['action', 'menu', 'batch', 'video', 'ddp']) {
  test(`${surface} picker supplies its media filter to the native dialog`, async ({ page }) => {
    if (surface === 'action') {
      await page.evaluate(async () => {
        const { getRegisteredAction } = await import('/src/store/actionRegistry.ts');
        getRegisteredAction('insert.mediaFile')!.execute();
      });
    } else if (surface === 'menu') {
      await page.getByRole('menuitem', { name: 'Insert menu', exact: true }).click();
      await page.getByText('Media file...', { exact: true }).click();
    } else {
      await page.evaluate(async surface => {
        const { useDAWStore } = await import('/src/store/useDAWStore.ts');
        useDAWStore.setState(surface === 'video' ? { productionPanel: 'delivery' }
          : { [surface === 'batch' ? 'showBatchConverter' : 'showDDPExport']: true });
      }, surface);
      if (surface === 'video') await page.getByText('Independent reference & audio report', { exact: true }).click();
      await page.getByRole('button', { name: surface === 'batch' ? 'Browse File' : surface === 'video' ? 'Link video reference' : 'Browse...', exact: true }).click();
    }
    await expect.poll(() => page.evaluate(() => (window as any).__pickerCalls.length)).toBe(1);
    const [, filter] = await page.evaluate(() => (window as any).__pickerCalls[0]);
    expect(filter.split(';')).toContain(surface === 'video' ? '*.mp4' : '*.wav');
    expect(filter).not.toContain('*.osproj');
    if (surface === 'action' || surface === 'menu') expect(filter.split(';')).toContain('*.mp4');
  });
}

test('DDP requests a folder and cancellation does not start exporting', async ({ page }) => {
  await page.evaluate(async () => {
    const { nativeBridge } = await import('/src/services/NativeBridge.ts');
    const { useDAWStore } = await import('/src/store/useDAWStore.ts');
    (window as any).__folderCalls = []; (window as any).__exports = 0;
    nativeBridge.showOpenDialog = async () => '/tmp/source.wav';
    nativeBridge.browseForFolder = async title => { (window as any).__folderCalls.push(title); return ''; };
    nativeBridge.exportDDP = async () => { (window as any).__exports++; return true; };
    useDAWStore.setState({ showDDPExport: true, regions: [{ id: 'r', name: 'Track', startTime: 0, endTime: 4, color: '#fff' }] });
  });
  await page.getByRole('button', { name: 'Browse...', exact: true }).click();
  await page.getByRole('button', { name: 'Export DDP', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__folderCalls.length)).toBe(1);
  expect(await page.evaluate(() => (window as any).__exports)).toBe(0);
});

test('Project Manager can cancel, retry and explain how to bring a desktop mix back to a phone', async ({page}) => {
  await page.setViewportSize({width:1280,height:800});
  const descriptor = await page.evaluate(async () => {
    const { useDAWStore, createDefaultTrack } = await import('/src/store/useDAWStore.ts');
    const { nativeBridge } = await import('/src/services/NativeBridge.ts');
    const track = createDefaultTrack('print-source', 'Phone source');
    track.clips = [{ id:'one', name:'Take', filePath:'C:/take.wav', startTime:1, duration:2, offset:0,
      sampleRate:48000, color:'#4361ee', volumeDB:0, fadeIn:0, fadeOut:0 }];
    const projectPersistentId = crypto.randomUUID();
    const projectPath = 'D:/Collected/session.osproj';
    const file = `D:/Collected/StudioMix-${projectPersistentId}-7.wav`;
    let rendered = false, attempt = 0;
    nativeBridge.hasNativeBackend = () => true;
    nativeBridge.browseForFolder = async () => 'D:/';
    nativeBridge.loadProjectFromFile = async path => path === projectPath
      ? JSON.stringify({projectPersistentId,savedAt:7}) : '';
    nativeBridge.fileExists = async path => path === file && rendered;
    nativeBridge.renderProject = async options => {
      if (++attempt === 1) return new Promise<boolean>(resolve => {
        options.signal?.addEventListener('abort', () => resolve(false), {once:true});
        document.body.dataset.phoneRender = 'pending';
      });
      rendered = options.filePath === file && options.sampleRate === 48000 && options.channels === 2 &&
        options.startTime === 0 && options.endTime === 3 && options.bitDepth === 32 &&
        options.addTail === true && options.tailLength === 3000 && options.includeMetronome === false && options.normalize === false;
      return rendered;
    };
    useDAWStore.setState({showMediaPool:true, tracks:[track], projectPersistentId,
      syncClipsWithBackend:async () => {},
      collectProjectMedia: async () => ({success:true, copied:1, projectPath})});
    return projectPath;
  });
  const button = page.getByRole('button',{name:'Prepare for phone…'});
  await button.click();
  await expect(page.locator('body')).toHaveAttribute('data-phone-render','pending');
  await page.getByRole('button',{name:'Cancel phone mix'}).click();
  await expect(page.getByText(/Cancelled. Ignore any unfinished copy/)).toBeVisible();
  await button.click();
  const status = page.getByRole('status').filter({hasText:'Bring back desktop mix'});
  await expect(status).toContainText(descriptor);
  await expect(status).toBeInViewport();
  await expect(button).toBeEnabled();
  await expect(button).toBeInViewport();
});

for (const provider of ["google","huggingface"] as const) test("desktop private sync · consent, delayed save, return and stop on "+provider,async({page})=>{
  await page.setViewportSize({width:1120,height:740});
  await page.evaluate(async name=>{
    const {useDAWStore:store,createDefaultTrack}=await import("/src/store/useDAWStore.ts");
    const {nativeBridge}=await import("/src/services/NativeBridge.ts");
    const {watchCloud}=await import("/src/services/desktopCloud.ts");
    const track=createDefaultTrack("one","Local song");
    track.clips=[{id:"c",name:"take",filePath:"/local.wav",duration:2,offset:0,startTime:0,
      sampleRate:48000,color:"#675bdb",volumeDB:0,fadeIn:0,fadeOut:0}];
    const project=crypto.randomUUID();
    let grant="off", link:Record<string,unknown>|undefined;
    let renders=0,creations=0;
    const backend=async(raw:string)=>{
      const action=JSON.parse(raw);
      if(action.project!==project||action.path!=="/studio/track.osproj"||action.provider&&action.provider!==name)
        throw Error("Wrong project or provider");
      const label=name==="google"?"Test Drive":"Personal bucket";
      const ok={ok:true};
      switch(action.op){
        case "status":return {...ok,google:"off",huggingface:"off",[name]:grant,link};
        case "start":grant="pending";return {...ok,ticket:{url:"https://auth.openstudio.org.in/connect/"+"x".repeat(43),code:"01234567"}};
        case "discover":grant="signed";return {...ok,projects:link?[{id:"one",label,remembered:true}]:[]};
        case "setup":return {...ok,id:"setup",code:"oslib1-"+"x".repeat(43)};
        case "create":
          if(action.id!=="setup")throw Error("Lost reservation");
          document.body.dataset.creations=String(++creations);
          if(creations<=2)return {ok:false,retry:1800,error:"Temporary setup failure"};
          link={provider:name,label,synced:false};return ok;
        case "prepare":if(action.frames!==240000)throw Error("Wrong extent");
          return {...ok,id:"test",path:"/studio/.OpenStudioMix-test.wav"};
        case "mark":return {...ok,link};
        case "send":link={...link,synced:true,queued:false};document.body.dataset.uploaded=String(renders);return {...ok,link};
        case "check":
          if(document.body.dataset.expire){
            delete document.body.dataset.expire;
            grant="expired";link={...link,queued:true};
            return {ok:false,error:"Account expired"};
          }
          return {...ok,link};
        case "unlink":link=undefined;return ok;
        default:throw Error("Unexpected command");
      }
    };
    (window as any).__JUCE__={backend:{desktopCloud:backend}};
    nativeBridge.fileExists=async()=>false;
    nativeBridge.openExternalURL=async url=>url.startsWith("https://auth.openstudio.org.in/connect/");
    nativeBridge.renderProject=async options=>{
      if(options.filePath!=="/studio/.OpenStudioMix-test.wav"||options.channels!==2||options.normalize||
        options.sampleRate!==48000||options.bitDepth!==32||options.includeMetronome!==false)return false;
      renders++;return true;
    };
    store.setState({showMediaPool:true,projectPath:"/studio/track.osproj",projectPersistentId:project,tracks:[track],isModified:false,
      syncClipsWithBackend:async()=>{}});
    watchCloud();
  },provider);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const title=provider==="google"?"Google Drive":"Hugging Face";
  await page.getByRole("tab",{name:"Cloud sync"}).click();
  await button(title).click();
  await button("Connect "+title).click();
  const pin=page.getByLabel("Sign-in code",{exact:true});
  await expect(pin).toHaveValue("01234567");
  await expect(page.getByText(/Enter this code only/)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(pin).toBeFocused();
  expect(await pin.evaluate(e=>(e as HTMLInputElement).selectionEnd)).toBe(8);
  await button("Check sign-in").click();
  await button("Sync this project…").click();
  await expect(button("Enable automatic sync")).toBeDisabled();
  await page.getByLabel(/saved the code/).check();
  await button("Enable automatic sync").click();
  await expect(page.getByText(/Setup will retry automatically/)).toBeVisible();
  const body=page.locator("body");
  await expect(button("Enable automatic sync")).toBeDisabled();
  await button("Cancel").click();
  await expect(button("Sync this project…")).toBeDisabled();
  await expect(page.getByRole("timer").filter({hasText:"paused setup"})).toBeVisible();
  await page.waitForTimeout(2100);
  await expect(body).toHaveAttribute("data-creations","1");
  await button("Sync this project…").click();
  await page.getByLabel(/saved the code/).check();
  await button("Enable automatic sync").click();
  await expect(page.getByText(/Setup will retry automatically/)).toBeVisible();
  await expect(body).toHaveAttribute("data-uploaded","1",{timeout:15000});
  await expect(body).toHaveAttribute("data-creations","3");
  await expect(page.getByText("Automatic sync on",{exact:true})).toBeVisible();
  const panel=page.getByRole("tabpanel");
  expect(await panel.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
  await page.evaluate(async()=>{
    const {useDAWStore:store}=await import("/src/store/useDAWStore.ts");
    store.setState(s=>({transport:{...s.transport,isPlaying:true,loopEnabled:true,loopStart:0,loopEnd:1}}));
    for(let i=0;i<3;i++)window.dispatchEvent(new Event("openstudio:desktop-saved"));
  });
  await page.waitForTimeout(3700);
  await expect(body).toHaveAttribute("data-uploaded","1");
  await page.evaluate(async()=>{
    const {useDAWStore:store}=await import("/src/store/useDAWStore.ts");
    store.setState(s=>({transport:{...s.transport,isPlaying:false}}));
  });
  await expect(body).toHaveAttribute("data-uploaded","2",{timeout:10000});
  await page.evaluate(()=>{document.body.dataset.expire="1"});
  await button("Check for updates").click();
  await expect(button("Reconnect "+title)).toBeVisible();
  await expect(button("Sync mix now")).toBeDisabled();
  await button("Reconnect "+title).click();
  await button("Check sign-in").click();
  await expect(body).toHaveAttribute("data-uploaded","3",{timeout:10000});
  await page.getByRole("button",{name:/ · linked$/}).click();
  await expect(button("Open linked copy")).toBeVisible();
  await page.getByLabel("Restore a separate local copy").check();
  await expect(button("Choose folder and restore…")).toBeDisabled();
  await page.getByLabel("Project or library recovery code").fill("oslib1-"+"y".repeat(43));
  await expect(button("Choose folder and restore…")).toBeEnabled();
  await expect(page.getByText(/This copy stays offline/)).toBeVisible();
  await button("Cancel").click();
  await button("Stop project sync…").click();
  await button("Stop project sync").click();
  await expect(button("Sync this project…")).toBeVisible();
  await expect(page.getByText("Automatic sync on")).toHaveCount(0);
});

for (const choice of ["phone mix","desktop tracks"] as const) test("desktop private sync · review and open "+choice,async({page})=>{
  await page.setViewportSize({width:1000,height:700});
  await page.evaluate(async()=>{
    const {useDAWStore:store}=await import("/src/store/useDAWStore.ts");
    const project=crypto.randomUUID();
    const original="/local/Original.osproj";
    const backend=async(raw:string)=>{
      const command=JSON.parse(raw);
      if(command.project!==project || command.path!==original)throw Error("Wrong song");
      const link={provider:"google",label:"Private test",reviewedHead:"second",additions:2,synced:true,update:true};
      if(command.op==="status")return {ok:true,google:"signed",huggingface:"off",link};
      if(command.op==="adopt"){
        if(command.provider!=="google"||command.reviewedHead!=="second")throw Error("Unreviewed revision");
        return {ok:true,path:command.keepTracks?"/local/With takes.osproj":"/private/Phone mix.osproj"};
      }
      throw Error("Unexpected request");
    };
    (window as any).__JUCE__={backend:{desktopCloud:backend}};
    store.setState({showMediaPool:true,projectPath:original,projectPersistentId:project,isModified:true,
      requestOpenProject:async(path:string)=>{document.body.dataset.opened=path}});
  });
  await page.getByRole("tab",{name:"Cloud sync"}).click();
  const keep=page.getByRole('button',{name:'Open with desktop tracks',exact:true});
  const mix=page.getByRole('button',{name:'Open phone update',exact:true});
  await expect(keep).toBeDisabled();
  await expect(mix).toBeDisabled();
  await expect(page.getByText(/2 muted phone audio tracks/)).toBeVisible();
  await page.evaluate(async()=>{
    const {useDAWStore:store}=await import("/src/store/useDAWStore.ts");
    store.setState({isModified:false});
  });
  await expect(keep).toBeEnabled();
  await expect(mix).toBeEnabled();
  expect(await page.getByRole('tabpanel').evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
  await (choice==="phone mix"?mix:keep).click();
  await expect(page.locator('body')).toHaveAttribute('data-opened',
    choice==="phone mix"?"/private/Phone mix.osproj":"/local/With takes.osproj");
});

for(const switched of [false,true])test("desktop private sync · fresh consent survives only the reviewed versions · switch "+switched,async({page})=>{
  await page.setViewportSize({width:1050,height:700});
  await page.evaluate(async change=>{
    const {useDAWStore:store}=await import("/src/store/useDAWStore.ts");
    const project=crypto.randomUUID();
    let head="first",adopted=false;
    const backend=async(raw:string)=>{
      const command=JSON.parse(raw);
      if(command.op==="check") head="second";
      if(command.op==="adopt"){
        if(command.reviewedHead!=="second"||command.keepLocal!=="same-local"||command.keepTracks)
          throw Error("Wrong consent");
        adopted=true;
        return {ok:true,path:"/saved/Phone mix.osproj"};
      }
      if(adopted){
        if(change)store.setState({projectPath:"/other.osproj"});
        document.body.dataset.statusFailed="yes";
        return {ok:false,error:"Simulated follow-up failure"};
      }
      return {ok:true,google:"signed",huggingface:"off",link:{provider:"google",label:"Pilot",reviewedHead:head,
        updatedAt:head==="first"?1000000000000:1700000000000,review:"same-local",queued:true,synced:true,update:true}};
    };
    (window as any).__JUCE__={backend:{desktopCloud:backend}};
    store.setState({showMediaPool:true,projectPath:"/Original.osproj",projectPersistentId:project,isModified:false,
      requestOpenProject:async(path:string)=>{document.body.dataset.opened=path}});
  },switched);
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  await page.getByRole("tab",{name:"Cloud sync"}).click();
  const approve=page.getByLabel(/Keep my newer desktop save/);
  const open=button("Open phone update");
  await expect(open).toBeDisabled();
  await approve.check();
  await expect(open).toBeEnabled();
  await button("Check for updates").click();
  await expect(approve).not.toBeChecked();
  await expect(open).toBeDisabled();
  await expect(button("Open with desktop tracks")).toHaveCount(0);
  await approve.check();
  await open.click();
  const body=page.locator('body');
  await expect(body).toHaveAttribute('data-status-failed','yes');
  if(switched){
    await expect(approve).toBeEnabled();
    await expect(body).not.toHaveAttribute('data-opened',/.+/);
  }else await expect(body).toHaveAttribute('data-opened','/saved/Phone mix.osproj');
});

for(const provider of ["google","huggingface"] as const)test("desktop private sync · review an interrupted mix on "+provider,async({page})=>{
  await page.setViewportSize({width:1050,height:700});
  const first="11111111-1111-4111-8111-111111111111",second="22222222-2222-4222-8222-222222222222";
  await page.evaluate(async({provider,first,second})=>{
    const {useDAWStore:store}=await import("/src/store/useDAWStore.ts");
    const project=crypto.randomUUID(),original="/local/Original.osproj";
    const account={ok:true,google:provider==="google"?"signed":"off",huggingface:provider==="huggingface"?"signed":"off"};
    let checks=0,adopted=false;
    const backend=async(raw:string)=>{
      const command=JSON.parse(raw);
      if(command.project!==project||command.path!==original||command.op!=="status"&&command.provider!==provider)
        throw Error("Wrong project or connection");
      if(command.op==="check")checks++;
      else if(command.op==="adopt"){
        if(checks!==3||command.reviewedHead!=="same-head"||command.keepLocal!=="same-local"||
          command.reviewedMix!==second||command.keepTracks)throw Error("Wrong interrupted mix consent");
        adopted=true;
        document.body.dataset.reviewedMix=command.reviewedMix;
        return {ok:true,path:"/local/Phone copy.osproj"};
      }else if(command.op!=="status")throw Error("Unexpected transfer");
      if(adopted)return account;
      // The first review deliberately lacks proof. Refreshing later changes
      // only the staged print, leaving the local stamp and remote head intact.
      return {...account,link:{provider,label:"Pilot",synced:true,pending:true,checkPending:!checks,update:!!checks,
        ...(checks?{reviewedHead:"same-head",review:"same-local",additions:2,
          reviewMix:checks===1?undefined:checks===2?first:second}:{})}};
    };
    (window as any).__JUCE__={backend:{desktopCloud:backend}};
    store.setState({showMediaPool:true,projectPath:original,projectPersistentId:project,isModified:false,
      requestOpenProject:async(path:string)=>{document.body.dataset.opened=path}});
  },{provider,first,second});
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.getByRole("tab",{name:"Cloud sync"}).click();
  const approve=page.getByLabel(/Stop retrying this mix/),open=button("Open phone update");
  const check=button("Check for updates"),tracks=button("Open with desktop tracks");
  await expect(button("Retry queued mix")).toBeEnabled();
  await check.click();
  await expect(page.getByText(/could not verify the interrupted mix/)).toBeVisible();
  await expect(approve).toHaveCount(0);
  await expect(tracks).toHaveCount(0);
  await expect(open).toBeDisabled();
  await check.click();
  await expect(page.getByText(/The queued mix may not have synced/)).toBeVisible();
  await expect(page.getByText(".OpenStudioMix-"+first+".wav",{exact:true})).toBeVisible();
  await expect(open).toBeDisabled();
  await approve.check();
  await expect(open).toBeEnabled();
  await check.click();
  await expect(page.getByText(".OpenStudioMix-"+second+".wav",{exact:true})).toBeVisible();
  await expect(approve).not.toBeChecked();
  await expect(open).toBeDisabled();
  await expect(tracks).toHaveCount(0);
  expect(await page.getByRole("tabpanel").evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
  await approve.check();
  await open.click();
  await expect(page.locator("body")).toHaveAttribute("data-reviewed-mix",second);
  await expect(page.locator("body")).toHaveAttribute("data-opened","/local/Phone copy.osproj");
});

test('desktop private sync · a branch chosen elsewhere requires explicit consent',async({page})=>{
  await page.setViewportSize({width:920,height:670})
  await page.evaluate(async()=>{
    const {useDAWStore:store}=await import("/src/store/useDAWStore.ts")
    const project=crypto.randomUUID()
    let downloadId:string|undefined
    const backend=async(raw:string)=>{
      const command=JSON.parse(raw)
      if(command.op==='check'&&command.repair&&command.reviewedHead==='resolved'){
        downloadId='replacement'
        return {ok:true,link:{provider:'google',update:true}}
      }
      if(command.op==='adopt'){
        if(command.downloadId!=='replacement'||!command.acceptResolution||command.keepLocal!=='stamp'||command.reviewedHead!=='resolved'||command.keepTracks)
          throw Error('Missing explicit review')
        return {ok:true,path:'/resolved/Chosen.osproj'}
      }
      if(command.op!=='status')throw Error('Unexpected automatic action')
      return {ok:true,google:'signed',huggingface:'off',link:{provider:'google',synced:true,label:'Private',
        downloadId,resolvedElsewhere:true,review:'stamp',reviewedHead:'resolved',update:true,additions:1}}
    }
    Object.assign(window,{__JUCE__:{backend:{desktopCloud:backend}}})
    store.setState({showMediaPool:true,projectPath:'/Original.osproj',projectPersistentId:project,isModified:false,
      requestOpenProject:async(path:string)=>{document.body.dataset.opened=path}})
  })
  await page.getByRole('tab',{name:'Cloud sync'}).click()
  const open=page.getByRole('button',{name:'Open chosen version'})
  await expect(open).toBeDisabled()
  await expect(page.getByRole('button',{name:'Open with desktop tracks'})).toHaveCount(0)
  const accept=page.getByLabel(/sync the chosen version/)
  await accept.check()
  await expect(open).toBeEnabled()
  await page.getByText('Missing or changed download?').click()
  await page.getByRole('button',{name:'Download fresh copy'}).click()
  await expect(page.getByText(/New copy verified/)).toBeVisible()
  await expect(open).toBeDisabled()
  await expect(accept).not.toBeChecked()
  await accept.check()
  await open.click()
  await expect(page.locator('body')).toHaveAttribute('data-opened','/resolved/Chosen.osproj')
})

test("Local jobs require review, revoke approval on edit and await cancellation",async({page})=>{
  await page.setViewportSize({width:1024,height:740});
  await page.evaluate(async()=>{
    const {useDAWStore}=await import('/src/store/useDAWStore.ts');
    const {nativeBridge}=await import('/src/services/NativeBridge.ts');
    nativeBridge.browseForFolder=async()=>"/studio/Replies";
    const calls:string[]=[];
    let pending:{id:string;resolve:(result:unknown)=>void}|undefined;
    const backend=async(id:string,raw:string)=>{
      if(raw==="cancel"){
        if(id===pending?.id) pending.resolve({ok:false,error:"Local job stopped."});
        return true;
      }
      const {op,review}=JSON.parse(raw);
      calls.push(op);
      document.body.dataset.jobs=calls.join(",");
      if(op==="review")return {ok:true,version:1,kind:"speech",model:"Mac voice",voice:"Alex",text:"Review this line",
        name:"reply.osjob",start:24000,end:96000,freeMiB:1024,reserveMiB:128,token:"checked"};
      if(op!=="render"||review!=="checked")throw Error("Missing approval");
      if(!pending)return new Promise(resolve=>{pending={id,resolve}});
      return {ok:true,version:1,name:"reply.osjob",bytes:4000};
    };
    (window as any).__JUCE__={backend:{desktopInbox:backend}};
    useDAWStore.setState({showMediaPool:true});
  });
  await page.getByRole("tab",{name:"Local jobs"}).click();
  await expect(page.getByRole("tab",{name:"Cloud sync"})).toHaveCount(0);
  const code=page.getByLabel("Job code");
  await page.getByLabel("Request file").setInputFiles({name:"request.osjob",mimeType:"application/octet-stream",buffer:Buffer.alloc(9217)});
  await code.fill("local");
  const preview=page.getByRole("button",{name:"Choose reply folder and review"});
  const render=page.getByRole("button",{name:"Render locally and save reply"});
  await preview.click();
  await expect(page.getByText(/9 KiB/)).toBeVisible();
  await page.getByLabel("Request file").setInputFiles({name:"request.osjob",mimeType:"application/octet-stream",buffer:Buffer.alloc(80)});
  await preview.click();
  await expect(page.getByText("Review this line")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-jobs","review");
  await code.fill("new");
  await expect(render).toHaveCount(0);
  await preview.click();
  await render.click();
  await page.getByRole("button",{name:"Cancel local job"}).click();
  await expect(page.getByText("Local job stopped.")).toBeVisible();
  await expect(render).toHaveCount(0);
  await preview.click();
  await render.click();
  await expect(page.getByText(/Encrypted reply saved/)).toBeVisible();
  await expect(code).toHaveValue("");
  await expect(page.locator("body")).toHaveAttribute("data-jobs","review,review,render,review,render");
});
