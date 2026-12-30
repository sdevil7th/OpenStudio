import {versionKey} from '../releaseVersions'
import {feedbackKey, mayReply} from './feedback'
import {libraryKey, previewKey, restoreLibrary, type Library, type Preview, type Release} from './releases'
import {splitKey} from './splits'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const keys = [versionKey, splitKey, feedbackKey, libraryKey, previewKey]
export const artistSnapshot = (storage: Store) => keys.map(key => storage.getItem(key))
export class ArtistConflict extends Error {}

// The editor holds a workspace lock. Preview, Discover, listener feedback and
// Safety also serialize their final compare and write on this profile.
export async function writeArtist<T>(action: () => T) {
  return navigator.locks.request('openstudio-artist-writer', {ifAvailable:true}, lock => {
    if (!lock) throw new ArtistConflict('Another window is saving. Review your changes and try again.')
    return action()
  })
}

export function checkPreview(storage: Store, expected: string | null | undefined) {
  if (expected === undefined || storage.getItem(previewKey) !== expected)
    throw new ArtistConflict('This release changed. Review the latest preview before saving.')
}

export function commitPreview(storage: Store, expected: string | null | undefined, next: Preview | null) {
  const raw = next && JSON.stringify(next)
  checkPreview(storage, expected)
  if (raw === null) storage.removeItem(previewKey)
  else storage.setItem(previewKey, raw)
  return raw
}

// Confirm the entire deletion set before touching its first key. A storage
// failure partway through still needs explicit retry, never a silent replay.
export function eraseArtist(storage: Store, expected: string | null | undefined, snapshot: readonly (string | null)[]) {
  checkPreview(storage, expected)
  if (snapshot.length !== keys.length || keys.some((key, i) => storage.getItem(key) !== snapshot[i]))
    throw new ArtistConflict('Artist data changed. Review the latest data before confirming deletion again.')
  for (const key of keys) storage.removeItem(key)
}

export function currentLibrary(storage: Store, expected: Library) {
  const value=restoreLibrary(storage.getItem(libraryKey))
  if(JSON.stringify(value)!==JSON.stringify(expected))
    throw new ArtistConflict('Library changed. Review it before trying again.')
  return value
}

export function visibleKit(storage: Store, release: Release) {
  if(!mayReply(restoreLibrary(storage.getItem(libraryKey)),release))
    throw new ArtistConflict('This release changed or is no longer visible. Check Discover and Safety.')
}

export function checkFeedback(storage: Store, expected: string|null) {
  if(storage.getItem(feedbackKey)!==expected)
    throw new ArtistConflict('Feedback changed. Review the inbox before trying again.')
}
