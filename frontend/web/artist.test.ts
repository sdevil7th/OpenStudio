import { describe, expect, it } from 'vitest'
import { hidden, mayReply } from './creator/feedback'
import { currentLibrary, visibleKit } from './creator/artistStorage'
import { releasePreview, restorePreview, updatePreview } from './Artist'

import {
  discover, emptyLibrary, makeKit, parseKit, restoreLibrary, updateLibrary, type Release,
} from './creator/releases'

const draft = { artist: 'Stage', title: 'Song', link: 'https://soundcloud.com/demo/track' }
const preview = releasePreview(draft, null)

describe('local artist preview', () => {
  it('accepts only the approved public link formats and strips unexpected fields', () => {
    const withExtra = { ...draft, artist: ' Stage ', token: 'secret', source: '/local/session.osproj' }
    expect(releasePreview(withExtra, null)).toEqual(preview)
    for (const link of ['https://youtu.be/abCDef01-_9', 'https://www.youtube.com/watch?v=abCDef01-_9'])
      expect(releasePreview({ ...draft, link }, null).link).toBe(link)
    for (const link of [
      'file:///song.wav', 'javascript:alert(1)', 'http://soundcloud.com/demo/song',
      'https://soundcloud.com@other.com/demo/song', 'https://soundcloud.com.other.com/demo/song',
      'https://soundcloud.com/demo/song/s-private', 'https://youtu.be/abCDef01-_9?token=private',
      'https://example.org/artist/song', 'https://soundcloud.com/demo/song#secret',
    ]) expect(() => releasePreview({ ...draft, link }, null)).toThrow()
    expect(() => releasePreview({ ...draft, artist: '  ' }, null)).toThrow()
    expect(() => releasePreview({ ...draft, title: 'T'.repeat(101) }, null)).toThrow()
  })

  it('isolates listener changes and preserves the draft after unpublishing', () => {
    const followed = updatePreview(preview, 'follow')
    expect(followed.following).toBe(true)
    expect(updatePreview(followed, 'follow')).toEqual(preview)
    const blocked = updatePreview(followed, 'block')
    expect(blocked).toMatchObject({ blocked: true, following: false })
    expect(updatePreview(blocked, 'follow')).toEqual(blocked)
    expect(updatePreview(blocked, 'block')).toEqual(preview)
    const reported = updatePreview(preview, 'report')
    expect(reported.reported).toBe(true)
    expect(releasePreview({ ...draft, title: 'Other' }, reported).reported).toBe(false)
    expect(releasePreview({ ...draft, artist: 'Other' }, blocked).blocked).toBe(false)
    const privateDraft = updatePreview(preview, 'unpublish')
    expect(privateDraft).toMatchObject({ ...draft, published: false })
    expect(updatePreview(privateDraft, 'follow')).toEqual(privateDraft)
    expect(releasePreview(draft, privateDraft)).toEqual(preview)
  })

  it('checks browser state before showing it and never restores unrelated private fields', () => {
    expect(restorePreview(null)).toBeNull()
    expect(restorePreview(JSON.stringify({ ...preview, path: '/recording.wav' }))).toEqual(preview)
    expect(restorePreview(JSON.stringify({ ...preview, following: true, blocked: true }))?.following).toBe(false)
    for (const raw of ['{', 'null', '[]', JSON.stringify({ ...preview, reported: 'true' }),
      JSON.stringify({ ...preview, link: 'blob:file://audio' })]) expect(() => restorePreview(raw)).toThrow()
  })
})

