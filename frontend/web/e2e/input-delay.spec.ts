import {expect,test,type Page} from '@playwright/test'
import {burst,duration,offsets} from '../live/measure'

async function setup(page:Page,width=360,height=760){
  await page.setViewportSize({width,height})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await expect(button('Set up input monitoring')).toBeEnabled()
  await page.evaluate(({burst,offsets,duration})=>{
    const sinks=new WeakMap<AudioContext,string>()
    Object.defineProperties(AudioContext.prototype,{
      sinkId:{configurable:true,get(){return sinks.get(this)??''}},
      setSinkId:{configurable:true,value:async function(this:AudioContext,id:string){sinks.set(this,id)}},
    })
    navigator.mediaDevices.enumerateDevices=async()=>[
      {kind:'audioinput',deviceId:'in-test',label:'Line input'},
      {kind:'audiooutput',deviceId:'out-test',label:'Cable out'},
    ] as MediaDeviceInfo[]
    navigator.mediaDevices.getUserMedia=async()=>{
      const ctx=new AudioContext({sampleRate:48000})
      const dest=ctx.createMediaStreamDestination()
      const node=ctx.createConstantSource()
      node.offset.value=.125
      node.connect(dest)
      node.start()
      await ctx.resume()
      const track=dest.stream.getAudioTracks()[0]
      track.getSettings=()=>({deviceId:'in-test',sampleRate:document.body.dataset.changed?44100:48000,channelCount:1})
      Object.assign(window,{measuringTrack:track})
      return dest.stream
    }
    // No physical loopback. Disconnect the probe before it can play and
    // supply known synthetic returns to its real worker analysis path.
    const Native=window.AudioWorkletNode
    window.AudioWorkletNode=class extends Native {
      constructor(ctx:BaseAudioContext,name:string,options?:AudioWorkletNodeOptions){
        super(ctx,name,options)
        if(name!=='wired-probe') return
        Object.defineProperty(this,'connect',{value:()=>{
          const data=new Float32Array(duration)
          offsets.forEach((at,i)=>data.set(burst,at+[2310,2311,2317][i]))
          if(document.body.dataset.clip)data[offsets[1]+2311]=1
          if(document.body.dataset.reroute)document.body.dataset.changed='yes'
          queueMicrotask(()=>this.port.dispatchEvent(new MessageEvent('message',{data:document.body.dataset.malformed?null:data})))
        }})
      }
    }
  },{burst:Array.from(burst),duration,offsets})
  await button('Set up input monitoring').click()
  return button
}

test('calibration remembers explicit pins, records to the measured sample, then invalidates on a rate change',async({page,browserName})=>{
  test.skip(browserName!=='chromium','Uses a controlled AudioWorklet and MediaStream fixture.')
  const button=await setup(page)
  await button('Find inputs · requests mic access').click()
  const input=page.getByLabel('Recording input',{exact:true})
  const output=page.getByLabel('Playback output',{exact:true})
  await input.selectOption('in-test')
  await output.selectOption('out-test')
  await expect(output).toHaveValue('out-test')
  await page.getByText('Measure recording delay',{exact:true}).click()
  await page.getByLabel('Line loopback is connected').check()
  await button('Measure delay').click()
  await expect(page.getByText(/Median of three bursts/)).toContainText('2311 samples')
  await expect(page.getByText(/Median of three bursts/)).toContainText('6 samples')
  const card=page.getByRole('region',{name:'Loopback results'})
  const timestamp=await card.locator('time').getAttribute('datetime')
  expect(Date.parse(timestamp!)).toBeGreaterThan(0)
  await expect(card).toContainText('Match confidence')
  await expect(card).toContainText('Tested mono input.')
  await expect(card).toContainText('Browser base latency')
  await expect(card).toContainText('Studio can recall this result')
  for(const [i,[samples,residual]] of [['2310','-1'],['2311','0'],['2317','+6']].entries())
    await expect(card.locator('tbody tr').nth(i).locator('td')).toHaveText([samples,residual,'100.0%'])
  await button('Apply 48.15 ms').click()
  await expect(page.getByRole('alert')).toContainText('2311 samples')
  await button('Set up input monitoring').click()
  await expect(page.getByText(/Measured delay · 2311/)).toBeVisible()
  await page.getByText('Measure recording delay',{exact:true}).click()
  await expect(card).toContainText('Applied · 48.15 ms')
  await expect(card.locator('time')).toHaveAttribute('datetime',timestamp!)
  await page.getByLabel('Audio safe mode').check()
  await expect(card).toHaveCount(0)
  await expect(page.getByText(/Measured delay · 2311/)).toHaveCount(0)
  await page.getByLabel('Audio safe mode').uncheck()
  await expect(page.getByText(/Measured delay · 2311/)).toBeVisible()
  await button('Close').click()
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText('block ')
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  const offset=await page.evaluate(async()=>{
    const read=<T,>(req:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{
      req.onsuccess=()=>resolve(req.result)
      req.onerror=()=>reject(req.error)
    })
    const db=await read(indexedDB.open('openstudio-workspace'))
    const head=await read(db.transaction('info').objectStore('info').get('head'))
    db.close()
    document.body.dataset.changed='yes'
    return head.doc.tracks[0].clips[0].offset
  })
  expect(offset).toBe(2311)
  await button('Set up input monitoring').click()
  const details=page.getByRole('group',{name:'Last audio route'})
  await expect(details).toContainText('Last recording · 48000 Hz')
  await expect(details).toContainText('Out · Cable out · Main 1 + 2')
  await expect(details).toContainText('Mono · 1 channel · 48000 Hz')
  await expect(input.locator('option:checked')).toHaveText('Line input')
  await button('Close').click()
  await button('Record take').click()
  await expect(page.getByRole('alert')).toContainText('Input rate or device changed')
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Set up input monitoring').click()
  await expect(page.getByText(/Measured delay · 2311/)).toHaveCount(0)
  await expect(details).toHaveCount(0)
})

