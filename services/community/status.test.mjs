import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRoom,limits } from './room.mjs'
import { roomStatus } from './status.mjs'

function location(t) {
  const dir=mkdtempSync(join(tmpdir(),'local-room-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return join(dir,'private.sqlite')
}

test('read-only room report preserves capacity, expiration, review holds and privacy',t=>{
  const path=location(t)
  const time=Date.UTC(2026,11,28),day=Math.floor(time/86400000)
  const db=new DatabaseSync(path)
  const room=createRoom({db,enabled:true,now:()=>time})
  const code=room.issue()
  assert.deepEqual(roomStatus(path,time).postingHolds,['no-moderator'])
  db.prepare("INSERT INTO artists VALUES ('id','hidden_handle','hidden_artist','hidden_bio','moderator','hidden_code')").run()
  db.prepare("INSERT INTO moderation_cases(release,reporter,reason,opened_day) VALUES ('hidden_release','hidden_reporter','hidden_reason',?)").run(day-1)
  db.prepare("INSERT INTO budget VALUES ('all',?,?)").run(day,limits.normal)
  db.prepare('UPDATE moderation_budget SET day=?, requests=950').run(day)
  db.close()
  const before=readFileSync(path)
  assert.throws(()=>roomStatus(path,time-86400000),/clock/)
  const status=roomStatus(path,time)
  assert.deepEqual(status.postingHolds,['daily-request-limit','daily-report-limit'])
  assert.equal(status.daily.ordinary.remaining,0)
  assert.equal(status.daily.total.remaining,limits.daily-limits.normal)
  assert.equal(status.daily.reports.remaining,0)
  assert.equal(status.daily.moderation.remaining,50)
  assert.equal(status.capacity.invitations.used,1)
  assert.equal(status.capacity.artists.used,1)
  const next=roomStatus(path,time+86400000)
  assert.equal(next.daily.ordinary.used,0)
  assert.equal(next.capacity.invitations.used,0)
  assert.deepEqual(next.moderation,{moderators:1,pending:1,overdue:1,needsIndependentReviewer:1})
  assert.deepEqual(next.postingHolds,['overdue-review'])
  const child=spawnSync(process.execPath,[fileURLToPath(new URL('./status.mjs',import.meta.url)),path],{encoding:'utf8'})
  assert.equal(child.status,0)
  assert.equal(JSON.parse(child.stdout).version,1)
  for(const secret of ['hidden_',path,code]) assert(!child.stdout.includes(secret))
  assert.deepEqual(readFileSync(path),before)
})

test('missing, relative and unrelated files cannot initialize a room',t=>{
  const path=location(t)
  assert.throws(()=>roomStatus('relative.sqlite'))
  assert.throws(()=>roomStatus(path))
  assert(!existsSync(path))
  new DatabaseSync(path).close()
  assert.throws(()=>roomStatus(path))
  assert.equal(readFileSync(path).length,0)
})

test('count subjects needing independent moderation without identifying anyone',t=>{
  const path=location(t)
  const db=new DatabaseSync(path)
  createRoom({db,enabled:true})
  const add=db.prepare("INSERT INTO artists VALUES (?,?,?,'','moderator',?)")
  add.run('one','one','one','first')
  add.run('two','two','two','second')
  db.exec(`
    INSERT INTO tracks VALUES (1,'hidden','one','private','private','','','digest');
    INSERT INTO moderation_cases (release,reporter,reason,opened_day)
      VALUES ('hidden','two','rights',0),('hidden','other','rights',0);
  `)
  const before=roomStatus(path)
  assert.equal(before.moderation.pending,2)
  assert.equal(before.moderation.needsIndependentReviewer,1)
  assert(!JSON.stringify(before).includes('hidden'))
  add.run('three','three','three','third')
  assert.equal(roomStatus(path).moderation.needsIndependentReviewer,0)
  db.close()
})

test('a full report store remains visible after daily counters reset',t=>{
  const path=location(t)
  const db=new DatabaseSync(path)
  createRoom({db,enabled:true})
  db.exec("INSERT INTO artists VALUES ('one','one','one','','moderator','first')")
  const {limit}=roomStatus(path).capacity.reports
  const add=db.prepare("INSERT INTO moderation_cases (release,reporter,reason,opened_day,decision) VALUES (?,?,'spam',0,'dismiss')")
  for(let i=0;i<limit;i++) add.run('retired'+i,'former')
  db.close()
  const status=roomStatus(path,Date.now()+86400000)
  assert.deepEqual(status.postingHolds,['report-storage-limit'])
  assert.equal(status.capacity.reports.remaining,0)
  assert.equal(status.moderation.pending,0)
})

test('overdue appeals hold posting and require another moderator without revealing case content',t=>{
  const path=location(t)
  const db=new DatabaseSync(path)
  t.after(()=>db.close())
  createRoom({enabled:true,db})
  db.exec(`
    INSERT INTO artists VALUES ('creator','hidden_handle','hidden_artist','','member','one');
    INSERT INTO artists VALUES ('mod','first','first','','moderator','two');
    INSERT INTO tracks(id,owner,title,link,credits,tags,digest) VALUES ('listing','creator','Title','private_link','','','123');
    INSERT INTO moderation_cases (release,reporter,reason,opened_day,decision,reviewer)
      VALUES ('listing','reporter','rights',0,'remove','mod');
    INSERT INTO appeals(id,release,owner,message,opened_day) VALUES (1,'listing','creator','private_reason',0);
  `)
  const report=roomStatus(path)
  assert.deepEqual(report.appeals,{pending:1,overdue:1,needsIndependentReviewer:1})
  assert.deepEqual(report.postingHolds,['overdue-appeal'])
  assert(!/private_|hidden_|listing/.test(JSON.stringify(report)))
  db.exec("INSERT INTO artists VALUES ('other','second','second','','moderator','three')")
  assert.equal(roomStatus(path).appeals.needsIndependentReviewer,0)
})
