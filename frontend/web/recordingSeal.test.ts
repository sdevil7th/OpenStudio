import {expect,it} from 'vitest'
import {recordedTake,type Draft} from './library'
import {JournalMismatch,verifyEmptyJournal,recordingIdentity,recordingLayout,recordingSeal,verifyReceipt,verifyRecordingOwner} from './recordingSeal'
import {blank,diskCopy,FRAME_LIMIT,readFrames} from './session'
import {readPrefix} from './journalPrefix'

const head={revision:4,doc:blank()}
const pins=[8,2,4,3,7,6,5,1]
const draft:Draft={revision:4,project:head.doc.id,channels:8,asset:'eight',secondAsset:'two',
  extraAssets:['four','three','seven','six','five','one'],inputPins:pins,name:'Take',start:122,correction:150}
const previous={doc:head.doc,media:new Map()}
const planes=pins.map(pin=>new Float32Array(1024).fill(pin/16))

it('seals all eight ordered inputs together only for the still-current take, project and entire key range',()=>{
  const match=recordingSeal(draft,3,1024)
  const check=(current:Draft|undefined,keys:IDBValidKey[],owner:typeof head,snapshot:Parameters<typeof match>[3])=>
    match(current,keys,owner,snapshot,recordingIdentity(draft),[3,1024])
  const next=recordedTake(previous,draft,diskCopy(planes))
  const seal=(current:Draft|undefined,keys:IDBValidKey[]=[0,1,2])=>check(current,keys,head,next)
  expect(()=>seal(structuredClone(draft))).not.toThrow()
  expect(()=>seal(undefined)).toThrow(JournalMismatch)
  for(const change of [{asset:'changed'},{start:100},{correction:12},{channels:7},{name:'Different take'},
    {speed:'pitch' as const},{revision:5},{project:'foreign'},{inputPins:pins.slice().reverse()},
    {extraAssets:draft.extraAssets!.slice().reverse()}]) expect(()=>seal({...draft,...change})).toThrow()
  for(const keys of [[0,1],[0,1,2,3],[0,1,3],[0,1,1.1],[0,1,'2']]) expect(()=>seal(draft,keys)).toThrow()
  expect(()=>check(draft,[0,1,2],{...head,revision:3},next)).toThrow()
  expect(()=>check(draft,[0,1,2],head,{...next,doc:blank()})).toThrow()
  for(const id of next.media.keys()){
    const media=new Map(next.media)
    media.delete(id)
    expect(()=>check(draft,[0,1,2],head,{...next,media})).toThrow()
    for(const partial of [[new Float32Array(100)],planes.slice(0,2)]) {
      media.set(id,partial)
      expect(()=>check(draft,[0,1,2],head,{...next,media})).toThrow()
    }
  }
  expect(previous.media.size).toBe(0)
  expect(previous.doc.tracks).toHaveLength(0)
})

it('accepts complete legacy takes, rejects malformed partial assignments and never guesses an owner',()=>{
  const mono={asset:'take',name:'Recording',start:0}
  for(const take of [mono,{...mono,channels:2},{...mono,channels:2,secondAsset:'right'}])
    expect(()=>verifyRecordingOwner(take,head)).not.toThrow()
  expect(()=>verifyRecordingOwner({...mono,revision:0})).not.toThrow()
  expect(()=>verifyRecordingOwner({...mono,revision:0},head)).toThrow()
  const sparse=pins.slice()
  delete sparse[2]
  for(const field of [{inputPins:sparse},{inputPins:'83247651'},{inputPins:[1,2,3,4,5,6,7,9]},{inputPins:null},
      {extraAssets:'abcdef'},{extraAssets:new Array(6)},{name:undefined},{name:''},{channels:null},{unknown:'future'},
      {speed:'variable'},{start:.5},{start:FRAME_LIMIT},{correction:-1},{correction:24001},
      {revision:-1},{project:undefined},{revision:undefined}]){
    expect(()=>recordingLayout({...draft,...field} as Draft)).toThrow()
  }
})

