// Compile assisted_strip_probe.cpp with C++17 and pass the executable as
// the first argument. Requires Node 24 or newer with native TS stripping.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {AssistedStrip,stripParameters} from '../../frontend/src/utils/assistedStrip.ts'

const frames=24000
const cases=[8000,44100,48000,96000,192000].flatMap(rate=>[
  {low:-1.5,high:1,compression:.45},
  {low:0,high:0,compression:1},
  {low:3,high:-3,compression:0},
  {low:0,high:0,compression:0},
].map(settings=>({rate,settings})))
const input=cases.map(({rate,settings})=>[rate,...stripParameters(settings)].join(' ')).join('\n')+'\n'
const native=spawnSync(process.argv[2],[],{input,maxBuffer:8<<20})
assert.equal(native.status,0,native.stderr?.toString())
assert.equal(native.stdout.length,frames*8*cases.length)
let error=0
for(const [k,{rate,settings}] of cases.entries()){
  const stage=new AssistedStrip(settings,rate)
  for(let i=0;i<frames;i++){
    if(i===frames/2)stage.reset()
    stage.sample(Math.fround(((i*37)%257-128)/150),Math.fround(((i*17)%251-125)/180))
    const offset=4*(k*2*frames+i)
    error=Math.max(error,Math.abs(native.stdout.readFloatLE(offset)-stage.left),
      Math.abs(native.stdout.readFloatLE(offset+4*frames)-stage.right))
  }
}
console.log(cases.length,'channel strip cases, maximum sample difference',error)
assert(error<1e-6)
