import { expect, it, vi } from 'vitest'
import { addSelection, deformerParts, excerpt, fingerprint, groups, insertStems, readStems, roomForSelection, stemRoom } from './stems'
import { addTake, blank, edit, BYTE_LIMIT, diskCopy, isDisk, RATE, readFrames } from './session'
import { wav } from './wav'
import { archive, unpack } from './archive'

it('matches PCM16 selection and preserves adjacent takes when inserting six stems', async () => {
  const song = addTake(blank(), 'take', 'Source', 17, 32)
  const doc = edit(song, song.tracks[0].clips[0].id, 'split', 33)
  const clip = doc.tracks[0].clips[1]
  const state = { doc, media: new Map([['take', [new Float32Array(32).fill(.125, 16)]]]) }
  const source = await fingerprint(await excerpt(state, clip))
  function bundle(model = 'bs-roformer-sw', hash = source, bad = false) {
    const meta = new TextEncoder().encode(JSON.stringify({ version:1, model, frames:16, source:hash,
      stems:groups.map(name => ({name,channels:2})) }))
    const payload = new Float32Array(6 * 2 * 16)
    payload[0] = bad ? NaN : .25
    return new Blob(['OSSTEMS1', new Uint32Array([meta.length]), meta, payload])
  }
  const result = await insertStems(state, clip, bundle(), false)
  expect(doc.tracks).toHaveLength(1)
  expect(result.doc.tracks).toHaveLength(8)
  expect(result.doc.tracks[0].clips).toEqual([doc.tracks[0].clips[0]])
  expect(result.doc.tracks[1].muted).toBe(true)
  expect(result.doc.tracks[2].clips[0].start).toBe(33)
  expect((await unpack(archive(result.doc, result.media))).doc).toEqual(result.doc)
  await expect(insertStems(state, clip, bundle('deformer-s'), false)).rejects.toThrow('noncommercial')
  await expect(insertStems(state, clip, bundle('deformer-s', 'different'), true)).rejects.toThrow()
  await expect(insertStems(state, clip, bundle('bs-roformer-sw', source, true), false)).rejects.toThrow()
  await expect(insertStems(state, clip, bundle().slice(0,-1), false)).rejects.toThrow()
})

it('admits a three-minute stereo selection when space allows and rejects excess before reading', async () => {
  const frames = RATE * 180
  const doc = addTake(blank(), 'song', 'Source', 0, frames)
  const clip = doc.tracks[0].clips[0]
  const page = new Blob([new Uint8Array(RATE * 4)])
  const plane = new Blob(Array(180).fill(page))
  const source = { kind:'pcm-f32' as const, frames, planes:[plane,plane] }
  const state = { doc, media: new Map([['song',source]]) }
  const read = vi.spyOn(plane, 'slice')
  expect(stemRoom(state, clip)).toEqual({ maxFrames:frames, bytes:414720000, reason:'' })
  expect(stemRoom(state, clip, frames * 56 - 1).maxFrames).toBe(frames - 1)
  await expect(excerpt(state,clip,{budget:BYTE_LIMIT})).rejects.toThrow(/space/)
  clip.length++
  await expect(excerpt(state,clip)).rejects.toThrow(/Shorten/)
  expect(read).not.toHaveBeenCalled()
})

it('matches the original PCM16 encoder across pages and preserves the exact trimmed stereo region', async () => {
  const sound = [
    Float32Array.from({length:130000}, (_,i) => (i%217 - 113)/100),
    Float32Array.from({length:130000}, (_,i) => (i%193 - 90)/100),
  ]
  const doc = addTake(blank(), 'take', 'Source', 17, 100023)
  const clip = doc.tracks[0].clips[0]
  clip.offset = 9000
  const state = { doc, media:new Map([['take',diskCopy(sound)]]) }
  const original = wav(sound.map(plane => plane.subarray(9000,109023)))
  const file = await excerpt(state,clip)
  expect(file.type).toBe('audio/wav')
  expect(await fingerprint(file)).toBe(await fingerprint(original))
  const stop = new AbortController()
  await expect(excerpt(state, clip, {signal:stop.signal,progress:() => stop.abort()})).rejects.toMatchObject({name:'AbortError'})
})

