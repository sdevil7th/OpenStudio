import {expect,test} from '@playwright/test'
import {spawnSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {openRequest} from '../textJob'

// Explicit local-only opt-in. Require the specified preinstalled voice and
// fail instead of accepting an English fallback. No audible playback here.
const cases=[['es','Prepararemos el sonido.'],['de','Der Ton ist bereit.'],['fr','Le son est prêt.']] as const
const extra=process.env.OPENSTUDIO_CHECK_ALL_VOICES==='1'?[
  ['en','Audio is ready.'],['ar','الصوت جاهز.'],['bn','শব্দ প্রস্তুত।'],['hi','आवाज़ तैयार है।'],
  ['ta','ஒலி தயார்.'],['it',"L'audio è pronto."],['pt','O áudio está pronto.'],['ja','音声の準備ができました。'],
  ['ko','오디오가 준비되었습니다.'],['zh','音频已准备好。'],
]:[]
for(const [language,text] of [...cases,...extra])test('local speech return in '+language,async({page},info)=>{
  test.skip(process.env.OPENSTUDIO_CHECK_LOCAL_TEXT!=='1','Needs the local macOS voices.')
  await page.setViewportSize({width:360,height:720})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Session options').click()
  await button('Desktop render jobs').click()
  await page.getByLabel('Desktop task').selectOption('speech')
  await page.getByLabel('Voice language').selectOption(language)
  await page.getByRole('textbox',{name:'Text for desktop'}).fill(text)
  const pending=page.waitForEvent('download')
  await button('Save encrypted request').click()
  const input=await (await pending).path()
  const code=await page.getByLabel('Job code').inputValue()
  const request=await openRequest(new Blob([Uint8Array.from(await readFile(input))]),code)
  expect(request.source).toBe(language)
  expect(request.text).toBe(text)
  const runner=fileURLToPath(new URL('../../../tools/platform/render-text.mjs',import.meta.url))
  const file=info.outputPath('voice.osjob')
  const result=spawnSync(process.execPath,[runner,'speech',input,file],{input:code+'\n',stdio:['pipe','ignore','ignore'],timeout:20000})
  expect(result.status).toBe(0)
  await page.getByLabel('Review encrypted reply').setInputFiles(file)
  await expect(button('Insert on new track')).toBeDisabled()
  await page.getByLabel('I reviewed the language and timing').check()
  await button('Insert on new track').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(0)
})
