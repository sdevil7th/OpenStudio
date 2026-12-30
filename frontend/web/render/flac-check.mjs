// Local interoperability check. Run with Node 26 LTS and an existing FFmpeg.
// No downloads, files or live audio. Encoded data and decoded PCM use pipes.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { flacBound, flacWriter } from './flac.ts'

const ffmpeg = process.env.FFMPEG ?? 'ffmpeg'
const flags = depth => [
  '-v','error','-xerror','-err_detect','crccheck+explode',
  '-f','flac','-i','pipe:0','-f','s'+depth+'le','pipe:1',
]

function decode(input,depth,size) {
  return spawnSync(ffmpeg,flags(depth),{input,maxBuffer:Math.max(65536,size+4096)})
}

function encode(pcm,rate,depth,channels) {
  const stride = depth/8*channels
  const output = []
  const encoder = flacWriter(rate,channels,depth,pcm.length/stride,part => output.push(Buffer.from(part)))
  const page = stride * 3239
  for (let start=0; start<pcm.length; start+=page) encoder.push(pcm.subarray(start,start+page))
  encoder.finish()
  return Buffer.concat(output)
}

let checked = 0, rawBytes = 0, encodedBytes = 0
for (const rate of [32000,44100,48000,88200,96000]) {
  for (const depth of [16,24]) for (const channels of [1,2]) {
    // Include short and final partial frames, all-zero and full-scale samples,
    // white noise, a stepped ramp, constant blocks and near-silent transients.
    for (const frames of [1,2,3,15,16,255,256,257,4095,4096,4097,16385,65537]) {
      const width = depth/8, max = 2**(depth-1)
      const pcm = Buffer.alloc(frames * channels * width)
      let random = 513
      for (let i=0; i<frames; i++) for (let ch=0; ch<channels; ch++) {
        const j = i%4096
        random = (Math.imul(random,1664525)+1013904223) >>> 0
        const value = [
          j===0 ? -max : j===1 ? max-1 : Math.round(.87*max*Math.sin(.01*i+ch)),
          ch ? 0 : -max,
          (random >>> (32-depth)) - max,
          j===2047 ? max-1 : 0,
          (random >>> 26) - 32,
          -30000 + 7*j,
          0,
        ][Math.floor(i/4096)%7]
        pcm.writeIntLE(value,(i*channels+ch)*width,width)
      }
      const data = encode(pcm,rate,depth,channels)
      assert.ok(data.length <= flacBound(frames,channels,depth))
      const result = decode(data,depth,pcm.length)
      if (result.error) throw result.error
      assert.equal(result.status,0,result.stderr.toString())
      assert.ok(result.stdout.equals(pcm),'PCM mismatch at '+[rate,channels,depth,frames])
      checked++
      rawBytes += pcm.length
      encodedBytes += data.length
    }
  }
}
console.log({checked,rawBytes,encodedBytes})

const broken = encode(Buffer.alloc(4096*6),48000,24,2)
broken[broken.length-1] ^= 1
const rejected = decode(broken,24,4096*6)
if (rejected.error) throw rejected.error
assert.notEqual(rejected.status,0,'FFmpeg should reject a damaged frame CRC')
console.log('Corrupt frame rejected by FFmpeg')

// Optional full session. Keep both directions bounded with pipe backpressure.
// This exercises frame numbers above 2,047 without storing a gigabyte fixture.
if (process.argv.includes('--long')) {
  const source = createHash('sha256'), sink = createHash('sha256')
  const rate = 96000, frames = 1800 * rate
  const pcm = Buffer.alloc(16384*6)
  let seed = 83
  for (let i=0; i<pcm.length/3; i++) {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0
    pcm.writeIntLE(i<16000 ? ((seed>>>8)-8388608) : Math.floor(6000000*Math.sin(i*.05)),i*3,3)
  }
  let bytes = 0, compressed = 0, largest = 0, packets = 0, drain = false
  const proc = spawn(ffmpeg,flags(24),{stdio:['pipe','pipe','inherit']})
  const wait = once(proc,'close')
  proc.stdout.on('data',chunk => { bytes += chunk.length; sink.update(chunk) })
  const encoder = flacWriter(rate,2,24,frames,b => {
    compressed += b.length
    packets++
    largest = Math.max(largest,b.length)
    if (!proc.stdin.write(Buffer.from(b))) drain = true
  })
  try {
    for (let pos=0; pos<frames; pos+=16384) {
      const part = pcm.subarray(0,Math.min(frames-pos,16384)*6)
      source.update(part)
      encoder.push(part)
      if (drain) {
        drain = false
        await once(proc.stdin,'drain')
      }
    }
    encoder.finish()
    proc.stdin.end()
    const [code] = await wait
    assert.equal(code,0)
    assert.equal(bytes,frames*6)
    assert.ok(compressed <= flacBound(frames,2,24))
    assert.ok(largest <= 128*1024)
    const raw = source.digest('hex'), decoded = sink.digest('hex')
    assert.equal(decoded,raw)
    console.log({rate,frames,bytes,compressed,packets,largest,raw,decoded})
  } finally {
    if (proc.exitCode === null) proc.kill()
  }
}
