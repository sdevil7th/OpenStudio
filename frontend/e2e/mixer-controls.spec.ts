import { expect, test, type Locator, type Page } from '@playwright/test';

async function drag(page: Page, slider: Locator, from: number, to: number) {
  const box = await slider.boundingBox();
  expect(box).not.toBeNull();
  const x = box!.x + box!.width / 2;
  await page.mouse.move(x, box!.y + box!.height * from);
  await page.mouse.down();
  await page.mouse.move(x, box!.y + box!.height * to, { steps: 8 });
  await page.mouse.up();
}

for (const size of [
  { width: 1024, height: 768, scale: 1 },
  { width: 1400, height: 900, scale: 1.5 },
  { width: 1920, height: 1080, scale: 2 },
]) {
  test.describe(`${size.width}x${size.height} at ${size.scale}x`, () => {
    test.use({ viewport: size, deviceScaleFactor: size.scale });

    test('master and track faders move vertically, stay contained and undo once', async ({ page }, testInfo) => {
      await page.goto('/');
      await page.getByRole('button', { name: 'Use these profiles' }).click();
      await page.getByRole('button', { name: 'Add new audio track' }).click();
      const faders = page.getByRole('slider', { name: /Volume fader for/ });
      await expect(faders).toHaveCount(2);
      for (const slider of await faders.all()) {
        const geometry = await slider.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const parent = element.parentElement!.getBoundingClientRect();
          return { width: bounds.width, height: bounds.height,
            contained: bounds.left >= parent.left - 1 && bounds.right <= parent.right + 1
              && bounds.top >= parent.top - 1 && bounds.bottom <= parent.bottom + 1 };
        });
        expect(geometry.contained).toBe(true);
        expect(geometry.height).toBeGreaterThan(geometry.width * 3);
        await expect(slider).toHaveAttribute('aria-orientation', 'vertical');
        const initial = Number(await slider.inputValue());
        await drag(page, slider, 0.8, 0.25);
        const raised = Number(await slider.inputValue());
        expect(raised).toBeGreaterThan(-12);
        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect(slider).toHaveValue(String(initial));
        await page.getByRole('button', { name: 'Redo', exact: true }).click();
        await expect(slider).toHaveValue(String(raised));

        // Moving sideways with the pointer held must not change the volume.
        const box = (await slider.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.5);
        await page.mouse.down();
        const beforeSideways = Number(await slider.inputValue());
        await page.mouse.move(box.x + 100, box.y + box.height * 0.5, { steps: 8 });
        expect(Number(await slider.inputValue())).toBeCloseTo(beforeSideways, 1);
        await page.mouse.up();

        await slider.focus();
        await page.keyboard.press('Home');
        await expect(slider).toHaveValue('-60');
        await page.keyboard.press('End');
        await expect(slider).toHaveValue('12');
        await page.keyboard.press('ArrowDown');
        await expect(slider).toHaveValue('11.9');
        await slider.click({ modifiers: ['Control'] });
        await expect(slider).toHaveValue('0');
      }
      await testInfo.attach('mixer', { body: await page.screenshot(), contentType: 'image/png' });
    });
  });
}

test('pan stays horizontal, supports one-step undo and recenters on double click', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Use these profiles' }).click();
  const pan = page.getByRole('slider', { name: /Pan for MASTER/ });
  const box = (await pan.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  expect(Number(await pan.getAttribute('aria-valuenow'))).toBeGreaterThan(50);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(pan).toHaveAttribute('aria-valuenow', '0');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await pan.dblclick();
  await expect(pan).toHaveAttribute('aria-valuenow', '0');
});

test('disabled pan and fader reject pointer, reset, wheel and keyboard edits', async ({ page }) => {
  await page.goto('/control-e2e.html');
  for (const name of ['Disabled pan', 'Disabled fader']) {
    const control = page.getByRole('slider', { name, exact: true });
    const box = (await control.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.2);
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -100);
    await control.dispatchEvent('keydown', { key: 'Home' });
    await expect(page.getByLabel(`${name} value`)).toHaveText('25');
    await expect(page.getByLabel(`${name} transactions`)).toHaveText('0/0');
  }
});

test('MASTER previews a saved style, commits once and supports bypass and Undo',async({page})=>{
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Use these profiles').click()
  await button('MASTER ▾').click()
  await button('Tape').click()
  await expect(button('Preview style')).toBeDisabled()
  await page.getByText('My presets · 0',{exact:true}).click()
  await page.getByLabel('Custom master name').fill('Local Tape')
  await button('Save copy').click()
  await button('Natural').click()
  await button('Local Tape').click()
  await expect(button('Tape')).toHaveAttribute('aria-pressed','true')
  await button('Apply to mix').click()
  await expect(button('Apply to mix')).toHaveCount(0)
  await button('MASTER ▾').click()
  await button('Bypass').click()
  await expect(button('Bypass')).toHaveCount(0)
  await button('Undo').click()
  await button('MASTER ▾').click()
  await expect(button('Tape')).toHaveAttribute('aria-pressed','true')
  await expect(button('Bypass')).toBeVisible()
})

