import {RATE} from '../rate'

// Locate at the encoded timestamp. No compensation for transport delay or
// extrapolation to the playhead of a moving deck. Full-frame SysEx is ignored.
export function quarterFrames(){
  const digits=new Uint8Array(8)
  let next=-1,previous=-1
  return (data:Uint8Array|null,now:number)=>{
    if(data?.[0]!==0xf1)return
    if(data.length!==2||data[1]>=128||!Number.isFinite(now)){next=-1;return}
    const part=data[1]>>4
    if(part===0)next=0
    if(part!==next || part && (now<previous || now-previous>150)){
      next=-1
      return
    }
    digits[next++]=data[1]&15
    previous=now
    if(next!==8)return
    next=-1
    if(digits[7]&8)throw Error('Invalid timecode rate.')
    const rate=digits[7]>>1
    const fps=[24,25,30,30][rate], drop=rate===2
    const h=digits[6]+16*(digits[7]&1),m=digits[4]+16*digits[5]
    const s=digits[2]+16*digits[3],f=digits[0]+16*digits[1]
    if(h>=24||m>=60||s>=60||f>=fps||(drop&&m%10!==0&&s===0&&f<2))
      throw Error('Invalid MIDI timecode. Check the frame rate and source.')
    const minutes=h*60+m
    const skipped=drop?2*(minutes-Math.floor(minutes/10)):0
    const count=(minutes*60+s)*fps+f-skipped
    const frame=Math.round(count*RATE*(drop?1001:1)/(drop?30000:fps))
    const label=[h,m,s,f].map(n=>String(n).padStart(2,'0')).join(':')
    return {frame,label:label+' · '+(drop?'29.97 DF':fps+' fps')}
  }
}
