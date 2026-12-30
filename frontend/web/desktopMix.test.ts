import { expect, it } from 'vitest'
import { phoneMixName } from '../src/platform/project/phoneMix'
import { createAudioProject } from '../src/platform/project/portableProject'
import { addTake, blank, validate, RATE } from './session'
import { desktopMix } from './desktopMix'
import { wav } from './wav'
import { archiveAsync, openSession } from './archive'

function fixture() {
  const current = addTake(blank(),'one','Voice',0,4800)
  current.master = .44
  const data = createAudioProject({id:current.id,name:'Collected',sampleRate:RATE,tempo:112.5,tracks:[{
    ...current.tracks[0],clips:[{id:'voice',name:'Voice',sampleRate:RATE,startTime:0,duration:.1,offset:0,filePath:'media/one.wav'}],
  }]}).data
  const savedAt = 123456
  const project = new File([JSON.stringify({...data,projectNotes:'DO NOT UPLOAD',savedAt})],'session.osproj')
  const mix = (frames=4800,value=.1,stamp=savedAt) => {
    const x = new Float32Array(frames).fill(value)
    return new File([wav([x,x])],phoneMixName(current.id,stamp))
  }
  return {current,project,mix,signal:new AbortController().signal}
}

it('returns only the print to the same project with desktop timing and no duplicated master',async()=>{
  const {current,project,mix,signal}=fixture()
  const {doc,media}=await desktopMix(current,project,mix(),signal)
  validate(doc,media)
  expect(doc.id).toBe(current.id)
  expect(doc.name).toBe(current.name)
  expect(doc.tempo).toBe(112.5)
  expect(doc.master??1).toBe(1)
  expect(doc.desktop?.trackId).toBe(doc.tracks[0].id)
  expect(media.size).toBe(1)
  expect(JSON.stringify(doc)).not.toContain('DO NOT UPLOAD')
  const restored=await openSession(await archiveAsync(doc,media))
  expect(restored.doc.id).toBe(doc.id)
  expect(restored.doc.desktop).toEqual(doc.desktop)
})

it('rejects unrelated projects, mismatched saves, short or excessive duration, and all-zero audio',async()=>{
  const {current,project,mix,signal}=fixture()
  await expect(desktopMix(blank(),project,mix(),signal)).rejects.toThrow(/another project/)
  await expect(desktopMix(current,project,mix(4800,.1,2),signal)).rejects.toThrow(/same folder/)
  await expect(desktopMix(current,project,mix(4610),signal)).rejects.toThrow(/full desktop mix/)
  await expect(desktopMix(current,project,mix(4*RATE),signal)).rejects.toThrow(/longer/)
  await expect(desktopMix(current,project,mix(4800,0),signal)).rejects.toThrow(/silent/)
  await expect(desktopMix(current,project,mix(),AbortSignal.abort())).rejects.toThrow()
})
