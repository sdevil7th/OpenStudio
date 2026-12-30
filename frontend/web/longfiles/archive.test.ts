import { expect, it } from 'vitest'
import { archive, archiveAsync, desktopOverdub, desktopReturn, unpack } from '../archive'
import { addTake, blank, diskCopy, edit, type Media, RATE } from '../session'

it('produces byte-identical ZIPs for disk and legacy sources including CRCs across pages', async () => {
  const frames = 65536 * 2 + 31
  const sound = [new Float32Array(frames).fill(1.02), new Float32Array(frames).fill(-.72)]
  sound[1][65536] = -0
  let doc = addTake(blank(), 'test', 'Stereo', 124, frames)
  doc = edit(doc, doc.tracks[0].clips[0].id, 'split', 65535)
  const inMemory = new Map([['test',sound]])
  const disk = new Map([['test',diskCopy(sound)]])
  const zip = await archiveAsync(doc, disk)
  const original = archive(doc, inMemory)
  expect(Buffer.compare(Buffer.from(await zip.arrayBuffer()), Buffer.from(await original.arrayBuffer()))).toBe(0)
  expect(() => archive(doc, disk)).toThrow(/asynchronous/)
  const reopened = await unpack(zip)
  expect(reopened.doc).toEqual(doc)
  const planes = reopened.media.get('test')!
  if (!Array.isArray(planes)) throw Error('Expected small session compatibility reader')
  expect(Object.is(planes[1][65536], -0)).toBe(true)
  const bytes = new Uint8Array(await zip.arrayBuffer())
  bytes[bytes.length - 240] ^= 1
  await expect(unpack(new Blob([bytes]))).rejects.toThrow()
})

it('rejects non-finite values in a later page and propagates aborted reads and writes', async () => {
  const samples = new Float32Array(65539)
  const doc = addTake(blank(), 'a', 'Take', 0, samples.length)
  const source = diskCopy([samples])
  const media = new Map([['a', source]])
  const zip = await archiveAsync(doc, media)
  const cancel = new AbortController()
  cancel.abort()
  await expect(archiveAsync(doc, media, cancel.signal)).rejects.toMatchObject({ name:'AbortError' })
  await expect(unpack(zip, cancel.signal)).rejects.toMatchObject({ name:'AbortError' })
  samples[65536] = Infinity
  await expect(archiveAsync(doc, new Map([['a', diskCopy([samples])]]))).rejects.toThrow(/sample/)
})

it('returns a collected overdub with only the newly recorded disk-backed source', async () => {
  const original = new Blob([JSON.stringify({ version:'1.2.0', mediaPathMode:'project-relative-v1',
    tracks:[{id:'keys',midiClips:[{id:'notes',startTime:.5,duration:.5}]}] })])
  const print = diskCopy([new Float32Array(RATE)])
  const session = await desktopOverdub(original, print)
  const doc = addTake(session.doc, 'new', 'Mic', 7, RATE*2)
  const media: Media = new Map([...session.media, ['new',diskCopy([new Float32Array(RATE*2).fill(.25)])]])
  const file = await desktopReturn(doc, media, original)
  const zip = Buffer.from(await file.arrayBuffer())
  expect(zip.readUInt16LE(zip.length-12)).toBe(2)
  expect(zip.includes(Buffer.from('take-new.wav'))).toBe(true)
  expect(zip.includes(Buffer.from(doc.tracks[0].clips[0].asset))).toBe(false)
})