for(const noOfflineContext of [false,true])test('rendered master A/B stays on one clock and retires stale previews without publishing changes'+
  (noOfflineContext?' without OfflineAudioContext':''),async({page})=>{
  if(noOfflineContext)await page.addInitScript(()=>{
    Object.defineProperty(window,'OfflineAudioContext',{value:undefined,configurable:true})
  })
  const {wav}=await import('../web/wav')
  const encoded=(gain:number)=>{
    const mono=Float32Array.from({length:48000},(_,i)=>gain*Math.sin(.13*i))
    return Buffer.from(wav([mono,mono])).toString('base64')
  }
  await page.setViewportSize({width:1024,height:768})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Use these profiles').click()
  await page.evaluate(async({dry,wet})=>{
    const storePath='/src/store/useDAWStore.ts', bridgePath='/src/services/NativeBridge.ts'
    const {useDAWStore:store,createDefaultTrack}=await import(/* @vite-ignore */storePath) as typeof import('../src/store/useDAWStore')
    const {nativeBridge}=await import(/* @vite-ignore */bridgePath) as typeof import('../src/services/NativeBridge')
    const track=createDefaultTrack('v','Voice','#ba4','audio')
    track.clips=[{id:'a',filePath:'C:/preview.wav',name:'Voice',startTime:0,duration:1,offset:0,volumeDB:0,
      fadeIn:0,fadeOut:0,color:'#ba4',sampleRate:48000}]
    store.setState({tracks:[track],showGettingStarted:false})
    // The test exercises real WAV decoding and the meter without opening speakers.
    const events={requests:[] as import('../src/services/NativeBridge').FinishWindowRequest[],
      publish:0,closed:0,cancelled:0,starts:[] as number[][],stall:false,retire:()=>store.setState({masterPan:.3})}
    Object.assign(window,{previewProbe:events})
    class SilentOutput {
      state='running'
      currentTime=1
      destination={}
      async resume(){}
      async close(){events.closed++}
      createBuffer(channels:number,length:number,rate:number){
        const planes=Array.from({length:channels},()=>new Float32Array(length))
        return {duration:length/rate,getChannelData:(ch:number)=>planes[ch]}
      }
      createGain(){return {gain:{value:0,cancelScheduledValues(){},setTargetAtTime(){}},connect(){},disconnect(){}}}
      createBufferSource(){return {connect:(gain:unknown)=>gain,disconnect(){},start:(time:number,offset:number)=>events.starts.push([time,offset]),stop(){}}}
    }
    Object.defineProperty(window,'AudioContext',{value:SilentOutput,configurable:true})
    nativeBridge.setStudioFinish=async()=>{events.publish++;return true}
    nativeBridge.getClipTempoPreviewData=async()=>({wavBase64:dry})
    nativeBridge.renderFinishWindow=async(request,signal)=>{
      events.requests.push(request)
      if(events.stall)await new Promise<void>(resolve=>signal.addEventListener('abort',()=>{events.cancelled++;resolve()}))
      return request.finish?wet:dry
    }
  },{dry:encoded(.1),wet:encoded(.2)})
  const probe=()=>page.evaluate(()=>JSON.parse(JSON.stringify((window as any).previewProbe)))
  await button('MASTER ▾').click()
  await button('Balance tracks and review').click()
  await expect(page.getByLabel('Role for Voice')).toBeVisible()
  await button('Play loop').click()
  const section=page.getByRole('region',{name:'Rendered comparison'})
  await expect(section).toContainText('LUFS · 6.0 dB difference')
  const read=await probe()
  expect(read.requests).toHaveLength(2)
  expect(read.requests[1].tracks[0].id).toBe('v')
  expect(read.starts[0]).toEqual(read.starts[1])
  expect(await section.evaluate(s=>s.scrollWidth-s.clientWidth)).toBeLessThan(2)
  await button('Hear original').click()
  await page.getByLabel('Match level').uncheck()
  await button('Preview style').click()
  expect((await probe()).requests).toHaveLength(2)
  await page.evaluate(()=>{(window as any).previewProbe.stall=true})
  await button('Tape').click()
  await expect.poll(async()=> (await probe()).requests.length).toBe(3)
  await page.evaluate(()=>{(window as any).previewProbe.retire()})
  await expect(button('Play loop')).toBeEnabled()
  await expect.poll(async()=> (await probe()).cancelled).toBe(1)
  expect(await probe()).toMatchObject({closed:1,publish:0,starts:read.starts})
})
