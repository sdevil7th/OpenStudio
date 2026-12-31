import {expect, test, type Locator, type Page, type TestInfo} from '@playwright/test'

// Observe MIDI at the real worklet boundary. No physical input, audio output
// or network service is required. The tests never retain audio samples.
declare global {
  interface Window { studioPlayMidi: number[][] }
}

test.beforeEach(async ({page}) => {
  await page.addInitScript(() => {
    window.studioPlayMidi = []
    const play = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      this.disconnect()
      play.apply(this, args)
    }
    const Worklet = window.AudioWorkletNode
    if (!Worklet) return
    window.AudioWorkletNode = class extends Worklet {
      constructor(ctx: BaseAudioContext, name: string, options?: AudioWorkletNodeOptions) {
        super(ctx, name, options)
        if (name !== 'studio-live') return
        const sink = ctx.createGain()
        sink.gain.value = 0
        sink.connect(ctx.destination)
        const connect = this.connect.bind(this), disconnect = this.disconnect.bind(this)
        Object.defineProperty(this, 'connect', {value: () => connect(sink)})
        Object.defineProperty(this, 'disconnect', {value: () => {disconnect(); sink.disconnect()}})
        const send = this.port.postMessage.bind(this.port)
        Object.defineProperty(this.port, 'postMessage', {value: (packet: number) => {
          if (packet >= 0) window.studioPlayMidi.push([packet & 255, packet >> 8 & 127, packet >> 16 & 127])
          send(packet)
        }})
      }
    }
  })
})

const button = (where: Page | Locator, name: string) => where.getByRole('button', {name, exact: true})
const group = (where: Locator, name: string) => where.getByRole('group', {name, exact: true})
const messages = (page: Page) => page.evaluate(() => window.studioPlayMidi)
const sound = (page: Page) => page.getByLabel('Starter sound', {exact: true})
const deck = (page: Page) => page.getByRole('dialog', {name: 'Play instrument', exact: true})
const recorder = (page: Page) => page.getByRole('dialog', {name: 'MIDI', exact: true})

async function start(page: Page, width: number, height: number) {
  await page.setViewportSize({width, height})
  await page.goto('/')
  await button(page, 'Instruments & drums').click()
  await page.getByLabel('Bars', {exact: true}).selectOption('8')
}

async function openPlay(page: Page, name: string) {
  await sound(page).selectOption(name)
  await button(page, 'Play instrument').click()
  const panel = deck(page)
  await expect(panel).toBeVisible()
  await expect(panel.locator('header strong')).toHaveText(name)
  await expect(panel.locator('.os-play-readout')).not.toContainText('Preparing sound')
  await expect(panel.locator('.os-play-readout')).not.toContainText('Short previews only')
  return panel
}

async function snapshot(page: Page, info: TestInfo, name: string) {
  if (info.project.name === 'chromium')
    await page.screenshot({path:info.outputPath('play-' + name + '.png'), animations:'disabled'})
}

async function centre(locator: Locator) {
  await locator.scrollIntoViewIfNeeded()
  const box = (await locator.boundingBox())!
  return {x: box.x + box.width / 2, y: box.y + box.height / 2, height: box.height}
}

function geometry(panel: Locator) {
  return panel.evaluate(el => {
    const clipped = [...el.querySelectorAll<HTMLElement>('button, header strong, .os-play-segment, .os-fret-neck')]
      .filter(item => item.clientWidth && item.scrollWidth > item.clientWidth + 1)
    const targets = [...el.querySelectorAll<HTMLElement>('.os-fret-string button, .os-pads button, .os-play-actions button')]
      .filter(item => item.clientWidth && (item.getBoundingClientRect().width < 43.5 || item.getBoundingClientRect().height < 43.5))
    const describe = (item: HTMLElement) => item.getAttribute('aria-label') || item.textContent
    return {overflow: Math.max(0, el.scrollWidth - el.clientWidth - 1), clipped: clipped.map(describe),
      smallTargets: targets.map(describe)}
  })
}

