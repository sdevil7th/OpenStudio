import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createModeration, limits } from './moderation.mjs'

function fixture(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => { if (db.isOpen) db.close() })
  let time = 86400000
  const options = {
    enabled: true, db, now: () => time, hasRelease: id => id.startsWith('song'),
    verifySession: id => id === 'invalid' ? null : { id, role: id === 'mod' ? 'moderator' : 'member' },
  }
  return { ...createModeration(options), db, options, advance: days => { time += days * 86400000 } }
}

const report = release => ({ type: 'report', release, reason: 'rights' })
const queue = { type: 'queue', after: 0 }

test('disabled and unavailable adapters do not accept reports or permit listing', t => {
  const f = fixture(t)
  for (const enabled of [false, undefined, 'true', 1]) {
    const service = createModeration({ ...f.options, enabled })
    assert.equal(service.handle('a', report('song')).status, 503)
    assert.equal(service.mayList('song'), false)
  }
  assert.equal(f.handle('invalid', queue).status, 401)
  assert.equal(f.handle('member', queue).status, 403)
  assert.equal(f.handle('member', { ...report('song'), role: 'moderator' }).status, 400)
  assert.equal(f.handle('member', report('https://private.invalid/')).status, 400)
  assert.equal(f.handle('member', report('unknown')).status, 404)
  f.db.close()
  assert.equal(f.handle('member', report('song')).status, 503)
  assert.equal(f.mayList('song'), false)
})

test('idempotent reports and role-checked decisions survive restart without disclosing reporter IDs', t => {
  const f = fixture(t)
  const { id } = f.handle('alice', report('song1'))
  assert.deepEqual(f.handle('alice', report('song1')), { status: 200, id })
  assert.deepEqual({ ...f.handle('mod', queue).rows[0] }, { id, release: 'song1', reason: 'rights' })
  const review = { type: 'review', id, decision: 'remove' }
  assert.equal(f.handle('alice', review).status, 403)
  assert.equal(f.mayList('song1'), true)
  assert.equal(f.handle('mod', review).status, 200)
  assert.equal(f.handle('mod', { ...review, decision: 'dismiss' }).status, 409)
  assert.equal(createModeration(f.options).mayList('song1'), false)
  assert.deepEqual(f.handle('mod', queue).rows, [])
  const own = f.handle('mod', report('song2'))
  assert.equal(f.handle('mod', { ...review, id: own.id }).status, 403)
  const other = f.handle('bob', report('song3'))
  assert.equal(f.handle('mod', { ...review, id: other.id, decision: 'dismiss' }).status, 200)
  assert.equal(f.mayList('song3'), true)
})

test('daily, member and total limits are enforced, including after a clock rollback', t => {
  const f = fixture(t)
  for (let i = 0; i < limits.reports; i++)
    assert.equal(f.handle('user' + Math.floor(i / limits.perReporter), report('song' + i)).status, 201)
  assert.equal(f.handle('user0', report('songX')).status, 429)
  assert.equal(f.handle('fresh', report('songX')).status, 507)
  assert.equal(f.handle('mod', queue).rows.length, limits.page)
  assert.equal(f.handle('mod', { ...queue, after: limits.page }).rows[0].id, limits.page + 1)
  for (let i = limits.reports + 4; i < limits.daily - limits.reviewReserve; i++)
    assert.equal(f.handle('mod', queue).status, 200)
  assert.equal(f.handle('fresh', report('songX')).status, 429)
  for (let i = 0; i < limits.reviewReserve; i++) assert.equal(f.handle('mod', queue).status, 200)
  assert.equal(f.handle('mod', queue).status, 429)
  f.advance(-1)
  assert.equal(f.handle('mod', queue).status, 429)
  f.advance(2)
  assert.equal(f.handle('mod', queue).status, 200)
})

test('filter conflicts before applying the page limit and keep the cursor stable',t=>{
  const f=fixture(t)
  f.handle('mod',report('song1'))
  for(let i=0;i<limits.page;i++) f.handle('user'+i,report('song1'))
  const {id}=f.handle('viewer',report('song2'))
  const rows=f.handle('mod',queue).rows
  assert.equal(rows.length,1)
  assert.equal(rows[0].id,id)
  assert.deepEqual(f.handle('mod',{...queue,after:id}).rows,[])
})
