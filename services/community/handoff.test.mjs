import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync,statSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {test} from 'node:test'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {handoff} from './handoff.mjs'
import {createRoom} from './room.mjs'
import {roomStatus} from './status.mjs'

const code=()=>randomBytes(32).toString('base64url')
const feed=(filter='all',search='')=>({type:'feed',filter,search,before:0})
const band=(action,current,fields={})=>({type:'bands',action,
  ...(current && {band:current.band,revision:current.revision}),...fields})
function setup(t){
  const root=mkdtempSync(join(tmpdir(),'room-handoff-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const source=join(root,'source.sqlite'),target=join(root,'target.sqlite')
  const open=path=>{
    const db=new DatabaseSync(path)
    t.after(()=>db.close())
    return {db,room:createRoom({enabled:true,db})}
  }
  const {db,room}=open(source)
  function enter(handle,role='member'){
    const next=code()
    const {actor,token,status}=room.handle('',{type:'join',code:room.issue(role),next,handle,artist:handle,bio:'',accepted:true})
    assert.equal(status,200)
    return {next,token,actor,run:c=>room.handle(token,c)}
  }
  function recover(host,prior){
    const next=code()
    const {actor,token,status}=host.handle('',{type:'recover',code:prior.next,next})
    assert.equal(status,200)
    assert.deepEqual(actor,prior.actor)
    return {next,token,actor,run:c=>host.handle(token,c)}
  }
  const moderator=enter('curator','moderator'),owner=enter('artist'),editor=enter('listener')
  assert.equal(owner.run(band('create')).status,200)
  const roster=user=>user.run(band('list')).bands[0]
  const invite=user=>owner.run(band('invite',roster(owner),{handle:user.actor.handle,role:'editor'}))
  assert.equal(invite(editor).status,200)
  assert.equal(editor.run(band('join',roster(editor))).status,200)
  return {root,source,target,open,db,room,moderator,owner,editor,enter,recover,roster,invite}
}

test('credential recovery retires offers, keeps membership and excludes queued edits from either session',t=>{
  const {room,editor,owner,recover,roster}=setup(t)
  assert.equal(owner.run(band('offer',roster(owner),{artist:editor.actor.id})).status,200)
  const offer=roster(editor)
  const current=recover(room,editor)
  assert.equal(editor.run(band('take',offer)).status,401)
  assert.equal(current.run(band('take',offer)).status,409)
  const next=roster(current)
  assert.equal(next.role,'editor')
  assert.equal(next.offer,null)
  assert.equal(current.run(band('take',next)).status,403)
  assert.equal(current.run(band('phase',next,{phase:'Rehearsing'})).status,200)
  assert.equal(owner.run(band('offer',roster(owner),{artist:editor.actor.id})).status,200)
  const before=roster(current)
  const freshOwner=recover(room,owner)
  assert.equal(roster(freshOwner).offer,null)
  assert.equal(current.run(band('take',before)).status,409)
})

test('a move retires loaded hosts, pending access and stale revisions, preserving accepted roles and blocks',t=>{
  const f=setup(t)
  const guest=f.enter('guest'),blocked=f.enter('blocked')
  assert.equal(f.owner.run({type:'block',id:blocked.actor.id,on:true}).status,200)
  assert.equal(f.invite(guest).status,200)
  assert.equal(f.owner.run(band('offer',f.roster(f.owner),{artist:f.editor.actor.id})).status,200)
  const prior=f.roster(f.editor)
  const invite=f.room.issue('moderator')
  const before=roomStatus(f.source)
  handoff(f.source,f.target)
  assert.equal(statSync(f.target).mode&0o077,0)
  assert.equal(f.owner.run(feed()).status,503)
  assert.equal(f.room.handle('',{type:'recover',code:f.editor.next,next:code()}).status,503)
  assert.throws(()=>f.room.issue())
  assert.throws(()=>createRoom({enabled:true,db:f.db}))
  assert.throws(()=>roomStatus(f.source),/retired/)
  const after=roomStatus(f.target)
  assert.deepEqual(before.daily,after.daily)
  assert.equal(after.capacity.invitations.used,0)
  const {room}=f.open(f.target)
  assert.equal(room.handle(f.editor.token,band('list')).status,401)
  assert.equal(room.handle('',{type:'join',code:invite,next:code(),handle:'other',artist:'Other',bio:'',accepted:true}).status,401)
  const current=f.recover(room,f.editor)
  assert.equal(current.run(band('phase',prior,{phase:'Mixing'})).status,409)
  const group=f.roster(current)
  assert.equal(group.role,'editor')
  assert.equal(group.offer,null)
  assert.equal(current.run(band('phase',group,{phase:'Mixing'})).status,200)
  assert.equal(f.roster(f.recover(room,guest)),undefined)
  const owner=f.recover(room,f.owner)
  assert.equal(f.roster(owner).phase,'Mixing')
  assert.equal(owner.run(band('invite',f.roster(owner),{handle:'blocked',role:'viewer'})).status,404)
  assert.equal(room.handle('',{type:'recover',code:f.owner.next,next:code()}).status,401)
  assert.throws(()=>handoff(f.source,join(f.root,'another.sqlite')))
})

test('private discovery, expiry, reply receipts and independent moderation survive a move',t=>{
  const f=setup(t)
  const share={type:'share',approved:true,days:1,release:{artist:'artist',title:'Sky',
    credits:'Local composer',tags:'ambient',link:'https://soundcloud.com/room/trial'}}
  assert.equal(f.owner.run(share).status,200)
  const id=f.editor.run(feed('all','composer')).rows[0].id
  const reply={type:'comment',id,request:randomUUID(),body:'Local comment'}
  assert.equal(f.editor.run(reply).status,200)
  assert.equal(f.editor.run({type:'follow',id:f.owner.actor.id,on:true}).status,200)
  const {activity}=f.owner.run(feed('mine'))
  assert.equal(activity.unread,1)
  assert.equal(f.owner.run({type:'readReplies',ids:[activity.recent[0].receipt]}).status,200)
  assert.equal(f.editor.run({type:'report',release:id,reason:'rights'}).status,201)
  const call=f.moderator.run({type:'openCall',theme:'Original tracks'}).id
  assert.equal(f.owner.run({type:'enterCall',id,call,on:true,intent:f.owner.run(feed('mine')).call.intent}).status,200)
  handoff(f.source,f.target)
  const {room,db}=f.open(f.target)
  const artist=f.recover(room,f.owner),listener=f.recover(room,f.editor),curator=f.recover(room,f.moderator)
  const again=artist.run(feed('mine')).activity
  assert.equal(again.unread,0)
  assert.equal(again.followers,1)
  assert.equal(again.comments,1)
  assert.equal(listener.run(reply).status,200)
  assert.equal(listener.run(feed('all','composer')).rows[0].comments.length,1)
  assert.equal(listener.run({type:'queue',after:0}).status,403)
  assert.equal(curator.run({type:'queue',after:0}).rows.length,1)
  const entry=curator.run(feed('submitted')).rows[0]
  assert.equal(curator.run({type:'feature',id,call,on:true,receipt:entry.receipt}).status,200)
  assert.equal(listener.run(feed('showcase')).rows[0].id,id)
  db.exec('UPDATE link_terms SET expires=0')
  assert.equal(listener.run(feed()).rows.length,0)
  assert.equal(artist.run(feed('mine')).activity.comments,0)
  assert.equal(curator.run({type:'queue',after:0}).rows.length,0)
  for(const table of ['entry_reviews','seen_replies','reply_receipts'])
    assert.equal(db.prepare('SELECT count(*) AS n FROM '+table).get().n,0)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})

test('a failed retirement rolls back both databases without signing anyone out',t=>{
  const f=setup(t)
  f.db.exec("CREATE TRIGGER fail_move BEFORE UPDATE OF active ON room_host BEGIN SELECT RAISE(ABORT,'simulated interruption'); END")
  assert.throws(()=>handoff(f.source,f.target),/simulated interruption/)
  assert.equal(f.owner.run(feed()).status,200)
  assert.equal(f.roster(f.editor).role,'editor')
  assert.throws(()=>roomStatus(f.target),/incomplete/)
  const target=new DatabaseSync(f.target,{readOnly:true})
  try {assert.equal(target.prepare('SELECT count(*) AS n FROM artists').get().n,0)}
  finally {target.close()}
  f.db.exec('DROP TRIGGER fail_move')
  handoff(f.source,join(f.root,'retry.sqlite'))
  assert.equal(f.owner.run(feed()).status,503)
})

test('a move never replaces an existing path, follows a link, accepts unknown tables or uses WAL',t=>{
  const f=setup(t)
  writeFileSync(f.target,'retained')
  assert.throws(()=>handoff(f.source,f.target))
  assert.equal(readFileSync(f.target,'utf8'),'retained')
  const name=join(f.root,'new.sqlite'),link=join(f.root,'link.sqlite')
  symlinkSync(f.source,link)
  assert.throws(()=>handoff(link,name))
  f.db.exec('CREATE TABLE unknown_field (value TEXT)')
  assert.throws(()=>handoff(f.source,name))
  f.db.exec('DROP TABLE unknown_field; PRAGMA journal_mode=WAL')
  assert.throws(()=>handoff(f.source,name))
  assert.equal(f.owner.run(feed()).status,200)
})

test('a partial moderation failure rolls back the first decision and related link ban',t=>{
  const f=setup(t)
  const second=f.enter('secondreport')
  assert.equal(f.owner.run({type:'share',approved:true,
    release:{artist:'artist',title:'Sky',credits:'Jules',tags:'ambient',link:'https://soundcloud.com/room/rollback'}}).status,200)
  const release=f.editor.run(feed()).rows[0].id
  const report={type:'report',release,reason:'rights'}
  const first=f.editor.run(report).id
  const other=second.run(report).id
  assert.ok(first && other)
  f.db.exec("CREATE TRIGGER fail_update BEFORE UPDATE OF decision ON moderation_cases WHEN OLD.id="+other+" BEGIN SELECT RAISE(ABORT,'simulated interruption'); END")
  assert.equal(f.moderator.run({type:'review',id:first,decision:'remove'}).status,503)
  assert.equal(f.moderator.run({type:'queue',after:0}).rows.length,2)
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM banned').get().n,0)
  assert.equal(f.editor.run(feed()).rows[0].id,release)
})

test('operator move in another process leaves one active authority, preserves feed sequence and reveals no credentials',t=>{
  const f=setup(t)
  const invoke=(script,...args)=>spawnSync(process.execPath,[fileURLToPath(new URL(script,import.meta.url)),...args],
    {encoding:'utf8',timeout:8000})
  const share=slug=>({type:'share',approved:true,release:{artist:'artist',title:'Sky',
    credits:'Recorded privately',tags:'ambient',link:'https://soundcloud.com/room/'+slug}})
  assert.equal(f.owner.run(share('first')).status,200)
  const previous=f.editor.run(feed()).rows[0]
  assert.equal(f.owner.run({type:'withdraw',id:previous.id}).status,200)
  assert.equal(invoke('./handoff.mjs',f.source,f.target).status,1)
  assert.equal(f.owner.run(feed()).status,200)
  const result=invoke('./handoff.mjs','--move-private-room',f.source,f.target)
  assert.equal(result.status,0)
  const retired=invoke('./status.mjs',f.source)
  assert.equal(retired.status,1)
  assert.match(retired.stderr,/retired or incomplete/)
  const active=invoke('./status.mjs',f.target)
  assert.equal(active.status,0)
  for(const output of [result,retired,active])
    for(const secret of [f.root,f.owner.token,f.owner.next,f.owner.actor.id,'Recorded privately'])
      assert.ok(!(output.stdout+output.stderr).includes(secret))
  assert.equal(f.owner.run(feed()).status,503)
  const {room}=f.open(f.target)
  const artist=f.recover(room,f.owner)
  assert.equal(artist.run(share('second')).status,200)
  assert.ok(artist.run(feed()).rows[0].seq>previous.seq)
  const third=join(f.root,'third.sqlite')
  handoff(f.target,third)
  assert.equal(artist.run(feed()).status,503)
  assert.equal(f.recover(f.open(third).room,artist).run(feed()).rows.length,1)
})

test('curation after migration requires fresh consent, current membership and a matching review',t=>{
  const f=setup(t)
  const second=f.enter('second','moderator')
  const open={type:'openCall',theme:'Original tracks'}
  const call=f.moderator.run(open).id
  const share={type:'share',approved:true,release:{artist:'artist',title:'First',
    credits:'Synthetic',tags:'private',link:'https://soundcloud.com/room/selection'}}
  const id=f.owner.run(share).id
  const intent=user=>user.run(feed('mine')).call.intent
  const enter={type:'enterCall',id,call,on:true,intent:intent(f.owner)}
  assert.equal(f.owner.run(enter).status,200)
  const prior=f.moderator.run(feed('submitted')).rows[0]
  const pick={type:'feature',id,call,on:true,receipt:prior.receipt}
  handoff(f.source,f.target)
  const {room,db}=f.open(f.target)
  const owner=f.recover(room,f.owner),curator=f.recover(room,f.moderator)
  const successor=f.recover(room,second),listener=f.recover(room,f.editor)
  assert.equal(curator.run(pick).status,409)
  const fresh=()=>curator.run(feed('submitted')).rows[0].receipt
  const receipt=fresh()
  assert.notEqual(receipt,prior.receipt)
  const retract={type:'retractEntry',id,call,intent:intent(owner)}
  assert.equal(owner.run(retract).status,200)
  assert.equal(curator.run({...pick,receipt}).status,404)
  assert.equal(owner.run(enter).status,409)
  assert.equal(owner.run({...enter,intent:intent(owner)}).status,200)
  assert.equal(owner.run(retract).status,409)
  assert.equal(curator.run({...pick,receipt}).status,409)
  const choose={...pick,receipt:fresh()}
  assert.equal(successor.run(choose).status,403)
  assert.equal(curator.run(choose).status,200)
  assert.deepEqual(listener.run(feed('showcase')).rows.map(r=>r.id),[id])
  assert.equal(curator.run({type:'closeCall',call}).status,200)
  const replacement=successor.run(open).id
  assert.ok(replacement&&replacement!==call)
  assert.equal(curator.run(choose).status,404)
  assert.equal(owner.run(enter).status,404)
  const apply={...enter,call:replacement,intent:intent(owner)}
  assert.equal(owner.run({type:'block',id:successor.actor.id,on:true}).status,200)
  assert.equal(owner.run(apply).status,404)
  assert.equal(owner.run({type:'block',id:successor.actor.id,on:false}).status,200)
  assert.equal(owner.run(apply).status,409)
  apply.intent=intent(owner)
  const renewed=f.recover(room,owner)
  assert.equal(owner.run(apply).status,401)
  assert.equal(renewed.run(apply).status,409)
  assert.equal(renewed.run({...apply,intent:intent(renewed)}).status,200)
  db.exec('UPDATE showcase SET expires=0')
  assert.equal(renewed.run(apply).status,404)
  assert.equal(listener.run(feed('showcase')).rows.length,0)
  for(const table of ['showcase','entries','entry_reviews','submission_intents'])
    assert.equal(db.prepare('SELECT count(*) AS n FROM '+table).get().n,0)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})

test('an unused owner permission cannot carry a late showcase submission to the next host',t=>{
  const f=setup(t)
  const call=f.moderator.run({type:'openCall',theme:'Original tracks'}).id
  const id=f.owner.run({type:'share',approved:true,release:{artist:'artist',title:'Before',
    credits:'Synthetic',tags:'private',link:'https://soundcloud.com/room/before'}}).id
  const intent=f.owner.run(feed('mine')).call.intent
  const enter={type:'enterCall',call,id,intent,on:true}
  handoff(f.source,f.target)
  assert.equal(f.owner.run(enter).status,503)
  const {room}=f.open(f.target)
  const owner=f.recover(room,f.owner),curator=f.recover(room,f.moderator)
  const renewed=owner.run(feed('mine')).call.intent
  assert.notEqual(renewed,intent)
  assert.equal(owner.run(enter).status,409)
  assert.deepEqual(curator.run(feed('submitted')).rows,[])
  assert.equal(owner.run({...enter,intent:renewed}).status,200)
  assert.equal(curator.run(feed('submitted')).rows[0].id,id)
})