for (const [width, height] of [[320, 640], [640, 320], [768, 1024], [1440, 900]]) {
  test(`Play keeps controls reachable on ${width} × ${height}`, async ({page}, info) => {
    await start(page, width, height)
    for (const [name, area, count] of [
      ['Solo violin', 'Piano keyboard', 12], ['Driven electric', 'Guitar fretboard', 6],
      ['Concert grand', 'Piano keyboard', 12], ['Distant tide', 'Piano keyboard', 12],
      ['Fingerstyle bass', 'Bass fretboard', 4], ['Acoustic kit', 'Drum pads', 12],
    ] as const) {
      const panel = await openPlay(page, name)
      const surface = group(panel, area)
      const targets = count === 12 ? surface.getByRole('button') : surface.locator('.os-fret-string')
      await expect(targets).toHaveCount(count)
      await expect(button(panel, 'Record this instrument')).toBeInViewport()
      await expect(button(panel, 'Back to grid')).toBeInViewport()
      if (width===640 && area==='Piano keyboard') {
        await expect(button(panel,'Sustain')).toBeInViewport({ratio:.99})
        if(name==='Concert grand')await expect(button(panel,'Half pedal')).toBeInViewport({ratio:.99})
        await expect(panel.getByLabel('Expression',{exact:true})).toBeInViewport({ratio:.99})
      }
      await snapshot(page, info, name.replaceAll(' ', '-') + '-' + width)
      expect.soft(await geometry(panel), name).toEqual({overflow:0, clipped:[], smallTargets:[]})
      const last = surface.getByRole('button').last()
      await last.scrollIntoViewIfNeeded()
      await expect(last).toBeInViewport({ratio:.95})
      await button(panel, 'Back to grid').click()
      await expect(panel).toHaveCount(0)
    }
  })
}

test('articulations, keyboard range, pressure and spring-loaded bend use the selected sound', async ({page}) => {
  await start(page, 768, 1024)
  const panel = await openPlay(page, 'Solo violin')
  const styles = group(panel, 'Playing style')
  for (const name of ['String section', 'Pizzicato strings', 'Spiccato violin']) {
    await button(styles, name).click()
    await expect(button(styles, name)).toHaveAttribute('aria-pressed', 'true')
    await expect(panel.locator('header strong')).toHaveText(name)
  }
  await button(panel, 'Down one octave').click()
  await expect(button(panel, 'Play C3')).toBeVisible()
  await button(panel, 'Up one octave').click()
  const key = button(panel, 'Play C4')
  await button(panel, 'Soft').click()
  await key.focus()
  await page.keyboard.down('a')
  await expect(key).toHaveAttribute('data-active', 'true')
  await page.keyboard.up('a')
  await expect(key).toHaveAttribute('data-active', 'false')
  await button(panel, 'Firm').click()
  await key.click()
  await button(panel, 'Touch').click()
  const box = await centre(key)
  for (const fraction of [-.36, .36]) await page.mouse.click(box.x, box.y + box.height * fraction)
  const attacks = (await messages(page)).filter(([status]) => status === 144)
  expect(attacks.slice(0, 2)).toEqual([[144, 60, 46], [144, 60, 121]])
  expect(attacks).toHaveLength(4)
  expect(attacks[2][2]).toBeLessThan(55)
  expect(attacks[3][2]).toBeGreaterThan(108)
  await panel.getByLabel('Bow pressure', {exact:true}).fill('100')
  await panel.getByLabel('Expression', {exact:true}).fill('81')
  await button(panel, 'Sustain').click()
  const bend = panel.getByRole('slider', {name:'Pitch bend', exact:true})
  await bend.focus()
  await bend.fill('8191')
  await bend.blur()
  await expect(bend).toHaveValue('0')
  expect(await messages(page)).toEqual(expect.arrayContaining([
    [208, 100, 0], [176, 11, 81], [176, 64, 127], [224, 127, 127], [224, 0, 64],
  ]))
  await button(panel, 'Stop all notes').click()
  await expect(button(panel, 'Sustain')).toHaveAttribute('aria-pressed', 'false')
  await expect(panel.getByLabel('Expression', {exact:true})).toHaveValue('127')
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(sound(page)).toHaveValue('Spiccato violin')
  await button(page, 'Undo pattern change').click()
  await expect(sound(page)).toHaveValue('Pizzicato strings')
})

