import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const [wasm, native] = process.argv.slice(2)
const bytes = readFileSync(wasm)
const module = new WebAssembly.Module(bytes)
assert.deepEqual(WebAssembly.Module.imports(module), [], 'requires host imports')
const { memory, _initialize, restart, process: render } = new WebAssembly.Instance(module).exports
_initialize()
const initialBytes = memory.buffer.byteLength
const frames = 4096

function probe(note, rate, pedal, quantum) {
  restart()
  const output = new Float32Array(frames)
  for (let at = 0; at < frames; at += quantum) {
    const count = Math.min(frames - at, quantum)
    const address = render(note, rate, count, pedal)
    assert.ok(address > 0)
    output.set(new Float32Array(memory.buffer, address, count), at)
  }
  return output
}

let cases = 0, maxSampleDifference = 0
for (const rate of [44100, 48000]) {
  // Map 2 identifies a kick, snare and pedal-sensitive hat.
  for (const [note, pedal] of [[36, 0], [38, 0], [7, 0], [7, 1]]) {
    const reference = execFileSync(native, [note, rate, pedal].map(String))
    assert.equal(reference.byteLength, frames * 4)
    const regular = probe(note, rate, pedal, 128)
    assert.deepEqual(probe(note, rate, pedal, 127), regular, 'block boundary changed output')
    assert.ok(regular.some(value => Math.abs(value) > 0.01), 'unexpected silence')
    for (let i = 0; i < frames; i++) {
      assert.ok(Number.isFinite(regular[i]) && Math.abs(regular[i]) < 2)
      maxSampleDifference = Math.max(maxSampleDifference, Math.abs(regular[i] - reference.readFloatLE(i * 4)))
    }
    cases++
  }
}
assert.ok(maxSampleDifference < 0.00001, 'native and wasm diverged')
assert.notDeepEqual(probe(7, 48000, 0, 128), probe(7, 48000, 1, 128))
assert.ok(probe(0, 48000, 0, 128).every(value => value === 0), 'unassigned note made sound')
assert.equal(render(36, 48000, 1025, 0), 0)
assert.equal(render(36, 0, 128, 0), 0)
assert.equal(render(128, 48000, 128, 0), 0)
assert.equal(memory.buffer.byteLength, initialBytes)
console.log(JSON.stringify({
  status: 'pass', cases, frames, wasmBytes: bytes.length, hostImports: 0,
  maxSampleDifference, partitionError: 0, audioQuality: 'not_asserted',
}))