describe('portable release kits', () => {
  const release = { ...draft, credits: 'Producer · A', tags: 'pop' }
  it('requires confirmed rights for each visible release and exports only the public fields', () => {
    const item = { ...releasePreview(release, null), following: true, reported: true, path: '/private.wav', comments: ['secret'] }
    expect(() => makeKit(item, false)).toThrow()
    expect(() => makeKit(updatePreview(item, 'block'), true)).toThrow()
    expect(() => makeKit(updatePreview(item, 'unpublish'), true)).toThrow()
    const serialized = makeKit(item, true)
    expect(JSON.parse(serialized)).toEqual({ format: 'openstudio-release', version: 1, release })
    expect(parseKit(serialized)).toEqual(release)
    expect(restorePreview(JSON.stringify(item))?.credits).toBe(release.credits)
  })

  it('declines private fields, misleading links, malformed files, oversized UTF-8 and unsupported versions', () => {
    const kit = JSON.parse(makeKit(preview, true))
    for (const value of [null, [], { ...kit, version: 2 }, { ...kit, format: 'project' }, { ...kit, private: true },
      ...[{ token: 'abc' }, { link: 'https://soundcloud.com/sample/track?s=private' },
        { link: 'https://other.invalid/track' }, { artist: 'Bad\u202eartist' }, { tags: 7 }, { credits: 'x'.repeat(241) },
      ].map(extra => ({ ...kit, release: { ...draft, ...extra } }))]) {
      expect(() => parseKit(JSON.stringify(value))).toThrow()
    }
    expect(() => parseKit('{')).toThrow()
    expect(() => parseKit('日'.repeat(3000))).toThrow(/8 KiB/)
  })

  it('groups names for following and blocking and keeps a private playlist across reloads', () => {
    const initial = emptyLibrary()
    const one = updateLibrary(initial, { type: 'import', release })
    const again = { ...release, artist: 'STAGE', link: 'https://soundcloud.com/demo/second' }
    let lib = updateLibrary(one, { type: 'import', release: again })
    expect(() => updateLibrary(lib, { type: 'import', release: again })).toThrow(/already/)
    lib = updateLibrary(lib, { type: 'follow', artist: 'Stage' })
    lib = updateLibrary(lib, { type: 'playlist', link: draft.link })
    expect(discover(lib, 'Following', 'POP')).toHaveLength(2)
    expect(discover(lib, 'All', 'producer')[0].release).toEqual(again)
    expect(discover(restoreLibrary(JSON.stringify(lib)), 'Playlist', '')).toEqual([lib.items[1]])
    lib = updateLibrary(lib, { type: 'block', artist: 'Stage' })
    expect(lib.follows).toEqual([])
    expect(discover(lib, 'Playlist', '')).toEqual([])
    expect(discover(lib, 'All', '')).toEqual([])
    expect(() => updateLibrary(lib, { type: 'import', release })).toThrow(/blocked/)
    lib = updateLibrary(lib, { type: 'unblock', artist: 'Stage' })
    expect(discover(lib, 'All', '')).toHaveLength(2)
    expect(initial.items).toHaveLength(0)
  })

  it('reports locally, hides content until review, restores or purges the release and related comments', () => {
    const link = draft.link
    let lib = updateLibrary(emptyLibrary(), { type: 'import', release })
    lib = updateLibrary(lib, { type: 'follow', artist: release.artist })
    for (const text of [' ', 'x'.repeat(281)]) expect(() => updateLibrary(lib, { type: 'comment', link, text })).toThrow()
    lib = updateLibrary(lib, { type: 'comment', link, text: 'personal note' })
    lib = updateLibrary(lib, { type: 'report', link, reason: 'Rights concern' })
    expect(discover(lib, 'All', '')).toEqual([])
    expect(() => updateLibrary(lib, { type: 'comment', link, text: 'hidden' })).toThrow()
    lib = updateLibrary(restoreLibrary(JSON.stringify(lib)), { type: 'restore', link })
    expect(discover(lib, 'Following', '')[0].comments).toEqual(['personal note'])
    lib = updateLibrary(lib, { type: 'delete-comment', link, index: 0 })
    expect(lib.items[0].comments).toEqual([])
    expect(updateLibrary(lib, { type: 'remove', link })).toEqual(emptyLibrary())
  })

  it('bounds local data and treats stored fields as untrusted', () => {
    let lib = emptyLibrary()
    for (let i = 0; i < 50; i++) {
      const track: Release = { ...release, link: release.link + i }
      lib = updateLibrary(lib, { type: 'import', release: track })
    }
    expect(() => updateLibrary(lib, { type: 'import', release })).toThrow(/full/)
    const link = lib.items[0].release.link
    for (let i = 0; i < 20; i++) lib = updateLibrary(lib, { type: 'comment', link, text: 'note' })
    expect(() => updateLibrary(lib, { type: 'comment', link, text: 'overflow' })).toThrow()
    for (const value of [{}, { ...lib, items: [...lib.items, lib.items[0]] }, { ...lib, blocks: [{}] },
      { ...lib, items: [{ ...lib.items[0], report: 'weird' }] },
      { ...lib, items: [{ ...lib.items[0], release: { ...draft, link: 'file:///test.wav' } }] }])
      expect(() => restoreLibrary(JSON.stringify(value))).toThrow()
  })
})

