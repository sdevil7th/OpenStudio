// Canonical uncompressed AIFF. SSND excludes its pad byte, FORM includes it.
export const AIFF_HEADER=54
export function aiffHeader(channels:number,frames:number,depth:number,rate=48000) {
  const size=channels*frames*(depth/8)
  const form=AIFF_HEADER-8+size+(size&1)
  if((channels!==1 && channels!==2) || (depth!==16 && depth!==24) ||
      !Number.isSafeInteger(frames) || frames<1 || form>0xffffffff ||
      !Number.isSafeInteger(rate) || rate<8000 || rate>192000)
    throw Error('Invalid AIFF format or length.')
  const bytes=new Uint8Array(AIFF_HEADER)
  const data=new DataView(bytes.buffer)
  const text=new TextEncoder()
  bytes.set(text.encode('FORM'))
  data.setUint32(4,form)
  bytes.set(text.encode('AIFFCOMM'),8)
  data.setUint32(16,18)
  data.setUint16(20,channels)
  data.setUint32(22,frames)
  data.setUint16(26,depth)
  // Extended-precision positive rate, with explicit integer bit. Integer
  // sample rates in our range fit exactly in the first 32 significand bits.
  const exponent=31-Math.clz32(rate)
  data.setUint16(28,16383+exponent)
  data.setUint32(30,rate*2**(31-exponent))
  bytes.set(text.encode('SSND'),38)
  data.setUint32(42,8+size)
  return bytes
}

// Only inspect the canonical form we write. Never decode an entire song
// just to verify the prepared output before opening a share sheet.
export async function inspectAiff(file:Blob) {
  if(file.size<AIFF_HEADER)throw Error('Incomplete AIFF header.')
  const bytes=new Uint8Array(await file.slice(0,AIFF_HEADER).arrayBuffer())
  const data=new DataView(bytes.buffer)
  const channels=data.getUint16(20),frames=data.getUint32(22),depth=data.getUint16(26)
  const rate=data.getUint32(30)*2**(data.getUint16(28)-16383-31)
  const expected=aiffHeader(channels,frames,depth,rate)
  if(file.size!==8+data.getUint32(4) || !bytes.every((b,i)=>b===expected[i]))
    throw Error('Prepared audio size or format differs.')
  return 'Duration · '+(frames/rate).toFixed(3)+' s · '+(channels===2?'Stereo':'Mono')+
    ' · '+rate+' Hz · '+depth+'-bit PCM · '+frames+' frames'
}
