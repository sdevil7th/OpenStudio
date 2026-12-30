// Node 26 LTS. Pass tempo-consensus-controls.json from the native render regression.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {decideTempo, refinePulse, roundBpm} from '../../frontend/src/utils/importTempo.ts'

const {checks}=JSON.parse(readFileSync(process.argv[2],'utf8'))
for(const expected of [72,105.5,180,192,200,220]){
  const id='tempo-import-'+Math.round(expected*10)
  const {analysis:a}=checks.find(row=>row.fixture===id)
  const bpm=refinePulse(roundBpm(a.bpm),a.attacks)
  const review=decideTempo([{id,name:id,bpm,strength:a.confidence,rival:a.rival,
    sections:a.segments.map(s=>s.rawBpm),varied:a.tempoSpreadBpm/a.bpm>=.04}])
  console.log(expected,bpm,review?.reason,review?.options)
  assert(review?.options.some(v=>Math.abs(v-expected)<=.3),'intended pulse must be offered')
  if(expected>=180)assert.equal(review.safe,false,'fast ambiguous clicks need review')
  if(review.safe)assert(Math.abs(bpm-expected)<=.1,'unsafe automatic choice')
}
