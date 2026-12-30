// Run against a built Studio web bundle. The browser receives only local build
// files and silent PCM. No one can navigate to the synthetic listening link.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, firefox, webkit } from '@playwright/test'

const root = process.argv[2] ? resolve(process.argv[2]) : resolve(import.meta.dirname,'../../dist-web')
const policy = readFileSync(resolve(root,'_headers'),'utf8').split('Content-Security-Policy: ')[1].split('\n')[0]
const audio = Buffer.alloc(44 + 12 * 48_000 * 2)
audio.write('RIFF')
audio.writeUInt32LE(audio.length - 8,4)
audio.write('WAVEfmt ',8)
audio.writeUInt32LE(16,16)
audio.writeUInt16LE(1,20)
audio.writeUInt16LE(1,22)
audio.writeUInt32LE(48_000,24)
audio.writeUInt32LE(96_000,28)
audio.writeUInt16LE(2,32)
audio.writeUInt16LE(16,34)
audio.write('data',36)
audio.writeUInt32LE(audio.length - 44,40)

const release = {artist:'Demo',title:'Mix',link:'https://soundcloud.com/demo/public'}
const json = value => JSON.stringify(value,null,2)+'\n'
const kit = createHash('sha256').update(json({format:'openstudio-release',version:1,release})).digest('hex')
const payload = json({format:'openstudio-feedback',version:2,response:{
  kit,id:randomUUID(),section:'Bridge',strength:'Rhythm',suggestion:'Keep it as it is',timing:{start:9,end:11},
}})

for (const engine of [chromium,firefox,webkit]) {
  const browser = await engine.launch({headless:true})
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'})
    const errors = []
    page.setDefaultTimeout(9000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',async route=>{
      const url = new URL(route.request().url())
      if (url.origin !== 'https://studio.invalid') { errors.push('external request'); return route.abort() }
      const path = url.pathname === '/' ? '/index.html' : url.pathname
      return route.fulfill({path:root+path,headers:{
        'cross-origin-embedder-policy':'require-corp','cross-origin-opener-policy':'same-origin',
        'content-security-policy':policy,
      }})
    })
    const button = name => page.getByRole('button',{name,exact:true})
    const at = async n => {
      assert.equal(await page.getByRole('slider',{name:'Playhead'}).getAttribute('aria-valuenow'),String(n))
      assert.equal(await page.locator('.clock').textContent(),'00:0'+n+'.000')
      assert(await button('Play').isEnabled())
      assert(await button('Stop').isDisabled())
    }
    await page.goto('https://studio.invalid/')
    await page.getByLabel('Import audio file').setInputFiles({name:'Demo.wav',mimeType:'audio/wav',buffer:audio})
    await page.waitForSelector('button[aria-label="Play"]:enabled')
    await at(0)
    await button('Artist preview').click()
    await page.getByLabel('Artist name').fill(release.artist)
    await page.getByLabel('Release title').fill(release.title)
    await page.getByLabel('Public listening link').fill(release.link)
    await button('Save preview').click()
    await page.locator('summary').filter({hasText:'Listener feedback'}).click()
    await page.getByLabel('Choose listener feedback').setInputFiles({
      name:'review.json',mimeType:'application/json',buffer:Buffer.from(payload),
    })
    await button('Save feedback').click()
    await button('Copy timing').waitFor()
    assert.equal(await page.locator('.clock').textContent(),'00:00.000')
    await button('Move playhead to 0:09').click()
    await page.locator('.artist-preview').waitFor({state:'detached'})
    await at(9)
    await page.waitForFunction(()=>document.querySelector('.timeline-scroll').scrollLeft > 0)
    assert.deepEqual(errors,[])
    console.log(engine.name(),browser.version(),'timed feedback · playhead at 0:09 · no playback · pass')
  } finally { await browser.close() }
}
