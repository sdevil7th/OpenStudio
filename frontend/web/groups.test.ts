import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { addTake, blank, diskCopy, end, validate, type Media } from './session'
import { archiveAsync, unpack } from './archive'
import { groupMix, routeTrack } from './groups'
import { PageMixer } from './stream/render'
import { mixdown } from './mix'

const wasm = new WebAssembly.Module(readFileSync(new URL('./mixer.wasm', import.meta.url)))
function example() {
  const media:Media = new Map([['m',[new Float32Array(17000).fill(.5)]]])
  const base = addTake(addTake(blank(),'m','Guitar',0,17000),'m','Room',19000,2000)
  const doc = routeTrack(base,base.tracks[0],2)
  doc.buses![2] = { name:'Amps', gain:.5, pan:.25, muted:false }
  doc.tracks[0].pan = -.5
  doc.master = .5
  return { media, base, doc }
}

it('round trips group balance, independent track balance and gain through ZIP, RAM and disk paths', async () => {
  const {media,base,doc} = example()
  expect(base.buses).toBeUndefined()
  expect(base.tracks[0].bus).toBeUndefined()
  const copy = await unpack(await archiveAsync(doc,media))
  expect(copy.doc.buses).toEqual(doc.buses)
  expect(copy.doc.tracks[0].bus).toBe(2)
  const [l,r] = mixdown(wasm,copy.doc,copy.media)
  expect(l[200]).toBe(.09375)
  expect(r[200]).toBe(.0625)
  const disk: Media = new Map([['m',diskCopy(media.get('m') as Float32Array[])]])
  const page = await new PageMixer(wasm,{doc,media:disk}).page(16380,17000)
  expect(page.left).toEqual(l.slice(16380,17000))
  expect(page.right).toEqual(r.slice(16380,17000))
})
it('prints full-length groups with solo and mute applied without changing the source session', () => {
  const {doc,media} = example()
  const output = groupMix(doc,2)
  expect(end(output)).toBe(end(doc))
  expect(mixdown(wasm,output,media)[0][19700]).toBe(0)
  expect(mixdown(wasm,doc,media)[0][19700]).toBe(.25)
  doc.tracks[1].soloed = true
  expect(mixdown(wasm,groupMix(doc,2),media)[0].every(v=>v===0)).toBe(true)
  doc.tracks[1].soloed = false
  doc.buses![2].muted = true
  expect(mixdown(wasm,doc,media)[0][100]).toBe(0)
  expect(() => groupMix(doc,0)).toThrow()
  expect(() => validate({...doc,buses:[]},media)).toThrow()
  doc.buses![0].gain = Infinity
  expect(() => validate(doc,media)).toThrow()
})
