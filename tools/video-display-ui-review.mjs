import path from "node:path";
import {writeFile} from "node:fs/promises";

// Uses long.mp4 created by verify-video-display.py. The 1 s gaps and crop
// make the picture and sound boundaries independently identifiable after export.
export async function reviewLongEditedVideo({page, source, output, check, openPanel, panel}) {
  const started = performance.now();
  const loaded = await page.evaluate(async file => {
    const {store} = window.__videoQA;
    await store.getState().importExternalMediaAtTimeline({filePath:file, startTime:1});
    const clip = store.getState().tracks[0]?.clips[0];
    return {duration:clip?.duration, prepared:clip?.filePath};
  }, source);
  check("the long source imported with its prepared audio", loaded.duration === 1802 && !!loaded.prepared);
  await openPanel();
  await panel().getByLabel("Source trim start (seconds)", {exact:true}).fill("3");
  await panel().getByLabel("Linked duration (seconds)", {exact:true}).fill("1798");
  await panel().getByRole("button", {name:"Apply linked move / trim", exact:true}).click();
  await page.waitForFunction(() => window.__videoQA.store.getState().tracks[0].clips[0].duration === 1798);
  await panel().getByLabel("Crop right (%)", {exact:true}).fill("50");
  await panel().getByRole("button", {name:"Apply picture crop", exact:true}).click();
  await page.waitForFunction(() => window.__videoQA.store.getState().tracks[0].clips[0].linkedVideo.crop?.right === 0.5);
  const exp = page.getByRole("region", {name:"Video export", exact:true});
  await exp.getByLabel("Delivery parent folder", {exact:true}).fill(output);
  await exp.getByLabel("New delivery folder", {exact:true}).fill("thirty-minute-edit");
  await exp.getByLabel("Picture export mode", {exact:true}).selectOption("encode");
  await exp.getByLabel("Video delivery format", {exact:true}).selectOption("mp4-h264");
  await exp.getByLabel("Encoded video canvas", {exact:true}).selectOption("640x360");
  await exp.getByLabel("Output frame rate", {exact:true}).selectOption("24/1");
  await exp.getByLabel("Video export start (seconds)", {exact:true}).fill("0");
  await exp.getByLabel("Video export end (seconds)", {exact:true}).fill("1800");
  const encoding = performance.now();
  await exp.getByRole("button", {name:"Export video package", exact:true}).click();
  await exp.getByRole("status").filter({hasText:"thirty-minute-edit"}).waitFor({timeout:15*60*1000});
  check("edited H.264 package for a full 30 minutes published", true);
  await writeFile(path.join(output,"long-edit.json"), JSON.stringify({
    source, prepared:loaded.prepared, exportSeconds:(performance.now()-encoding)/1000,
    totalSeconds:(performance.now()-started)/1000,
  }, null, 2));
}

