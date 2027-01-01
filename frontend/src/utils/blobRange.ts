// Read only the requested range. Slices of a user File are never kept as sources.
export async function readBytes(blob: Blob, offset: number, count: number, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (offset < 0 || count < 0 || offset + count > blob.size) throw Error('Unexpected end of audio or project file.')
  const bytes = new Uint8Array(await blob.slice(offset, offset + count).arrayBuffer())
  signal?.throwIfAborted()
  if (bytes.length !== count) throw Error('The selected file stopped reading. Select the original and retry.')
  return bytes
}
