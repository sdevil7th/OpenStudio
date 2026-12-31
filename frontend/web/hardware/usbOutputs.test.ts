import {expect,it,vi} from 'vitest'
import {discover,type Output} from './ports'

vi.mock('../android',()=>({android:true}))

it('runs four USB instruments and separate feedback, reusing only the released native writer',async()=>{
  const ports=Array.from({length:5},(_,i)=>({key:'usb-'+i,name:'Output '+(i+1)}))
  const owners=Array.from({length:7},()=>new AbortController())
  const writers=ports.map((device,i)=>{
    const packets:string[]=[]
    let id=''
    const reply=(type:string,token=id)=>bridge.onmessage?.(new MessageEvent('message',{
      data:JSON.stringify({id:token,type,ports}),
    }))
    const bridge:NonNullable<Window['OpenStudioMidiOut']>={
      onmessage:null,
      postMessage(raw){
        const msg=JSON.parse(raw)
        if(msg.op==='list'){id=msg.id;reply('list');return}
        expect(msg.id).toBe(id)
        if(msg.op==='open'){
          expect(msg.port).toBe(device.key)
          reply('ready')
        }else if(msg.op==='write') packets.push(msg.packet)
      },
    }
    return {name:'OpenStudioMidiOut'+(i?i+1:''),bridge,packets,reply,token:()=>id}
  })
  vi.stubGlobal('window',Object.fromEntries(writers.map(w=>[w.name,w.bridge])))
  const lost=vi.fn()
  try{
    const sessions:Output[]=[]
    for(let i=0;i<5;i++){
      const owner=owners[i]
      const options=await discover(owner.signal,i===4)
      expect(options.map(o=>o.name)).toEqual(ports.slice(i).map(p=>p.name))
      sessions.push(await options[0].connect(owner.signal,()=>{owner.abort();lost(i)}))
    }
    await expect(discover(owners[5].signal)).rejects.toThrow(/No free USB MIDI writer/)
    expect(writers.every(w=>!w.packets.length)).toBe(true)
    for(let i=0;i<4;i++){
      sessions[i].heartbeat!()
      sessions[i].send([144+i,60+i,99])
      sessions[i].send([208+i,77])
      expect(writers[i].packets).toEqual(['keep','0/'+(144+i)+'/'+(60+i)+'/99','0/'+(208+i)+'/77'])
    }
    for(const bytes of [[176,1,52],[176,64,40],[176,64,127],[176,67,96],[176,74,29],[208,72]])
      sessions[0].send(bytes)
    sessions[0].clear()
    expect(writers[0].packets.slice(3)).toEqual([
      '0/176/1/52','0/176/64/40','0/176/64/127','0/176/67/96','0/176/74/29','0/208/72','clear',
    ])
    sessions[4].send([176,7,88])
    expect(writers[4].packets).toEqual(['cc/176/7/88'])
    const previous=writers[1].token()
    writers[1].reply('closed')
    expect(lost).toHaveBeenCalledExactlyOnceWith(1)
    expect(()=>sessions[1].send([145,61,99])).toThrow()
    const choices=await discover(owners[6].signal)
    expect(choices.map(c=>c.name)).toEqual(['Output 2'])
    const replacement=await choices[0].connect(owners[6].signal,lost)
    writers[1].reply('closed',previous)
    replacement.clear()
    sessions[3].send([131,63,0])
    sessions[4].send([176,7,12])
    expect(writers[1].packets.at(-1)).toBe('clear')
    expect(writers[3].packets.at(-1)).toBe('0/131/63/0')
    expect(writers[4].packets.at(-1)).toBe('cc/176/7/12')
    expect(lost).toHaveBeenCalledOnce()
  }finally{
    owners.forEach(owner=>owner.abort())
    vi.unstubAllGlobals()
  }
  expect(writers.every(w=>!w.bridge.onmessage)).toBe(true)
})
