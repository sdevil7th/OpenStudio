import type { Grant } from '../folder'
import { importCode, newCode } from '../private'
import { account, local, type Authorization } from './auth'
import type { Destination } from './transport'

const prefix = 'oslib1-'
const pointer = 'new-session-default'
const cacheKey = (auth: Authorization) => auth.id + '/new-sessions'
type Defaults = { auth: Authorization; owner?: string; key: CryptoKey; cleanup: boolean; follow: boolean }
export type Enrollment = { auth: Authorization; owner?: string; cleanup: boolean; reserved?: Destination; destination?: Destination }

export const newLibraryCode = () => prefix + newCode()
// Record this hint only after successfully opening a project with this code.
// The derived AES key alone cannot distinguish older project and library keys.
export const recoveryKind = (code:string) => code.startsWith(prefix) ? 'library' : 'project'

// Library keys never travel in an archive, URL, remote marker or user profile.
// Use a separate AES key for each immutable provider destination. A per-project
// key obtained from a bookmark cannot decrypt any other project.
export async function libraryKey(code: string) {
  if (!code.startsWith(prefix)) throw Error('Enter the full library recovery code.')
  const body = code.slice(prefix.length)
  if (!/^[A-Za-z0-9_-]{43}$/.test(body)) throw Error('Invalid library recovery code.')
  const base = body.replace(/-/g, '+').replace(/_/g, '/') + '='
  const raw = atob(base)
  if (btoa(raw) !== base) throw Error('Invalid library recovery code.')
  return crypto.subtle.importKey('raw', Uint8Array.from(raw, c => c.charCodeAt(0)), 'HKDF', false, ['deriveKey'])
}

export function projectKey(root: CryptoKey, provider: Authorization['provider'], dest: Destination) {
  const utf8 = new TextEncoder()
  return crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: utf8.encode('OpenStudio auto projects v1'),
    info: utf8.encode(JSON.stringify([provider, dest.owner, dest.id])),
  }, root, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function recoveryKey(code: string, provider: Authorization['provider'], dest: Destination) {
  return code.startsWith(prefix) ? projectKey(await libraryKey(code), provider, dest) : importCode(code)
}

async function signedIn(auth: Authorization) {
  const login = await account(auth.provider)
  return login?.auth.id === auth.id && !login.ticket
}

export async function readDefault() {
  const auth = await local<Authorization>('account', pointer)
  if (!auth) return
  const login=await account(auth.provider)
  if (!login || login.ticket || login.auth.id!==auth.id) return
  const record = await local<Defaults>('cache', cacheKey(auth))
  if (record?.auth.id === auth.id && record.auth.provider === auth.provider) return {...record,owner:login.owner}
}

// The preference belongs to a specific login. Sign-out atomically clears the
// account and its key cache. A fresh login never inherits the previous opt-in.
export async function configureDefault(auth: Authorization, options?: Omit<Defaults, 'auth'>) {
  const prior = await local<Authorization>('account', pointer)
  if (!options) {
    if (prior?.id === auth.id) await local('account', pointer, null)
    await local('cache', cacheKey(auth), null)
    return
  }
  if (options.key.algorithm.name !== 'HKDF' || options.key.extractable || !await signedIn(auth))
    throw Error('Reconnect this account before setting a default.')
  await local<Defaults>('cache', cacheKey(auth), { ...options, auth })
  await local('account', pointer, auth)
  if (prior && prior.id !== auth.id) await local('cache', cacheKey(prior), null).catch(() => {})
}

export function queueProject(project: string, defaults: Defaults): Grant {
  const { auth, cleanup, follow, key } = defaults
  return { project, key, recoveryKind:'library', provider:auth.provider, follow, directory:null, copies:[], audit:[],
    enroll:{ auth, owner:defaults.owner, cleanup:auth.provider==='google' && cleanup } }
}