test('Concert grand has one damper with half and full positions on a short phone',async({page})=>{
  await start(page,640,320)
  const panel=await openPlay(page,'Concert grand')
  const half=button(panel,'Half pedal'), full=button(panel,'Sustain')
  for(const control of [half,full])await expect(control).toBeInViewport({ratio:.99})
  await half.click()
  await expect(half).toHaveAttribute('aria-pressed','true')
  await expect(full).toHaveAttribute('aria-pressed','false')
  await full.click()
  await expect(half).toHaveAttribute('aria-pressed','false')
  await expect(full).toHaveAttribute('aria-pressed','true')
  await half.click()
  await expect(half).toHaveAttribute('aria-pressed','true')
  await expect(full).toHaveAttribute('aria-pressed','false')
  await half.click()
  await expect(half).toHaveAttribute('aria-pressed','false')
  expect(await messages(page)).toEqual([[176,64,40],[176,64,127],[176,64,40],[176,64,0]])
})

test('all twelve drum pads send the expected GM hits with no stuck key after blur', async ({page}) => {
  await start(page, 320, 640)
  const panel = await openPlay(page, 'Acoustic kit')
  const pads = group(panel, 'Drum pads')
  await expect(panel.getByRole('slider')).toHaveCount(0)
  await button(panel, 'Medium').click()
  const notes = [36, 38, 42, 46, 41, 45, 49, 51, 37, 44, 50, 53]
  for (const [i] of notes.entries()) await pads.getByRole('button').nth(i).click()
  expect(await messages(page)).toEqual(notes.flatMap(note => [[144, note, 88], [128, note, 0]]))
  await pads.focus()
  await page.keyboard.down('Equal')
  await expect(button(pads, 'Play Bell')).toHaveAttribute('data-active', 'true')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(button(pads, 'Play Bell')).toHaveAttribute('data-active', 'false')
  await page.keyboard.up('Equal')
  expect((await messages(page)).slice(-2)).toEqual([[144, 53, 88], [128, 53, 0]])
})

test('Record keeps the selected upper octave and velocity without altering direct recording defaults', async ({page}) => {
  await start(page, 320, 640)
  const panel = await openPlay(page, 'Concert grand')
  await button(panel, 'Up one octave').click()
  await button(panel, 'Up one octave').click()
  await expect(button(panel, 'Play C6')).toBeVisible()
  await button(panel, 'Firm').click()
  await button(panel, 'Record this instrument').click()
  const take = recorder(page)
  await button(take, 'Play C6').click()
  await button(take, 'Stop take').click()
  await expect(take.locator('.os-take-review li')).toHaveText([/C6 .*Velocity 121/])
  await button(take, 'Cancel').click()
  await button(page, 'Record performance').click()
  await button(take, 'Play C4').click()
  await button(take, 'Stop take').click()
  await expect(take.locator('.os-take-review li')).toHaveText([/C4 .*Velocity 96/])
})

