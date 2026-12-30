import {expect,it,vi} from 'vitest'
import {desktopTuning,readDesktopTuning} from './desktopTuning'
import {parseTuning} from './vocalProfile'
import {tuningMask} from './vocal'

const params={
  key:2,scale:1,retuneSpeed:42,correctionStrength:Math.fround(.8),humanize:25,formantCorrection:true,
  formantShift:2,mix:.65,transpose:0,noteEnables:Array(12).fill(true),signalPath:1,midiOutput:true,
}
const preset=(patch:Record<string,unknown>={})=>({name:'Vox',category:'User',params:{...params,...patch}})

it('matches corrected and legacy named and custom masks at a non-C root',()=>{
  const switches=Array(12).fill(false)
  switches[4]=true
  const loaded=desktopTuning(preset({noteEnables:switches}))
  expect(loaded.targets).toBe('C# · D · E · F# · G · A · B')
  expect(loaded.tuning).toMatchObject({scale:'major',root:2,responseMs:50,amount:.8,mix:.65})
  expect(loaded.tuning).not.toHaveProperty('midiOutput')
  expect(loaded.tuning).not.toHaveProperty('formantShift')
  expect(desktopTuning(preset({noteEnables:switches,signalPath:undefined})).targets).toBe('F#')
  expect(desktopTuning(preset({noteEnables:switches,signalPath:0,scale:15})).targets).toBe('F#')
  expect(desktopTuning(preset({noteEnables:switches,scale:15})).targets).toBe('E')
  expect(desktopTuning(preset({scale:3})).targets).toBe('C# · D · E · F · G · A · A#')
})

it('can safely recall the resulting settings for every complete scale, including custom scales',()=>{
  for(let root=0;root<12;root++)for(let scale=0;scale<=15;scale++){
    const {tuning}=desktopTuning(preset({key:root,scale}))
    const saved=parseTuning(JSON.stringify({version:1,...tuning}))
    expect(tuningMask(saved)).toBe(tuningMask(tuning))
  }
})

it('refuses unsupported, partial or invalid desktop files instead of enabling an unintended effect',()=>{
  for(const patch of [{transpose:-1},{bypass:true},{key:undefined},{scale:undefined},{scale:16},
    {signalPath:0,noteEnables:undefined},{scale:15,noteEnables:undefined},
    {scale:15,noteEnables:Array(12).fill(false)},{correctionStrength:0},{retuneSpeed:Infinity},{mix:2}])
    expect(()=>desktopTuning(preset(patch))).toThrow()
})

it('bounds file work, refuses broken text and retires reads before parsing',async()=>{
  const ctrl=new AbortController()
  const arrayBuffer=vi.fn()
  const huge={size:65537,arrayBuffer} as unknown as Blob
  await expect(readDesktopTuning(huge,ctrl.signal)).rejects.toThrow(/64 KiB/)
  expect(arrayBuffer).not.toHaveBeenCalled()
  await expect(readDesktopTuning(new Blob([Uint8Array.of(255)]),ctrl.signal)).rejects.toThrow(/valid/)
  const file=new Blob([JSON.stringify(preset())])
  expect(await readDesktopTuning(file,ctrl.signal)).toEqual(desktopTuning(preset()))
  const reading=readDesktopTuning(file,ctrl.signal)
  ctrl.abort()
  await expect(reading).rejects.toMatchObject({name:'AbortError'})
})

// PitchMapper.cpp's degree masks, read independently from the native arrays.
// Include every root and verify which pitch class each legacy switch removes.
it('agrees with native scale intervals across all roots with legacy and corrected masks',()=>{
  const sets=['111111111111','101011010101','101101011010','101101011001',
    '101101010101','101010010100','100101010010','100101110010',
    '101101010110','101011010110','101010110101','110101011010',
    '110101101010','101010101010','101101101101','111111111111']
  for(const [scale,active] of sets.entries())for(let key=0;key<12;key++)for(const signalPath of [0,1]){
    const noteEnables=Array.from({length:12},(_,i)=>i!==key&&i!==11)
    let wanted=0
    for(let p=0;p<12;p++){
      const degree=(p+12-key)%12
      if(active[degree]==='1'&&(signalPath?scale!==15||noteEnables[p]:noteEnables[degree]))wanted|=1<<p
    }
    const picked=desktopTuning(preset({key,scale,signalPath,noteEnables}))
    expect(tuningMask(picked.tuning),key+' / '+scale+' / '+signalPath).toBe(wanted)
  }
})

it('refuses deceptive preset titles without excluding Indic text or emoji joiners',()=>{
  for(const name of ['\u200b','\u2060\u200d','Review\u061c','Voice\u200f','Mix\u0085Bypass','Bad\ud800'])
    expect(()=>desktopTuning({...preset(),name})).toThrow(/plain name/)
  for(const name of ['গান','संगीत','👩‍🎤']){
    expect(desktopTuning({...preset(),name}).name).toBe(name)
  }
})
