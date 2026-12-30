// Exercise both ends of the actual handoff without a model or personal audio.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createWriteStream, openAsBlob } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '../../frontend')
const require = createRequire(resolve(root, 'package.json'))
const { build } = await import(pathToFileURL(require.resolve('vite')).href)
const entry = resolve(root, 'web/virtual-stem-test.js')
const bundle = await build({
  root, configFile: false, logLevel: 'warn',
  plugins: [{
    name: 'studio-stem-test',
    resolveId(id) { if (id === entry) return id },
    load(id) {
      if (id === entry) return "export {addTake,blank,isDisk,readFrames} from './session'; export {insertStems,excerpt} from './stems'"
    },
  }],
  build: { lib: { entry, formats: ['es'] }, write: false, minify: false },
})
const script = Buffer.from([bundle].flat()[0].output[0].code).toString('base64')
const { addTake, blank, isDisk, readFrames, insertStems, excerpt } = await import('data:text/javascript;base64,' + script)
const fixture = [
  'import sys',
  'from pathlib import Path',
  'from test_separate import fixture',
  'import separate as s',
  'if sys.argv[1] == "force": s.LEGACY_FRAMES = 0',
  'root = Path(sys.argv[2])',
  'original = root/"original.wav"',
  'data, frames = s.read_request(original, root/"snapshot.wav")',
  'individual = sys.argv[3] == "12"',
  'work = frames if individual else s.convert_request(root/"snapshot.wav", root/"44k.wav")',
  'folder = root/"audio"',
  'folder.mkdir()',
  'for i, label in enumerate(s.INDIVIDUAL if individual else s.GROUPS):',
  '    name = label if individual else label.capitalize()',
  '    fixture(folder/(name+".wav"), work, 2, s.RATE if individual else 44100, (i+1)*512)',
  'model = "deformer-s" if individual else s.BS',
  's.publish(root/"result.osstems", folder, model, data, frames, work, individual=individual)',
].join('\n')

// Exercise both layouts on a compact fixture. --full also checks the maximum
// duration with ordinary version selection. Every generated file lives in TMPDIR.
async function verify(mode, count) {
  const scratch = await mkdtemp(resolve(tmpdir(),'check-stems-'))
  const full = mode === 'full', frames = full ? 180 * 48000 : 4801
  const version = mode === 'legacy' ? 1 : 2
  const doc = addTake(blank(), 'id', 'Test', 17, frames)
  const plane = new Blob(Array(180).fill(new Blob([new Float32Array(48000).fill(.125)])))
  const source = full ? {kind:'pcm-f32',planes:[plane,plane],frames} : [new Float32Array(frames).fill(.125)]
  const state = { doc, media: new Map([['id',source]]) }
  const clip = doc.tracks[0].clips[0]
  const read = Blob.prototype.arrayBuffer
  let largest = 0
  try {
    Blob.prototype.arrayBuffer = function() {
      assert(this.size <= 1048576, 'Unexpected full-file read')
      largest = Math.max(largest, this.size)
      return read.call(this)
    }
    const request = await excerpt(state, clip)
    await pipeline(request.stream(), createWriteStream(resolve(scratch,'original.wav'),{flags:'wx'}))
    execFileSync(process.env.PYTHON || 'python3', ['-B','-c',fixture,mode,scratch,String(count)], { cwd: import.meta.dirname })
    const result = await openAsBlob(resolve(scratch,'result.osstems'))
    assert.equal(await result.slice(0,8).text(), 'OSSTEMS' + version)
    const next = await insertStems(state, clip, result, count === 12)
    assert.equal(next.doc.tracks.length, count + 1)
    assert(next.doc.tracks[0].muted)
    // Read all independent copies after deleting the original return.
    await rm(resolve(scratch,'result.osstems'))
    let checked = 0
    for (const [i, track] of next.doc.tracks.slice(1).entries()) {
      assert.equal(track.clips[0].start, 17)
      const sound = next.media.get(track.clips[0].asset)
      assert.equal(isDisk(sound), full)
      const level = (i+1)/64
      for (let at = 0; at < frames; at += 65536) {
        const count = Math.min(frames - at, 65536)
        const [left, right] = await readFrames(sound, at, count)
        assert.equal(left.length, count)
        assert.equal(right.length, count)
        for (let j = 0; j < count; j++) {
          if (Math.abs(left[j] - level) > 1e-5 || Math.abs(right[j] + level) > 1e-5)
            throw Error('Incorrect stereo sample at ' + (at+j))
        }
        checked += count*2
      }
    }
    console.log('Pass · OSSTEMS' + version + ' · JS selection → Python conversion and binary result → JS insertStems',
      { tracks:count, frames, source:request.size, bytes:result.size, checked, largest })
  } finally {
    Blob.prototype.arrayBuffer = read
    await rm(scratch,{recursive:true,force:true})
  }
}
for (const count of [6, 12]) {
  await verify('legacy', count)
  await verify('force', count)
  if (process.argv.includes('--full')) await verify('full', count)
}
