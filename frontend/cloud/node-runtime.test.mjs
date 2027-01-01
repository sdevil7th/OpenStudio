import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkSyncRuntime } from './node-runtime.mjs'

test('signed sync helper stays on the approved Node LTS line', () => {
  const pin = readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8').trim()
  assert.doesNotThrow(() => checkSyncRuntime(pin, 'Lithium'))
  assert.doesNotThrow(() => checkSyncRuntime('26.999.0', 'Lithium'))
  for (const version of ['24.23.0', '26.14.9', '26.15.0', '26.15.1-rc.1', '27.0.0'])
    assert.throws(() => checkSyncRuntime(version, 'LTS'), /Node 26 LTS/)
  assert.throws(() => checkSyncRuntime(pin, false), /Node 26 LTS/)
})
