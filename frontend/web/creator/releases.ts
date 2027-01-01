export const previewKey = 'openstudio.artist-preview.v1'
export type Release = { artist: string; title: string; link: string; credits?: string; tags?: string }
export type Preview = Release & { published: boolean; following: boolean; blocked: boolean; reported: boolean }
export type Action = 'follow' | 'block' | 'report' | 'unpublish'

// Only public-facing track URL shapes. Never fetch, embed or navigate to a supplied URL.
// A local preview cannot determine the actual audience settings of a remote track.
export function releasePreview(draft: Release, previous: Preview | null): Preview {
  const artist = field(draft?.artist, 60, 'artist name')
  const title = field(draft.title, 100, 'release title')
  const link = field(draft.link, 256, 'public listening link')
  const credits = draft.credits === undefined || draft.credits === '' ? '' : field(draft.credits, 240, 'credits')
  const tags = draft.tags === undefined || draft.tags === '' ? '' : field(draft.tags, 96, 'tags')
  const soundCloud = /^https:\/\/(?:www\.)?soundcloud\.com\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/?$/
  const youTube = /^https:\/\/(?:(?:www\.)?youtube\.com\/watch\?v=|youtu\.be\/)[\w-]{11}$/
  if (link.length > 256 || !(soundCloud.test(link) || youTube.test(link)))
    throw Error('Use a SoundCloud track or YouTube video URL without private codes or tracking parameters.')
  const sameArtist = previous?.artist === artist
  return {
    artist, title, link, ...(credits && { credits }), ...(tags && { tags }), published: true,
    following: sameArtist && previous.following,
    blocked: sameArtist && previous.blocked,
    reported: sameArtist && previous.title === title && previous.link === link && previous.reported,
  }
}

export function updatePreview(preview: Preview, action: Action): Preview {
  if (action === 'unpublish') return { ...preview, published: false }
  if (!preview.published) return preview
  if (action === 'block') return { ...preview, blocked: !preview.blocked, following: false }
  if (preview.blocked) return preview
  if (action === 'follow') return { ...preview, following: !preview.following }
  return { ...preview, reported: true }
}

export function restorePreview(raw: string | null): Preview | null {
  if (!raw) return null
  if (raw.length > 4096) throw Error('Invalid preview size.')
  const item = JSON.parse(raw)
  const safe = releasePreview(item, null)
  if (![item.published, item.blocked, item.following, item.reported].every(value => typeof value === 'boolean'))
    throw Error('Invalid preview state.')
  return { ...safe, published: item.published, blocked: item.blocked,
    following: !item.blocked && item.following, reported: item.reported }
}

function field(value: unknown, max: number, name: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(value))
    throw Error('Use a single line for ' + name + ' (up to ' + max + ' characters).')
  const normalized = value.trim().normalize('NFC')
  if (normalized.length > max) throw Error('Shorten the ' + name + '.')
  return normalized
}

// Only these public fields can cross the device boundary, including on re-export.
export function metadata(source: Release): Release {
  const { artist, title, link, credits, tags } = releasePreview(source, null)
  return { artist, title, link, ...(credits && { credits }), ...(tags && { tags }) }
}

export const kitLimit = 8192
export function makeKit(source: Preview, consent: boolean) {
  if (!consent || !source.published || source.blocked) throw Error('Review your release and confirm permission first.')
  return kitContent(source)
}

