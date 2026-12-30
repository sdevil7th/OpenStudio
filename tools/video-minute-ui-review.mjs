import path from 'node:path';
import {readdir, stat, statfs, writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

async function available(directory) {
  const {bsize,bavail} = await statfs(directory);
  return bsize*bavail;
}

async function bytesUnder(directory) {
  try {
    let bytes=0;
    for(const entry of await readdir(directory,{withFileTypes:true})) {
      const child=path.join(directory,entry.name);
      if(entry.isDirectory()) bytes+=await bytesUnder(child);
      else if(entry.isFile()) bytes+=(await stat(child)).size;
    }
    return bytes;
  } catch(error) {
    if(error.code==='ENOENT') return 0; // Worker may have published between samples.
    throw error;
  }
}

export async function reviewMinuteVideo({page,source,output,parent,check,openPanel,dialog,panel,expectRejection}) {
  if((await readdir(parent)).length) throw Error('Use a new, empty private delivery parent.');
  const workspace=path.join(process.env.APPDATA,'OpenStudio','Interchange');
  const name='sixty-seconds-uhd', delivered=path.join(parent,name);
  const imported=await page.evaluate(async file=>{
    const {store,bridge}=window.__videoQA, original=bridge.sessionInterchange.bind(bridge);
    bridge.sessionInterchange=(action,options)=>{
      if(action==='start'&&options.mode==='videoExport') window.__videoQA.exportId=options.requestId;
      return original(action,options);
    };
    await store.getState().importExternalMediaAtTimeline({filePath:file,startTime:1});
    const clip=store.getState().tracks.find(t=>t.linkedVideoOwner)?.clips[0];
    return {duration:clip?.duration,hasAudio:clip?.linkedVideo?.hasAudio};
  },source);
  check('62-second numbered SDR fixture imported with linked PCM',imported.duration===62&&imported.hasAudio);
  await openPanel();
  const edit=panel(),exp=dialog().getByRole('region',{name:'Video export',exact:true});
  await edit.getByLabel('Source trim start (seconds)',{exact:true}).fill('2');
  await edit.getByLabel('Linked duration (seconds)',{exact:true}).fill('58');
  await edit.getByRole('button',{name:'Apply linked move / trim',exact:true}).click();
  await page.waitForFunction(()=>window.__videoQA.store.getState().tracks[0].clips[0].duration===58);
  for(const [edge,value] of [['left',10],['top',10],['right',90],['bottom',90]]){
    await edit.getByLabel(`Crop ${edge} (%)`,{exact:true}).fill(String(value));
  }
  await edit.getByRole('button',{name:'Apply picture crop',exact:true}).click();
  await page.waitForFunction(()=>{
    const c=window.__videoQA.store.getState().tracks[0].clips[0];
    const crop=c.linkedVideo.crop;
    return c.startTime===1&&c.offset===2&&crop?.left===.1&&crop.top===.1&&crop.right===.9&&crop.bottom===.9;
  });
  check('linked interval and four-sided crop set with one-second endpoint gaps',true);
  await exp.getByLabel('Delivery parent folder',{exact:true}).fill(parent);
  await exp.getByLabel('New delivery folder',{exact:true}).fill(name);
  await exp.getByLabel('Picture export mode',{exact:true}).selectOption('encode');
  await exp.getByLabel('Video delivery format',{exact:true}).selectOption('mp4-h264');
  await exp.getByLabel('Encoded video canvas',{exact:true}).selectOption('3840x2160');
  await exp.getByLabel('Output frame rate',{exact:true}).selectOption('30/1');
  await exp.getByLabel('Video export start (seconds)',{exact:true}).fill('0');
  await exp.getByLabel('Video export end (seconds)',{exact:true}).fill('60');
  const estimateWorkspace=3840*2160*1800*3, margin=128*1024*1024;
  const estimateDestination=estimateWorkspace+60*48000*8+4096+60*32000;
  const report={source,canvas:[3840,2160],requestedSeconds:60,delivered,
    freeAtWorkspace:await available(workspace),freeAtDestination:await available(parent),
    estimateWorkspace,estimateDestination,admissionMargin:margin,combinedRequired:estimateWorkspace+estimateDestination+margin,
    maxObservedDestinationWorkBytes:0,maxObservedWorkspaceBytes:0,maxObservedPictureStagingBytes:0,
    maxObservedCombinedBytes:0,samples:0};
  const began=performance.now();
  await exp.getByRole('button',{name:'Export video package',exact:true}).click();
  await page.waitForFunction(()=>!!window.__videoQA.exportId);
  const requestId=await page.evaluate(()=>window.__videoQA.exportId);
  if(!/^[0-9a-f-]{32,36}$/i.test(requestId))throw Error('Unexpected worker identity.');
  const job=path.join(workspace,requestId);
  const success=exp.getByRole('status').filter({hasText:name}),failure=dialog().getByRole('alert').filter({hasText:/space|fail|cancel|render|error/i});
  while(!await success.isVisible()&&!await failure.first().isVisible()){
    if(performance.now()-began>12*60*1000)throw Error('One-minute video export timed out.');
    const children=await readdir(parent,{withFileTypes:true});
    let destinationBytes=0, destinationPictures=0;
    for(const entry of children)if(entry.isDirectory()&&entry.name!==name){
      const stage=path.join(parent,entry.name);
      destinationBytes+=await bytesUnder(stage);
      destinationPictures+=await bytesUnder(path.join(stage,'picture-staging'));
    }
    const workspaceBytes=await bytesUnder(job);
    report.maxObservedWorkspaceBytes=Math.max(report.maxObservedWorkspaceBytes,workspaceBytes);
    report.maxObservedPictureStagingBytes=Math.max(report.maxObservedPictureStagingBytes,destinationPictures);
    report.maxObservedDestinationWorkBytes=Math.max(report.maxObservedDestinationWorkBytes,destinationBytes);
    report.maxObservedCombinedBytes=Math.max(report.maxObservedCombinedBytes,workspaceBytes+destinationBytes);
    report.samples++;
    await delay(175);
  }
  report.elapsedSeconds=(performance.now()-began)/1000;
  report.message=await success.isVisible()?await success.innerText():await failure.first().innerText();
  report.published=await success.isVisible();
  report.finalDirectories=await readdir(parent);
  report.publishedBytes=report.published?await bytesUnder(delivered):0;
  await writeFile(path.join(output,'minute-storage.json'),JSON.stringify(report,null,2));
  await dialog().screenshot({path:path.join(output,'minute-delivery.png')});
  if(expectRejection) check('native preflight rejects insufficient workspace before publishing or staging',!report.published&&/insufficient free space/i.test(report.message)&&!report.finalDirectories.length);
  else check('full 60-second UHD export publishes with private staging removed',report.published&&report.finalDirectories.length===1&&report.finalDirectories[0]===name);
}
