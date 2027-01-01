import { expect, it } from 'vitest'
import { archive, unpack } from '../archive'
import { addTake, blank, validate, type Media, type Track } from '../session'
import { candidates, chooseTake, nextTake, takePeers, unlinkTakes } from './takes'

function fixture() {
  let doc = blank()
  const media: Media = new Map()
  for (const name of ['Guide', 'Double A', 'Double B', 'Double C']) {
    const asset = name.replace(' ', '_')
    media.set(asset, [new Float32Array(1024)])
    doc = addTake(doc, asset, name, 0, name === 'Guide' ? 1024 : 512)
  }
  doc.tracks[1].soloed = true
  doc.tracks[2].clips[0].offset = 100
  return { doc, media }
}
const ids = (...ts: Track[]) => new Set(ts.map(t => t.id))

it('switches track mutes and solo together, preserves source and restores the set from ZIP', async () => {
  const { doc, media } = fixture()
  const [guide, a, b, c] = doc.tracks
  const saved = chooseTake(doc, b, ids(a,b,c), b)
  expect(saved.tracks[0]).toBe(guide)
  expect(saved.tracks[2].clips).toBe(b.clips)
  expect(saved.tracks.map(t => [t.muted, t.soloed])).toEqual([[false,false], [true,false], [false,true], [true,false]])
  expect(doc.tracks[1].soloed).toBe(true)
  expect(doc.tracks[1].takeGroup).toBeUndefined()
  const restored = await unpack(archive(saved, media))
  expect(restored.doc.tracks.map(t => [t.takeGroup, t.soloed, t.muted])).toEqual(saved.tracks.map(t => [t.takeGroup, t.soloed, t.muted]))
  const track = restored.doc.tracks[1]
  const peers = takePeers(restored.doc, track)
  expect(peers.length).toBe(3)
  expect(nextTake(peers, track)?.id).toBe(c.id)
  const next = chooseTake(restored.doc, track, ids(...peers), peers[2])
  expect(nextTake(takePeers(next, next.tracks[3]), next.tracks[3])?.id).toBe(a.id)
  expect(next.tracks[2].clips[0].offset).toBe(100)
  const unlinked = unlinkTakes(next, next.tracks[2])
  expect(unlinked.tracks.every(t => !t.takeGroup)).toBe(true)
  expect(unlinked.tracks[3]).toMatchObject({ muted: false, soloed: true })
})

it('excludes protected prints, unrelated sets, invalid group IDs and stale choices', () => {
  const { doc, media } = fixture()
  const [guide, a, b, c] = doc.tracks
  doc.desktop = { version: 1, trackId: guide.id, projectHash: 'f'.repeat(64) }
  c.takeGroup = 'another'
  expect(candidates(doc, a)).toEqual([a,b])
  const empty = { ...b, clips: [] }
  expect(candidates({ ...doc, tracks:[guide, a, empty, c] }, a)).toEqual([a])
  for (const list of [[a], [guide,a], [a,c], [b,c], [a, { ...a, id: 'stale' }]]) {
    expect(() => chooseTake(doc, a, ids(...list), a)).toThrow()
  }
  expect(() => chooseTake(doc, guide, ids(guide,a), a)).toThrow()
  expect(() => unlinkTakes(doc, a)).toThrow()
  expect(nextTake(takePeers(doc,c), c)).toBeUndefined()
  guide.takeGroup = 'private'
  expect(() => validate(doc, media)).toThrow('Invalid alternate take group')
  delete guide.takeGroup
  c.takeGroup = 'invalid/id'
  expect(() => validate(doc, media)).toThrow('Invalid alternate take group')
})

it('uses the selected track for ambiguous manual overrides and keeps detached flags intact', () => {
  const { doc } = fixture()
  const [, a, b, c] = doc.tracks
  a.takeGroup = b.takeGroup = c.takeGroup = 'vocals'
  c.muted = true
  expect(nextTake(takePeers(doc,b), b)).toBe(c)
  const saved = chooseTake(doc, a, ids(a,b), b)
  expect(saved.tracks[3]).toMatchObject({ muted: true, soloed: false })
  expect(saved.tracks[3].takeGroup).toBeUndefined()
  expect(saved.tracks[2].takeGroup).toBe('vocals')
  expect(c.takeGroup).toBe('vocals')
})
