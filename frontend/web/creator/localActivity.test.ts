import {expect,it,vi} from 'vitest'
import {compareReleases,localActivity,matchedActivity} from './localActivity'
import {versionKey} from '../releaseVersions'

const proof={stamp:'a'.repeat(64),legacy:'b'.repeat(64)}
const release={artist:'Studio',title:'One',link:'https://soundcloud.com/studio/one',credits:'By Studio',tags:'pop'}
const item={at:1,release,projectStamp:proof.stamp}

it('matches only the complete public kit and distinguishes exact, older, absent and competing references',()=>{
  expect(compareReleases([release],[item],proof)).toEqual(['match'])
  expect(compareReleases([release],[{...item,projectStamp:proof.legacy}],proof)).toEqual(['legacy'])
  expect(compareReleases([release],[{...item,projectStamp:'c'.repeat(64)}],proof)).toEqual(['different'])
  expect(compareReleases([release],[{at:1,release}],proof)).toEqual(['unlinked'])
  expect(compareReleases([release],[item,{...item,at:2}],proof)).toEqual(['ambiguous'])
  for(const changed of [{artist:'Someone else'},{title:'Two'},{credits:''},{tags:'hip-hop'},{link:release.link+'2'}]){
    expect(compareReleases([{...release,...changed}],[item],proof)).toEqual(['missing'])
  }
})

it('compares only on request while holding a local guard and returns no media, identifiers or stamps',async()=>{
  const projectStamp=vi.fn(async()=>proof)
  const revision=Symbol()
  const getItem=vi.fn(()=>JSON.stringify([item]))
  const request=vi.fn((_key:string,_options:object,locked:(lock:object)=>unknown)=>locked({}))
  const fetch=vi.fn()
  vi.stubGlobal('navigator',{locks:{request}})
  vi.stubGlobal('localStorage',{getItem})
  vi.stubGlobal('fetch',fetch)
  try{
    const check=localActivity({revision,projectStamp})
    expect(getItem).not.toHaveBeenCalled()
    expect(projectStamp).not.toHaveBeenCalled()
    expect(await check.check([release])).toEqual(['match'])
    expect(request).toHaveBeenCalledWith('openstudio-artist-writer',{ifAvailable:true},expect.any(Function))
    expect(getItem).toHaveBeenCalledExactlyOnceWith(versionKey)
    expect(fetch).not.toHaveBeenCalled()
    getItem.mockReturnValue('invalid')
    await expect(check.check([release])).rejects.toThrow()
  }finally{vi.unstubAllGlobals()}
})

it('totals only linked releases on the visible page and withholds inconsistent counts',()=>{
  const entry={activity:{comments:6,likes:4,unread:1}}
  expect(matchedActivity(['match','unlinked','legacy','different','missing','ambiguous'],Array(6).fill(entry)))
    .toEqual({links:2,likes:8,replies:12,unread:2})
  expect(matchedActivity(['different'],[entry])).toEqual({links:0,likes:0,replies:0,unread:0})
  expect(matchedActivity(['match'],[])).toBeUndefined()
  for(const unread of [-1,7,Infinity,.5])
    expect(matchedActivity(['match'],[{activity:{...entry.activity,unread}}])).toBeUndefined()
  expect(matchedActivity(['match','legacy'],[entry,{activity:{...entry.activity,likes:Number.MAX_SAFE_INTEGER}}])).toBeUndefined()
})
