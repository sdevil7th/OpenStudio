import { readFrames, RATE } from '../session'
import { decodeWav } from '../longfiles/wav'

// All paths finish with the same sample-rate, duration and amplitude checks.
// Archive only the prepared hit, never the user's file or metadata.
function check(ok:unknown):asserts ok {
  if (!ok) throw Error('Choose a complete mono or stereo hit in WAV, AIFF, FLAC or Ogg format.')
}
function tag(d:DataView,at:number,size=4) {
  check(at+size<=d.byteLength)
  return String.fromCharCode(...new Uint8Array(d.buffer,d.byteOffset+at,size))
}

// Rewrap uncompressed integer samples to use the same bounded resampler as WAV.
export function aiffToWave(d:DataView) {
  check(d.byteLength>=12 && tag(d,0)==='FORM' && d.getUint32(4)+8===d.byteLength)
  const aifc=tag(d,8)==='AIFC'
  check(aifc || tag(d,8)==='AIFF')
  let channels=0, rate=0, frames=0, depth=0, little=false, data=0, available=0
  for(let at=12;at<d.byteLength;){
    check(at+8<=d.byteLength)
    const id=tag(d,at), size=d.getUint32(at+4)
    at+=8
    check(at+size<=d.byteLength)
    if (id==='COMM') {
      check(!channels && size>=(aifc?22:18))
      channels=d.getUint16(at)
      frames=d.getUint32(at+2)
      depth=d.getUint16(at+6)
      const exponent=d.getUint16(at+8)
      rate=Number(d.getBigUint64(at+10))*2**(exponent-16383-63)
      check([1,2].includes(channels) && frames>0 && [8,16,24,32].includes(depth) &&
        Number.isInteger(rate) && rate>=8000 && rate<=192000)
      if(aifc) {
        const compression=tag(d,at+18)
        little=compression==='sowt'
        check(little || compression==='NONE' || compression==='twos')
      }
    } else if(id==='SSND') {
      check(!data && size>=8)
      data=at+8+d.getUint32(at)
      available=at+size-data
    }
    at+=size+(size&1)
  }
  const stride=channels*(depth/8), width=depth/8
  check(data && channels && stride*frames<=available)
  const length=stride*Math.min(frames,rate*2+128)
  const out=new Uint8Array(44+length+(length&1)), v=new DataView(out.buffer)
  for(const [i,s] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']] as const) out.set(new TextEncoder().encode(s),i)
  for(const [i,n] of [[4,out.byteLength-8],[16,16],[24,rate],[28,rate*stride],[40,length]]) v.setUint32(i,n,true)
  for(const [i,n] of [[20,1],[22,channels],[32,stride],[34,depth]]) v.setUint16(i,n,true)
  for(let i=0;i<length;i+=width) {
    for(let k=0;k<width;k++) out[44+i+k]=d.getUint8(data+i+(little?k:width-1-k))
    if(width===1) out[44+i]^=128
  }
  return new Blob([out])
}

function limited(rate:number,channels:number,frames:number) {
  check(rate>=8000 && rate<=192000 && (channels===1 || channels===2) && frames>0)
  if(frames>rate*8) throw Error('Use a compressed click sample up to eight seconds long.')
}

// Bound declared duration before asking the system decoder for PCM. Reject
// chained or multiplexed Ogg containers, unknown lengths and other codecs.
export function compressedHit(d:DataView) {
  const magic=tag(d,0)
  if(magic==='fLaC') {
    check(d.byteLength>42 && (d.getUint32(4)&0x7fffffff)===34)
    const bits=d.getBigUint64(18)
    limited(Number(bits>>44n),Number((bits>>41n)&7n)+1,Number(bits&0xfffffffffn))
    return
  }
  check(magic==='OggS')
  let frames=0,channels=0,rate=0
  for(let at=0;at<d.byteLength;) {
    check(at+27<=d.byteLength && tag(d,at)==='OggS' && d.getUint8(at+4)===0 &&
      d.getUint32(at+14)===d.getUint32(14))
    const flags=d.getUint8(at+5), n=d.getUint8(at+26)
    const start=at+27+n
    check(start<=d.byteLength)
    let next=start
    for(let i=0;i<n;i++) next+=d.getUint8(at+27+i)
    check(next<=d.byteLength && Boolean(flags&4)===(next===d.byteLength) && Boolean(flags&2)===(at===0))
    if(at===0) {
      check(start+16<=next)
      if(tag(d,start,8)==='OpusHead') {
        channels=d.getUint8(start+9)
        rate=48000
      } else {
        check(d.getUint8(start)===1 && tag(d,start+1,6)==='vorbis')
        channels=d.getUint8(start+11)
        rate=d.getUint32(start+12,true)
      }
    }
    const g=Number(d.getBigInt64(at+6,true))
    if(g!==-1) { check(g>=frames && g<=rate*8); frames=g }
    at=next
  }
  limited(rate,channels,frames)
}
export async function clickSample(file:Blob,signal:AbortSignal) {
  if (file.size>4*1024*1024) throw Error('Choose a click sample up to 4 MiB.')
  const buffer=await file.arrayBuffer()
  signal.throwIfAborted()
  const d=new DataView(buffer)
  const magic=tag(d,0)
  if(magic==='fLaC' || magic==='OggS') {
    compressedHit(d)
    const pcm=await new OfflineAudioContext(2,1,RATE).decodeAudioData(buffer)
      .catch(()=>{throw Error('This device could not decode the sample. Try PCM WAV or AIFF.')})
    signal.throwIfAborted()
    check(pcm.length<=8*RATE && pcm.sampleRate===RATE && [1,2].includes(pcm.numberOfChannels))
    return Array.from({length:pcm.numberOfChannels},(_,i)=>pcm.getChannelData(i).slice(0,RATE*2))
  }
  const sound=await decodeWav(magic==='FORM'?aiffToWave(d):file,signal)
  check(sound)
  return readFrames(sound,0,Math.min(sound.frames,2*RATE))
}
