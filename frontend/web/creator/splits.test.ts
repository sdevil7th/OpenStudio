import { expect,it,vi } from 'vitest'
import { basisPoints,distribute,exportSplits,loadSheet,maxCredits,newSheet,parseSplits,readSheet,
  splitKey,splitLimit,storeSheet,totals,type Sheet } from './splits'
import { kitContent, parseKit } from './releases'

function proposal(): Sheet {
  return {...newSheet('Orbit','Night'),rights:'Restricted use',notes:'Ask before sharing',
    credits:[{name:'Jo',role:'Writer',recording:'0',composition:'33,33'},
      {name:'Zo',role:'Producer',recording:'100',composition:'66.67'}]}
}

it('keeps recording and composition totals separate with exact hundredths',()=>{
  const data=proposal()
  expect(totals(data)).toEqual({recording:10000,composition:10000})
  expect(basisPoints('100.00')).toBe(10000)
  expect(basisPoints('0,01')).toBe(1)
  for(const bad of ['','1e2',' 50','100.01','-1','01.005','0x11','1.','1,234','Infinity','NaN'])
    expect(basisPoints(bad)).toBeNaN()
  data.credits[0].composition='33.32'
  expect(()=>exportSplits(data,true)).toThrow(/100%/)
  data.credits[0].composition='33.33'
  data.credits[0].recording='0.01'
  expect(()=>exportSplits(data,true)).toThrow(/100%/)
})

it('divides each column without losing the remainder and preserves the other column',()=>{
  for(let n=1;n<=maxCredits;n++) {
    const data=proposal()
    data.credits=Array.from({length:n},()=>({...data.credits[0]}))
    const credits=distribute(data.credits,'recording')
    expect(totals({...data,credits}).recording).toBe(10000)
    expect(credits.every(c=>c.composition==='33,33')).toBe(true)
    expect(data.credits.every(c=>c.recording==='0')).toBe(true)
  }
})

it('validates permission and round trips a private proposal without polluting public fields',()=>{
  const data=proposal()
  expect(()=>exportSplits(data,false)).toThrow(/permission/)
  const bytes=exportSplits(data,true)
  expect(exportSplits(parseSplits(bytes),true)).toBe(bytes)
  expect(()=>parseKit(bytes)).toThrow()
  const publicKit=kitContent({...data,credits:'Approved text',link:'https://soundcloud.com/artist/song'})
  expect(publicKit).not.toMatch(/Ask before|Restricted|recording|33\.33|Writer/)
  expect(()=>parseSplits(publicKit)).toThrow()
})

it('rejects unexpected fields, malformed credits, duplicate identities, unbounded files and forged shares',()=>{
  const data=proposal()
  const [a,b]=data.credits
  for(const patch of [{rights:'Approved'},{account:'wrong'},{notes:'one\nline'},{title:'\u200b'},
    {credits:[]},{credits:[a,{...b,name:'ＪＯ'}]},{credits:[a,{...b,name:'Jo\u200b'}]},
    {credits:[null,b]},{credits:[a,{...b,role:''}]},{credits:[a,{...b,recording:100}]},
    {credits:[a,{...b,extra:'link'}]},{credits:Array(maxCredits+1).fill(a)}])
    expect(()=>readSheet({...data,...patch})).toThrow()
  const raw=exportSplits(data,true)
  expect(()=>parseSplits(raw.replace('"version": 1','"version": 2'))).toThrow()
  expect(()=>parseSplits(raw+' '.repeat(splitLimit))).toThrow()
  expect(()=>parseSplits(raw.replace('Ask before sharing','\u202e'))).toThrow()
})

it('saves incomplete work, rejects stale tabs and leaves damaged local copies untouched',()=>{
  const st=new Map<string,string>()
  vi.stubGlobal('localStorage',{getItem:(k:string)=>st.get(k)??null,setItem:(k:string,v:string)=>st.set(k,v)})
  try {
    const first=loadSheet('Draft','')
    const raw=storeSheet(first.raw,first.sheet)
    expect(loadSheet('Other','Title').sheet).toEqual(first.sheet)
    expect(()=>storeSheet(first.raw,proposal())).toThrow(/window/)
    expect(st.get(splitKey)).toBe(raw)
    st.set(splitKey,'!')
    const broken=loadSheet('','')
    expect(broken.error).toMatch(/unavailable/)
    expect(()=>storeSheet(broken.raw,proposal())).toThrow()
    expect(st.get(splitKey)).toBe('!')
  } finally {vi.unstubAllGlobals()}
})
