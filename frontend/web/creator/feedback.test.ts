import { describe, expect, it } from 'vitest'
import { emptyLibrary, makeKit, parseKit, releasePreview, updateLibrary } from './releases'
import { addResponse, byTime, hidden, kitDigest, makeFeedback, mayReply, parseFeedback, readTiming, restoreInbox, startLink, timeSummary,
  type Choices, type Response } from './feedback'

const sample = releasePreview({
  artist: 'Cafe\u0301', title: 'Seaside', link: 'https://soundcloud.com/demo/test',
  credits: 'First Last', tags: 'Jazz',
}, null)
const choices: Choices = { section:'Intro', strength:'Rhythm', suggestion:'Give the drums more impact' }

describe('offline release feedback', () => {
  it('binds every public field in the normalized v1 kit, ignoring private preview state', async () => {
    const kit = await kitDigest(sample)
    const reply = makeFeedback(kit, choices, true)
    const imported = parseKit(makeKit(sample, true))
    expect(await kitDigest(imported)).toBe(kit)
    const local = { ...sample, blocked:true, following:true, reported:true, comments:['private'] }
    expect(await kitDigest(local)).toBe(kit)
    for (const change of [{artist:'Different'}, {title:'Different'}, {credits:''}, {tags:'Rock'},
      {link:'https://soundcloud.com/demo/other'}]) {
      const mismatch = await kitDigest({ ...sample, ...change })
      expect(() => parseFeedback(reply, mismatch)).toThrow(/different release/)
    }
  })

  it('requires approval and omits private notes, names, links, contact details and identifiers', async () => {
    const kit = await kitDigest(sample)
    const dirty = { ...choices, comments:['secret'], artist:'Real Name', email:'x@example.invalid', following:true }
    expect(() => makeFeedback(kit, dirty, false)).toThrow(/confirm/)
    const first = makeFeedback(kit, dirty, true)
    const response = parseFeedback(first, kit)
    expect(response).toEqual({ ...choices, kit, id:expect.any(String) })
    expect(first).not.toMatch(/secret|artist|example|following|soundcloud|Jazz|Seaside|Real Name/)
    expect(makeFeedback(kit, dirty, true)).not.toEqual(first)
  })

  it('rejects malformed files, unexpected properties, duplicate keys, oversized input and unsupported choices', async () => {
    const kit = await kitDigest(sample)
    const raw = makeFeedback(kit, choices, true)
    for (const bad of ['', 'x'.repeat(1025), '😀'.repeat(300), 'null', '[]', raw.slice(0,-4), raw.replace('Intro','name@example.invalid'),
      raw.replace('Intro','<img>'), raw.replace('"section"', '"section":"Intro","section"'),
      raw.replace('{','{"name":"listener",'), raw.replace('"kit"', '"__proto__":{},"kit"'),
      raw.replace('openstudio-feedback','openstudio-release'), raw.replace('"version": 1','"version": 2'),
      raw.replace(kit,'x'.repeat(64)), raw.replace(/"id": "[^"]+"/, '"id": "bad"')]) {
      expect(() => parseFeedback(bad, kit)).toThrow(/original/)
    }
  })

  it('accepts only bounded whole seconds or m:ss and increasing ranges', () => {
    expect(readTiming('0')).toEqual({start:0})
    expect(readTiming('00:00','1:01')).toEqual({start:0,end:61})
    expect(readTiming('29:59','1800')).toEqual({start:1799,end:1800})
    expect(timeSummary({start:0})).toBe('0:00')
    expect(timeSummary({start:84,end:1800})).toBe('1:24–30:00')
    for (const bad of ['','00:60','1800','30:00','-1','1:3','7.5','test','1e2',' 7','1;2']) {
      expect(readTiming(bad)).toBeNull()
    }
    for (const bad of ['','1:23','84','1801','30:01','1:99','7.5','text']) {
      expect(readTiming('1:24',bad)).toBeNull()
    }
  })

  it('keeps untimed v1 files and approved v2 choices in one inbox without changing saved order', async () => {
    const kit = await kitDigest(sample)
    const timing = {start:84,end:91}
    const untimed = makeFeedback(kit,choices,true)
    const timed = makeFeedback(kit,{...choices,timing},true)
    expect(JSON.parse(untimed).version).toBe(1)
    expect(JSON.parse(timed).version).toBe(2)
    const one = parseFeedback(untimed,kit)
    const two = parseFeedback(timed,kit)
    expect(two).toEqual({...choices,kit,id:expect.any(String),timing})
    const point = parseFeedback(makeFeedback(kit,{...choices,timing:{start:0}},true),kit)
    const saved = restoreInbox(JSON.stringify([two,one,point]))
    expect(byTime(saved)).toEqual([point,two,one])
    expect(saved).toEqual([two,one,point])
    expect(()=>addResponse(saved,{...two,timing:{start:120}})).toThrow(/already/)
    expect(()=>makeFeedback(kit,{...choices,timing},false)).toThrow(/confirm/)
    expect(()=>parseFeedback(timed, '0'.repeat(64))).toThrow(/different release/)
    for (const bad of [timed.replace('"version": 2','"version": 1'),timed.replace('"start"', '"start": 1, "start"')]) {
      expect(()=>parseFeedback(bad,kit)).toThrow(/original/)
    }
    for (const bad of [null,[],{}, {start:0,end:0},{start:1,end:0},{start:1.5},{start:-1},
      {start:1800},{start:1799,end:1801},{start:'4'},{start:1,comment:'private'},{start:1,end:2,url:'example'}]) {
      const value = JSON.parse(timed)
      value.response.timing = bad
      expect(()=>parseFeedback(JSON.stringify(value,null,2)+'\n',kit)).toThrow(/original/)
      expect(()=>restoreInbox(JSON.stringify([value.response]))).toThrow(/Cannot read/)
    }
  })

  it('anchors only a validated creator YouTube link and excludes the range end', () => {
    const timing = {start:84,end:90}
    expect(startLink(sample,timing)).toBeNull()
    for (const link of ['https://youtube.com/watch?v=abCDef01-_9','https://www.youtube.com/watch?v=abCDef01-_9',
      'https://youtu.be/abCDef01-_9']) {
      expect(startLink({...sample,link},timing)).toBe(link + (link.includes('?') ? '&' : '?')+'t=84s')
      expect(()=>startLink({...sample,link:link+'#private'},timing)).toThrow(/URL/)
    }
    expect(()=>startLink({...sample,link:'https://example.invalid'},timing)).toThrow(/URL/)
  })

  it('honors blocked artist names and hidden releases and requires the exact imported kit', () => {
    const lib = updateLibrary(emptyLibrary(), { type:'import', release:sample })
    expect(mayReply(lib, sample)).toBe(true)
    expect(mayReply(lib, { ...sample, title:'New' })).toBe(false)
    expect(mayReply(emptyLibrary(), sample)).toBe(false)
    const blocked = updateLibrary(lib, { type:'block', artist:'CAFÉ' })
    const reported = updateLibrary(lib, { type:'report', link:sample.link, reason:'Spam' })
    for (const state of [blocked, reported]) {
      expect(mayReply(state, sample)).toBe(false)
      expect(hidden(state, sample)).toBe(true)
    }
    expect(hidden(blocked, { ...sample, link:'https://soundcloud.com/demo/new' })).toBe(true)
  })

  it('deduplicates file IDs and validates both per-kit and global limits after restart', async () => {
    const kit = await kitDigest(sample)
    const row = parseFeedback(makeFeedback(kit, choices, true), kit)
    expect(() => addResponse([row], row)).toThrow(/already/)
    let rows: Response[] = []
    for (const title of ['A','B','C','D']) {
      const digest = await kitDigest({ ...sample, title })
      for (let i=0; i<25; i++) rows = addResponse(rows, { ...row, kit:digest, id:crypto.randomUUID(), ...(i%2 ? {timing:{start:i}} : {}) })
      expect(() => addResponse(rows, { ...row, kit:digest })).toThrow(/full/)
    }
    expect(() => addResponse(rows, row)).toThrow(/full/)
    expect(restoreInbox(JSON.stringify(rows))).toEqual(rows)
    expect(restoreInbox(null)).toEqual([])
    for (const bad of ['', '{', 'null', '{}', 'x'.repeat(65_537), JSON.stringify([row,row]),
      JSON.stringify([...rows,row]), JSON.stringify([{ ...row, user:'name' }])]) {
      expect(() => restoreInbox(bad)).toThrow(/Cannot read/)
    }
  })
})