describe('local choices for artists with matching names',()=>{
  const second={...draft,artist:'ＳＴＡＧＥ',title:'Two',link:'https://soundcloud.com/demo/two'}
  const library=updateLibrary(updateLibrary(emptyLibrary(),{type:'import',release:draft}),{type:'import',release:second})
  const titles=(lib:typeof library)=>discover(lib,'Following','').map(i=>i.release.title)
  const record=(lib:typeof library)=>({getItem:()=>JSON.stringify(lib),setItem(){throw Error('Unexpected write')},removeItem(){throw Error('Unexpected removal')}})
  const {link,artist}=draft

  it('follows one link independently of a name, includes and excludes explicitly, then reverts to normal after reload',()=>{
    let lib=updateLibrary(library,{type:'follow-link',link,choice:'include'})
    expect(titles(lib)).toEqual(['Song'])
    expect(lib.follows).toEqual([])
    lib=updateLibrary(lib,{type:'follow-link',link:second.link,choice:'exclude'})
    lib=updateLibrary(lib,{type:'follow',artist})
    expect(titles(restoreLibrary(JSON.stringify(lib)))).toEqual(['Song'])
    expect(mayReply(lib,second)).toBe(true)
    lib=updateLibrary(lib,{type:'follow-link',link:second.link,choice:'normal'})
    expect(titles(lib)).toEqual(['Two','Song'])
    lib=updateLibrary(lib,{type:'follow',artist:second.artist})
    expect(titles(lib)).toEqual(['Song'])
    lib=updateLibrary(lib,{type:'follow-link',link,choice:'normal'})
    expect(lib).toEqual(library)
    expect(lib.items.every(i=>!('follow' in i))).toBe(true)
  })

  it('hides exactly one kit across discover, playlist, replies and stale clipboard requests, preserving comments and reports separately',()=>{
    let lib=updateLibrary(library,{type:'comment',link,text:'Local only'})
    lib=updateLibrary(lib,{type:'playlist',link})
    lib=updateLibrary(lib,{type:'follow-link',link,choice:'include'})
    const before=lib
    lib=updateLibrary(lib,{type:'hide',link})
    const store=record(lib)
    expect(()=>currentLibrary(store,before)).toThrow(/changed/)
    expect(()=>visibleKit(store,draft)).toThrow(/visible/)
    expect(currentLibrary(store,lib)).toEqual(lib)
    expect(discover(lib,'All','')).toEqual([library.items[0]])
    expect(discover(lib,'Playlist','')).toEqual([])
    expect(titles(lib)).toEqual([])
    expect(mayReply(lib,draft)).toBe(false)
    expect(hidden(lib,draft)).toBe(true)
    expect(mayReply(lib,second)).toBe(true)
    expect(lib.items[1].report).toBeNull()
    expect(()=>updateLibrary(lib,{type:'follow-link',link,choice:'exclude'})).toThrow(/hidden/)
    expect(updateLibrary(lib,{type:'restore',link}).items[1].hidden).toBe(true)
    lib=updateLibrary(restoreLibrary(JSON.stringify(lib)),{type:'unhide',link})
    expect(lib).toEqual(before)
    expect(discover(lib,'Playlist','')[0].comments).toEqual(['Local only'])
    const reported=updateLibrary(lib,{type:'report',reason:'Spam',link})
    expect(mayReply(updateLibrary(reported,{type:'unhide',link}),draft)).toBe(false)
    expect(makeKit({...preview,...lib.items[1]},true)).toBe(makeKit(preview,true))
  })

  it('gives name-wide blocks precedence over link choices and never restores invalid private preferences',()=>{
    let lib=updateLibrary(library,{type:'follow-link',link,choice:'include'})
    lib=updateLibrary(lib,{type:'hide',link})
    lib=updateLibrary(lib,{type:'block',artist})
    lib=updateLibrary(lib,{type:'unhide',link})
    expect(discover(lib,'All','')).toEqual([])
    expect(titles(lib)).toEqual([])
    expect(hidden(lib,second)).toBe(true)
    lib=updateLibrary(lib,{type:'unblock',artist})
    expect(titles(lib)).toEqual(['Song'])
    lib=updateLibrary(lib,{type:'remove',link})
    lib=updateLibrary(lib,{type:'import',release:draft})
    expect(titles(lib)).toEqual([])
    for(const extra of [{hidden:1},{hidden:'yes'},{follow:'bogus'},{follow:['include']},{follow:false}])
      expect(()=>restoreLibrary(JSON.stringify({...lib,items:[{...lib.items[0],...extra}]}))).toThrow()
  })
})
