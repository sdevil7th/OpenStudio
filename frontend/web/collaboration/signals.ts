// One-shot WebRTC signaling. Only exchange a data channel with local host
// candidates. No URLs, relay credentials, audio or application data.
const prefix='OpenStudio-LAN-1.'
export const signalLimit=32768
type Role='offer'|'answer'

function localAddress(value:string) {
  if (/^[a-z0-9-]{1,63}\.local\.?$/i.test(value)) return true
  if (/^[a-f\d:]{2,39}$/i.test(value) && value.includes(':'))
    return /^(::1$|f[cd]|fe[89ab])/i.test(value)
  const octets=value.split('.')
  if (octets.length!==4 || octets.some(v=>!/^\d{1,3}$/.test(v) || String(+v)!==v || +v>255)) return false
  const [a,b]=octets.map(Number)
  return a===10 || a===127 || a===192 && b===168 || a===169 && b===254 || a===172 && b>=16 && b<=31
}

function host(line:string) {
  const fields=line.split(' ')
  return fields[1]==='1' && /^udp$/i.test(fields[2]) && localAddress(fields[4]) &&
    /^\d{1,5}$/.test(fields[5]) && +fields[5]>0 && +fields[5]<=65535 &&
    fields[6]==='typ' && fields[7]==='host' && !fields.includes('raddr')
}

function checkSdp(sdp:string) {
  const lines=sdp.split('\r\n')
  const data=lines.filter(line=>line.startsWith('m='))
  const candidates=lines.filter(line=>line.startsWith('a=candidate:'))
  if (lines[0]!=='v=0' || lines.length>128 || lines.some(line=>line.length>1024 || /[^\x20-\x7e]/.test(line)) ||
      data.length!==1 || !/^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel$/.test(data[0]) ||
      lines.some(line=>/^a=remote-candidates:/i.test(line) ||
        /^a=candidate:/i.test(line) && !line.startsWith('a=candidate:') ||
        line.startsWith('c=') && !/^c=IN IP[46] (0\.0\.0\.0|::)$/.test(line) && !localAddress(line.split(' ')[2])) ||
      !candidates.length || candidates.length>32 || !candidates.every(host))
    throw Error('No compatible local data channel. Use the encrypted file instead.')
}

export function localSignal(type:Role,description:RTCSessionDescriptionInit) {
  if (description.type!==type || !description.sdp) throw Error('Missing local connection information.')
  // Browsers may also advertise public IPv6 or TCP host candidates. Keep
  // private UDP candidates only, and never disclose a public default address.
  const sdp=description.sdp.split('\r\n')
    .filter(line=>!line.startsWith('a=candidate:') || host(line))
    .map(line=>line.startsWith('c=') ? 'c=IN IP4 0.0.0.0' : line).join('\r\n')
  checkSdp(sdp)
  const value=prefix+type+'.'+btoa(sdp)
  if (value.length>signalLimit) throw Error('Connection information is too long. Use the file instead.')
  return value
}

export function parseSignal(type:Role,input:string):RTCSessionDescriptionInit {
  const value=input.trim(), heading=prefix+type+'.'
  try {
    if (!value.startsWith(heading) || value.length>signalLimit) throw Error()
    const sdp=atob(value.slice(heading.length))
    if (heading+btoa(sdp)!==value) throw Error()
    checkSdp(sdp)
    return {type,sdp}
  } catch { throw Error('Paste the complete OpenStudio '+type+' from the other device.') }
}

export async function pairingCode(offer:string,answer:string) {
  const bytes=new TextEncoder().encode(offer.trim()+'\n'+answer.trim())
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return Array.from(hash.subarray(0,4),b=>b.toString(16).padStart(2,'0')).join('').toUpperCase()
}

export async function gather(peer:RTCPeerConnection,signal:AbortSignal) {
  signal.throwIfAborted()
  if (peer.iceGatheringState==='complete') return
  await new Promise<void>((resolve,reject)=>{
    const done=(error?:Error)=>{
      clearTimeout(expiry)
      peer.removeEventListener('icegatheringstatechange',change)
      signal.removeEventListener('abort',abort)
      if (error) reject(error)
      else resolve()
    }
    const expiry=setTimeout(()=>done(Error('Local address lookup timed out.')),12000)
    const change=()=>{ if (peer.iceGatheringState==='complete') done() }
    const abort=()=>done(Error('Transfer cancelled.'))
    signal.addEventListener('abort',abort,{once:true})
    peer.addEventListener('icegatheringstatechange',change)
  })
}