export async function reviewHdr10({page,source,output,check,openPanel,dialog,panel}) {
  const admitted=await page.evaluate(async file=>{
    const {store}=window.__videoQA;
    await store.getState().importExternalMediaAtTimeline({filePath:file,startTime:0});
    return store.getState().tracks[0]?.clips[0]?.linkedVideo?.displayGeometry;
  },source);
  check("a tagged HEVC Main 10 source with mastering and CLL imports",admitted?.hdr10===true);
  const rejected=await page.evaluate(async root=>{
    const {store}=window.__videoQA;
    const cases=[];
    for(const name of ["no-mastering.mp4","bad-container.mp4"]) {
      const count=store.getState().tracks.length;
      let reason="";
      try {await store.getState().importExternalMediaAtTimeline({filePath:root+"/"+name,startTime:3});}catch(e){reason=String(e);}
      cases.push({name,rejected:store.getState().tracks.length===count,reason:reason||store.getState().toastMessage});
    }
    return cases;
  },path.dirname(source));
  await writeFile(path.join(output,"rejected.json"),JSON.stringify(rejected,null,2));
  check("missing mastering and mismatched container primaries are refused",rejected.every(o=>o.rejected)
    &&/mastering|light level/i.test(rejected[0].reason) && /HDR|color|primaries/i.test(rejected[1].reason));
  await page.evaluate(()=>window.__videoQA.store.getState().seekTo(.5));
  await openPanel();
  const viewer=page.getByRole("region",{name:"Synchronized video preview"}),exp=page.getByRole("region",{name:"Video export",exact:true});
  await viewer.getByText("HDR10 · tone-mapped SDR preview",{exact:true}).waitFor();
  const image=await viewer.locator("img").getAttribute("src");
  await writeFile(path.join(output,"timing-reference.jpg"),Buffer.from(image.split(",")[1],"base64"));
  check("the monitor explicitly labels the tone-mapped SDR reference",true);
  await exp.getByLabel("Delivery parent folder",{exact:true}).fill(output);
  await exp.getByLabel("New delivery folder",{exact:true}).fill("hdr10-copy");
  await exp.getByLabel("Video delivery format",{exact:true}).locator("option:checked").filter({hasText:/HDR10.*FFV1/}).waitFor({state:"attached"});
  check("the original HDR10 chart can also select lossless edited delivery",await exp.getByLabel("Video delivery format",{exact:true}).inputValue()==="mkv");
  await exp.getByLabel("Picture export mode",{exact:true}).selectOption("copy");
  await exp.getByRole("button",{name:"Export video package"}).click();
  const ok=exp.getByRole("status").filter({hasText:"hdr10-copy"}),error=dialog().getByRole("alert");
  await ok.or(error).first().waitFor({timeout:90000});
  if (!await ok.isVisible()) throw new Error("HDR10 delivery failed: "+await error.innerText());
  check("the app publishes a verified HDR10 original-picture copy",true);
  await exp.screenshot({path:path.join(output,"hdr10-delivery.png")});
}

