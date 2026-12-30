// Optional local oracle. No runtime dependency or npm install in frontend.
// Pass a directory containing an isolated installation of onnxruntime-web.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

if (!process.argv[2]) throw Error('Pass the isolated reference directory containing node_modules.')
const requireRef = createRequire(resolve(process.argv[2], 'package.json'))
const ort = requireRef('onnxruntime-web')
ort.env.wasm.numThreads = 1
ort.env.wasm.proxy = false

const read = name => readFileSync(new URL(name, import.meta.url))
const model = read('../../../resources/models/basic_pitch_nmp.onnx')
const provenance = JSON.parse(read('../../../resources/models/basic_pitch_nmp.provenance.json').toString())
assert.equal(createHash('sha256').update(model).digest('hex'), provenance.sha256)
const module = new WebAssembly.Module(read('./pitch.wasm'))
assert.deepEqual(WebAssembly.Module.imports(module), [])
const engine = new WebAssembly.Instance(module).exports
engine._initialize()
const heap = engine.memory.buffer
new Uint8Array(heap, engine.modelData(), model.length).set(model)
engine.prepare()

const reference = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
const input = new Float32Array(heap, engine.waveform(), 43844)
const heads = [new Float32Array(heap, engine.notes(), 172 * 88), new Float32Array(heap, engine.onsets(), 172 * 88)]
try {
  for (const test of ['tone', 'noise', 'silence', 'impulse']) {
    let seed = 1
    for (let i = 0; i < input.length; ++i) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      if (test === 'impulse') input[i] = i === 22950 ? 0.75 : 0
      else if (test === 'tone') input[i] = i > 3500 && i < 30000 ? Math.sin(Math.PI * 2 * 440 * i / 22050) * 0.45 : 0
      else input[i] = test === 'noise' ? (seed / 2147483648 - 1) * 0.2 : 0
    }
    engine.infer()
    const result = await reference.run({ [reference.inputNames[0]]: new ort.Tensor('float32', input.slice(), [1, 43844, 1]) })
    for (const [head, actual] of heads.entries()) {
      const tensor = result['StatefulPartitionedCall:' + (head + 1)]
      assert.deepEqual(tensor.dims, [1, 172, 88])
      const expected = tensor.data
      let peak = 0, sum = 0
      for (let i = 0; i < actual.length; i++) {
        const difference = Math.abs(expected[i] - actual[i])
        peak = Math.max(peak, difference)
        sum += difference
      }
      const mean = sum / actual.length
      console.log(test, head ? 'onsets' : 'notes', { peak, mean })
      assert.ok(peak < 0.0001 && mean < 0.00001)
      tensor.dispose()
    }
    result['StatefulPartitionedCall:0'].dispose()
    assert.equal(engine.memory.buffer, heap)
  }
} finally {
  await reference.release()
}