test('default-route results stay readable through rotation and manual replacement on a narrow phone',async({page,browserName})=>{
  test.skip(browserName!=='chromium','Uses a controlled AudioWorklet and MediaStream fixture.')
  const button=await setup(page,320,568)
  await button('Delay').click()
  const manual=page.getByLabel('Manual delay (ms)',{exact:true})
  await page.getByLabel('Line loopback is connected').check()
  await button('Measure delay').click()
  const results=page.getByRole('region',{name:'Loopback results'})
  await expect(results).toContainText('Current route only')
  for(const [width,height] of [[320,568],[667,375],[768,1024],[390,844]]) {
    await page.setViewportSize({width,height})
    await expect(results.locator('tbody tr')).toHaveCount(3)
    for(const control of [button('Apply 48.15 ms'),button('Use manual delay'),manual]) {
      await control.scrollIntoViewIfNeeded()
      await expect(control).toBeInViewport({ratio:.99})
      const size=await control.boundingBox()
      expect(size!.height).toBeGreaterThanOrEqual(44)
    }
    expect(await results.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true)
    expect(await page.getByRole('dialog').evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true)
  }
  await button('Apply 48.15 ms').click()
  await button('Set up input monitoring').click()
  await button('Delay').click()
  await expect(manual).toHaveValue('')
  await expect(results).toContainText('Applied')
  await manual.fill('48')
  await button('Use manual delay').click()
  await expect(results).toHaveCount(0)
  await expect(page.getByText('Manual · 48 ms · 2304 samples')).toBeVisible()
  await page.getByLabel('Audio safe mode').check()
  await expect(manual).toHaveValue('0')
  await page.getByLabel('Audio safe mode').uncheck()
  await expect(results).toHaveCount(0)
})

test('clipped returns and an input rate change during the probe offer no correction and release the mic',async({page,browserName})=>{
  test.skip(browserName!=='chromium','Uses a controlled AudioWorklet and MediaStream fixture.')
  const button=await setup(page)
  await button('Delay').click()
  await page.getByLabel('Line loopback is connected').check()
  for(const fault of ['clip','reroute']){
    await page.evaluate(key=>{delete document.body.dataset.clip;document.body.dataset[key]='yes'},fault)
    await button('Measure delay').click()
    await expect(page.getByRole('alert')).toContainText(fault==='clip'?'Loopback clipped':'Audio route changed')
    if(fault==='reroute'){
      await expect(page.getByLabel('Line loopback is connected')).not.toBeChecked()
      await expect(button('Measure delay')).toBeDisabled()
    }else await expect(page.getByLabel('Line loopback is connected')).toBeChecked()
    await expect(page.getByRole('region',{name:'Loopback results'})).toHaveCount(0)
    await expect.poll(()=>page.evaluate(()=>
      (window as Window & typeof globalThis & {measuringTrack:MediaStreamTrack}).measuringTrack.readyState)).toBe('ended')
  }
})

