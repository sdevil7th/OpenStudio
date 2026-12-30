import { artistId, kitContent, metadata, type Library, type Release } from './releases'

// Restrict the response to these choices and optional whole-second timing. No private notes, profile
// fields, typed names, URLs, user identifiers or contact fields in this format.
export const sections = ['Whole track', 'Intro', 'Verse', 'Chorus', 'Bridge', 'Instrumental', 'Outro'] as const
export const strengths = ['Melody', 'Vocals', 'Lyrics', 'Rhythm', 'Arrangement', 'Sound design', 'Mix'] as const
export const suggestions = [
  'Keep it as it is', 'Bring out the vocal', 'Give the drums more impact', 'Give the bass more space',
  'Bring out the melody', 'Add more contrast', 'Try a shorter section', 'Let the section breathe',
] as const

export type Choices = {
  section: typeof sections[number]
  strength: typeof strengths[number]
  suggestion: typeof suggestions[number]
}
export type Timing = { start: number; end?: number }
export type Feedback = Choices & { timing?: Timing }
export type Response = Feedback & { id: string; kit: string }
export const feedbackKey = 'openstudio.release-feedback.v1'
export const feedbackBytes = 1024
export const perRelease = 25
export const inboxLimit = 100

// Normalize exactly as the exported v1 kit does, including the optional public
// attributes. This matches the release content, not an identity or signature.
export async function kitDigest(release: Release) {
  const data = new TextEncoder().encode(kitContent(release))
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

export function hidden(lib: Library, release: Release) {
  return lib.blocks.includes(artistId(release.artist)) ||
    lib.items.some(i => i.release.link === release.link && (!!i.report || !!i.hidden))
}

export function mayReply(lib: Library, release: Release) {
  return !hidden(lib, release) && lib.items.some(i => kitContent(i.release) === kitContent(release))
}

function invalid(): never { throw Error('Choose an original OpenStudio feedback file up to 1 KiB.') }

// Match Studio's 30-minute editing window. A point is a whole second
// within the song. End points are exclusive and can equal the full length.
const limit = 30 * 60
function validSecond(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= limit
}

function timingOnly(value: unknown): Timing {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  const { start, end } = value as Timing
  if (!validSecond(start) || start >= limit || Object.keys(value).length !== (end === undefined ? 1 : 2)) invalid()
  if (end === undefined) return { start }
  if (!validSecond(end) || end <= start) invalid()
  return { start, end }
}

export function timeLabel(n: number) {
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0')
}
export function timeSummary({ start, end }: Timing) {
  return end === undefined ? timeLabel(start) : timeLabel(start) + '–' + timeLabel(end)
}

function seconds(input: string) {
  if (/^[0-9]{1,4}$/.test(input)) return Number(input)
  const parts = /^([0-9]{1,2}):([0-5][0-9])$/.exec(input)
  return parts ? Number(parts[1]) * 60 + Number(parts[2]) : NaN
}

export function readTiming(from: string, to?: string): Timing | null {
  const start = seconds(from)
  if (!validSecond(start) || start >= limit) return null
  if (to === undefined) return { start }
  const end = seconds(to)
  return validSecond(end) && start < end ? { start, end } : null
}

// Only the creator's own reviewed, already validated public link is used.
// The response cannot provide a URL. The range end is displayed separately.
export function startLink(source: Release, timing: Timing) {
  const { link } = metadata(source)
  const { start } = timingOnly(timing)
  const url = new URL(link)
  if (!['youtube.com', 'www.youtube.com', 'youtu.be'].includes(url.hostname)) return null
  url.searchParams.set('t', start + 's')
  return url.toString()
}

export function byTime(rows: Response[]) {
  return rows.slice().sort((a, b) => (a.timing?.start ?? limit) - (b.timing?.start ?? limit))
}

function decode(value: unknown): Response {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  const { kit, id, section, strength, suggestion, timing } = value as Response
  if (Object.keys(value).length !== (timing === undefined ? 5 : 6)) invalid()
  if (typeof kit !== 'string' || !/^[a-f0-9]{64}$/.test(kit) ||
      typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id) ||
      !sections.includes(section) || !strengths.includes(strength) || !suggestions.includes(suggestion)) invalid()
  return { kit, id, section, strength, suggestion, ...(timing !== undefined && { timing: timingOnly(timing) }) }
}

function encode(response: Response) {
  return JSON.stringify({ format:'openstudio-feedback', version:response.timing ? 2 : 1, response }, null, 2) + '\n'
}

export function makeFeedback(kit: string, choices: Feedback, consent: boolean) {
  if (!consent) throw Error('Review your choices and confirm before exporting.')
  const { section, strength, suggestion, timing } = choices
  return encode(decode({ kit, id:crypto.randomUUID(), section, strength, suggestion,
    ...(timing !== undefined && { timing }) }))
}

export function parseFeedback(raw: string, kit: string) {
  if (!raw || raw.length > feedbackBytes || new TextEncoder().encode(raw).length > feedbackBytes) invalid()
  let value
  try { value = JSON.parse(raw) } catch { invalid() }
  if (value?.format !== 'openstudio-feedback' || (value.version !== 1 && value.version !== 2)) invalid()
  const reply = decode(value.response)
  // The timing field selects the canonical serializer. This also rejects duplicate properties
  // and hidden data on the envelope that would vanish after JSON.parse.
  if (raw !== encode(reply)) invalid()
  if (reply.kit !== kit) throw Error('This feedback belongs to a different release kit. Check the saved details.')
  return reply
}

export function addResponse(inbox: Response[], item: Response) {
  const reply = decode(item)
  if (inbox.some(row => row.id === reply.id)) throw Error('This feedback file is already saved.')
  if (inbox.length >= inboxLimit || inbox.filter(row => row.kit === reply.kit).length >= perRelease)
    throw Error('Feedback full. Delete a response or clear saved feedback in Safety.')
  return [reply, ...inbox]
}

export function restoreInbox(raw: string | null): Response[] {
  if (raw === null) return []
  try {
    if (!raw || raw.length > 64 * 1024) invalid()
    const items: unknown = JSON.parse(raw)
    if (!Array.isArray(items) || items.length > inboxLimit) invalid()
    return items.reduceRight<Response[]>((rows, item) => addResponse(rows, item), [])
  } catch { throw Error('Cannot read saved feedback. Check browser storage or clear feedback in Safety.') }
}
