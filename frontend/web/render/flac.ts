import type { OutputRate } from './rate'

// RFC 9639 §§8.2 and 9. Fixed-size frames, independent mono/stereo planes.
// No decoder or external runtime is shipped. STREAMINFO's optional MD5 and
// unknown byte sizes stay zero. Both the header and frame carry their CRC.
const block = 4096
const rateCodes: Record<OutputRate,number> = {32000:8,44100:9,48000:10,88200:1,96000:11}

export function flacBound(frames: number, channels: number, depth: number) {
  // Never choose a longer subframe than verbatim. At most 4 bytes for a
  // frame number, 2 for short-block length, 2 subframe headers, and both CRCs.
  return 42 + frames * channels * (depth / 8) + Math.ceil(frames / block) * 15
}

function header(rate: OutputRate, channels: number, depth: number, frames: number) {
  const data = new Uint8Array(42)
  const view = new DataView(data.buffer)
  data.set([0x66,0x4c,0x61,0x43,0x80,0,0,34])
  view.setUint16(8,block)
  view.setUint16(10,block)
  view.setUint32(18,(rate << 12) | ((channels-1) << 9) | ((depth-1) << 4))
  view.setUint32(22,frames)
  return data
}

const crcTable = Uint16Array.from({length:256},(_,i)=>{
  let c = i << 8
  for (let k = 0; k < 8; k++) c = (c << 1) ^ (c & 0x8000 ? 0x8005 : 0)
  return c
})

function frameHeader(data: Uint8Array, index: number, samples: number, rate: OutputRate, channels: number, depth: number) {
  data[0] = 0xff
  data[1] = 0xf8
  data[2] = (samples === block ? 0xc0 : samples <= 256 ? 0x60 : 0x70) | rateCodes[rate]
  data[3] = (channels - 1) << 4 | (depth === 16 ? 8 : 12)
  let p = 4
  // The project length limit takes at most three UTF-8-style number bytes.
  if (index < 128) data[p++] = index
  else {
    if (index >= 2048) {
      data[p++] = 0xe0 | (index >>> 12)
      data[p++] = 0x80 | ((index >>> 6) & 63)
    } else data[p++] = 0xc0 | (index >>> 6)
    data[p++] = 0x80 | (index & 63)
  }
  if (samples !== block) {
    if (samples > 256) data[p++] = (samples - 1) >>> 8
    data[p++] = samples - 1
  }
  let crc = 0
  for (let i = 0; i < p; i++) {
    crc ^= data[i]
    for (let j = 0; j < 8; j++) crc = (crc << 1) ^ (crc & 128 ? 7 : 0)
  }
  data[p] = crc
  return (p+1) * 8
}

class Bits {
  data = new Uint8Array(block * 6 + 20)
  position = 0

  // Up to 24 new bits plus 7 existing bits fit in a 32-bit word. A frame
  // starts zero-filled so a unary quotient is emitted by advancing position.
  put(value: number, width: number) {
    const offset = this.position >>> 3
    const bits = (value & ((1 << width) - 1)) << (32 - width - (this.position & 7))
    this.data[offset] |= bits >>> 24
    this.data[offset+1] = bits >>> 16
    this.data[offset+2] = bits >>> 8
    this.data[offset+3] = bits
    this.position += width
  }

  finish() {
    const end = (this.position + 7) >>> 3
    if (end + 2 > this.data.length) throw Error('FLAC frame exceeded the PCM bound.')
    let c = 0
    for (let i = 0; i < end; i++) c = ((c << 8) & 65535) ^ crcTable[(c >>> 8) ^ this.data[i]]
    this.data[end] = c >>> 8
    this.data[end+1] = c
    return this.data.subarray(0,end+2)
  }
}

