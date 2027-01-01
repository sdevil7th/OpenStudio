import type { Send } from './channels'
import { excludedBySolo, signalPath } from './groups'
import { valueAt } from './mix'
import type { Session, Track } from './session'

// One stereo contribution at the project cursor. This describes
// the saved mix, before master mono, nonlinear processing or hardware splits.
// Use the renderer’s route coefficients and absolute-frame lane interpolation.
export function traceRoute(doc: Session, track: Track, frame: number, send?: Send) {
  if (!doc.tracks.includes(track) || (send && !track.sends?.includes(send)))
    throw Error('Choose a current route.')
  const solo = doc.tracks.some(t => t.soloed)
  const path = signalPath(doc, track, solo, send) // checks the full chain for cycles
  const via: number[] = []
  for (let bus = send?.bus ?? track.bus; bus !== undefined; bus = doc.buses![bus].output)
    via.push(bus)

  const channel = path.pre || track.bypassAutomation ? undefined : track
  const bank = send && !track.bypassAutomation ? track.sendLines?.find(b => b.bus === send.bus) : undefined
  const channelGain = channel?.automation?.length ? valueAt(channel.automation, frame) : 1
  const sendGain = bank?.automation ? valueAt(bank.automation, frame) : 1
  const pan = channel?.panLine?.length ? valueAt(channel.panLine, frame) : 0
  const balance = bank?.panLine ? valueAt(bank.panLine, frame) : 0
  const scale = path.gain * channelGain * sendGain
  const left = scale * path.left * (1 - Math.max(0, pan)) * (1 - Math.max(0, balance))
  const right = scale * path.right * (1 + Math.min(0, pan)) * (1 + Math.min(0, balance))
  const automated = !!(channel?.automation?.length || channel?.panLine?.length || bank)
  const blocks: string[] = []
  if (!send && track.mainOff) blocks.push('Main output off')
  if (send?.muted) blocks.push('Send muted')
  if (track.muted) blocks.push('Track muted')
  if (excludedBySolo(track,solo)) blocks.push('Another track is soloed')
  if (!path.pre && !track.volume) blocks.push('Track level at zero')
  if (send && !send.gain) blocks.push('Send level at zero')
  if (!channelGain) blocks.push('Track automation at zero')
  if (!sendGain) blocks.push('Send automation at zero')
  if (doc.buses?.some(b => b.soloed) && !via.some(i => doc.buses![i].soloed))
    blocks.push('Outside soloed groups')
  for (const i of via) {
    const bus = doc.buses![i]
    if (bus.muted) blocks.push('Group ' + (i + 1) + ' muted')
    if (!bus.gain) blocks.push('Group ' + (i + 1) + ' level at zero')
  }
  if (doc.masterMuted) blocks.push('Master muted')
  if (doc.master === 0) blocks.push('Master level at zero')
  if (!left && !right && !blocks.length) blocks.push('Opposing balances cut both sides')
  return { via, left, right, automated, blocks }
}