test('manual delay works without microphone access and rejects invalid values',async({page})=>{
  await page.setViewportSize({width:320,height:620})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await expect(button('Recording setup')).toBeEnabled()
  await page.evaluate(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:undefined}))
  await button('Recording setup').click()
  await button('Delay').click()
  await expect(page.getByText(/Microphone access is unavailable/)).toBeVisible()
  await expect(button('Measure delay')).toHaveCount(0)
  const manual=page.getByLabel('Manual delay (ms)',{exact:true})
  for(const text of ['','-1','500.1','1.5','501','5e2']) {
    await manual.fill(text)
    await expect(button('Use manual delay')).toBeDisabled()
  }
  await manual.fill('500')
  await button('Use manual delay').click()
  await expect(page.getByText('Manual · 500 ms · 24000 samples')).toBeVisible()
  await manual.fill('0')
  await button('Use manual delay').click()
  await expect(page.getByText('No delay applied')).toBeVisible()
})

test('analysis failure preserves manual compensation while pagehide retires pending results and consent',async({page,browserName})=>{
  test.skip(browserName!=='chromium','Uses a controlled AudioWorklet and MediaStream fixture.')
  const button=await setup(page)
  await button('Delay').click()
  await page.getByLabel('Manual delay (ms)').fill('29')
  await button('Use manual delay').click()
  const wired=page.getByLabel('Line loopback is connected')
  await wired.check()
  await page.evaluate(()=>{document.body.dataset.malformed='yes'})
  await button('Measure delay').click()
  await expect(page.getByRole('alert')).toContainText('Incomplete loopback')
  await expect(page.getByText('Manual · 29 ms · 1392 samples')).toBeVisible()
  await page.evaluate(()=>{delete document.body.dataset.malformed})
  await button('Measure delay').click()
  await expect(button('Apply 48.15 ms')).toBeVisible()
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  await expect(button('Apply 48.15 ms')).toHaveCount(0)
  await expect(wired).not.toBeChecked()
  await expect(button('Measure delay')).toBeDisabled()
  await expect(page.getByLabel('Manual delay (ms)')).toHaveValue('0')
})

