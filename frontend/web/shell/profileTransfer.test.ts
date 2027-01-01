import {expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
import {parseImportedCustomKeyboardProfile} from '../../src/utils/customShortcutProfiles'
import {desktopActions,desktopProfileCopy,readProfileFile,activeProfile,chooseProfile,copyProfile,profileFile,readProfile,removeProfile,renameProfile,shortcutSheet} from './profileTransfer'
import {initial,loadKeys,resolveKeys,updateKey} from './shortcuts'

const metronome='transport.metronome'
const ids=[metronome,'edit.undo','transport.record','edit.selectClipsInTimeSelection']
const desktop={
  schemaVersion:2,type:'openstudio-keyboard-profile',
  profile:{id:'custom-test',name:'Stage keys',baseProfileId:'ardour',createdAt:14,updatedAt:20,bindings:{
    [metronome]:{common:['B','F8'],macos:['Alt+F9'],linux:[]},
    'desktop.only.action':{macos:['Ctrl+K'],common:['Alt+X']},
  }},
}
const reload=(state:unknown)=>loadKeys({getItem:()=>JSON.stringify(state)})

it('uses a separate imported copy, remembers platform overrides, preserves inactive desktop bindings',async()=>{
  const base=updateKey(initial,metronome,'W')
  const imported=readProfile(JSON.stringify(desktop))
  const copy=copyProfile(base,imported.name,imported)
  expect(copy.profile).toBe('ardour')
  expect(activeProfile(copy)?.id).not.toBe(imported.id)
  expect(resolveKeys(ids,copy,'windows').display(metronome)).toBe('B / F8')
  expect(resolveKeys(ids,copy,'linux').display(metronome)).toBe('')
  expect(resolveKeys(ids,copy,'windows').match({key:'u'})).toBe('edit.selectClipsInTimeSelection')
  const assigned=reload(updateKey(copy,metronome,'F9','windows'))
  const result=parseImportedCustomKeyboardProfile(await profileFile(assigned).text())
  expect(result).toMatchObject({success:true,profile:{bindings:{
    ...desktop.profile.bindings,[metronome]:{...desktop.profile.bindings[metronome],windows:['F9']},
  }}})
  expect(activeProfile(updateKey(assigned,metronome,undefined,'windows'))?.bindings).toEqual(desktop.profile.bindings)
  expect(resolveKeys(ids,chooseProfile(assigned,'openstudio'),'windows').display(metronome)).toBe('W')
  expect(activeProfile(assigned)?.bindings['desktop.only.action']).toEqual(desktop.profile.bindings['desktop.only.action'])
})

it('keeps built-in overrides and independent copies through rename, reset and deletion',async()=>{
  const defaults=updateKey(initial,'edit.undo','')
  const a=copyProfile(defaults,'First')
  const b=copyProfile(a,'Second')
  const modified=updateKey(renameProfile(b,'Other'),'edit.undo','F7','windows')
  const undo=(prefs:typeof initial)=>resolveKeys(ids,prefs,'windows').display('edit.undo')
  expect(undo(modified)).toBe('F7')
  const first=chooseProfile(reload(modified),'openstudio',activeProfile(a)!.id)
  expect(undo(first)).toBe('')
  expect(activeProfile(first)?.name).toBe('First')
  const builtIn=removeProfile(first)
  expect(undo(builtIn)).toBe('')
  expect(builtIn.saved?.profiles.map(p=>p.name)).toEqual(['Other'])
  expect(()=>copyProfile(modified,' first ')).toThrow(/different name/)
  expect(()=>copyProfile(modified,'   ')).toThrow(/profile name/)
  expect(readProfile(await profileFile(defaults).text()).bindings['edit.undo']).toEqual({common:[]})
})

it('shows custom conflicts and reserved keys without activating unsupported actions',()=>{
  const parsed=readProfile(JSON.stringify({...desktop,profile:{...desktop.profile,baseProfileId:'openstudio',
    bindings:{[metronome]:['Ctrl+W','R'],'desktop.only.action':'H'}}}))
  const draft=copyProfile(initial,'Reserved',parsed)
  const keys=resolveKeys(ids,draft,'windows')
  expect(keys.warnings).toContainEqual({id:'transport.record',key:'R',owner:metronome})
  expect(keys.warnings).toContainEqual({id:metronome,key:'Ctrl+W'})
  expect(keys.match({key:'w',ctrlKey:true})).toBeUndefined()
  expect(keys.match({key:'h'})).toBeUndefined()
  expect(keys.match({key:'r'})).toBe(metronome)
})

it('rejects damaged or oversized drafts and escapes all printable text',async()=>{
  for(const text of ['{',JSON.stringify({...desktop,schemaVersion:7}),' '.repeat(1_000_001)])
    expect(()=>readProfile(text)).toThrow()
  const many=Object.fromEntries(Array.from({length:900},(_,n)=>['desktop.test'+n,
    {common:Array.from({length:12},(_,i)=>'Ctrl+Alt+F'+(i+1))}]))
  const large=readProfile(JSON.stringify({...desktop,profile:{...desktop.profile,bindings:many}}))
  expect(()=>copyProfile(initial,'Too big',large)).toThrow(/too large/)
  const html=await shortcutSheet('A & B',[{title:'<b>File',name:'<script>alert(1)</script>',key:'<'}]).text()
  expect(html).not.toContain('<script>')
  expect(html).toContain('&lt;script&gt;')
  expect(html).toContain('A &amp; B')
  expect(html).toContain('default-src')
})

it('refuses a 1,001st binding without corrupting the current or earlier profiles on reload',()=>{
  const bindings=Object.fromEntries(Array.from({length:1000},(_,i)=>['desktop.a'+i,[]]))
  const full=readProfile(JSON.stringify({...desktop,profile:{...desktop.profile,bindings}}))
  const state=copyProfile(copyProfile(initial,'Earlier'),'Full',full)
  expect(()=>updateKey(state,metronome,'F7','windows')).toThrow(/1,000 commands/)
  const changed=updateKey(state,'desktop.a0','F7','windows')
  const after=reload(changed)
  expect(after.saved?.profiles.map(p=>p.name)).toEqual(['Earlier','Full'])
  expect(Object.keys(activeProfile(after)!.bindings)).toHaveLength(1000)
  expect(activeProfile(after)?.bindings['desktop.a0']).toEqual({common:[],windows:['F7']})
})

it('exports a separate registry-compatible desktop copy and discloses every omission',async()=>{
  const registry=readFileSync(new URL('../../src/store/actionRegistry.ts',import.meta.url),'utf8')
  for(const id of desktopActions)expect(registry,id).toContain('"'+id+'"')
  let state=initial
  for(const [id,key] of [['portable.follow','Shift+J'],['portable.tapTempo','J'],['portable.repeat',''],
    ['portable.editPattern','Ctrl+K'],['portable.focusPrevious','2'],['custom.step1','1'],[metronome,'B']]){
    state=updateKey(state,id,key)
  }
  const result=desktopProfileCopy(state)
  expect(result.omitted).toEqual(['portable.focusPrevious','custom.step1'])
  expect(result.mapped.map(m=>m.id)).toEqual(['portable.follow','portable.tapTempo','portable.repeat','portable.editPattern'])
  expect(result.count).toBe(5)
  const expected={'view.autoScroll':{common:['Shift+J']},'options.tapTempo':{common:['J']},
    'clip.repeatSelected':{common:[]},'clip.openSelectedInPianoRoll':{common:['Ctrl+K']},[metronome]:{common:['B']}}
  const file=await result.file.text()
  expect(parseImportedCustomKeyboardProfile(file,new Set(Object.keys(expected)))).toMatchObject({success:true,profile:{bindings:expected}})
  const original=readProfile(await profileFile(state).text())
  expect(original.bindings['portable.focusPrevious']).toEqual({common:['2']})
  expect(original.bindings['custom.step1']).toEqual({common:['1']})
  expect(original.bindings['portable.repeat']).toEqual({common:[]})
  expect(original.bindings['clip.repeatSelected']).toBeUndefined()
})

it('uses desktop aliases in preview and dispatch, edits only one target, and keeps shared unbinds and foreign settings',async()=>{
  const bindings={'options.tapTempo':{common:['B'],macos:[],linux:['Ctrl+W','K']},'desktop.only':{windows:['Y']}}
  const profile=readProfile(JSON.stringify({...desktop,profile:{...desktop.profile,baseProfileId:'openstudio',bindings}}))
  const state=copyProfile(initial,'Keys',profile)
  const id='portable.tapTempo'
  const resolve=(platform:'linux'|'macos'|'windows')=>resolveKeys([metronome,id],state,platform)
  expect(resolve('windows').match({key:'b'})).toBe(id)
  expect(resolve('macos').match({key:'t'})).toBeUndefined()
  expect(resolve('linux').warnings).toEqual([{id,key:'Ctrl+W'},{id:metronome,key:'K',owner:id}])
  const edited=reload(updateKey(state,id,'U','windows'))
  expect(resolveKeys([id],edited,'windows').match({key:'u'})).toBe(id)
  expect(readProfile(await profileFile(edited).text()).bindings).toEqual({
    ...bindings,'options.tapTempo':{...bindings['options.tapTempo'],windows:['U']},
  })
  expect(activeProfile(updateKey(edited,id,undefined,'windows'))?.bindings).toEqual(bindings)
  expect(desktopProfileCopy(edited).omitted).toEqual(['desktop.only'])
})

it('blocks ambiguous alias pairs, invisible names and malformed UTF-8 before staging any shortcut change',async()=>{
  const encode=(fields:object)=>JSON.stringify({...desktop,profile:{...desktop.profile,...fields}})
  expect(()=>readProfile(encode({bindings:{'options.tapTempo':'J','portable.tapTempo':'K'}}))).toThrow(/defines both/)
  for(const name of ['\u200b','ok\u061c','\u200f','\u200d\ufe0f']){
    expect(()=>readProfile(encode({name}))).toThrow(/profile name/)
    expect(()=>copyProfile(initial,name)).toThrow(/profile name/)
  }
  await expect(readProfileFile(new Blob([new Uint8Array([255])]))).rejects.toThrow(/UTF-8/)
  await expect(readProfileFile(new Blob([' '.repeat(1_000_001)]))).rejects.toThrow(/1 MB/)
})
