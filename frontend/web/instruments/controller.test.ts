import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectInput, messageTime, noteOn, NoteLimit, performanceMessage, requestInputs } from './controllerInput'
import { emptyPattern, pads } from './pattern'
import { MidiTake } from './take'

afterEach(() => vi.unstubAllGlobals())

class Input extends EventTarget {
  state = 'connected'
  open = vi.fn(async () => {})
  close = vi.fn(async () => {})
  send(data = Uint8Array.of(0x90, 60, 88)) {
    this.dispatchEvent(Object.assign(new Event('midimessage'), { data }))
  }
  asPort() { return this as unknown as MIDIInput }
}

describe('Local MIDI input', () => {
  it('requests hardware-only MIDI without SysEx', async () => {
    const requestMIDIAccess = vi.fn()
    vi.stubGlobal('navigator', { requestMIDIAccess })
    expect(requestMIDIAccess).not.toHaveBeenCalled()
    await requestInputs()
    expect(requestMIDIAccess).toHaveBeenCalledExactlyOnceWith({ sysex: false, software: false })
  })

  it('handles channel selection, MIDI pitch limits and velocity without reinterpreting control messages', () => {
    const send = (...bytes: number[]) => noteOn(Uint8Array.from(bytes), 'keys', 0)
    for (let c = 1; c <= 16; ++c) {
      const bytes = Uint8Array.of(0x8f + c, 60, 97)
      expect(noteOn(bytes, 'pluck', c)).toEqual({ pitch: 60, velocity: 97 })
      expect(noteOn(bytes, 'bass', c === 16 ? 1 : c + 1)).toBeUndefined()
    }
    expect(send(0x90, 24, 1)).toEqual({ pitch: 24, velocity: 1 })
    expect(send(0x9f, 95, 127)).toEqual({ pitch: 95, velocity: 127 })
    expect(noteOn(null, 'keys', 0)).toBeUndefined()
    for (const data of [[], [0x90], [0x90, 60], [0x90, 60, 1, 0], [0x90, 60, 0],
      [0x90, 23, 100], [0x90, 96, 100], [0x90, 60, 128], [0x80, 60, 72],
      [0xb0, 64, 127], [0xf0, 60, 64], [0xf8]]) expect(send(...data)).toBeUndefined()
    for (let n = 0; n < 128; ++n)
      expect(!!noteOn(Uint8Array.of(0x99, n, 82), 'drums', 10)).toBe([...pads,37,44,50,53].includes(n))
  })

  it('bounds bursts with a rolling window', () => {
    const limit = new NoteLimit()
    for (let i = 0; i < 32; i++) expect(limit.accept(2 * i)).toBe(true)
    expect(limit.accept(999)).toBe(false)
    expect(limit.accept(1000)).toBe(true)
    expect(limit.accept(1001)).toBe(false)
    expect(limit.accept(1002)).toBe(true)
  })

  it('maps only complete channel mode switches to All Notes Off without mutating the port event', () => {
    for (let status=0xb0; status<=0xbf; status++) for (const cc of [124,125,126,127]) {
      const bytes=Uint8Array.of(status,cc,cc===126?8:0)
      const copy=bytes.slice()
      expect(performanceMessage(bytes)).toEqual(Uint8Array.of(status,123,0))
      expect(bytes).toEqual(copy)
    }
    expect(performanceMessage(null)).toBeNull()
    for (const bytes of [[0xb0,124],[0xb0,126,0,0],[0xb0,128,0],[0xb0,127,128],
      [0xb0,123,0],[0xb0,121,0],[0xe1,127,127],[0x91,124,80],[0xff]]) {
      const data=Uint8Array.from(bytes)
      expect(performanceMessage(data)).toBe(data)
    }
  })

  it.each(['lower','upper'] as const)('finishes the sending member or the whole %s MPE zone through the connected input', async zone => {
    const input=new Input(),session=new AbortController(),take=new MidiTake(emptyPattern())
    take.zone=zone
    let step=0
    await connectInput(input.asPort(),session.signal,data=>take.receive(performanceMessage(data),step*125))
    try {
      input.send(Uint8Array.of(0x91,48,100))
      input.send(Uint8Array.of(0x92,55,100))
      step=2
      input.send(Uint8Array.of(0xb1,126,8))
      expect(take.held).toEqual([55])
      step=4
      input.send(Uint8Array.of(zone==='lower'?0xb0:0xbf,127,0))
      expect(take.held).toEqual([])
      expect(take.finish(6*125).notes.map(n=>n.length)).toEqual([2,4])
    } finally { session.abort() }
  })

  it('uses a delayed MIDI timestamp in the local performance clock and bounds unsupported clocks',()=>{
    const origin=1750000000000
    expect(messageTime(500,746,origin)).toBe(500)
    expect(messageTime(origin+510,746,origin)).toBe(510)
    for (const stamp of [0,NaN,Infinity,-1,99999,origin+10000]) expect(messageTime(stamp,746,origin)).toBe(746)
  })

  it('detaches the input on disconnect and never resumes after cancellation', async () => {
    const input = new Input(), handler = vi.fn(), session = new AbortController()
    await connectInput(input.asPort(), session.signal, handler)
    input.send()
    expect(handler).toHaveBeenCalledExactlyOnceWith(Uint8Array.of(0x90, 60, 88),expect.any(Number))
    input.state = 'disconnected'
    input.send()
    session.abort()
    input.state = 'connected'
    input.send()
    expect(handler).toHaveBeenCalledTimes(1)
    expect(input.close).toHaveBeenCalledTimes(1)
    await expect(connectInput(input.asPort(), session.signal, handler)).rejects.toMatchObject({ name: 'AbortError' })
    expect(input.open).toHaveBeenCalledTimes(1)
  })

  it('closes a late port after cancellation or an open failure', async () => {
    const input = new Input(), handler = vi.fn(), session = new AbortController()
    const pending = connectInput(input.asPort(), session.signal, handler)
    session.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(input.close).toHaveBeenCalledTimes(1)
    input.open.mockRejectedValueOnce(Error('Device removed'))
    await expect(connectInput(input.asPort(), new AbortController().signal, handler)).rejects.toThrow('Device removed')
    expect(input.close).toHaveBeenCalledTimes(2)
    input.send()
    expect(handler).not.toHaveBeenCalled()
  })

  it('does not let a late cancellation close the replacement connection', async () => {
    const input = new Input(), handler = vi.fn()
    const first = new AbortController(), second = new AbortController()
    const old = connectInput(input.asPort(), first.signal, handler)
    first.abort()
    await connectInput(input.asPort(), second.signal, handler)
    await expect(old).rejects.toMatchObject({ name: 'AbortError' })
    expect(input.close).not.toHaveBeenCalled()
    input.send()
    expect(handler).toHaveBeenCalledTimes(1)
    second.abort()
    expect(input.close).toHaveBeenCalledTimes(1)
  })
})

it('holds one logical input across separate MIDI access objects and releases it on cancel',async()=>{
  const a=Object.assign(new Input(),{id:'one'}),b=Object.assign(new Input(),{id:'one'})
  const first=new AbortController(),second=new AbortController()
  await connectInput(a.asPort(),first.signal,vi.fn())
  await expect(connectInput(b.asPort(),second.signal,vi.fn())).rejects.toThrow(/already in use/)
  expect(b.open).not.toHaveBeenCalled()
  first.abort()
  await connectInput(b.asPort(),second.signal,vi.fn())
  expect(b.open).toHaveBeenCalledTimes(1)
  second.abort()
})
