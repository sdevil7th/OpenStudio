import { readFile } from 'node:fs/promises'
import { crc32 } from 'node:zlib'
import { test, expect, type Page } from '@playwright/test'
import { RATE } from '../session'
import { wav } from '../wav'

const button = (p:Page,name:string) => p.getByRole('button',{name,exact:true})

async function open(p:Page) {
  await button(p,'Export').click()
  await p.getByText('Render settings',{exact:true}).click()
}

async function download(p:Page,name:string) {
  const pending = p.waitForEvent('download')
  await button(p,name).click()
  const file = await pending
  return {name:file.suggestedFilename(),data:await readFile(await file.path())}
}

async function decode(p:Page,data:Buffer,rate:number) {
  return p.evaluate(async ({source,rate}) => {
    const bytes = Uint8Array.from(atob(source),c => c.charCodeAt(0))
    const context = new OfflineAudioContext(2,1,rate)
    const audio = await context.decodeAudioData(bytes.buffer)
    const left = audio.getChannelData(0)
    const right = audio.getChannelData(audio.numberOfChannels-1)
    return {rate:audio.sampleRate,frames:audio.length,channels:audio.numberOfChannels,
      left:left[0],right:right[0],peak:left.reduce((v,x)=>Math.max(v,Math.abs(x)),0),
      tail:right[right.length-1]}
  },{source:data.toString('base64'),rate})
}

async function load(p:Page,name:string,channels:Float32Array[],count:number) {
  await p.getByLabel('Import audio file').setInputFiles({
    name:name+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav(channels)),
  })
  await expect(p.locator('.audio-clip')).toHaveCount(count)
  await expect(button(p,'Export')).toBeEnabled()
}

test('phone saves a 24-bit FLAC range and recalls the codec without replacing WAV defaults',async ({page:p})=>{
  await p.setViewportSize({width:320,height:710})
  await p.goto('/')
  await expect(button(p,'Session options')).toBeEnabled()
  const signal = Float32Array.from({length:RATE},(_,i) => .74*Math.sin(i*.012))
  await load(p,'Source',[signal,signal.map(x=>-.5*x)],1)
  await open(p)
  await p.getByLabel('Export interval').selectOption('custom')
  await p.getByLabel('Start (seconds)').fill('0.1')
  await p.getByLabel('End (seconds)').fill('0.6')
  await p.getByLabel('WAV depth').selectOption('32')
  await p.getByLabel('Render format').selectOption('flac')
  await expect(p.getByLabel('FLAC depth')).toHaveValue('24')
  await expect(p.getByLabel('FLAC depth').locator('option')).toHaveCount(2)
  await p.getByLabel('FLAC sample rate').selectOption('44100')
  await p.getByLabel('Normalize peak').check()
  await p.getByLabel('Sample peak (dBFS)').fill('-3')
  await p.getByText('Output presets',{exact:true}).click()
  await p.getByLabel('Output preset name').fill('Review')
  await button(p,'Save preset').click()
  expect(await p.getByRole('dialog').evaluate(node => node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1)
  const file = await download(p,'Range mix · FLAC')
  expect(file.name).toContain('master-4800-28800-stereo-24bit-44100Hz.flac')
  expect(file.data.toString('ascii',0,4)).toBe('fLaC')
  expect(file.data.length).toBeLessThan(22050*6)
  const audio = await decode(p,file.data,44100)
  expect(audio.frames).toBe(22050)
  expect(audio.channels).toBe(2)
  expect(audio.left).toBeGreaterThan(.2)
  expect(audio.right).toBeCloseTo(-.5*audio.left,4)
  expect(audio.peak).toBeCloseTo(10**(-3/20),5)
  await p.reload()
  await open(p)
  await expect(p.getByLabel('Render format')).toHaveValue('wav')
  await p.getByText('Output presets',{exact:true}).click()
  await p.getByLabel('Load output preset').selectOption('Review')
  await expect(p.getByLabel('Render format')).toHaveValue('flac')
  await expect(p.getByLabel('FLAC depth')).toHaveValue('24')
  await expect(p.getByLabel('FLAC sample rate')).toHaveValue('44100')
  await p.getByLabel('Export interval').selectOption('all')
  await expect(button(p,'Render mix · FLAC')).toBeEnabled()
})

test('tablet isolates FLAC clips and writes each track to an independently decodable ZIP entry',async ({page:p})=>{
  await p.setViewportSize({width:820,height:960})
  await p.goto('/')
  await expect(button(p,'Session options')).toBeEnabled()
  await load(p,'Bed',[new Float32Array(RATE).fill(.5)],1)
  await load(p,'Layer',[new Float32Array(RATE).fill(-.25)],2)
  await open(p)
  await p.getByLabel('Render format').selectOption('flac')
  await p.getByLabel('Render source').selectOption('selected')
  await p.getByLabel('Channels').selectOption('1')
  const item = await download(p,'Render selection · FLAC')
  expect(item.name).toContain('selected-mono-16bit.flac')
  const selected = await decode(p,item.data,RATE)
  expect(selected.frames).toBe(RATE)
  expect(selected.channels).toBe(1)
  expect(selected.tail).toBeCloseTo(-.25,5)
  await open(p)
  await p.getByLabel('Render format').selectOption('flac')
  await p.getByLabel('Render source').selectOption('tracks')
  await p.getByLabel('Export interval').selectOption('all')
  const {name,data} = await download(p,'Render stems · ZIP')
  expect(name).toContain('tracks-stereo-16bit-flac.zip')
  expect(data.readUInt16LE(data.length-12)).toBe(2)
  let head = 0
  for (const [index,label] of ['001-Bed.flac','002-Layer.flac'].entries()) {
    const start = head+30+data.readUInt16LE(head+26)
    const end = start+data.readUInt32LE(head+18)
    expect(data.toString('ascii',head+30,start)).toBe(label)
    const track = data.subarray(start,end)
    expect(crc32(track)).toBe(data.readUInt32LE(head+14))
    const audio = await decode(p,track,RATE)
    expect(audio.frames).toBe(RATE)
    expect(audio.channels).toBe(2)
    expect(audio.left).toBeCloseTo(index ? -.25 : .5,4)
    head = end
  }
})