test('fret paging, keyboard navigation and surface changes release only their own held notes', async ({page}) => {
  await start(page, 320, 640)
  const panel = await openPlay(page, 'Steel acoustic')
  const board = group(panel, 'Guitar fretboard')
  await expect(board.locator('.os-fret-string button[tabindex="0"]')).toHaveCount(1)
  await button(board, 'E4, string 1, open').focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  const target = button(board, 'C4, string 2, fret 1')
  await expect(target).toBeFocused()
  await page.keyboard.down('Space')
  await expect(target).toHaveAttribute('data-active', 'true')
  await page.keyboard.up('Space')
  await expect(target).toHaveAttribute('data-active', 'false')
  expect(await messages(page)).toEqual([[146, 60, 88], [130, 60, 0]])
  await button(board, 'Higher frets').click()
  await expect(target).toHaveCount(0)
  await button(board, 'Lower frets').click()
  await expect(target).toBeVisible()
  await button(panel, 'Keys').click()
  await expect(group(panel, 'Piano keyboard')).toBeVisible()
  await expect(board).toHaveCount(0)
  await button(panel, 'Frets').click()
  await expect(board).toBeVisible()
  await button(panel, 'Driven electric').click()
  await expect(panel.locator('header strong')).toHaveText('Driven electric')
  await expect(button(panel, 'Frets')).toHaveAttribute('aria-pressed', 'true')
})

test('holding Space while moving along a fret links hammer-ons and pull-offs without extra note-offs',async({page})=>{
  await start(page,320,640)
  const panel=await openPlay(page,'Steel acoustic')
  await button(panel,'Hammer / pull').click()
  await expect(panel.locator('header small')).toHaveText('Mono · Hammer / pull')
  const open=button(panel,'E4, string 1, open')
  const first=button(panel,'F4, string 1, fret 1')
  await open.focus()
  await page.keyboard.down('Space')
  await page.keyboard.press('ArrowRight')
  await expect(first).toBeFocused()
  await expect(first).toHaveAttribute('data-active','true')
  await expect(open).toHaveAttribute('data-active','false')
  await page.keyboard.press('ArrowLeft')
  await expect(open).toHaveAttribute('data-active','true')
  await page.keyboard.up('Space')
  await expect(open).toHaveAttribute('data-active','false')
  expect(await messages(page)).toEqual([[144,64,88],[144,65,88],[128,64,0],[144,64,88],[128,65,0],[128,64,0]])
})