test('a calibrated take stops and keeps the committed prefix on a silent base latency change',async({page,browserName})=>{
  test.skip(browserName!=='chromium','Uses a controlled AudioWorklet and MediaStream fixture.')
  const button=await setup(page,320,660)
  await page.evaluate(()=>{
    Object.defineProperty(AudioContext.prototype,'baseLatency',{configurable:true,
      get(){return (document.body.dataset.shifted?256:128)/48000}})
  })
  await button('Delay').click()
  await page.getByLabel('Line loopback is connected').check()
  await button('Measure delay').click()
  await button('Apply 48.15 ms').click()
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText('block ')
  await page.evaluate(()=>{document.body.dataset.shifted='yes'})
  await expect(page.getByRole('alert')).toContainText('Check the audio route')
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await expect.poll(()=>page.evaluate(()=>(window as Window & typeof globalThis & {measuringTrack:MediaStreamTrack})
    .measuringTrack.readyState)).toBe('ended')
  await button('Set up input monitoring').click()
  await expect(page.getByText(/Measured delay · 2311/)).toHaveCount(0)
  await expect(page.getByRole('group',{name:'Last audio route'})).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

for(const missing of ['audioinput','audiooutput'])test('a rescan retires stale consent and loopback correction without a devicechange · '+missing,async({page,browserName})=>{
  test.skip(browserName!=='chromium','Uses a synthetic WebAudioContext and loopback return.')
  const button=await setup(page,320,680)
  const find=button('Find inputs · requests mic access')
  const headphones=page.getByLabel(/wearing wired headphones/)
  const loopback=page.getByLabel('Line loopback is connected')
  const input=page.getByLabel('Recording input',{exact:true})
  const output=page.getByLabel('Playback output',{exact:true})
  const results=page.getByRole('region',{name:'Loopback results'})
  await find.click()
  await input.selectOption('in-test')
  await output.selectOption('out-test')
  await button('Delay').click()
  await loopback.check()
  await button('Measure delay').click()
  await button('Apply 48.15 ms').click()
  await button('Set up input monitoring').click()
  await button('Delay').click()
  await expect(results).toContainText('Applied · 48.15 ms')
  await page.evaluate(kind=>{
    const list=navigator.mediaDevices.enumerateDevices
    navigator.mediaDevices.enumerateDevices=async()=>{
      const devices=await list()
      return document.body.dataset.gone?devices.filter(d=>d.kind!==kind):devices
    }
  },missing)
  // First confirm successful inventories preserve an existing calibration.
  await find.click()
  await expect(results).toContainText('Applied · 48.15 ms')
  if(missing==='audioinput')await headphones.check()
  else{
    await loopback.check()
    await button('Measure delay').click()
    await expect(button('Apply 48.15 ms')).toBeVisible()
  }
  await page.evaluate(()=>document.body.dataset.gone='yes')
  await (missing==='audioinput'?find:button('Find outputs')).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('could not confirm the selected route')
  await expect(input).toHaveValue('in-test')
  await expect(output).toHaveValue('out-test')
  await expect(results).toHaveCount(0)
  await expect(button('Apply 48.15 ms')).toHaveCount(0)
  for(const approval of [headphones,loopback]){
    await expect(approval).not.toBeChecked()
    await expect(approval).toBeDisabled()
  }
  await expect(button('Measure delay')).toBeDisabled()
  await expect(button('Monitor next take')).toBeDisabled()
  await page.evaluate(()=>delete document.body.dataset.gone)
  await find.click()
  await expect(headphones).toBeEnabled()
  await expect(headphones).not.toBeChecked()
  await page.getByLabel('Audio safe mode').check()
  await page.getByLabel('Audio safe mode').uncheck()
  await expect(results).toHaveCount(0)
  await expect(page.getByText('No delay applied',{exact:true})).toBeVisible()
})

test('Find inputs and a named replacement rescan avoid opening a microphone',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.evaluate(()=>{
    let scans=0
    navigator.mediaDevices.enumerateDevices=async()=>[
      {kind:'audioinput',deviceId:'default',label:'Default'},
      {kind:'audioinput',deviceId:++scans===1?'original':'replacement',label:'Test interface'},
    ] as MediaDeviceInfo[]
    navigator.mediaDevices.getUserMedia=async()=>{
      document.body.dataset.unexpectedMic='opened'
      throw Error('Microphone not allowed during this test')
    }
  })
  await button('Recording setup').click()
  const find=button('Find inputs · requests mic access')
  const input=page.getByLabel('Recording input',{exact:true})
  await find.click()
  await input.selectOption('original')
  await find.click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('could not confirm the selected route')
  await expect(input).toHaveValue('original')
  await expect(button('Monitor next take')).toBeDisabled()
  await input.selectOption('replacement')
  await expect(input).toHaveValue('replacement')
  await expect(page.locator('body')).not.toHaveAttribute('data-unexpected-mic','opened')
})

test('rescan retains manual delay on denial but retires it if a listed input vanishes during permission',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.evaluate(()=>{
    let scans=0,requests=0
    navigator.mediaDevices.enumerateDevices=async()=>[
      {kind:'audioinput',deviceId:'test',label:++scans===1?'Test interface':''},
    ] as MediaDeviceInfo[]
    navigator.mediaDevices.getUserMedia=async constraints=>{
      const settings=constraints?.audio as MediaTrackConstraints
      if((settings.deviceId as ConstrainDOMStringParameters)?.exact!=='test')throw Error('Unexpected device')
      if(++requests===1)throw new DOMException('Access denied by fixture','NotAllowedError')
      throw new DOMException('Input vanished','NotFoundError')
    }
  })
  await button('Recording setup').click()
  const find=button('Find inputs · requests mic access')
  const input=page.getByLabel('Recording input',{exact:true})
  await find.click()
  await input.selectOption('test')
  await button('Delay').click()
  const manual=page.getByLabel('Manual delay (ms)')
  await manual.fill('29')
  await button('Use manual delay').click()
  await find.click()
  const alert=page.getByRole('dialog').getByRole('alert')
  await expect(alert).toContainText('Access denied by fixture')
  await expect(page.getByText('Manual · 29 ms · 1392 samples')).toBeVisible()
  await find.click()
  await expect(alert).toContainText('Check Recording input and reconnect the device.')
  await expect(input).toHaveValue('test')
  await expect(manual).toHaveValue('0')
  await expect(button('Monitor next take')).toBeDisabled()
})