export async function reviewVideoDisplay({page,source,output,check,openPanel,dialog,panel}) {
  const fixture=path.dirname(source), units=["portrait.mp4","top.mkv","bottom.mkv","clockwise.mp4","inverted.mp4","uhd.mp4"];
  const inspect=await page.evaluate(async({fixture,units})=>{
    const {store}=window.__videoQA;
    for(const [index,name] of units.entries()) {
      await store.getState().importExternalMediaAtTimeline({filePath:fixture+"/"+name,startTime:index*1.5});
    }
    store.getState().setZoom(180);
    return store.getState().tracks.map(t=>({name:t.name,id:t.clips[0].id,geometry:t.clips[0].linkedVideo.displayGeometry}));
  },{fixture,units});
  await writeFile(path.join(output,"source-geometry.json"),JSON.stringify(inspect,null,2));
  check("six SDR sources import with square-pixel display geometry",inspect.length===6
    &&inspect[0].geometry?.width===108&&inspect[0].geometry?.height===256&&inspect[0].geometry?.rotation===90
    &&inspect[1].geometry?.fieldOrder==="tb"&&inspect[2].geometry?.fieldOrder==="bt"
    &&inspect[3].geometry?.rotation===270&&inspect[4].geometry?.rotation===180&&inspect[5].geometry?.width===3840);
  const rejected=await page.evaluate(async fixture=>{
    const {store}=window.__videoQA;
    const outcomes=[];
    for(const file of ["diagonal.mp4","pq.mkv"]) {
      const count=store.getState().tracks.length;
      try {await store.getState().importExternalMediaAtTimeline({filePath:fixture+"/"+file,startTime:12});} catch {}
      outcomes.push(store.getState().tracks.length===count);
    }
    return outcomes;
  },fixture);
  check("diagonal and HDR sources leave the open timeline intact",rejected.every(Boolean));
  await page.waitForFunction(id=>{
    const n=window.Konva.stages.find(s=>s.container().closest(".timeline-container"))?.findOne(".linked-clip-"+id);
    return n?.findOne(".linked-video-head")?.image()?.complete&&n?.findOne(".linked-video-tail")?.image()?.complete;
  },inspect[0].id,{timeout:20000});
  const images=await page.evaluate(id=>{
    const group=window.Konva.stages.find(s=>s.container().closest(".timeline-container")).findOne(".linked-clip-"+id);
    return ["head","tail"].map(role=>group.findOne(".linked-video-"+role).image().src.split(",")[1]);
  },inspect[0].id);
  for(const [i,role] of ["head","tail"].entries())await writeFile(path.join(output,"portrait-"+role+".jpg"),Buffer.from(images[i],"base64"));
  check("visible start and end thumbnails decoded",images.every(v=>v.length>100));
  await openPanel();
  const monitor=page.getByRole("region",{name:"Synchronized video preview"}), exp=page.getByRole("region",{name:"Video export",exact:true});
  async function select(index) {
    await panel().getByRole("button",{name:new RegExp("^"+inspect[index].name+" · 1$")}).click();
    await page.evaluate(t=>window.__videoQA.store.getState().seekTo(t),index*1.5+.5);
    await monitor.locator("img").waitFor({timeout:18000});
    await page.waitForFunction(t=>Math.abs(Number(document.querySelector('[aria-label="Synchronized video preview"] img')?.dataset.videoClock)-t)<.001,index*1.5+.5);
  }
  await select(0);
  const preview=await monitor.locator("img").evaluate(el=>({bytes:el.src.split(",")[1],
    aspect:el.parentElement.getBoundingClientRect().width/el.parentElement.getBoundingClientRect().height}));
  await writeFile(path.join(output,"portrait-monitor.jpg"),Buffer.from(preview.bytes,"base64"));
  check("monitor displays upright portrait aspect",Math.abs(preview.aspect-108/256)<.01);
  for(const [index,name] of [[3,"clockwise"],[4,"inverted"]]) {
    await select(index);
    const data=await monitor.locator("img").evaluate(el=>el.src.split(",")[1]);
    await writeFile(path.join(output,name+"-monitor.jpg"),Buffer.from(data,"base64"));
  }
  await select(0);
  async function deliver(name,index,format,mode,canvas="source",endTime=index*1.5+1) {
    await exp.getByLabel("Delivery parent folder",{exact:true}).fill(output);
    await exp.getByLabel("New delivery folder",{exact:true}).fill(name);
    await exp.getByLabel("Picture export mode",{exact:true}).selectOption("encode");
    await exp.getByLabel("Video export start (seconds)",{exact:true}).fill(String(index*1.5));
    await exp.getByLabel("Video export end (seconds)",{exact:true}).fill(String(endTime));
    await exp.getByLabel("Picture export mode",{exact:true}).selectOption(mode);
    if(mode==="encode") {
      await exp.getByLabel("Video delivery format",{exact:true}).selectOption(format);
      await exp.getByLabel("Encoded video canvas",{exact:true}).selectOption(canvas);
    }
    await exp.getByRole("button",{name:"Export video package",exact:true}).click();
    const saved=exp.getByRole("status").filter({hasText:name});
    const error=dialog().getByRole("alert");
    await saved.or(error).first().waitFor({timeout:120000});
    if(!await saved.isVisible())throw new Error("Delivery "+name+" failed: "+await error.innerText());
    check(name+" exported via the visible controls",true);
  }
  await deliver("upright-copy",0,"mp4","copy");
  await panel().getByLabel("Crop right (%)",{exact:true}).fill("50");
  await panel().getByRole("button",{name:"Apply picture crop",exact:true}).click();
  await page.waitForFunction(()=>window.__videoQA.store.getState().tracks[0].clips[0].linkedVideo.crop?.right===.5);
  await deliver("upright-edited",0,"mkv","encode");
  await deliver("top-edited",1,"mkv","encode");
  await deliver("bottom-edited",2,"mkv","encode");
  await deliver("uhd-short",5,"mp4-h264","encode","3840x2160",7.75);
  await dialog().getByRole("button",{name:"Close",exact:true}).click();
  const longFile=path.join(fixture,"long.mp4");
  const longStart=performance.now();
  const duration=await page.evaluate(async file=>{
    const {store}=window.__videoQA;
    await store.getState().importExternalMediaAtTimeline({filePath:file,startTime:9});
    return store.getState().tracks.at(-1)?.clips[0]?.linkedVideo?.duration;
  },longFile);
  check("30-minute two-second source opens at the original duration",duration===1802);
  await openPanel();
  await deliver("long-copy",6,"mp4","copy","source",1811);
  await writeFile(path.join(output,"long-case.json"),JSON.stringify({source:longFile,duration,importAndExportSeconds:(performance.now()-longStart)/1000},null,2));
}