for(const [width,height,bass] of [[320,640,false],[640,320,false],[768,1024,true],[1440,900,true]] as const){
  test(`signed bend follows the fret without moving the neck at ${width} × ${height}`,async({page},info)=>{
    await start(page,width,height)
    const panel=await openPlay(page,bass?'Fingerstyle bass':'Driven electric')
    const board=group(panel,bass?'Bass fretboard':'Guitar fretboard')
    const meter=board.getByLabel('String bend in cents')
    const note=bass?'D♯2':'C♯4',fret=bass?1:2
    const first=button(board,note+', string 2, fret '+fret)
    const next=button(board,(bass?'E2':'D4')+', string 2, fret '+(fret+1))
    const point=await centre(first),to=await centre(next)
    const neck=board.locator('.os-fret-neck'),pager=button(board,'Higher frets')
    const before=[await neck.boundingBox(),await pager.boundingBox()]
    await page.mouse.move(point.x,point.y)
    await page.mouse.down()
    await page.mouse.move(point.x,point.y-3)
    await expect(meter).toBeHidden()
    await page.mouse.move(point.x,point.y-44)
    await expect(meter).toHaveText(note+' +200¢')
    await expect(meter).toBeInViewport({ratio:.99})
    await expect(board.locator('.os-fret-tools small')).toBeHidden()
    const badge=(await meter.boundingBox())!,nav=(await pager.boundingBox())!
    expect(badge.x>=nav.x+nav.width || badge.y+badge.height<=nav.y).toBe(true)
    expect(await meter.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
    await snapshot(page,info,'bend-'+width)
    await page.mouse.move(to.x,point.y-44)
    await expect(meter).toHaveText((bass?'E2':'D4')+' +200¢')
    await page.mouse.move(to.x,point.y+44)
    await expect(meter).toHaveText((bass?'E2':'D4')+' −200¢')
    expect([await neck.boundingBox(),await pager.boundingBox()]).toEqual(before)
    await page.mouse.move(to.x,point.y)
    await expect(meter).toHaveText((bass?'E2':'D4')+' 0¢')
    await page.mouse.up()
    await expect(meter).toBeHidden()
    for(const mode of ['Slide','Hammer / pull']){
      await button(panel,mode).click()
      await expect(meter).toHaveCount(0)
    }
  })
}

test('an on-screen fret take keeps its fixed velocity and survives an unrelated MIDI disconnect',async({page})=>{
  await page.addInitScript(()=>{
    const port=Object.assign(new EventTarget(),{id:'local',name:'Test keys',state:'connected',open:async()=>{},close:async()=>{}})
    const access=Object.assign(new EventTarget(),{inputs:new Map([[port.id,port]])})
    Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>access})
    window.addEventListener('unplug-input',()=>{
      port.state='disconnected'
      port.dispatchEvent(new Event('statechange'))
    })
  })
  await start(page,768,1024)
  await sound(page).selectOption('Steel acoustic')
  for(const action of ['MIDI','Find MIDI inputs','Connect input','Close MIDI','Play instrument'])await button(page,action).click()
  const panel=deck(page)
  await button(panel,'Keys').click()
  await button(panel,'Touch').click()
  await button(panel,'Record this instrument').click()
  const take=recorder(page)
  await expect(take.getByLabel('Expression input')).toBeVisible()
  await take.getByLabel('Record expression',{exact:true}).fill('72')
  await take.getByLabel('Record pitch bend',{exact:true}).fill('1222')
  await button(take,'Fretboard').click()
  await button(take,'Hammer / pull').click()
  await expect(take.getByText('Velocity 96',{exact:true})).toBeVisible()
  await button(take,'E4, string 1, open').click()
  await page.evaluate(()=>window.dispatchEvent(new Event('unplug-input')))
  await button(take,'G4, string 1, fret 3').click()
  await button(take,'Stop take').click()
  await expect(take.getByText(/Review the partial take/)).toHaveCount(0)
  await expect(take.getByText('2 notes · 0 controller points')).toBeVisible()
  await expect(take.locator('.os-take-review li')).toHaveText([/E4 .*Velocity 96/,/G4 .*Velocity 96/])
})

test('a connected fret take keeps pitch changes as notes and applies Glide with the same Undo step',async({page})=>{
  await start(page,768,1024)
  const panel=await openPlay(page,'Steel acoustic')
  await button(panel,'Firm').click()
  await button(panel,'Slide').click()
  await expect(panel.locator('header small')).toHaveText('Mono · 80 ms glide')
  await button(panel,'Record this instrument').click()
  const take=recorder(page)
  await expect(button(take,'Slide')).toHaveAttribute('aria-pressed','true')
  await expect(take.getByText(/^Live monitoring\./)).toBeVisible()
  await expect(take.getByText(/Mono · Free timing/)).toBeVisible()
  const board=group(take,'Guitar fretboard')
  const from=await centre(button(board,'F4, string 1, fret 1'))
  const to=await centre(button(board,'G4, string 1, fret 3'))
  await page.mouse.move(from.x,from.y)
  await page.mouse.down()
  await expect(button(take,'Hammer / pull')).toBeDisabled()
  await page.mouse.move(to.x,from.y+44)
  await page.mouse.up()
  await button(take,'Stop take').click()
  expect(await messages(page)).toEqual([[144,65,121],[144,67,121],[128,65,0],[128,67,0]])
  await expect(take.locator('.os-take-review li')).toHaveText([/F4 .*Velocity 121/,/G4 .*Velocity 121/])
  await expect(take.getByText('Mono · Slide · 80 ms Glide')).toBeVisible()
  await button(take,'Keep take').click()
  const tone=button(page,'Steel acoustic controls')
  await expect(tone).toHaveAttribute('data-patched','true')
  await button(page,'Undo pattern change').click()
  await expect(tone).toHaveAttribute('data-patched','false')
  await button(page,'Redo pattern change').click()
  await button(page,'Play instrument').click()
  await expect(button(panel,'Slide')).toHaveAttribute('aria-pressed','true')
  await button(panel,'Keys').click()
  await expect(panel.locator('header small')).toHaveText('Mono · 80 ms glide')
})

