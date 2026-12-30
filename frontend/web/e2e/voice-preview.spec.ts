import {test,expect} from '@playwright/test'

test('voice preview lists only matching local voices and cancels stale lines without starting a desktop job',async({page})=>{
  await page.setViewportSize({width:320,height:740})
  await page.addInitScript(()=>{
    const synth=new EventTarget()
    const local={name:'Device voice',lang:'en-GB',voiceURI:'a',localService:true}
    let list=[local,{...local,voiceURI:'shared'},{...local,voiceURI:'shared',localService:false},{...local,name:'Remote',localService:false,voiceURI:'b'},{...local,name:'Otra',lang:'es-ES',voiceURI:'c'}]
    Object.defineProperty(window,'speechSynthesis',{value:Object.assign(synth,{
      getVoices:()=>list,
      speak:(item:SpeechSynthesisUtterance)=>{
        document.body.dataset.preview=item.voice?.name+' '+item.lang+' '+item.text
      },
      cancel:()=>{delete document.body.dataset.preview},
    })})
    Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class{constructor(public text:string){}}})
    window.addEventListener('lose-device-voice',()=>{list=[];synth.dispatchEvent(new Event('voiceschanged'))})
  })
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const body=page.locator('body')
  await page.goto('/')
  await button('Session options').click()
  await button('Desktop render jobs').click()
  const text=page.getByRole('textbox',{name:'Text for desktop'})
  await text.fill('First line')
  await page.getByRole('combobox',{name:'Voice language'}).selectOption('en')
  await page.getByText('Listen with a device voice',{exact:true}).click()
  const voices=page.getByRole('combobox',{name:'Device voice'})
  await expect(voices.locator('option')).toHaveCount(2)
  await expect(button('Read aloud')).toBeDisabled()
  await voices.selectOption({label:'Device voice · en-GB'})
  await button('Read aloud').click()
  await expect(body).toHaveAttribute('data-preview','Device voice en-GB First line')
  await page.evaluate(()=>navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
  await expect(body).not.toHaveAttribute('data-preview',/.+/)
  await text.fill('<speak>Test</speak>')
  await button('Read aloud').click()
  await expect(page.getByText(/Use plain text without/)).toBeVisible()
  await text.fill('Second line')
  await button('Read aloud').click()
  await text.fill('Edited line')
  await expect(body).not.toHaveAttribute('data-preview',/.+/)
  await button('Read aloud').click()
  await page.evaluate(()=>window.dispatchEvent(new Event('lose-device-voice')))
  await expect(page.getByText(/No matching local voice/)).toBeVisible()
  await expect(body).not.toHaveAttribute('data-preview',/.+/)
  await expect(page.getByLabel('Job code')).toHaveValue('')
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
})
