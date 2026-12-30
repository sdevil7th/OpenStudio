import type { Storage } from './revision'

// Protocol prototypes only. The caller must supply a private, already-authorized
// provider session. No token, raw fetch or signing key belongs in the editor.
type Scope =
  | { provider: 'dropbox'; account: string }
  | { provider: 'huggingface'; account: string; bucket: string }

type Grant = Scope & {
  privateAppSpace: boolean
  projectStorageAllowed: boolean
  hardFreeLimit: boolean
}

type Request =
  | { provider: 'dropbox'; operation: 'filesDownload'; path: string; maxBytes: number }
  | { provider: 'dropbox'; operation: 'filesUpload'; path: string; contents: Blob;
      mode: 'add'; autorename: false; strict_conflict: true }
  | { provider: 'huggingface'; operation: 'GetObject'; Bucket: string; Key: string; maxBytes: number }
  | { provider: 'huggingface'; operation: 'PutObject'; Bucket: string; Key: string; Body: Blob; IfNoneMatch: '*' }

interface Transport {
  // Pin requests to the same verified provider session. Never silently switch
  // accounts or follow a redirect carrying private authorization headers.
  inspect(signal?: AbortSignal): Promise<Grant>
  execute(request: Request, signal?: AbortSignal): Promise<Blob | null>
}

const resource = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/
const pathPattern = /^(objects|revisions)\/[a-f0-9]{64}$/

export function developmentStorage(destination: Scope, transport: Transport): Storage {
  const scope = { ...destination }
  if (!scope.account || (scope.provider === 'huggingface' &&
      (!resource.test(scope.account) || !resource.test(scope.bucket)))) throw Error('Invalid destination.')

  async function authorize(path: string, signal?: AbortSignal) {
    if (!pathPattern.test(path)) throw Error('Invalid storage key.')
    signal?.throwIfAborted()
    const grant = await transport.inspect(signal)
    if (!grant.privateAppSpace || !grant.projectStorageAllowed || !grant.hardFreeLimit ||
        grant.account !== scope.account || grant.provider !== scope.provider ||
        (scope.provider === 'huggingface' && (grant.provider !== 'huggingface' || grant.bucket !== scope.bucket)))
      throw Error('Storage access or eligibility changed. Kept the local copy.')
    signal?.throwIfAborted()
    return 'openstudio/v1/' + path
  }

  return {
    async read(path, maxBytes, signal) {
      const key = await authorize(path, signal)
      return transport.execute(scope.provider === 'dropbox'
        ? { provider: 'dropbox', operation: 'filesDownload', path: '/' + key, maxBytes }
        : { provider: 'huggingface', operation: 'GetObject', Bucket: scope.bucket, Key: key, maxBytes }, signal)
    },
    async create(path, data, signal) {
      const key = await authorize(path, signal)
      await transport.execute(scope.provider === 'dropbox'
        ? { provider: 'dropbox', operation: 'filesUpload', path: '/' + key, contents: data,
            mode: 'add', autorename: false, strict_conflict: true }
        : { provider: 'huggingface', operation: 'PutObject', Bucket: scope.bucket, Key: key,
            Body: data, IfNoneMatch: '*' }, signal)
    },
  }
}