export function kitContent(source: Release) {
  return JSON.stringify({ format: 'openstudio-release', version: 1, release: metadata(source) }, null, 2) + '\n'
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readMetadata(value: unknown): Release {
  if (!object(value) || Object.keys(value).some(k => !['artist', 'title', 'link', 'credits', 'tags'].includes(k)))
    throw Error('Unexpected release fields.')
  return metadata(value as Release)
}

export function parseKit(raw: string) {
  if (raw.length > kitLimit || new TextEncoder().encode(raw).length > kitLimit) throw Error('Choose a release kit up to 8 KiB.')
  const kit: unknown = JSON.parse(raw)
  if (!object(kit) || kit.format !== 'openstudio-release' || kit.version !== 1 || Object.keys(kit).length !== 3)
    throw Error('Expected an OpenStudio release kit, version 1.')
  return readMetadata(kit.release)
}

export const reports = ['Spam', 'Harassment', 'Rights concern', 'Misleading link', 'Other'] as const
export type Reason = typeof reports[number]
// Private preferences belong to one imported link, never the shared kit.
export type FollowChoice = 'normal' | 'include' | 'exclude'
export type Item = { release: Release; saved: boolean; comments: string[]; report: Reason | null
  follow?: Exclude<FollowChoice, 'normal'>; hidden?: true }
export type Library = { items: Item[]; follows: string[]; blocks: string[] }
export const libraryKey = 'openstudio.artist-library.v1'
export const emptyLibrary = (): Library => ({ items: [], follows: [], blocks: [] })
export const artistId = (name: string) => name.trim().normalize('NFKC').toLowerCase()

const maxReleases = 50
const maxComments = 20
const maxCommentLength = 280
export function restoreLibrary(raw: string | null): Library {
  if (!raw) return emptyLibrary()
  if (raw.length > 750_000) throw Error('Invalid local library size.')
  const data: unknown = JSON.parse(raw)
  if (!object(data) || !Array.isArray(data.items) || data.items.length > maxReleases) throw Error('Invalid library.')
  const ids = new Set<string>()
  const items = data.items.map((item: unknown): Item => {
    if (!object(item) || typeof item.saved !== 'boolean' || !Array.isArray(item.comments)
        || (item.follow !== undefined && item.follow !== 'include' && item.follow !== 'exclude')
        || (item.hidden !== undefined && item.hidden !== true)
        || item.comments.length > maxComments || !(item.report === null || reports.some(r => r === item.report)))
      throw Error('Invalid library entry.')
    const release = readMetadata(item.release)
    if (ids.has(release.link)) throw Error('Duplicate entry.')
    ids.add(release.link)
    return { release, saved: item.saved, report: item.report as Reason | null,
      comments: item.comments.map(c => field(c, maxCommentLength, 'comment')),
      ...(item.follow && { follow: item.follow }), ...(item.hidden && { hidden: true }) }
  })
  function names(input: unknown) {
    if (!Array.isArray(input) || input.length > maxReleases) throw Error('Invalid artist list.')
    return [...new Set(input.map(name => artistId(field(name, 1200, 'artist'))))]
  }
  const blocks = names(data.blocks)
  const follows = names(data.follows).filter(id => !blocks.includes(id))
  return { items, follows, blocks }
}

export type Change =
  | { type: 'import'; release: Release }
  | { type: 'block' | 'unblock' | 'follow'; artist: string }
  | { type: 'report'; link: string; reason: Reason }
  | { type: 'restore' | 'remove' | 'playlist' | 'hide' | 'unhide'; link: string }
  | { type: 'follow-link'; link: string; choice: FollowChoice }
  | { type: 'comment'; link: string; text: string }
  | { type: 'delete-comment'; link: string; index: number }

export function updateLibrary(lib: Library, change: Change): Library {
  if (change.type === 'import') {
    const release = metadata(change.release)
    if (lib.blocks.includes(artistId(release.artist))) throw Error('This artist is blocked on this device.')
    if (lib.items.some(i => i.release.link === release.link)) throw Error('You already have this link in your library.')
    if (lib.items.length >= maxReleases) throw Error('Library full. Remove a release before importing another.')
    const item = { release, saved: false, report: null, comments: [] }
    return { ...lib, items: [item, ...lib.items] }
  }
  if ('artist' in change) {
    const id = artistId(field(change.artist, 1200, 'artist'))
    const without = (entries: string[]) => entries.filter(value => value !== id)
    if (change.type === 'unblock') return { ...lib, blocks: without(lib.blocks) }
    if (!lib.items.some(i => artistId(i.release.artist) === id)) throw Error('Artist not found.')
    if (lib.blocks.includes(id)) return lib
    if (change.type === 'block') {
      if (lib.blocks.length >= maxReleases) throw Error('Block list full. Review the list in Safety.')
      return { ...lib, blocks: [id, ...lib.blocks], follows: without(lib.follows) }
    }
    return { ...lib, follows: lib.follows.includes(id) ? without(lib.follows) : [id, ...lib.follows] }
  }
  const item = lib.items.find(i => i.release.link === change.link)
  if (!item) throw Error('Release not found.')
  const replace = (patch: Partial<Item>) => {
    const next={...item,...patch}
    if(!next.hidden)delete next.hidden
    if(!next.follow)delete next.follow
    return { ...lib, items: lib.items.map(i => i === item ? next : i) }
  }
  if (change.type === 'remove') {
    const items = lib.items.filter(i => i !== item)
    return { ...lib, items, follows: lib.follows.filter(id => items.some(i => artistId(i.release.artist) === id)) }
  }
  if (change.type === 'restore') return replace({ report: null })
  if (change.type === 'unhide') return replace({ hidden: undefined })
  if (item.hidden || item.report || lib.blocks.includes(artistId(item.release.artist))) throw Error('This item is hidden.')
  if (change.type === 'hide') return replace({ hidden: true })
  if (change.type === 'follow-link') {
    const { choice } = change
    if (choice !== 'normal' && choice !== 'include' && choice !== 'exclude') throw Error('Invalid release follow choice.')
    return replace({ follow: choice === 'normal' ? undefined : choice })
  }
  if (change.type === 'report') {
    if (!reports.includes(change.reason)) throw Error('Select a report reason.')
    return replace({ report: change.reason })
  }
  if (change.type === 'playlist') return replace({ saved: !item.saved })
  if (change.type === 'comment') {
    if (item.comments.length >= maxComments) throw Error('Remove a comment to add more.')
    return replace({ comments: [...item.comments, field(change.text, maxCommentLength, 'comment')] })
  }
  if (change.type === 'delete-comment') return replace({ comments: item.comments.filter((_, index) => index !== change.index) })
  throw Error('Unknown library action.')
}

export type Filter = 'All' | 'Following' | 'Playlist'
export function discover(lib: Library, filter: Filter, query: string) {
  const match = query.trim().toLowerCase()
  return lib.items.filter(({ release, saved, report, hidden, follow }) => {
    const id = artistId(release.artist)
    if (hidden || report || lib.blocks.includes(id)) return false
    if (filter === 'Following' && (follow === 'exclude' || (!follow && !lib.follows.includes(id)))) return false
    if (filter === 'Playlist' && !saved) return false
    return [release.title, release.artist, release.credits, release.tags].join(' ').toLowerCase().includes(match)
  })
}