it('validates every V2 page and copies independent stereo planes without reading a whole result', async () => {
  const page = 1048576, frames = page/4 + 1
  const doc = addTake(blank(),'song','Source', 376, frames)
  const clip = doc.tracks[0].clips[0]
  const state = { doc, media:new Map([['song',diskCopy([new Float32Array(frames),new Float32Array(frames)])]]) }
  const file = await excerpt(state,clip)
  const source = [await fingerprint(file.slice(0,page)), await fingerprint(file.slice(page))]
  const block = new Blob([new Float32Array(page/4).fill(-.125)])
  const tail = new Blob([Float32Array.of(.375)])
  const digests = [await fingerprint(block), await fingerprint(tail)]
  const plane = new Blob([block,tail])
  const stems = groups.map(name => ({name,channels:2,pages:[...digests,...digests]}))
  function bundle(hash = source, parts = stems, extra = {}) {
    const header = new TextEncoder().encode(JSON.stringify({version:2,frames,model:'bs-roformer-sw',
      source:hash,stems:parts,...extra}))
    return new Blob(['OSSTEMS2',new Uint32Array([header.length]),header,...Array(12).fill(plane)])
  }
  const result = bundle()
  const reader = Blob.prototype.arrayBuffer
  let largest = 0
  const read = vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(function (this: Blob) {
    if (this.size > page) throw Error('Oversized read')
    largest = Math.max(largest, this.size)
    return reader.call(this)
  })
  try {
    const next = await insertStems(state, clip, result, false)
    expect(largest).toBe(page)
    expect(next.doc.tracks).toHaveLength(7)
    for (const track of next.doc.tracks.slice(1)) {
      const sound = next.media.get(track.clips[0].asset)!
      expect(isDisk(sound)).toBe(true)
      const pair = Float32Array.of(-.125,.375)
      expect(await readFrames(sound,frames-2,2)).toEqual([pair,pair])
      expect(track.clips[0].start).toBe(376)
    }
    // An altered but finite sample in the last channel must reject the entire insertion.
    const bad = new Blob([result.slice(0,-4),Float32Array.of(0)])
    await expect(insertStems(state,clip,bad,false)).rejects.toThrow(/Invalid stem/)
    await expect(insertStems(state,clip,bundle([...source].reverse()),false)).rejects.toThrow()
    await expect(insertStems(state,clip,bundle(source, [...stems].reverse()),false)).rejects.toThrow()
    await expect(insertStems(state,clip,bundle(source, stems, {path:'bad'}),false)).rejects.toThrow()
    await expect(insertStems(state,clip,bundle(source, stems, {version:1}),false)).rejects.toThrow()
    const stop = new AbortController()
    await expect(insertStems(state,clip,result,false,{
      signal:stop.signal, progress:p => { if (p > .5) stop.abort() },
    })).rejects.toMatchObject({name:'AbortError'})
    expect(state.doc.tracks).toHaveLength(1)
    expect(state.media.size).toBe(1)
    expect(state.doc.tracks[0].muted).toBe(false)
  } finally { read.mockRestore() }
})

it('keeps twelve DeFormer voices separate, validates layout before insertion and budgets selected tracks',async()=>{
  const frames=48,doc=addTake(blank(),'take','Source',39,frames)
  const state={doc,media:new Map([['take',[new Float32Array(frames)]]])}
  const clip=doc.tracks[0].clips[0]
  const source=await fingerprint(await excerpt(state,clip))
  const planes=deformerParts.flatMap((_,i)=>[1,-1].map(sign=>new Float32Array(frames).fill(sign*(i+1)/16)))
  const hashes=await Promise.all(planes.map(part=>fingerprint(new Blob([part]))))
  function result(model:string,names=deformerParts,paged=false,bad=false){
    const stems=names.map((name,i)=>({name,channels:2,
      ...(paged && {pages:bad&&i===11?[hashes[0],hashes[1]]:hashes.slice(2*i,2*i+2)})}))
    const header=new TextEncoder().encode(JSON.stringify({
      version:paged?2:1,model,frames,source:paged?[source]:source,stems,
    }))
    return new Blob([paged?'OSSTEMS2':'OSSTEMS1',new Uint32Array([header.length]),header,...planes])
  }
  for(const file of [result('deformer-s'),result('deformer-m',deformerParts,true)]){
    await expect(readStems(state,clip,file,false)).rejects.toThrow('noncommercial')
    const review=await readStems(state,clip,file,true)
    const names=review.parts.map(p=>p.name)
    expect(names.slice(4,8)).toEqual(['acoustic guitar','electric guitar','wind','pitched percussion'])
    const selected=['acoustic guitar','strings']
    const budget=frames*(4+16)
    expect(roomForSelection(state,review,names,false,budget).reason).toBeTruthy()
    expect(roomForSelection(state,review,selected,false,budget).reason).toBeFalsy()
    const subset=await addSelection(state,review,selected,false,{budget})
    expect(subset.doc.tracks).toHaveLength(3)
    expect(subset.doc.tracks[0].muted).toBe(false)
    const all=await insertStems(state,clip,file,true)
    expect(all.doc.tracks).toHaveLength(13)
    for(const [i,t] of all.doc.tracks.slice(1).entries()){
      expect(t.color).toMatch(/^#/)
      expect(t.clips[0]).toMatchObject({start:39,offset:0,length:frames})
      const [a,b]=await readFrames(all.media.get(t.clips[0].asset)!,0,1)
      expect(a[0]).toBe((i+1)/16)
      expect(b[0]).toBe(-a[0])
    }
    expect((await unpack(archive(all.doc,all.media))).doc).toEqual(all.doc)
  }
  for(const file of [result('bs-roformer-sw'),result('deformer-s',[...deformerParts].reverse()),
      result('deformer-m',[...deformerParts.slice(0,-1),'wind']),result('deformer-s',deformerParts,true,true)])
    await expect(readStems(state,clip,file,true)).rejects.toThrow('Invalid stem')
  expect(doc.tracks).toHaveLength(1)
})
