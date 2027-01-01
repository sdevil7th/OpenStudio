// Optional exhaustive range check. Node 26, no device or media files.
// Build studio_range.cpp with C++17, optimization and contraction off.
// Run node tools/tests/studio_range.mjs <path-to-the-local-probe>.
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {studioVoices} from '../../frontend/src/data/studioVoices.ts'
import {studioKitPitches} from '../../frontend/src/data/studioKit.ts'

if (process.argv.length !== 3) throw Error('Supply the compiled studio_range probe.')
const native = resolve(process.argv[2])
const bytes = readFileSync(new URL('../../frontend/web/instruments/voices.wasm', import.meta.url))
const kernel = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
kernel._initialize()
const velocities = [1,12,32,48,80,100,120,127]
const keys = Array.from({length:72}, (_,i)=>i+24)
const block = 128
const edgeFade = 96
let nativeNotes = 0, webNotes = 0

function ranges(preset) {
  const requests = []
  for (const rate of [44100,48000,96000]) {
    const gate = block*Math.ceil(rate*(.45+(preset.attack??0)/1000)/block)
    const frames = gate+block*Math.round(rate*.22/block)
    for (const key of preset.model===14 ? studioKitPitches : keys)
      for (const velocity of velocities)
        requests.push({key,velocity,rate,gate,frames})
  }
  return requests
}

function portable(args,attack,{key,velocity,gate,frames},description) {
  const events = kernel.studioData(2)
  assert.ok(events,description)
  new Float32Array(kernel.memory.buffer,events,12).set([0,4,key,velocity,0,0,gate,0,key,0,0,0])
  const ptr = kernel.studioRender(...args,frames,2,attack,1)
  assert.ok(ptr,description)
  const channels = new Float32Array(kernel.memory.buffer,ptr,frames*2)
  const energy = [0,0]
  for (const side of [0,1]) {
    const start = side*frames
    let total = 0
    for (let i=0;i<frames;i++) {
      const x = channels[start+i]
      if (!Number.isFinite(x) || Math.abs(x)>1 || (x!==0 && Math.abs(x)<2**-126))
        throw Error('Invalid portable sample in '+description)
      // The offline portable renderer applies a clip-edge fade.
      if (i<frames-edgeFade) total+=x*x
    }
    assert.ok(total>0,description)
    energy[side]=total
  }
  return energy
}

for (const preset of studioVoices) {
  const args = [preset.model,preset.colour,preset.vibrato,preset.glide,preset.release,preset.gain]
  const attack = preset.attack??0
  const requests = ranges(preset)
  const input = requests.map(({key,velocity,rate,gate,frames})=>
    [...args,attack,key,velocity,rate,gate,frames].join(' ')).join('\n')+'\n'
  const rows = execFileSync(native,[],{input,encoding:'utf8'}).trim().split(/\r?\n/)
  assert.equal(rows.length,requests.length,preset.name)
  let peak = 0, largestJumpDb = 0, relativeEnergyDifference = 0
  let previous = 0, worstPair = null
  for (const [index,request] of requests.entries()) {
    const {key,velocity,rate} = request
    const label = [preset.name,key,velocity,rate].join(' / ')
    const [left,right,level] = rows[index].split(' ').map(Number)
    assert.ok(left>0 && right>0 && level>0 && level<=1,label)
    nativeNotes++
    peak=Math.max(peak,level)
    if (rate===48000) {
      const [l,r] = portable(args,attack,request,label)
      relativeEnergyDifference=Math.max(relativeEnergyDifference,Math.abs(l-left)/left,Math.abs(r-right)/right)
      webNotes++
    }
    if (velocity===100 && preset.model!==14) {
      if (key!==keys[0]) {
        const jump=Math.abs(10*Math.log10((left+right)/previous))
        if (jump>largestJumpDb) {
          largestJumpDb=jump
          worstPair={rate,lower:key-1,upper:key,velocity}
        }
      }
      previous=left+right
    }
  }
  // Differences in per-channel energy are diagnostic. These cannot prove
  // identical waveforms, tuning, realism or a listener's preference.
  console.log(JSON.stringify({name:preset.name,peak,largestJumpDb:preset.model===14?null:largestJumpDb,
    worstPair,relativeEnergyDifference,assessment:'diagnostic_only'}))
}
console.log(JSON.stringify({nativeNotes,webNotes,signalSanity:'pass',listening:'not_asserted'}))
