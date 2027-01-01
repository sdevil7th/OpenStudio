import { AIFF_HEADER } from './aiff'
import { flacBound } from './flac'
import { outputRates, encodedFrames, type OutputRate } from './rate'
import { end, PROJECT_LIMIT, type Session, type Track } from '../session'
import { audibleTrack } from '../groups'
import { WAV_HEADER, type Depth } from '../stream/containers'
import type { Span } from '../stream/range'

export type Source = 'master' | 'selected' | 'tracks' | 'regions' | 'matrix'
export interface Cell { track: string; region: string }
export const MATRIX_LIMIT = 512
export interface OutputFormat {
  codec?: 'wav' | 'flac' | 'aiff'
  rate?: OutputRate
  channels: 1 | 2
  depth: Depth
  normalizeDb?: number
  dither?: boolean
}
export interface RenderOptions extends OutputFormat {
  source: Source
  selected?: string[]
  cells?: Cell[]
}

export const defaults: RenderOptions = { source: 'master', channels: 2, depth: 16 }

export interface RenderItem extends Span {
  name: string
  ids?: Set<string>
  bytes: number
}

export function regions(doc: Session) {
  const duration = end(doc)
  return (doc.markers ?? []).flatMap(m => m.to !== undefined && m.to <= duration
    ? [{ id: m.id, name: m.name, span: { from: m.from, to: m.to } }] : [])
}

// Keep the full session's routing and solo state when isolating an item.
// Track/range pairs without an unmuted overlap never become implicit files.
export function stemClips(doc: Session, track: Track, span: Span) {
  if (doc.masterMuted || !audibleTrack(doc, track, doc.tracks.some(t => t.soloed))) return []
  return track.clips.filter(c => !c.level?.muted && c.level?.gain !== 0 &&
    c.start < span.to && c.start + c.length > span.from)
}

// Persist and recall only the output encoding. Never copy a project source,
// private track or region IDs, or a time range from a device preset.
export function checkFormat({ codec, rate, channels, depth, normalizeDb, dither }: OutputFormat): OutputFormat {
  if (codec !== undefined && codec !== 'wav' && codec !== 'flac' && codec !== 'aiff') throw Error('Unsupported audio format.')
  if (codec && codec !== 'wav' && depth === 32) throw Error(codec.toUpperCase()+' supports 16-bit or 24-bit PCM. Choose WAV for 32-bit float.')
  if ((rate!==undefined && !outputRates.includes(rate)) || ![1, 2].includes(channels) || ![16, 24, 32].includes(depth) ||
      (normalizeDb !== undefined && (!Number.isFinite(normalizeDb) || normalizeDb > 0 || normalizeDb < -24)) ||
      (dither !== undefined && typeof dither !== 'boolean') || (dither && depth === 32))
    throw Error('Check the output format and peak target (−24 to 0 dBFS).')
  return { ...(codec && codec !== 'wav' && {codec}), ...(rate!==undefined && {rate}), channels, depth, normalizeDb, dither: dither ?? false }
}

// Called both when showing the estimate and in the worker before any PCM read.
// Names in a batch are flat, ASCII, numbered, unique even after sanitization.
export function plan(doc: Session, range?: Span, options = defaults,tailFrames=0) {
  const { source, selected } = options
  const { channels, depth, codec } = checkFormat(options)
  if(!Number.isSafeInteger(tailFrames)||tailFrames<0||tailFrames>6*48000||(tailFrames&&(source!=='master'||range)))
    throw Error('Invalid master tail.')
  const duration = end(doc)+tailFrames
  const bounds = range ?? { from: 0, to: duration }
  const items: RenderItem[] = []
  const batch = source === 'tracks' || source === 'regions' || source === 'matrix'
  let bytes = batch ? 22 : 0
  let frames = 0

  function add({ from, to }: Span, label: string, ids?: Set<string>) {
    if (![from, to].every(Number.isSafeInteger) || from < 0 || to > duration || to <= from)
      throw Error('Choose an export range inside the song.')
    const number = String(items.length + 1).padStart(3, '0')
    const title = label.replace(/[^a-zA-Z0-9 _-]/g, '_').slice(0, 70).trim() || 'Audio'
    const name = number + '-' + title + '.' + (codec ?? 'wav')
    const samples = encodedFrames(to-from,options.rate)
    const payload = samples * (depth / 8) * channels
    const size = codec === 'flac' ? flacBound(samples,channels,depth)
      : payload + (payload & 1) + (codec === 'aiff' ? AIFF_HEADER : depth === 32 ? WAV_HEADER : 44)
    frames += to - from
    bytes += size + (batch ? 76 + 2 * name.length : 0)
    if (bytes > PROJECT_LIMIT) throw Error('This export exceeds 1 GiB. Shorten the range or render fewer tracks or regions.')
    items.push({ from, to, name, ids, bytes: size })
  }

  switch (source) {
    case 'master': add(bounds, 'Master'); break
    case 'selected': {
      if (range || !Array.isArray(selected) || !selected.length) throw Error('Select clips to isolate.')
      const ids = new Set(selected)
      const clips = doc.tracks.flatMap(t => t.clips.filter(c => ids.has(c.id)))
      if (ids.size !== selected.length || clips.length !== ids.size)
        throw Error('The selected clips have changed. Select them again.')
      add({ from: Math.min(...clips.map(c => c.start)), to: Math.max(...clips.map(c => c.start + c.length)) },
        'Selection', ids)
      break
    }
    case 'tracks': {
      for (const track of doc.tracks) {
        const clips = stemClips(doc, track, bounds)
        if (clips.length) add(bounds, track.name, new Set(clips.map(c => c.id)))
      }
      if (!items.length) throw Error('Choose a range containing unmuted tracks and check the master.')
      break
    }
    case 'regions':
      if (range) throw Error('Each region uses its own bounds.')
      for (const region of regions(doc)) add(region.span, region.name)
      if (!items.length) throw Error('Add a region within the song first.')
      break
    case 'matrix': {
      const { cells } = options
      if (range || !Array.isArray(cells) || !cells.length || cells.length > MATRIX_LIMIT)
        throw Error('Choose 1 to ' + MATRIX_LIMIT + ' track and region pairs.')
      const spans = new Map(regions(doc).map(region => [region.id, region]))
      const used = new Set<string>()
      for (const cell of cells) {
        const track = doc.tracks.find(t => t.id === cell?.track)
        const region = spans.get(cell?.region)
        const key = JSON.stringify([cell?.track, cell?.region])
        if (!track || !region || used.has(key)) throw Error('Check the track and region pairs.')
        used.add(key)
        const clips = stemClips(doc, track, region.span)
        if (!clips.length) throw Error('Choose a region with unmuted clips on this track.')
        add(region.span, region.name.slice(0, 32) + '-' + track.name, new Set(clips.map(c => c.id)))
      }
      break
    }
    default: throw Error('Choose a render source.')
  }
  return { items, batch, bytes, frames }
}

export function renderName(doc: Session, options: RenderOptions, range?: Span) {
  const { source, depth, channels } = options
  const batch = source === 'tracks' || source === 'regions' || source === 'matrix'
  const bounds = range ? '-' + range.from + '-' + range.to : ''
  const codec = options.codec ?? 'wav'
  const suffix = batch ? (codec === 'wav' ? '.zip' : '-'+codec+'.zip') : '.'+codec
  return doc.name.slice(0, 90) + '-' + source + bounds + (channels === 1 ? '-mono-' : '-stereo-')
    + depth + 'bit' + (options.rate && options.rate!==48000?'-'+options.rate+'Hz':'') + suffix
}
