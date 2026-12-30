export { readBytes } from '../../src/utils/blobRange.ts'

// File reads may complete in the same event loop turn. Yield even if all input is cached.
export function cooperate(signal?: AbortSignal) {
  let last = performance.now()
  return async () => {
    signal?.throwIfAborted()
    if (performance.now() - last < 12) return
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    signal?.throwIfAborted()
    last = performance.now()
  }
}
