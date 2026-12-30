// Only the Android APK injects this private, main-frame message channel. It
// forwards ciphertext and provider acknowledgements, never paths or keys.
interface FolderChannel {
  postMessage(value: string): void
  onmessage: ((event: MessageEvent<string>) => void) | null
}
declare global { interface Window { OpenStudioFolder?: FolderChannel } }

export function hasAndroidFolder() {
  return typeof window !== 'undefined' && window.location.origin === 'https://appassets.androidplatform.net'
    && !!window.OpenStudioFolder
}

const pending = new Map<string, (status: string) => void>()

// Keep each acknowledgement bound to exactly one request. A timed-out reply
// from a provider must not complete a subsequent transfer or disconnect.
export function folderRequest(token: string, command: string) {
  const channel = hasAndroidFolder() && window.OpenStudioFolder
  if (!channel) return Promise.reject(Error('Android folder access unavailable.'))
  const id = crypto.randomUUID()
  return new Promise<string>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      pending.delete(id)
      reject(Error('Folder unavailable. Try again.'))
    }, 180000)
    pending.set(id, result => {
      window.clearTimeout(timeout)
      pending.delete(id)
      resolve(result)
    })
    channel.onmessage = ({ data }) => {
      if (typeof data !== 'string' || data.length > 64 || data[36] !== ':') return
      pending.get(data.slice(0, 36))?.(data.slice(37))
    }
    try { channel.postMessage(id + ':' + token + ':' + command) }
    catch (error) {
      pending.delete(id)
      window.clearTimeout(timeout)
      reject(error)
    }
  })
}

export async function releaseFolder(token: string) {
  if (await folderRequest(token, 'disconnect') !== 'ok') throw Error('Could not release the folder. Retry disconnect.')
}
