// Track only additional performance controls. Bend, CC11 and sustain
// already have their own transport cleanup. Pressure has no CC number.
const pressure=128
function key(bytes:number[]) {
  const kind=bytes[0]>>4
  const cc=kind===13?pressure:kind===11?bytes[1]:-1
  return cc===1||cc===4||cc===67||cc===74||cc===pressure?((bytes[0]&15)<<8)|cc:-1
}
function update(active:Set<number>,id:number,data:number[],uncertain=false){
  const cc=id&255
  const value=cc===pressure?data[1]:data[2]
  if(value!==(cc===74?64:0))active.add(id)
  else if(!uncertain)active.delete(id)
}

// Browser ports with clear() queue packets in advance. Keep only changes
// inside the scheduler's short look-ahead window. Timer-backed ports call
// delivered() after an actual write. The Android sender owns its own state.
export class ControllerState {
  private readonly active=new Set<number>()
  private pending:{data:number[];at:number;id:number}[]=[]
  delivered(data:number[]){
    const id=key(data)
    if(id>=0)update(this.active,id,data)
  }
  schedule(data:number[],at:number){
    const id=key(data)
    if(id>=0)this.pending.push({data,at,id})
  }
  advance(now:number,clearingSince=Infinity){
    let keep=0
    for(const change of this.pending){
      // A scheduled write inside clear() may or may not reach the device.
      // Account for possible activations, never assume a reset arrived.
      if(change.at<=now)update(this.active,change.id,change.data,change.at>=clearingSince)
      else this.pending[keep++]=change
    }
    this.pending.length=keep
  }
  // Call after clearing the port. A queued reset might have been retracted,
  // or playback could have stopped before the first controller reached it.
  release(channel:number,expressive:boolean,send:(data:number[])=>void){
    const prefix=channel<<8,cc=176|channel
    if(this.active.has(prefix|1))send([cc,1,0])
    if(this.active.has(prefix|4))send([cc,4,0])
    if(this.active.has(prefix|67))send([cc,67,0])
    if(!expressive){
      if(this.active.has(prefix|74))send([cc,74,64])
      if(this.active.has(prefix|pressure))send([208|channel,0])
    }
  }
  clear(){
    this.pending.length=0
    this.active.clear()
  }
}
