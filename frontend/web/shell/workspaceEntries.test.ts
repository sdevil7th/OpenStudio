import {expect,it} from 'vitest'
import {addTake,blank,RATE} from '../session'
import {emptyPattern} from '../instruments/pattern'
import {currentEntry,findEntries,workspaceEntries} from './workspaceEntries'
import {desktopProfileCopy,copyProfile} from './profileTransfer'
import {initial,resolveKeys,updateKey} from './shortcuts'

it('disambiguates duplicate tracks, clip names and times, and searches normalized words by lane, folder and type',()=>{
  const doc=addTake(addTake(blank(),'a','Echo',RATE,RATE),'a','Echo',RATE,RATE)
  const [track]=doc.tracks
  const [echo]=track.clips
  track.layers=true
  track.folderPath=['Café','Mix']
  track.clips.push({...echo,id:'simultaneous'})
  track.clips.unshift({...echo,id:'before',start:0,name:'Test',pattern:emptyPattern()})
  const entries=workspaceEntries(doc,true)
  expect(new Set(entries.map(e=>e.label)).size).toBe(6)
  expect(findEntries(entries,'CAFE\u0301   MIDI mix')[0]).toMatchObject({edit:'edit-pattern',clip:{id:'before'}})
  expect(findEntries(entries,'mix lane 2 audio')).toHaveLength(2)
  expect(findEntries(entries,'mix audio').map(e=>e.clip?.id)).toEqual([echo.id,'simultaneous'])
  expect(findEntries(entries,'  ')).toBe(entries)
  expect(findEntries(entries,'missing')).toHaveLength(0)
  expect(track.clips[1]).toBe(echo)
})

it('exposes linked counts, guards MIDI and clip properties, and keeps reference clips read-only',()=>{
  const doc=addTake(addTake(blank(),'a','A',0,RATE),'b','B',RATE,RATE)
  const [one,two]=doc.tracks
  one.clips[0].groupId=two.clips[0].groupId='g'
  two.clips[0].pattern=emptyPattern()
  const choices=(linked=true)=>workspaceEntries(doc,linked).filter(e=>e.clip)
  expect(choices().map(e=>e.edit)).toEqual([undefined,undefined])
  expect(choices()[0].detail).toContain('Selects 2 linked clips')
  expect(choices(false).map(e=>e.edit)).toEqual(['properties','edit-pattern'])
  two.clips[0].locked=true
  doc.desktop={version:1,projectHash:'print',trackId:one.id}
  expect(choices(false).map(e=>e.edit)).toEqual([undefined,undefined])
  expect(choices(false)[0].detail).toContain('Locked desktop mix')
})

it('invalidates removed, reordered and replaced rows even when identifiers survive',()=>{
  const doc=addTake(addTake(blank(),'a','First',0,RATE),'b','Second',0,RATE)
  const [row,clip]=workspaceEntries(doc,true)
  expect(currentEntry(doc,clip)).toBe(true)
  expect(currentEntry({...doc,tracks:[]},clip)).toBe(false)
  expect(currentEntry({...doc,tracks:[...doc.tracks].reverse()},row)).toBe(false)
  expect(currentEntry({...doc,tracks:doc.tracks.map(t=>({...t}))},clip)).toBe(false)
  doc.tracks[0].clips=[]
  expect(currentEntry(doc,clip)).toBe(false)
  expect(currentEntry(doc,row)).toBe(true)
  expect(workspaceEntries(doc,true)[0].detail).toContain('Empty')
})

it('uses the desktop action ID for assigned navigator shortcuts and profile copies',async()=>{
  const action='view.workspaceNavigator'
  const profile=updateKey(copyProfile(initial,'Accessibility'),action,'F9','windows')
  expect(resolveKeys([action],profile,'windows').match({key:'F9'})).toBe(action)
  expect(JSON.parse(await desktopProfileCopy(profile).file.text()).profile.bindings[action].windows).toEqual(['F9'])
})
