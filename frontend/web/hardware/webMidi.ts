import {readWithDeadline} from '../readWithDeadline'

export class MidiDiscoveryTimeout extends Error {
  constructor(){super('MIDI discovery timed out. Check permissions and try again.')}
}

// A late browser grant must never attach listeners or replace a newer port.
export function requestWebMidi(signal:AbortSignal) {
  return readWithDeadline(()=>navigator.requestMIDIAccess({sysex:false,software:false}),
    12000,()=>new MidiDiscoveryTimeout(),signal)
}
