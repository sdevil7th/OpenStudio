import { expect, test, vi } from 'vitest'
import { catalog, confirm, groups, separate, type Choice } from './catalog'
import { render, type Render } from './render'
import { spectrum, type Stereo } from './spectrum'
import { Weights } from './weights'

const bs:Choice={model:'bs-roformer-sw',approved:true,individual:false}
const small:Choice={model:'deformer-s',approved:true,individual:false}

test('only the selected original with explicit rights can run',()=>{
  for(const choice of [bs,small,{...small,model:'deformer-m'} as Choice]) {
    const {bytes}=catalog[choice.model]
    expect(()=>confirm(choice,bytes)).not.toThrow()
    expect(()=>confirm(choice,bytes+1)).toThrow(/original/)
    expect(()=>confirm({...choice,approved:false},bytes)).toThrow(/terms/)
  }
  expect(()=>confirm({...bs,individual:true},catalog[bs.model].bytes)).toThrow(/six groups/)
  expect(()=>confirm({...small,model:'constructor'} as unknown as Choice,0)).toThrow(/supported/)
})

test('rejects corrupt, short and replaced pages and reads cross-page tensors in order',async()=>{
  const n=4*1024*1024
  const data=new Float32Array(5*n/4+1)
  data.set([.5,-.25],n/4-1)
  const size=data.byteLength
  const pages=[]
  for(let i=0;i<size;i+=n) pages.push(Buffer.from(await crypto.subtle.digest('SHA-256',data.buffer.slice(i,i+n))).toString('hex'))
  const layout={size,file:'example',pages,tensors:{cross:[n-4,1,2]}}
  const source={size,read:async(a:number,b:number)=>data.buffer.slice(a,b)}
  expect(()=>new Weights({...source,size:size-1},layout)).toThrow(/size/)
  const w=new Weights(source,layout)
  expect(Array.from(await w.tensor('cross'))).toEqual([.5,-.25])
  const progress=vi.fn()
  await w.verify(progress)
  expect(progress).toHaveBeenLastCalledWith(1,'Verifying checkpoint')
  data[0]=1
  await expect(w.tensor('cross')).rejects.toThrow(/verification/)
  await expect(new Weights(source,layout).verify(progress)).rejects.toThrow(/verification/)
  await expect(new Weights({...source,read:async()=>new ArrayBuffer(0)},layout).verify(progress)).rejects.toThrow(/verification/)
})

test.each([false,true])('stereo spectrum round trip includes boundaries, DeFormer %s',deformer=>{
  const length=deformer?176400:16384
  const left=Float32Array.from({length},(_,i)=>.2*Math.cos(i*.17))
  const right=new Float32Array(length)
  right[0]=1
  right[length-1]=-.8
  const {x,time,inverse}=spectrum([left,right],deformer)
  expect(time).toBe(deformer?174:33)
  expect(()=>inverse(x.subarray(1))).toThrow(/size/)
  const [a,b]=inverse(x)
  expect(a.length).toBe(length)
  expect(b.length).toBe(length)
  expect(a.every((v,i)=>Math.abs(v-left[i])<1e-6)).toBe(true)
  expect(b.every((v,i)=>Math.abs(v-right[i])<1e-6)).toBe(true)
})

function fixture(choice:Choice,frames=4800):Render {
  return {
    frames,choice,progress:vi.fn(),emit:vi.fn(),
    read:async(_,count)=>[new Float32Array(count).fill(.25)],
    infer:async ([l,r])=>{
      expect(r).toBe(l)
      return Array.from({length:choice.model===bs.model?6:12},(_,i):Stereo=>
        [new Float32Array(l.length).fill((i+1)/100),new Float32Array(l.length).fill(-(i+1)/100)])
    },
  }
}
test.each([
  {choice:bs,expected:[4,2,1,5,6,3]},
  {choice:small,expected:[3,1,2,11,4,57]},
  {choice:{...small,individual:true},expected:[3,1,2,4,5,6,7,8,9,10,11,12]},
])('slot order, signs, grouping and sample count for $choice',async({choice,expected})=>{
  const request=fixture(choice)
  const emit=vi.fn((start:number,parts:Stereo[])=>{
    expect(start).toBe(0)
    expect(parts.length).toBe((choice.individual?separate:groups).length)
    for(const [i,[left,right]] of parts.entries()){
      expect(left.length).toBe(request.frames)
      expect(left[2400]).toBeCloseTo(expected[i]/100,5)
      expect(right[2400]).toBeCloseTo(-expected[i]/100,5)
    }
  })
  await render({...request,emit})
  expect(emit).toHaveBeenCalledOnce()
})

test('a one-frame overhang emits once, with a smooth overlap and correct offsets',async()=>{
  const request=fixture(bs,163841)
  const read=vi.fn(request.read)
  let window=0
  const infer=async (signal:Stereo)=>Array.from({length:6},():Stereo=>{
    const part=new Float32Array(signal[0].length).fill(window<6?.1:.2)
    window++
    return [part,part]
  })
  const emit=vi.fn(request.emit)
  await render({...request,read,infer,emit})
  expect(read.mock.calls).toEqual([[0,163840],[81920,81921]])
  expect(emit.mock.calls.map(([a,b])=>[a,b[0][0].length])).toEqual([[0,81920],[81920,81921]])
  const tail=emit.mock.calls[1][1][0][0]
  expect(tail[0]).toBeCloseTo(.1,5)
  expect(tail[40960]).toBeCloseTo(.15,5)
  expect(tail.at(-1)).toBeCloseTo(.2,1)
})

test('invalid audio, windows and missing parts stop before inserting a track',async()=>{
  const request=fixture(bs)
  await expect(render({...request,frames:48000*180+1})).rejects.toThrow(/three minutes/)
  await expect(render({...request,read:async()=>[new Float32Array(4800).fill(NaN)]})).rejects.toThrow(/Invalid audio/)
  await expect(render({...request,infer:async()=>[]})).rejects.toThrow(/Incomplete/)
  await expect(render({...request,infer:async(...args)=>{
    const parts=await request.infer(...args)
    parts[5]![1][4]=Infinity
    return parts
  }})).rejects.toThrow(/Invalid audio/)
  expect(request.emit).not.toHaveBeenCalled()
})

test('selected DeFormer groups reconstruct only their required native slots without renumbering',async()=>{
  const choice={...small,outputs:[0,3]}
  const job=fixture(choice)
  const mono=new Float32Array(176400)
  const parts=await job.infer([mono,mono],vi.fn())
  const partial=parts.map((pair,index)=>[2,4,5].includes(index)?pair:undefined)
  const emit=vi.fn()
  await render({...job,infer:async()=>partial,emit})
  const lanes=emit.mock.calls[0][1]
  expect(lanes).toHaveLength(2)
  expect(lanes[0][0][2400]).toBeCloseTo(.03,5)
  expect(lanes[1][0][2400]).toBeCloseTo(.11,5)
  partial[5]=undefined
  await expect(render({...job,infer:async()=>partial,emit})).rejects.toThrow('Incomplete model output')
  expect(emit).toHaveBeenCalledOnce()
})