test('a fret slide and vertical bend are one editable MPE note, including after Undo and Redo', async ({page}, info) => {
  await start(page, 768, 1024)
  const panel = await openPlay(page, 'Driven electric')
  await button(panel, 'Soft').click()
  await button(panel, 'Record this instrument').click()
  const take = recorder(page)
  await expect(button(take, 'Fretboard')).toHaveAttribute('aria-pressed', 'true')
  await expect(take.getByText(/^Live monitoring\./)).toBeVisible()
  const board = group(take, 'Guitar fretboard')
  const from = await centre(button(board, 'F4, string 1, fret 1'))
  const target = button(board, 'G4, string 1, fret 3')
  const to = await centre(target)
  const progress = take.getByRole('progressbar', {name:'Recording progress'})
  const step = async () => Number(await progress.getAttribute('value'))
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await expect.poll(step).toBeGreaterThan(1)
  await page.mouse.move(to.x, from.y)
  await expect(target).toHaveAttribute('data-active', 'true')
  const slid = await step()
  await expect.poll(step).toBeGreaterThan(slid)
  await page.mouse.move(to.x, from.y - 44)
  await expect(board.getByLabel('String bend in cents')).toHaveText('G4 +200¢')
  const bent = await step()
  await expect.poll(step).toBeGreaterThan(bent)
  await snapshot(page, info, 'record-slide-and-bend')
  await page.mouse.up()
  await expect(board.getByLabel('String bend in cents')).toBeHidden()
  await button(take, 'Stop take').click()
  // ±48 semitones per MPE member. The two-fret slide and whole-tone
  // bend must stay on channel 2, with no repick at the destination.
  const stream = await messages(page)
  expect(stream.filter(([status]) => status < 160)).toEqual([[145, 65, 46], [129, 65, 0]])
  expect(stream.filter(([status]) => status === 225).map(([,lo,hi]) => hi * 128 + lo - 8192))
    .toEqual([341, 683])
  await expect(take.locator('.os-take-review li')).toHaveText([/F4 .*Velocity 46/])
  await expect(take.getByText('3 per-note expression points · lower zone')).toBeVisible()
  await button(take, 'Keep take').click()
  await button(page, 'Undo pattern change').click()
  await button(page, 'Redo pattern change').click()
  await button(page, 'MIDI').click()
  await button(take, 'Per-note expression · MPE').click()
  const position = take.getByLabel('MPE position', {exact:true})
  const captured = position.locator('option').filter({hasText:'set'})
  await expect(captured).toHaveCount(3)
  const bend = take.getByLabel('MPE bend', {exact:true})
  await expect(bend).toHaveValue('0')
  await position.selectOption((await captured.nth(1).getAttribute('value'))!)
  await expect(bend).toHaveValue('341')
  const last = (await captured.last().getAttribute('value'))!
  await position.selectOption(last)
  await expect(bend).toHaveValue('683')
  await take.getByLabel('MPE pressure', {exact:true}).fill('92')
  await take.getByLabel('MPE slide', {exact:true}).fill('111')
  await button(take, 'Apply expression').click()
  await button(page, 'MIDI').click()
  await button(take, 'Per-note expression · MPE').click()
  await position.selectOption(last)
  await expect(bend).toHaveValue('683')
  await expect(take.getByLabel('MPE pressure', {exact:true})).toHaveValue('92')
  await expect(take.getByLabel('MPE slide', {exact:true})).toHaveValue('111')
})

