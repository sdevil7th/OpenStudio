import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  deleteDraft, exportSplits, exportSplitsCsv, loadSheet, maxDrafts, newSheet, openDraft, parseSplits,
  saveDraft, splitKey, storeSheet, type Sheet,
} from './splits'

const proposal=(title:string):Sheet=>({
  ...newSheet('Orbit',title), notes:'Private notes',
  credits:[{name:'Jo',role:'Keys',recording:'100',composition:'100'}],
})
const storage=new Map<string,string>()
let full=false

beforeEach(()=>{
  full=false
  storage.clear()
  vi.stubGlobal('localStorage',{
    getItem:(k:string)=>storage.get(k)??null,
    setItem:(k:string,v:string)=>{
      if(full) throw new DOMException('Storage full','QuotaExceededError')
      storage.set(k,v)
    },
    removeItem:(k:string)=>storage.delete(k),
  })
})
afterEach(()=>vi.unstubAllGlobals())

it('migrates a legacy incomplete sheet only on a successful write and preserves independent copies',()=>{
  const old=newSheet('Old artist','')
  const raw=JSON.stringify(old,null,2)
  storage.set(splitKey,raw)
  const initial=loadSheet('Other','Other')
  expect(initial.sheet).toEqual(old)
  expect(storage.get(splitKey)).toBe(raw)
  const appended=saveDraft(initial,proposal('Second'),true)
  expect(appended.book.active).toBe(1)
  expect(storage.size).toBe(1)
  expect(loadSheet('','').sheet.title).toBe('Second')
  const first=openDraft(appended,0)
  expect(first.sheet).toEqual(old)
  const updated=storeSheet(first.raw,proposal('Edited'))
  expect(updated).toBe(storage.get(splitKey))
  expect(loadSheet('','').book.sheets.map(item=>item.title)).toEqual(['Edited','Second'])
  const removed=deleteDraft(loadSheet('',''),'','')
  expect(removed.sheet.title).toBe('Second')
  expect(JSON.parse(removed.raw!)).toEqual(proposal('Second'))
  expect(deleteDraft(removed,'Artist','Title').raw).toBeNull()
  expect(storage.size).toBe(0)
})

it('rejects stale edits, deletion, duplicate and switch, and preserves the last good data on quota errors',()=>{
  const first=saveDraft(loadSheet('',''),proposal('First'))
  const fresh=saveDraft(first,proposal('Second'),true)
  expect(()=>saveDraft(first,proposal('Changed'))).toThrow(/window/)
  expect(()=>saveDraft(first,proposal('Third'),true)).toThrow(/window/)
  expect(()=>deleteDraft(first,'','')).toThrow(/window/)
  expect(()=>openDraft(first,0)).toThrow(/window/)
  full=true
  expect(()=>saveDraft(fresh,proposal('Unsaved'))).toThrow('Storage full')
  expect(()=>deleteDraft(fresh,'','')).toThrow('Storage full')
  expect(storage.get(splitKey)).toBe(fresh.raw)
  full=false
  expect(saveDraft(fresh,proposal('Retry')).sheet.title).toBe('Retry')
})

it('enforces draft count, input size, structure and integer bounds without discarding damaged data',()=>{
  let current=loadSheet('','')
  for(let i=0;i<maxDrafts;i++) current=saveDraft(current,proposal(String(i)),true)
  expect(()=>saveDraft(current,proposal('Overflow'),true)).toThrow(/24/)
  expect(()=>openDraft(current,0.5)).toThrow()
  expect(()=>openDraft(current,maxDrafts)).toThrow()
  const data=JSON.parse(current.raw!)
  for(const raw of [' '.repeat(512*1024+1), JSON.stringify({...data,active:-1}),JSON.stringify({...data,active:0.1}),
    JSON.stringify({...data,version:2}),JSON.stringify({...data,unknown:true}),JSON.stringify({...data,sheets:[]}),
    JSON.stringify({...data,sheets:[proposal('Good'),{bad:true}]})]) {
    storage.set(splitKey,raw)
    const broken=loadSheet('','')
    expect(broken.error).toMatch(/unreadable/)
    expect(()=>saveDraft(broken,proposal('Overwrite'))).toThrow()
    expect(storage.get(splitKey)).toBe(raw)
  }
})

it('exports only one approved sheet and quotes formula-like CSV fields without mutating the JSON document',()=>{
  const first=saveDraft(loadSheet('',''),proposal('Private previous title'))
  const sheet=proposal('=2+2')
  sheet.artist='Example, "Artist"'
  sheet.notes='\u200b+SUM(1,1)'
  sheet.credits[0].name='＠credit'
  sheet.credits[0].role='-1'
  const second=saveDraft(first,sheet,true)
  expect(()=>exportSplitsCsv(second.sheet,false)).toThrow(/permission/)
  const csv=exportSplitsCsv(second.sheet,true)
  expect(csv).toContain('"Example, ""Artist"""')
  for (const value of [sheet.title,sheet.notes,sheet.credits[0].name,sheet.credits[0].role])
    expect(csv).toContain('"\''+value+'"')
  expect(csv).toContain('"100.00","100.00"')
  expect(csv).not.toContain('Private previous title')
  expect(csv.split('\r\n')).toHaveLength(3)
  const json=exportSplits(second.sheet,true)
  expect(parseSplits(json).title).toBe('=2+2')
  expect(json).not.toContain('Private previous title')
  expect(()=>parseSplits(csv)).toThrow()
})
