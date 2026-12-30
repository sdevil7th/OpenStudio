import { RATE, type Sound } from '../session'

// The reactor fixes all dimensions, activation functions and routing. Reject
// extra config switches, even if a model has the expected number of weights.
const taps = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512]
const count = 13802
const lstmCount = 70
export type NamProfile = 'A1' | 'LSTM3'
export type AmpPeak = {input:number;output:number}
export type OfflineCapture = { profile:NamProfile; weights:Float32Array }
const maxBytes = 1024 * 1024
const incompatible = 'Choose a standard 16/8-channel A1 WaveNet .nam capture at 48 kHz.'
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

function layer(value: unknown, first: boolean) {
  return record(value) && Object.keys(value).length === 9 &&
    value.input_size === (first ? 1 : 16) && value.condition_size === 1 &&
    value.head_size === (first ? 8 : 1) && value.channels === (first ? 16 : 8) &&
    value.kernel_size === 3 && value.activation === 'Tanh' && value.gated === false &&
    value.head_bias === !first && Array.isArray(value.dilations) &&
    value.dilations.length === taps.length && taps.every((d, i) => (value.dilations as unknown[])[i] === d)
}

export function checkCapture(file: { name: string; size: number }) {
  if (!file.name.toLowerCase().endsWith('.nam') || file.size > maxBytes || file.size === 0)
    throw Error('Choose a .nam file up to 1 MiB.')
}

function parseFile(name: string, bytes: ArrayBuffer) {
  checkCapture({ name, size: bytes.byteLength })
  let model: unknown
  try { model = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  catch { throw Error('This capture is not valid UTF-8 JSON.') }
  return model
}

const validWeight=(x:number)=>Number.isFinite(x) && Math.abs(x)<=64
export function validLiveWeights(weights:unknown):weights is Float32Array {
  return weights instanceof Float32Array && weights.length===count && weights.every(validWeight)
}
function checkWeights(weights:unknown, expected:number) {
  if (!Array.isArray(weights) || weights.length !== expected || !weights.every(validWeight))
    throw Error('This capture contains invalid or unsupported weights.')
  return Float32Array.from(weights)
}

function waveNet(model:unknown) {
  if (!record(model) || model.architecture !== 'WaveNet' || model.version !== '0.5.0' ||
      (model.sample_rate !== undefined && model.sample_rate !== RATE)) throw Error(incompatible)
  const { config, weights } = model
  if (!record(config) || Object.keys(config).some(key => !['layers', 'head', 'head_scale'].includes(key)) ||
      config.head !== null || !Number.isFinite(config.head_scale) ||
      !Array.isArray(config.layers) || config.layers.length !== 2 ||
      !layer(config.layers[0], true) || !layer(config.layers[1], false)) throw Error(incompatible)
  return checkWeights(weights,count)
}

// Live monitoring accepts only the fixed A1 module with its timing check.
export function readCapture(name: string, bytes: ArrayBuffer) {
  return waveNet(parseFile(name,bytes))
}

export function readOfflineCapture(name: string, bytes: ArrayBuffer): OfflineCapture {
  const model = parseFile(name,bytes)
  if (record(model) && model.architecture === 'WaveNet')
    return {profile:'A1',weights:waveNet(model)}
  if (!record(model) || model.architecture !== 'LSTM')
    throw Error('Choose a standard A1 WaveNet or a mono 1×3 LSTM .nam capture at 48 kHz.')
  const config = model.config
  if (model.version !== '0.5.4' || model.sample_rate !== RATE ||
      Object.keys(model).some(key=>!['version','architecture','metadata','config','weights','sample_rate'].includes(key)) ||
      !record(config) || Object.keys(config).length !== 3 || config.input_size !== 1 ||
      config.hidden_size !== 3 || config.num_layers !== 1)
    throw Error('LSTM requires a mono 0.5.4 capture at 48 kHz, one layer and hidden size 3.')
  return {profile:'LSTM3',weights:checkWeights(model.weights,lstmCount)}
}

interface Reactor {
  memory: WebAssembly.Memory
  _initialize(): void
  modelData(): number
  inputData(): number
  prepare(count: number): void
  process(frames: number): number
}

export function prepare(module: WebAssembly.Module, weights: Float32Array) {
  return prepareFixed(module,weights,count)
}

function prepareFixed(module: WebAssembly.Module, weights: Float32Array, expected:number) {
  if (weights.length !== expected) throw Error('The NAM weights do not match this renderer.')
  const deny = () => { throw Error('Unexpected NAM runtime request.') }
  const wasi = {
    environ_sizes_get(entries: number, bytes: number) {
      const memory = new DataView(api.memory.buffer)
      memory.setUint32(entries, 0, true)
      memory.setUint32(bytes, 0, true)
      return 0
    },
    environ_get: () => 0, fd_prestat_get: () => 8, // No environment or preopened files.
    fd_prestat_dir_name: deny, fd_close: deny, fd_seek: deny, fd_write: deny, proc_exit: deny,
  }
  const api: Reactor = new WebAssembly.Instance(module, { wasi_snapshot_preview1: wasi }).exports as unknown as Reactor
  api._initialize()
  new Float32Array(api.memory.buffer, api.modelData(), expected).set(weights)
  api.prepare(expected)
  return api
}

// Independent mono processors preserve stereo placement. Audio belongs to the
// worker, and is overwritten in place to cap transient memory on phones.
export function amplify(module: WebAssembly.Module, sound: Sound, weights: Float32Array,
  inputDb: number, outputDb: number, progress: (percent: number) => void, profile:NamProfile='A1',
  metered?: (channel:AmpPeak)=>void) {
  if (profile !== 'A1' && profile !== 'LSTM3') throw Error('Unknown NAM renderer.')
  const drive = 10 ** (inputDb / 20), trim = 10 ** (outputDb / 20)
  sound.forEach((plane, channel) => {
    const api = prepareFixed(module,weights,profile==='LSTM3' ? lstmCount : count)
    const memory = api.memory.buffer
    const input = new Float32Array(memory, api.inputData(), 128)
    let before=0,after=0
    for (let start = 0; start < plane.length; start += 128) {
      const n = Math.min(128, plane.length - start)
      for (let i = 0; i < n; ++i) {
        input[i] = plane[start + i] * drive
        if(metered)before=Math.max(before,Math.abs(input[i]))
      }
      const offset = api.process(n)
      if (memory !== api.memory.buffer) throw Error('NAM memory changed during rendering.')
      const output = new Float32Array(memory, offset, n)
      for (let i = 0; i < n; ++i) {
        plane[start + i] = output[i] * trim
        if(metered)after=Math.max(after,Math.abs(plane[start+i]))
      }
      if (start % 16384 === 0) progress(Math.floor(100 * (channel + start / plane.length) / sound.length))
    }
    // Offline worker only. Measure the actual amp buffers before any
    // parallel blend, later stage or final rack peak protection.
    if(metered){
      if(!Number.isFinite(before)||!Number.isFinite(after))throw Error('Invalid NAM level. Check the capture and gain settings.')
      metered({input:before,output:after})
    }
  })
}