test('a duplicate pitch on another string does not erase a take', async ({page}) => {
  await start(page, 768, 1024)
  const panel = await openPlay(page, 'Steel acoustic')
  await button(panel, 'Record this instrument').click()
  const take = recorder(page)
  const board = group(take, 'Guitar fretboard')
  const open = await centre(button(board, 'E4, string 1, open'))
  await page.mouse.move(open.x, open.y)
  await page.mouse.down()
  await button(board, 'E4, string 2, fret 5').press('Space')
  await expect(take.getByText(/Second unison skipped/)).toBeVisible()
  await button(board, 'D4, string 2, fret 3').press('Space')
  await page.mouse.up()
  await button(take, 'Stop take').click()
  await expect(take.locator('.os-take-review li')).toHaveCount(2)
  await expect(take.locator('.os-take-review')).toContainText('E4')
  await expect(take.locator('.os-take-review')).toContainText('D4')
  await expect(button(take, 'Keep take')).toBeEnabled()
})

test('live unison retains two independent strings when one bends and the other lifts', async ({page}) => {
  await start(page, 768, 1024)
  const panel = await openPlay(page, 'Steel acoustic')
  const board = group(panel, 'Guitar fretboard')
  const high = button(board, 'E4, string 1, open')
  const second = button(board, 'E4, string 2, fret 5')
  const origin = await centre(high)
  await page.mouse.move(origin.x, origin.y)
  await page.mouse.down()
  await second.focus()
  await page.keyboard.down('Space')
  await expect(high).toHaveAttribute('data-active', 'true')
  await expect(second).toHaveAttribute('data-active', 'true')
  await page.mouse.move(origin.x, origin.y + 44)
  await page.keyboard.up('Space')
  await expect(second).toHaveAttribute('data-active', 'false')
  await expect(high).toHaveAttribute('data-active', 'true')
  await page.mouse.up()
  await expect(high).toHaveAttribute('data-active', 'false')
  const data = await messages(page)
  expect(data.filter(([status]) => status !== 225)).toEqual([
    [145, 64, 88], [146, 64, 88], [130, 64, 0], [129, 64, 0],
  ])
  const wheel = data.filter(([status]) => status === 225).map(([,lo,hi]) => hi * 128 + lo - 8192)
  expect(wheel).toEqual([-341])
})

test('changing octave during a captured pointer press releases the original note once', async ({page}) => {
  await start(page, 320, 640)
  const panel = await openPlay(page, 'Concert grand')
  await button(panel, 'Medium').click()
  const origin = await centre(button(panel, 'Play C4'))
  await page.mouse.move(origin.x, origin.y + .3 * origin.height)
  await page.mouse.down()
  await expect(button(panel, 'Play C4')).toHaveAttribute('data-active', 'true')
  // Activate with the keyboard while the pointer is still down, as a second
  // contact would do. The DOM key label changes while the MIDI key does not.
  await button(panel, 'Up one octave').press('Enter')
  await expect(button(panel, 'Play C5')).toBeVisible()
  await page.mouse.up()
  await expect(panel.locator('.os-play-readout strong')).toHaveText('Ready')
  await button(panel, 'Play C5').click()
  expect(await messages(page)).toEqual([[144, 60, 88], [128, 60, 0], [144, 72, 88], [128, 72, 0]])
})

test('the first ambient instrument has room for a slow rise and release',async({page})=>{
  await page.goto('/')
  await button(page, 'Instruments & drums').click()
  const bars=page.getByLabel('Bars',{exact:true})
  await sound(page).selectOption('Velvet horizon')
  await expect(bars).toHaveValue('4')
  await expect(page.getByLabel('Note length',{exact:true})).toHaveValue('16')
  await bars.selectOption('2')
  await sound(page).selectOption('Distant tide')
  await expect(bars).toHaveValue('2')
})
