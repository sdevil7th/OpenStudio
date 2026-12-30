import { expect, test } from '@playwright/test'

test('narrow tuner waits for consent and handles a denied input',async({page})=>{
  await page.setViewportSize({width:320,height:700})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.evaluate(()=>{
    // Keep the instrumented wrapper reachable across WebKit collections.
    const devices=navigator.mediaDevices
    devices.getUserMedia=async()=>{document.body.dataset.requested='yes';throw new DOMException('blocked','NotAllowedError')}
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:devices})
  })
  await button('Session options').click()
  await button('Tuner').click()
  await expect(page.getByText('Ready',{exact:true})).toBeVisible()
  await expect(page.locator('body')).not.toHaveAttribute('data-requested','yes')
  await button('Start listening').click()
  await expect(page.getByRole('alert')).toContainText('Microphone unavailable')
  await expect(page.locator('body')).toHaveAttribute('data-requested','yes')
  await expect(button('Start listening')).toBeEnabled()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await expect(page.locator('.audio-clip')).toHaveCount(0)
})

test('an unavailable audio context does not request a microphone and allows a new attempt',async({page})=>{
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Session options').click()
  await button('Tuner').click()
  await page.evaluate(()=>{
    const make=window.AudioContext
    const devices=navigator.mediaDevices
    devices.getUserMedia=async()=>{document.body.dataset.requested='yes';throw new DOMException('blocked','NotAllowedError')}
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:devices})
    window.AudioContext=new Proxy(make,{construct(){
      window.AudioContext=make
      throw new DOMException('unavailable','NotSupportedError')
    }})
  })
  await button('Start listening').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.locator('body')).not.toHaveAttribute('data-requested','yes')
  await expect(button('Start listening')).toBeEnabled()
  await button('Start listening').click()
  await expect(page.locator('body')).toHaveAttribute('data-requested','yes')
  await expect(button('Start listening')).toBeEnabled()
  await expect(page.locator('.audio-clip')).toHaveCount(0)
})

test('live reference, retuning and stream release',async({page,browserName})=>{
  test.skip(browserName!=='chromium','Controlled MediaStream audio graph')
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Session options').click()
  await button('Tuner').click()
  await page.evaluate(()=>{
    navigator.mediaDevices.getUserMedia=async()=>{
      const ctx=new AudioContext()
      const tone=ctx.createOscillator(),out=ctx.createMediaStreamDestination()
      tone.connect(out)
      tone.start()
      await ctx.resume()
      const timer=setInterval(()=>{
        if(out.stream.getTracks()[0].readyState==='ended'){
          clearInterval(timer)
          void ctx.close()
          document.title='Released'
        }
      },25)
      return out.stream
    }
  })
  await button('Start listening').click()
  await expect(page.getByText('A4',{exact:true})).toBeVisible()
  await expect(page.getByText('In tune',{exact:true})).toBeVisible()
  await page.getByLabel('Reference A4').press('ArrowRight')
  await expect(page.getByText('Tune up',{exact:true})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page).toHaveTitle('Released')
  await expect(page.locator('.audio-clip')).toHaveCount(0)
})

test('silence clears a held pitch and a removed source releases the original track',async({page,browserName},info)=>{
  test.skip(browserName!=='chromium','Synthetic Web Audio MediaStream')
  await page.setViewportSize({width:320,height:620})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Session options').click()
  await button('Tuner').click()
  await page.evaluate(()=>{
    navigator.mediaDevices.getUserMedia=async()=>{
      const ctx=new AudioContext(),tone=ctx.createOscillator(),out=ctx.createMediaStreamDestination()
      tone.connect(out)
      tone.start()
      await ctx.resume()
      const stream=out.stream,track=stream.getAudioTracks()[0]
      Object.defineProperty(track,'label',{value:'Test input'})
      window.addEventListener('test-quiet',()=>tone.stop(),{once:true})
      window.addEventListener('test-remove',()=>{
        stream.removeTrack(track)
        const timer=setInterval(()=>{
          if(track.readyState==='ended'){
            clearInterval(timer)
            void ctx.close()
            document.title='Input stopped'
          }
        },20)
      },{once:true})
      return stream
    }
  })
  await button('Start listening').click()
  await expect(page.getByText('Clear pitch',{exact:true})).toBeVisible()
  await expect(page.getByText(/Test input · Mono/)).toBeVisible()
  await page.screenshot({path:info.outputPath('tuner-320.png')})
  await page.evaluate(()=>window.dispatchEvent(new Event('test-quiet')))
  await expect(page.getByText('Signal too quiet')).toBeVisible()
  await expect(page.getByText('A4',{exact:true})).toHaveCount(0)
  await page.evaluate(()=>window.dispatchEvent(new Event('test-remove')))
  await expect(page).toHaveTitle('Input stopped')
  await expect(page.getByRole('alert')).toContainText('Input changed')
  await expect(page.getByText(/Test input · Mono/)).toHaveCount(0)
  await expect(button('Start listening')).toBeEnabled()
})