// Fixed predictors of orders 0, 1 and 2 suffice for a bounded quick encoder.
// Choose by total absolute residual, then check the exact Rice bit count
// against verbatim before writing anything. Even an isolated full-scale jump
// in near-silence cannot create an oversized unary word or grow scratch space.
function subframe(bits: Bits, x: Int32Array, n: number, depth: number, residual: Uint32Array) {
  let level = Math.abs(x[0]), slope = 0, curve = 0, previous = 0
  for (let i = 1; i < n; i++) {
    level += Math.abs(x[i])
    const step = x[i] - x[i-1]
    slope += Math.abs(step)
    if (i > 1) curve += Math.abs(step - previous)
    previous = step
  }
  if (!slope) {
    bits.put(0,8)
    bits.put(x[0],depth)
    return
  }
  const order = n > 2 && curve < Math.min(slope,level) ? 2 : slope < level ? 1 : 0
  let sum = 0
  for (let i = order; i < n; i++) {
    const d = order === 0 ? x[i] : order === 1 ? x[i] - x[i-1] : x[i] - 2*x[i-1] + x[i-2]
    sum += residual[i] = (d << 1) ^ (d >> 31)
  }
  const rice = Math.max(0,Math.min(14,Math.floor(Math.log2(1 + sum / (n-order)))))
  let cost = order * depth + 10 + (n-order) * (rice + 1)
  for (let i = order; i < n; i++) cost += residual[i] >>> rice
  if (cost >= n * depth) {
    bits.put(2,8)
    for (let i = 0; i < n; i++) bits.put(x[i],depth)
    return
  }
  bits.put(16 | (order << 1),8)
  for (let i = 0; i < order; i++) bits.put(x[i],depth)
  bits.put(rice,10) // Rice method 0, partition order 0 and a 4-bit parameter
  const top = 1 << rice
  for (let i = order; i < n; i++) {
    bits.position += residual[i] >>> rice
    bits.put(top | residual[i],rice+1)
  }
}

// Accept the exact same interleaved signed PCM pages used by the WAV writer.
// One block plus scratch space and a bounded output packet. append consumes
// synchronously and copies each byte window into the finished Blob.
export function flacWriter(rate: OutputRate, channels: 1|2, depth: number, frames: number,
  append: (bytes: Uint8Array<ArrayBuffer>) => void) {
  if (!rateCodes[rate] || ![1,2].includes(channels) || ![16,24].includes(depth) ||
      !Number.isSafeInteger(frames) || frames < 1 || frames > 65536 * block)
    throw Error('Unsupported FLAC encoding.')
  const planes = Array.from({length:channels},() => new Int32Array(block))
  const residual = new Uint32Array(block)
  const bits = new Bits()
  // Pack small frames (especially digital silence) into larger Blob slices.
  const packet = new Uint8Array(128 * 1024)
  const info = header(rate,channels,depth,frames)
  packet.set(info)
  let used = 0, index = 0, count = 0, pending = info.length, closed = false
  function flush() {
    bits.data.fill(0)
    bits.position = frameHeader(bits.data,index++,used,rate,channels,depth)
    for (const plane of planes) subframe(bits,plane,used,depth,residual)
    const data = bits.finish()
    if (pending + data.length > packet.length) {
      append(packet.subarray(0,pending))
      pending = 0
    }
    packet.set(data,pending)
    pending += data.length
    used = 0
  }
  function push(bytes: Uint8Array) {
    const stride = channels * depth / 8
    if (closed || bytes.length % stride || count + bytes.length / stride > frames) throw Error('Invalid FLAC input length.')
    count += bytes.length / stride
    for (let i = 0; i < bytes.length;) {
      for (let ch = 0; ch < channels; ch++) {
        const lo = bytes[i++] | (bytes[i++] << 8)
        planes[ch][used] = depth === 16 ? (lo << 16) >> 16 : ((lo | (bytes[i++] << 16)) << 8) >> 8
      }
      if (++used === block) flush()
    }
  }
  function finish() {
    if (closed || count !== frames) throw Error('Incomplete FLAC render.')
    if (used) flush()
    append(packet.subarray(0,pending))
    closed = true
  }
  return { push, finish }
}