it('retains aligned 8-pin audio across pages and detects a future payload instead of clearing it',async()=>{
  const [left,right,...extra]=planes
  const block={left,right,extra}
  const samples=Array.from({length:33},()=>block)
  const source=async(start:number)=>({keys:samples.slice(start,start+32).map((_,i)=>i+start),samples:samples.slice(start,start+32)})
  const read=()=>readPrefix(samples.length,draft,source,new AbortController().signal,()=>{})
  const prefix=await read()
  const recovered=recordedTake(previous,draft,prefix.sound)
  const check=recordingSeal(draft,33,33*1024)
  check(draft,samples.map((_,i)=>i),head,recovered,recordingIdentity(draft),[33,33*1024])
  for(const [index,track] of recovered.doc.tracks.entries()){
    expect(track.name).toBe('Take · Input '+pins[index])
    expect(track.clips[0]).toMatchObject({start:0,offset:28,length:33*1024-28})
    const [edge]=await readFrames(recovered.media.get(track.clips[0].asset)!,32*1024-1,2)
    expect([...edge]).toEqual([pins[index]/16,pins[index]/16])
  }
  samples[32]={...block,...{spareAudio:new Float32Array(1024)}}
  expect(await read()).toMatchObject({blocks:32,total:33,stop:'invalid'})
})

it('binds the original assignment and durable progress through restart without assuming old receipt fields',()=>{
  const original=recordingIdentity(draft)
  expect(()=>verifyReceipt(draft,original,[2,122],2,122)).not.toThrow()
  expect(()=>verifyReceipt(draft,original,[0,0],0)).not.toThrow()
  for(const receipt of [undefined,[0,0],[2,0],[1,122],[2,121],[2,122,0],[2,Infinity],[2,FRAME_LIMIT+1]]) {
    expect(()=>verifyReceipt(draft,original,receipt,2,122)).toThrow(JournalMismatch)
  }
  expect(()=>verifyReceipt({...draft,inputPins:pins.slice().reverse()},original,[2,122],2)).toThrow(JournalMismatch)
  expect(()=>verifyReceipt(draft,original,[2,122],3)).toThrow(JournalMismatch)
  const legacy={asset:'old',name:'Take',start:0}
  expect(()=>verifyReceipt(legacy,undefined,undefined,3,12)).not.toThrow()
  expect(()=>verifyReceipt(legacy,original,[3,12],3,12)).toThrow(JournalMismatch)
})

it('sets aside only the exact damaged zero-block metadata and owner reviewed at startup',()=>{
  for (const rows of [[[null],[],[]],[[false],[],[]],[[undefined],[],[]],[[],[recordingIdentity(draft)],[[0,0]]],
      [[{...draft,name:null}],[],[]],[[{...draft,channels:0}],[recordingIdentity(draft)],[[3,1024]]]]) {
    const verify=()=>verifyEmptyJournal(rows,structuredClone(rows),head,structuredClone(head),0)
    expect(verify).not.toThrow()
    expect(()=>verifyEmptyJournal(rows,structuredClone(rows),head,head,1)).toThrow(JournalMismatch)
    expect(()=>verifyEmptyJournal(rows,structuredClone(rows),head,{...head,revision:3},0)).toThrow(JournalMismatch)
    expect(()=>verifyEmptyJournal(rows,structuredClone(rows),head,{...head,doc:blank()},0)).toThrow(JournalMismatch)
    expect(()=>verifyEmptyJournal(rows,[[draft],[],[]],head,head,0)).toThrow(JournalMismatch)
  }
  const nil=[[undefined],[],[]]
  expect(()=>verifyEmptyJournal(nil,[[null],[],[]],undefined,undefined,0)).toThrow(JournalMismatch)
  expect(()=>verifyEmptyJournal(nil,[[],[],[]],undefined,undefined,0)).toThrow(JournalMismatch)
  expect(()=>verifyEmptyJournal(nil,nil,undefined,head,0)).toThrow(JournalMismatch)
  const cyclic:unknown[]=[]
  cyclic.push(cyclic)
  for(const bad of [new Date(),new Uint8Array([1]),cyclic,Array(129).fill(0)]) {
    const rows=[[bad],[],[]]
    expect(()=>verifyEmptyJournal(rows,structuredClone(rows),head,head,0)).toThrow(JournalMismatch)
  }
})

it('requires the checksum format to match its independent assignment, preserving earlier assignments verbatim',()=>{
  const old=JSON.stringify([4,head.doc.id,'Take',122,150,null,8,'eight','two',draft.extraAssets,pins])
  expect(recordingIdentity(draft)).toBe(old)
  const current={...draft,checked:1 as const}
  expect(()=>verifyReceipt(current,old,[1,1024],1,1024)).toThrow(JournalMismatch)
  expect(()=>verifyReceipt(draft,recordingIdentity(current),[1,1024],1,1024)).toThrow(JournalMismatch)
  expect(()=>verifyReceipt(current,recordingIdentity(current),[1,1024],1,1024)).not.toThrow()
  expect(()=>recordingLayout({...current,checked:2} as unknown as Draft)).toThrow()
  expect(()=>recordingLayout({...current,revision:undefined,project:undefined})).toThrow()
})
