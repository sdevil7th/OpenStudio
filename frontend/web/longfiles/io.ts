// Read only the requested range. Slices of a user File are never kept as sources.
export async function readBytes(blob: Blob, offset: number, count: number, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (offset < 0 || count < 0 || offset + count > blob.size) throw Error('Unexpected end of audio or project file.')
  const bytes = new Uint8Array(await blob.slice(offset, offset + count).arrayBuffer())
  signal?.throwIfAborted()
  if (bytes.length !== count) throw Error('The selected file stopped reading. Select the original and retry.')
  return bytes
}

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
