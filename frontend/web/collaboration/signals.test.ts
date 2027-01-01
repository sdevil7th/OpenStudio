import { expect, it } from 'vitest'
import { parseReviewSignal, reviewSignal } from './reviewPeer'
import { localSignal, pairingCode, parseSignal } from './signals'

const media='m=application 9 UDP/DTLS/SCTP webrtc-datachannel'
const candidate=(address:string)=>'a=candidate:123 1 udp 123 '+address+' 46000 typ host'
const sdp=(...paths:string[])=>['v=0',media,'c=IN IP4 0.0.0.0',...paths,''].join('\r\n')
const encode=(text:string)=>localSignal('offer',{type:'offer',sdp:text})

it('keeps local datagram host candidates and strips public and relay addresses from the clipboard text',()=>{
  const address=candidate('192.168.4.55')
  const publicPath=candidate('203.0.113.93')
  const all=sdp(address,publicPath,candidate('10.0.0.1').replace('typ host','typ relay'))
  const text=encode(all.replace('0.0.0.0','203.0.113.93'))
  expect(parseSignal('offer',text)).toEqual({type:'offer',sdp:sdp(address)})
})

it.each(['172.18.1.13','10.255.1.3','fd05::1','fe80::1','53e-af99.local'])(
  'allows a local channel at %s',address=>{
    const value=sdp(candidate(address))
    expect(parseSignal('offer',encode(value)).sdp).toBe(value)
  })

it('rejects wrong roles, oversized, non-host, malformed, media or extra transports before connecting',()=>{
  const path=candidate('unit.local')
  expect(()=>parseSignal('answer',encode(sdp(path)))).toThrow()
  const incoming=(value:string)=>parseSignal('offer','OpenStudio-LAN-1.offer.'+btoa(value))
  for(const text of [
    'X'.repeat(33000),sdp(),sdp(path,media),sdp(path,'m=audio 9 RTP/AVP 0'),sdp('a=remote-candidates:1 x 99',path),
    sdp(candidate('192.168.1.270')),sdp(candidate('remote.invalid')),sdp(candidate('172.32.1.1')),
    sdp(path.replace('host','srflx')),sdp(path.replace('udp','tcp')),sdp(path.replace('46000','65536')),
    sdp(candidate('169.254.1.5'),'c=IN IP4 203.0.113.39'),
  ]) expect(()=>incoming(text)).toThrow()
})

it('shows a stable pairing check for the same two texts only',async()=>{
  const code=await pairingCode('offer','answer')
  expect(code).toMatch(/^[0-9A-F]{8}$/)
  expect(await pairingCode(' offer ','answer')).toBe(code)
  expect(await pairingCode('offer','answer2')).not.toBe(code)
})

it('negotiates routing on either side without breaking earlier note-only review texts',()=>{
  const text=sdp(candidate('studio.local'))
  for(const rounds of [false,true]) for(const type of ['offer','answer'] as const) {
    const description={type,sdp:text}
    const value=reviewSignal(type,description,rounds)
    const prefix=rounds?'Review2.':'Review.'
    expect(parseSignal(type,value.slice(prefix.length)).sdp).toContain('a=x-openstudio-mix-routes:1-'+type)
    expect(parseReviewSignal(type,value,rounds)).toEqual({description,capable:true})
    expect(parseReviewSignal(type,prefix+localSignal(type,description),rounds)).toEqual({description,capable:false})
  }
})
