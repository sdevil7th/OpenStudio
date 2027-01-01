import {waveHeader} from '../stream/containers'

// The local share path produces canonical PCM16. Validate only that format,
// checking all header bytes and declared size without reading the entire take.
export async function inspectWav(file:Blob){
  const bytes=new Uint8Array(await file.slice(0,44).arrayBuffer())
  const header=new DataView(bytes.buffer)
  const channels=header.getUint16(22,true),rate=header.getUint32(24,true)
  const frames=(file.size-44)/(channels*2)
  if(rate<8000||rate>192000) throw Error('Unsupported sample rate.')
  const expected=waveHeader(channels,frames,16,rate)
  if(bytes.length!==expected.length || !bytes.every((v,i)=>v===expected[i]))
    throw Error('Prepared audio size or format differs.')
  return 'Duration · '+(frames/rate).toFixed(3)+' s · '+(channels===2?'Stereo':'Mono')+' · '+rate+' Hz · 16-bit PCM · '+frames+' frames'
}
