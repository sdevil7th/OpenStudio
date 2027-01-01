import {expect,it,vi} from 'vitest'
import {coolingDelay,type heatBridge} from './thermal'

it('paces light thermal pressure, rejects moderate heat and retires cancelled checks',async()=>{
  vi.useFakeTimers()
  try{
    const port:NonNullable<ReturnType<typeof heatBridge>>={onmessage:null,postMessage:vi.fn()}
    const control=new AbortController()
    for(const data of ['0','1','2','bad']){
      const p=coolingDelay(port,control.signal)
      const id=vi.mocked(port.postMessage).mock.lastCall![0]
      port.onmessage!({data:(Number(id)-1)+':0'})
      expect(port.onmessage).not.toBeNull()
      port.onmessage!({data:id+':'+data})
      if(data==='1'){
        expect(vi.getTimerCount()).toBe(1)
        await vi.advanceTimersByTimeAsync(1200)
      }
      if(data==='0'||data==='1')await p
      else await expect(p).rejects.toThrow(data==='2'?'too warm':'temperature')
    }
    const timed=expect(coolingDelay(port,control.signal)).rejects.toThrow('temperature')
    await vi.advanceTimersByTimeAsync(5000)
    await timed
    const pending=coolingDelay(port,control.signal)
    control.abort()
    await expect(pending).rejects.toThrow()
    expect(port.onmessage).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  }finally{vi.useRealTimers()}
})
