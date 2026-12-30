import {expect,it,vi} from 'vitest'
import {addTake,blank,diskCopy} from '../session'
import {localStems} from './localStems'

it('receives a worker startup error even with asynchronous source I/O and keeps the original intact',async()=>{
  const doc=addTake(blank(),'audio','Signal',0,1000)
  const source=diskCopy([new Float32Array(1000).fill(.25)])
  const state={doc,media:new Map([['audio',source]])}
  const release=vi.fn()
  const delivered=vi.fn()
  vi.stubGlobal('Worker',class {
    onerror?:()=>void
    constructor(){
      queueMicrotask(()=>{
        if(this.onerror){ delivered(); this.onerror() }
      })
    }
    postMessage(){}
    terminate=release
  })
  const cancel=new AbortController()
  const timeout=setTimeout(()=>cancel.abort(),500)
  try{
    await expect(localStems(state,doc.tracks[0].clips[0],{signal:cancel.signal})).rejects.toThrow(/separator stopped/)
    expect(delivered).toHaveBeenCalledOnce()
    expect(release).toHaveBeenCalledOnce()
    expect(state.media.get('audio')).toBe(source)
    expect(doc.tracks).toHaveLength(1)
  }finally{
    clearTimeout(timeout)
    vi.unstubAllGlobals()
  }
})
