import { describe, expect, it } from 'vitest'
import { addTake, blank } from '../session'
import { boundaries, initial, loadKeys, resolveKeys, selectionSummary, updateKey } from './shortcuts'

const ids = ['transport.metronome', 'transport.metronomePractice', 'edit.undo', 'file.importAudio', 'insert.marker',
  'view.commandPalette', 'transport.play', 'transport.record', 'view.zoomIn', 'edit.delete']

describe('portable bindings', () => {
  it('maps profile and primary modifier for desktop and mobile keyboards', () => {
    const win = resolveKeys(ids,initial,'windows')
    const alt = resolveKeys(ids,{...initial,profile:'pro_tools'},'windows')
    const mac = resolveKeys(ids,initial,'macos')
    expect(win.match({key:'i',ctrlKey:true})).toBe('file.importAudio')
    expect(alt.match({key:'i',ctrlKey:true})).toBeUndefined()
    expect(alt.match({key:'I',ctrlKey:true,shiftKey:true})).toBe('file.importAudio')
    expect(mac.match({key:'z',metaKey:true})).toBe('edit.undo')
    expect(mac.match({key:'z',ctrlKey:true})).toBe('edit.undo')
    expect(mac.match({key:' ',metaKey:true,shiftKey:true})).toBe('transport.metronomePractice')
    expect(win.match({key:'Backspace'})).toBe('edit.delete')
    expect(win.match({key:'+',code:'NumpadAdd',location:3})).toBe('view.zoomIn')
  })

  it('keeps overrides per profile, clears keys and restores defaults without mutating saved choices', () => {
    const prefs = updateKey(initial,'transport.metronome','B')
    const own = resolveKeys(ids,prefs,'linux')
    expect(own.hint('transport.metronome','Click')).toBe('Click (B)')
    expect(own.match({key:'k'})).toBeUndefined()
    expect(own.capture({key:'m'})?.id).toBe('insert.marker')
    const off = updateKey(prefs,'transport.metronome','')
    expect(resolveKeys(ids,off,'linux').display('transport.metronome')).toBe('')
    expect(resolveKeys(ids,updateKey(off,'transport.metronome',undefined),'linux').match({key:'k'})).toBe('transport.metronome')
    expect(resolveKeys(ids,{...prefs,profile:'pro_tools'},'linux').match({key:'b'})).not.toBe('transport.metronome')
    expect(resolveKeys(ids,prefs,'linux').match({key:'b'})).toBe('transport.metronome')
    expect(initial.changes).toEqual({})
  })

  it('ignores composition, modifier-only, repeat and reserved browser keys', () => {
    const keys = resolveKeys(ids,initial,'windows')
    for(const event of [{key:'k',isComposing:true},{key:'k',repeat:true},{key:'Tab'},{key:'F5'},
      {key:'k',getModifierState:()=>true},{key:'Control',ctrlKey:true},{key:'r',ctrlKey:true},
      {key:'w',ctrlKey:true},{key:'Process'}]) expect(keys.capture(event)).toBeUndefined()
  })

  it('recovers when device preferences are malformed, inaccessible or contain unknown keys', () => {
    expect(loadKeys({getItem:()=>{throw Error('blocked')}})).toEqual(initial)
    for(const raw of ['{','{"profile":"unknown","changes":{}}','{"profile":"openstudio","changes":null}']) {
      expect(loadKeys({getItem:()=>raw})).toEqual(initial)
    }
    const good = updateKey(initial,'edit.undo','Ctrl+A')
    const raw = JSON.stringify({ ...good, changes: { other: {}, openstudio:{...good.changes.openstudio,evil:'foo', 'edit.copy':7} } })
    expect(loadKeys({getItem:()=>raw})).toEqual(good)
  })

  it('uses strict nearest boundaries across clips, loop and region edges', () => {
    const doc = addTake(blank(),'id','Take',100,250)
    doc.markers = [{id:'x',name:'Test',color:'#112233',from:70,to:180}]
    expect(boundaries(doc,100)).toEqual({previous:70,next:180})
    expect(boundaries(doc,100,{from:80,to:140})).toEqual({previous:80,next:140})
    expect(boundaries(doc,350)).toEqual({previous:180,next:undefined})
    expect(boundaries(doc,0)).toEqual({previous:undefined,next:70})
  })
})

it('reports only selected clip edit states, including a protected desktop print',()=>{
  const doc=addTake(addTake(blank(),'a','First',0,250),'b','Second',100,250)
  const [a,b]=doc.tracks.map(track=>track.clips[0])
  a.locked=true
  a.level={gain:1,muted:true,fadeIn:0,fadeOut:0,skip:0,span:a.length}
  expect(selectionSummary(doc,new Set())).toBe('No clips selected.')
  expect(selectionSummary(doc,new Set([b.id]))).toBe('1 clip selected.')
  expect(selectionSummary(doc,new Set([a.id,b.id]))).toBe('2 clips selected. 1 muted. 1 locked.')
  delete a.locked
  doc.desktop={version:1,projectHash:'a'.repeat(64),trackId:doc.tracks[0].id}
  expect(selectionSummary(doc,new Set([a.id]))).toBe('1 clip selected. 1 muted. 1 locked.')
})

it('preserves the active desktop profile for a keyboard focus, mute and undo sequence',()=>{
  const actions=['portable.focusNext','portable.focusPrevious','edit.muteClips','edit.undo']
  const portable=resolveKeys(actions,initial,'windows')
  expect(portable.match({key:'F6'})).toBe('portable.focusNext')
  expect(portable.match({key:'F6',shiftKey:true})).toBe('portable.focusPrevious')
  expect(portable.match({key:'u'})).toBe('edit.muteClips')
  expect(portable.match({key:'z',ctrlKey:true})).toBe('edit.undo')
  const pro=resolveKeys(actions,{...initial,profile:'pro_tools'},'windows')
  expect(pro.match({key:'m',ctrlKey:true})).toBe('edit.muteClips')
  expect(pro.match({key:'u'})).toBeUndefined()
})

it('resolves overlapping desktop keys only in track controls and respects unbound actions',()=>{
  const actions=['insert.marker','edit.splitAtCursor','edit.delete','track.toggleSelectedMute',
    'track.toggleSelectedSolo','track.deleteSelected','transport.metronome']
  const keys=resolveKeys(actions,initial,'windows')
  for(const [key,global,track] of [['m','insert.marker','track.toggleSelectedMute'],
    ['s','edit.splitAtCursor','track.toggleSelectedSolo'],['Delete','edit.delete','track.deleteSelected']]){
    expect(keys.match({key})).toBe(global)
    expect(keys.match({key},true)).toBe(track)
  }
  const reassigned=resolveKeys(actions,updateKey(initial,'transport.metronome','M'),'windows')
  expect(reassigned.match({key:'m'},true)).toBe('transport.metronome')
  const cleared=resolveKeys(actions,updateKey(initial,'track.toggleSelectedSolo',''),'windows')
  expect(cleared.display('track.toggleSelectedSolo')).toBe('')
  const strict=resolveKeys(actions,{...initial,profile:'digital_performer'},'windows')
  expect(strict.match({key:'s'},true)).not.toBe('track.toggleSelectedSolo')
})
