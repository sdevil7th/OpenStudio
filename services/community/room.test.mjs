import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {createRoom,limits} from './room.mjs'
import {limits as review} from './moderation.mjs'
import {serveRoom} from './server.mjs'

const code=()=>randomBytes(32).toString('base64url')
const day=86400000
function setup(t) {
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  let now=Date.UTC(2026,11,10)
  const room=createRoom({enabled:true,db,now:()=>now})
  const join=(handle,role='member',invite=room.issue(role))=>{
    const next=code()
    const result=room.handle('',{type:'join',handle,code:invite,next,artist:handle,bio:'Local',accepted:true})
    return {...result,next,invite,run:c=>room.handle(result.token,c)}
  }
  return {db,room,join,move:ms=>{now+=ms}}
}
const release=(artist='artist',slug='sky')=>({type:'share',approved:true,
  release:{artist,title:'Sky',link:'https://soundcloud.com/river/'+slug,credits:'Recorded by Jules',tags:'ambient'}})
const feed=(filter='all',search='',before=0)=>({type:'feed',filter,search,before})
const listed=(member,c=feed())=>member.run(c).rows
const comment=id=>({type:'comment',id,request:randomUUID(),body:'Love this version'})
const report=release=>({type:'report',release,reason:'rights'})
const queue={type:'queue',after:0}
const view={type:'me'}

test('disabled by default, role comes from an expiring single-use invitation, recovery retires old sessions',async t=>{
  assert.equal(createRoom().handle('',view).status,503)
  await assert.rejects(serveRoom(),/disabled/)
  const {room,db,join,move}=setup(t)
  const original=join('river')
  assert.equal(original.actor.role,'member')
  assert.equal(join('other','moderator',original.invite).status,401)
  assert.equal(original.run({type:'profile',artist:'x',bio:'',role:'moderator'}).status,400)
  const next=code()
  const fresh=room.handle('',{type:'recover',code:original.next,next})
  assert.equal(fresh.status,200)
  assert.equal(original.run(view).status,401)
  assert.equal(room.handle('',{type:'recover',code:original.next,next:code()}).status,401)
  const secrets=JSON.stringify(['artists','sessions','invites'].map(table=>db.prepare('SELECT * FROM '+table).all()))
  for(const secret of [original.token,original.next,original.invite,next,fresh.token])assert(!secrets.includes(secret))
  const invite=room.issue()
  move(day+1)
  assert.equal(join('tester','member',invite).status,401)
  assert.equal(room.handle(fresh.token,view).status,401)
  assert.equal(room.handle('',{type:'recover',code:next,next:code()}).status,200)
})

test('room-only approved links, author controls, feed, following, reactions and comment retry',t=>{
  const {join}=setup(t)
  const a=join('artist'),b=join('listener')
  assert.equal(a.run(release()).status,503)
  join('moderator','moderator')
  assert.equal(a.run({...release(),approved:false}).status,400)
  assert.equal(a.run({...release(),release:{...release().release,project:'private'}}).status,400)
  assert.equal(a.run({...release(),release:{...release().release,link:'https://drive.google.com/file/d/a'}}).status,400)
  assert.equal(b.run(release()).status,409)
  const {id}=a.run(release())
  assert.equal(a.run(release()).id,id)
  assert.equal(b.run({type:'withdraw',id}).status,404)
  assert.equal(listed(b,feed('following')).length,0)
  assert.equal(b.run({type:'follow',id:a.actor.id,on:true}).status,200)
  for(const type of ['save','like'])assert.equal(b.run({type,id,on:true}).status,200)
  assert.equal(listed(b,feed('following','ambient'))[0].title,'Sky')
  assert.equal(listed(a)[0].likes,1)
  assert.equal(listed(b,feed('saved','artist'))[0].id,id)
  assert.equal(listed(b,feed('all','other')).length,0)
  const text=comment(id)
  assert.equal(b.run(text).status,200)
  assert.equal(b.run(text).status,200)
  assert.equal(b.run({...text,body:'changed'}).status,409)
  assert.equal(listed(a)[0].comments.length,1)
  assert.equal(a.run({type:'removeComment',id:text.request}).status,404)
  const data=b.run({type:'export'}).data
  assert.equal(data.comments[0].body,text.body)
  assert.equal(data.marks.length,2)
  assert(!JSON.stringify(data).includes('recovery'))
  assert.equal(a.run({type:'withdraw',id}).status,200)
  assert.equal(listed(b).length,0)
  assert.equal(b.run(comment(id)).status,404)
  assert.equal(b.run({type:'export'}).data.comments.length,0)
})

test('reciprocal blocking closes listing and comment access and clears follow/playlist state',t=>{
  const {join}=setup(t)
  const a=join('artist'),b=join('listener'),m=join('moderator','moderator')
  const {id}=a.run(release())
  const roomTrack=m.run(release('moderator','road')).id
  b.run(comment(roomTrack))
  b.run({type:'follow',id:a.actor.id,on:true})
  b.run({type:'save',id,on:true})
  assert.equal(a.run({type:'block',id:b.actor.id,on:true}).status,200)
  assert(!listed(b).some(r=>r.id===id))
  assert.equal(listed(a).find(r=>r.id===roomTrack).comments.length,0)
  for(const request of [comment(id),report(id),{type:'follow',id:a.actor.id,on:true},{type:'like',id,on:true}])
    assert.equal(b.run(request).status,404)
  a.run({type:'block',id:b.actor.id,on:false})
  assert.equal(listed(b,feed('following')).length,0)
  assert.equal(listed(b,feed('saved')).length,0)
  assert.equal(listed(b).length,2)
})

test('moderation handles releases and comments, prevents self-review and keeps takedowns across deletion',t=>{
  const {join}=setup(t)
  const a=join('artist'), b=join('listener'), m=join('moderator','moderator')
  const {id}=a.run(release())
  assert.equal(b.run(queue).status,403)
  const text=comment(id)
  b.run(text)
  const pending=a.run(report(text.request)).id
  assert.equal(m.run(queue).rows[0].subject.body,text.body)
  assert.equal(m.run({type:'review',id:pending,decision:'remove'}).status,200)
  assert.equal(listed(a)[0].comments.length,0)
  assert.deepEqual(a.run(feed('mine')).activity.recent,[])
  const self=m.run(report(id)).id
  assert.equal(m.run({type:'review',id:self,decision:'remove'}).status,403)
  const caseId=b.run(report(id)).id
  assert.equal(m.run({type:'review',id:caseId,decision:'remove'}).status,403)
  assert.equal(m.run({type:'review',id:caseId,decision:'dismiss'}).status,403)
  assert.deepEqual(m.run(queue).rows,[])
  assert.equal(listed(a).length,1)
  const other=join('independent','moderator')
  assert.equal(other.run(queue).rows.length,2)
  assert.equal(other.run({type:'review',id:caseId,decision:'remove'}).status,200)
  assert.equal(a.run(feed('mine')).activity.links,0)
  assert.deepEqual(other.run(queue).rows,[])
  assert.equal(listed(a).length,0)
  assert.equal(m.run(queue).rows.length,0)
  assert.equal(a.run({type:'erase',confirm:'wrong'}).status,400)
  assert.equal(a.run({type:'erase',confirm:'artist'}).status,200)
  assert.equal(a.run(view).status,401)
  assert.equal(join('artist').run(release()).status,403)
  assert.equal(b.run({type:'export'}).data.comments.length,0)
})

test('uses bounded cursor pages and preserves safety commands after the normal daily budget',t=>{
  const {join,move,room}=setup(t)
  const a=join('artist')
  join('moderator','moderator')
  for(let i=0;i<limits.page+2;i++) assert.equal(a.run(release('artist','take'+i)).status,200)
  const first=a.run(feed())
  assert.equal(first.rows.length,limits.page)
  assert.equal(listed(a,feed('all','',first.next)).length,2)
  for(let i=0;i<limits.perViewer;i++)a.run(feed('all','missing'))
  assert.equal(a.run(feed()).status,429)
  assert.equal(a.run({type:'withdraw',id:first.rows[0].id}).status,200)
  move(day)
  const access=room.handle('',{type:'recover',code:a.next,next:code()})
  assert.equal(room.handle(access.token,feed()).status,200)
})

test('an author never receives their own track or comment in the review queue',t=>{
  const {join}=setup(t)
  const author=join('artist','moderator'), guest=join('viewer'), reviewer=join('helper','moderator')
  const {id}=author.run(release())
  const c=comment(id)
  assert.equal(author.run(c).status,200)
  for(const release of [id,c.request]){
    const item=guest.run(report(release))
    assert.equal(item.status,201)
    assert.equal(author.run({type:'review',id:item.id,decision:'dismiss'}).status,403)
  }
  assert.deepEqual(author.run(queue).rows,[])
  assert.equal(reviewer.run(queue).rows.length,2)
})

test('suspend new posts when reports are unavailable, preserve retries, review and erasure',t=>{
  const {join,db,move,room}=setup(t)
  const author=join('artist'), listener=join('viewer'), mod=join('helper','moderator')
  const {id}=author.run(release())
  const c=comment(id)
  assert.equal(listener.run(c).status,200)
  const pending=author.run(report(c.request))
  assert.equal(pending.status,201)
  db.prepare('UPDATE moderation_budget SET requests=?').run(review.daily-review.reviewReserve)
  assert.equal(author.run(release('artist','held')).status,429)
  assert.equal(listener.run(comment(id)).status,429)
  assert.equal(author.run(release()).id,id)
  assert.equal(listener.run(c).status,200)
  assert.equal(mod.run({type:'review',id:pending.id,decision:'dismiss'}).status,200)
  assert.equal(listener.run({type:'removeComment',id:c.request}).status,200)
  move(day)
  const {token}=room.handle('',{type:'recover',code:author.next,next:code()})
  const run=command=>room.handle(token,command)
  assert.equal(run(release('artist','held')).status,200)
  assert.equal(run(c).status,409)
  assert.equal(run(comment(id)).status,200)
  const add=db.prepare("INSERT INTO moderation_cases (release,reporter,reason,opened_day,decision) VALUES (?,?,'spam',0,'dismiss')")
  for(let i=1;i<review.reports;i++) add.run('closed'+i,'former')
  assert.equal(run(release('artist','full')).status,507)
  assert.equal(run(comment(id)).status,507)
  assert.equal(run({type:'export'}).data.releases.length,2)
  assert.equal(run({type:'withdraw',id}).status,200)
  assert.equal(run({type:'erase',confirm:'artist'}).status,200)
})

const appeals={type:'appealQueue',after:0}
const decisions={type:'decisions',after:0}
const dispute=id=>({type:'appeal',id,message:'Original recording'})
const decide=(id,decision='restore')=>({type:'decideAppeal',decision,id})

test('only the owner can appeal once and restoration requires an independent moderator',t=>{
  const {join,db}=setup(t)
  const artist=join('artist','moderator'),reporter=join('first','moderator'),other=join('second','moderator')
  const mod=join('moderator','moderator'),reviewer=join('appeals','moderator'),fan=join('fan')
  const track=artist.run(release()).id
  const id=reporter.run(report(track)).id
  const otherId=other.run({...report(track),reason:'spam'}).id
  assert.equal(artist.run(dispute(id)).status,404)
  assert.equal(mod.run({type:'review',id:otherId,decision:'remove'}).status,200)
  assert.equal(artist.run(decisions).rows.length,1)
  assert.equal(artist.run(decisions).rows[0].id,id)
  assert.equal(fan.run(decisions).rows.length,0)
  assert.equal(fan.run(dispute(id)).status,404)
  assert.equal(artist.run({...dispute(id),message:'x'.repeat(501)}).status,400)
  assert.equal(artist.run(dispute(otherId)).status,404)
  assert.equal(artist.run(dispute(id)).status,200)
  assert.equal(artist.run(dispute(id)).status,200)
  assert.equal(artist.run({...dispute(id),message:'Change'}).status,409)
  assert.equal(fan.run(appeals).status,403)
  assert.equal(fan.run(decide(id)).status,403)
  for(const blocked of [artist,mod,reporter,other]){
    assert.deepEqual(blocked.run(appeals).rows,[])
    assert.equal(blocked.run(decide(id)).status,403)
  }
  const pending=reviewer.run(appeals).rows
  assert.equal(pending[0].message,'Original recording')
  assert.equal(artist.run({type:'export'}).data.appeals[0].message,pending[0].message)
  for(const user of [mod,other,reporter]) assert(!JSON.stringify(pending).includes(user.actor.id))
  assert.equal(listed(fan).length,0)
  assert.equal(reviewer.run(decide(id)).status,200)
  assert.equal(mod.run(decide(id,'uphold')).status,409)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM banned').get().n,0)
  assert.equal(listed(fan)[0].id,track)
  assert.equal(artist.run(decisions).restored,1)
  assert.equal(artist.run({type:'withdraw',id:track}).status,200)
  assert.equal(artist.run({type:'export'}).data.appeals.length,0)
})

test('upheld comments stay hidden and erasure retires outstanding appeals',t=>{
  const {join,db}=setup(t)
  const artist=join('artist'),listener=join('listener')
  const mod=join('moderator','moderator'),reviewer=join('reviewer','moderator')
  const track=artist.run(release()).id
  for(const uphold of [true,false]){
    const entry=comment(track)
    assert.equal(listener.run(entry).status,200)
    const id=artist.run(report(entry.request)).id
    assert.equal(mod.run({type:'review',id,decision:'remove'}).status,200)
    assert.equal(listener.run(dispute(id)).status,200)
    if(uphold){
      assert.equal(reviewer.run(decide(id,'uphold')).status,200)
      assert.equal(listener.run(decisions).rows[0].decision,'uphold')
      assert.equal(reviewer.run(decide(id)).status,409)
      assert.equal(listed(artist)[0].comments.length,0)
    }
  }
  assert.equal(reviewer.run(appeals).rows.length,1)
  assert.equal(listener.run({type:'erase',confirm:'listener'}).status,200)
  assert.equal(reviewer.run(appeals).rows.length,0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM appeals').get().n,0)
})

test('showcases require opt-in, independent curator, visibility, expiry and withdrawal',t=>{
  const {join,db,move}=setup(t)
  const curator=join('curator','moderator'),member=join('member'),observer=join('observer')
  const open={type:'openCall',theme:'Original tracks'}
  assert.equal(member.run(open).status,403)
  const call=curator.run(open).id
  const id=member.run(release('member')).id
  const intent=()=>member.run(feed('mine')).call.intent
  const enter={type:'enterCall',id,call,on:true,intent:intent()}
  const feature={type:'feature',id,call,on:true,receipt:randomUUID()}
  assert.equal(curator.run(feature).status,404)
  assert.equal(observer.run(enter).status,403)
  assert.equal(member.run(enter).status,200)
  assert.equal(member.run(feature).status,403)
  assert.equal(observer.run(feed('submitted')).status,403)
  assert.equal(listed(observer)[0].entry,undefined)
  assert.equal(listed(curator,feed('submitted'))[0].entry,'pending')
  feature.receipt=listed(curator,feed('submitted'))[0].receipt
  assert.equal(curator.run(feature).status,200)
  assert.equal(curator.run(feature).status,409)
  assert.equal(listed(observer,feed('showcase'))[0].entry,'featured')
  const withdraw={type:'retractEntry',call,id,intent:intent()}
  assert.equal(member.run(withdraw).status,200)
  assert.equal(listed(observer,feed('showcase')).length,0)
  assert.equal(member.run(enter).status,409)
  assert.equal(member.run({...enter,intent:intent()}).status,200)
  assert.equal(member.run(withdraw).status,409)
  assert.equal(curator.run(feature).status,409)
  feature.receipt=listed(curator,feed('submitted'))[0].receipt
  assert.equal(curator.run(feature).status,200)
  observer.run({type:'block',id:member.actor.id,on:true})
  assert.equal(listed(observer,feed('showcase')).length,0)
  member.run({type:'block',id:curator.actor.id,on:true})
  assert.equal(db.prepare('SELECT COUNT(*) n FROM entries').get().n,0)
  member.run({type:'block',id:curator.actor.id,on:false})
  assert.equal(member.run({...enter,intent:intent()}).status,200)
  move(15*day)
  const after=join('late').run(feed())
  assert.equal(after.status,200)
  assert.equal(after.call,undefined)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM entries').get().n,0)
})

test('owner activity follows visibility, reciprocal blocks, undo, withdrawal and account removal',t=>{
  const {join}=setup(t)
  const owner=join('artist'),b=join('listener')
  join('reviewer','moderator')
  const {id}=owner.run(release())
  const mine=()=>JSON.parse(JSON.stringify(owner.run(feed('mine')).activity))
  const empty={links:1,followers:0,likes:0,comments:0,unread:0,recent:[]}
  assert.equal(owner.run(feed()).activity,undefined)
  assert.equal(b.run(feed('mine')).activity.links,0)
  owner.run(comment(id))
  assert.deepEqual(mine(),empty)
  const post=comment(id)
  assert.equal(b.run(post).status,200)
  for (const type of ['like','save']) assert.equal(b.run({type,id,on:true}).status,200)
  assert.equal(b.run({type:'follow',id:owner.actor.id,on:true}).status,200)
  assert.deepEqual(mine(),{links:1,followers:1,likes:1,comments:1,unread:1,recent:[{receipt:mine().recent[0].receipt,unread:1,title:'Sky',handle:'listener',body:post.body}]})
  assert.equal(b.run({type:'block',id:owner.actor.id,on:true}).status,200)
  assert.deepEqual(mine(),empty)
  assert.equal(b.run({type:'block',id:owner.actor.id,on:false}).status,200)
  assert.equal(mine().comments,1)
  assert.equal(b.run({type:'removeComment',id:post.request}).status,200)
  assert.equal(mine().comments,0)
  assert.equal(b.run(comment(id)).status,200)
  assert.equal(b.run({type:'erase',confirm:'listener'}).status,200)
  assert.deepEqual(mine(),empty)
  assert.equal(owner.run({type:'withdraw',id}).status,200)
  assert.deepEqual(mine(),{...empty,links:0})
})

test('read state is private, bounded to the visible batch and erased with the source',t=>{
  const {join,db}=setup(t)
  const author=join('maker'),listener=join('listener'),third=join('other')
  join('reviewer','moderator')
  const {id}=author.run(release('maker'))
  const activity=()=>author.run(feed('mine')).activity
  const replies=Array.from({length:11},()=>comment(id))
  for(const reply of replies)assert.equal(listener.run(reply).status,200)
  const recent=activity().recent
  const action={type:'readReplies',ids:recent.map(r=>r.receipt)}
  assert.equal(recent.length,10)
  assert.equal(listener.run(action).status,404)
  assert.equal(third.run(action).status,404)
  assert.equal(author.run({...action,ids:[]}).status,400)
  assert.equal(author.run({...action,ids:replies.map(c=>c.request)}).status,400)
  assert.equal(author.run(action).status,200)
  assert.equal(author.run(action).status,200)
  assert.equal(activity().unread,1)
  assert(!action.ids.includes(activity().recent[0].receipt))
  const data=author.run({type:'export'}).data
  assert.equal(data.activity.unread,1)
  assert(!JSON.stringify(data.activity).includes(replies[0].body))
  assert.equal(listener.run({type:'block',id:author.actor.id,on:true}).status,200)
  assert.equal(activity().unread,0)
  assert.equal(author.run(action).status,404)
  assert.equal(listener.run({type:'block',id:author.actor.id,on:false}).status,200)
  assert.equal(listener.run({type:'removeComment',id:replies[10].request}).status,200)
  assert.equal(listener.run({...replies[10],body:'Replacement'}).status,200)
  assert.equal(activity().unread,2)
  assert.equal(author.run(action).status,404)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM seen_replies').get().n,9)
  assert.equal(author.run({type:'withdraw',id}).status,200)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM seen_replies').get().n,0)
})

test('expiring room links stay isolated across hosts, retries cannot extend them and credits remain searchable',t=>{
  const a=setup(t),b=setup(t)
  const artist=a.join('artist'), listener=a.join('listener')
  const other=b.join('artist')
  a.join('reviewer','moderator')
  b.join('reviewer','moderator')
  const command={...release(),days:1}
  assert.equal(artist.run({...command,days:-1}).status,400)
  const link=artist.run(command)
  assert.equal(link.status,200)
  assert.equal(other.run(release()).status,200)
  assert.equal(b.room.handle(artist.token,feed()).status,401)
  assert.equal(listener.run(comment(link.id)).status,200)
  assert.equal(artist.run(release()).status,409)
  const first=listed(listener,{...feed(),search:'Jules'})[0]
  assert.equal(first.id,link.id)
  a.move(day-1)
  assert.equal(artist.run(command).id,link.id)
  assert.equal(listed(listener)[0].expires,first.expires)
  a.move(1)
  const late=a.join('late')
  assert.deepEqual(listed(late),[])
  assert.equal(a.db.prepare('SELECT COUNT(*) AS n FROM comments').get().n,0)
  assert.equal(listed(other).length,1)
})

test('private release counts respect the viewer, read state, reciprocal blocks and expiry',t=>{
  const {join,move,room}=setup(t)
  const author=join('artist'),listener=join('listener')
  join('reviewer','moderator')
  const {id}=author.run({...release(),days:1})
  const mine=()=>author.run(feed('mine'))
  const stats=()=>JSON.parse(JSON.stringify(author.run({type:'export'}).data.releaseActivity))
  const post=comment(id)
  for (const who of [author,listener]){
    assert.equal(who.run({type:'like',id,on:true}).status,200)
    assert.equal(who.run({type:'save',id,on:true}).status,200)
  }
  author.run(comment(id))
  listener.run(post)
  assert.equal(mine().validFor,300000)
  const initial=mine().rows[0]
  assert.equal(initial.likes,2)
  assert.deepEqual(initial.activity,{likes:1,comments:1,unread:1})
  assert.equal(listener.run(feed()).rows[0].activity,undefined)
  assert.deepEqual(listener.run({type:'export'}).data.releaseActivity,[])
  assert.deepEqual(stats(),[{track:id,expires:initial.expires,likes:1,comments:1,unread:1}])
  author.run({type:'readReplies',ids:[mine().activity.recent[0].receipt]})
  assert.equal(stats()[0].unread,0)
  listener.run({type:'block',id:author.actor.id,on:true})
  assert.deepEqual(mine().rows[0].activity,{likes:0,comments:0,unread:0})
  assert.equal(stats()[0].comments,0)
  move(day-500)
  assert.equal(mine().validFor,500)
  move(500)
  assert.equal(author.run({type:'export'}).status,401)
  const recovered=room.handle('',{type:'recover',code:author.next,next:code()})
  assert.equal(recovered.status,200)
  assert.deepEqual(room.handle(recovered.token,{type:'export'}).data.releaseActivity,[])
  assert.equal(room.handle(recovered.token,feed('mine')).activity.comments,0)
})

test('copy reads require a fresh visible link and expire with the viewer or release',t=>{
  const {join,move,room}=setup(t)
  const artist=join('artist'),listener=join('listener'),moderator=join('moderator','moderator')
  const first=artist.run({...release(),days:1})
  const copy={type:'verifyLink',id:first.id}
  assert.deepEqual(listener.run(copy),{status:200,link:release().release.link,validFor:30000})
  assert.equal(listener.run({...copy,link:'other'}).status,400)
  const hidden=artist.run(release('artist','hidden'))
  artist.run({type:'block',id:listener.actor.id,on:true})
  assert.equal(listener.run(copy).status,404)
  artist.run({type:'block',id:listener.actor.id,on:false})
  assert.equal(listener.run(report(hidden.id)).status,201)
  assert.equal(moderator.run({type:'review',id:moderator.run(queue).rows[0].id,decision:'remove'}).status,200)
  assert.equal(listener.run({...copy,id:hidden.id}).status,404)
  move(day-250)
  assert.equal(listener.run(copy).validFor,250)
  const fresh=room.handle('',{type:'recover',code:listener.next,next:code()})
  assert.equal(listener.run(copy).status,401)
  assert.equal(room.handle(fresh.token,copy).validFor,250)
  move(250)
  assert.equal(room.handle(fresh.token,copy).status,404)
})

test('stale curator decisions cannot survive showcase expiry or leak through export',t=>{
  const {join,move,room}=setup(t)
  const curator=join('curator','moderator'),artist=join('artist')
  const call=curator.run({type:'openCall',theme:'Original tracks'}).id
  const id=artist.run(release()).id
  assert.equal(artist.run({type:'enterCall',id,call,on:true,intent:artist.run(feed('mine')).call.intent}).status,200)
  const receipt=listed(curator,feed('submitted'))[0].receipt
  move(14*day-400)
  const fresh=user=>room.handle('',{type:'recover',code:user.next,next:code()}).token
  const owner=fresh(artist),reviewer=fresh(curator)
  assert.equal(room.handle(owner,feed('mine')).validFor,400)
  move(400)
  assert.deepEqual(room.handle(owner,{type:'export'}).data.entries,[])
  assert.deepEqual(room.handle(reviewer,{type:'export'}).data.showcase,[])
  assert.equal(room.handle(reviewer,{type:'feature',id,call,on:true,receipt}).status,404)
  assert.equal(room.handle(owner,feed('mine')).rows[0].entry,undefined)
  assert.deepEqual(room.handle(reviewer,feed('submitted')).rows,[])
})

test('exact handles distinguish identical artist names without bypassing blocks or withdrawals',t=>{
  const {join}=setup(t)
  join('moderator','moderator')
  const a=join('artist'),b=join('artist_too'),listener=join('listener')
  assert.equal(b.run({type:'profile',artist:'artist',bio:'same name'}).status,200)
  const first=a.run(release()).id
  const second=b.run(release('artist','echo')).id
  assert.equal(listed(listener,feed('all','artist')).length,2)
  assert.deepEqual(listed(listener,feed('all','@ARTIST')).map(row=>row.id),[first])
  assert.deepEqual(listed(listener,feed('all','@art')),[])
  assert.equal(b.run({type:'block',id:listener.actor.id,on:true}).status,200)
  assert.deepEqual(listed(listener,feed('all','@artist_too')),[])
  assert.equal(a.run({type:'withdraw',id:first}).status,200)
  assert.deepEqual(listed(listener,feed('all','@artist')),[])
  assert.deepEqual(listed(b,feed('mine','@artist_too')).map(row=>row.id),[second])
})

test('withdrawing or expiring the current link invalidates delayed submissions for another track',t=>{
  for(const expiry of [true,false]){
    const {join,db}=setup(t)
    const curator=join('curator','moderator'),member=join('member')
    const call=curator.run({type:'openCall',theme:'Instrumentals'}).id
    const a=member.run({...release('member','one'),days:1}).id
    const b=member.run(release('member','two')).id
    const action=id=>({type:'enterCall',call,id,on:true,intent:member.run(feed('mine')).call.intent})
    assert.equal(member.run(action(a)).status,200)
    const delayed=action(b)
    assert.equal(member.run(delayed).status,409)
    if(expiry)db.exec('UPDATE link_terms SET expires=0')
    else assert.equal(member.run({type:'withdraw',id:a}).status,200)
    assert.equal(member.run(delayed).status,409)
    assert.deepEqual(listed(curator,feed('submitted')),[])
    assert.equal(member.run(action(b)).status,200)
    assert.deepEqual(listed(curator,feed('submitted')).map(row=>row.id),[b])
  }
})

test('one owner slot covers hidden pages, competing submissions and a stale same-track review',async t=>{
  const {join}=setup(t)
  const judge=join('curator','moderator'),member=join('artist'),other=join('listener')
  const call=judge.run({type:'openCall',theme:'Original tracks'}).id
  const first=member.run(release('artist','first-entry')).id
  const early=member.run(feed('mine')).call
  for(let i=0;i<limits.page;i++)member.run(release('artist','later-'+i))
  const page=member.run(feed('mine'))
  assert.ok(page.next)
  assert.equal(page.call.myEntry,null)
  assert.equal(page.call.intent,early.intent)
  const enter=(id,intent)=>({type:'enterCall',call,id,intent,on:true})
  const second=page.rows[0].id
  // Two tabs in the same session have already read the same grant.
  const pair=await Promise.all([first,second].map(id=>new Promise(resolve=>
    setImmediate(()=>resolve(member.run(enter(id,early.intent)).status)))))
  assert.deepEqual(pair,[200,409])
  const hidden=member.run(feed('mine'))
  assert.equal(hidden.call.myEntry.state,'pending')
  assert.equal(hidden.call.intent,undefined)
  assert.equal(JSON.stringify(hidden).includes(first),false)
  const search=member.run(feed('mine','matches nothing'))
  assert.equal(search.rows.length,0)
  assert.deepEqual(search.call.myEntry,hidden.call.myEntry)
  const review={type:'reviewEntry',call,review:hidden.call.myEntry.review}
  assert.equal(member.run(enter(second,review.review)).status,409)
  assert.equal(other.run(feed()).call.myEntry,null)
  assert.equal(judge.run(feed()).call.myEntry,undefined)
  for(const viewer of [judge,other])assert.equal(viewer.run(review).status,409)
  const result=member.run(review)
  assert.equal(result.id,first)
  assert.equal(result.owner,member.actor.id)
  assert.match(result.link,/first-entry$/)
  assert.equal(result.receipt,undefined)
  const older=member.run(feed('mine','',page.next))
  assert.equal(older.call.intent,result.intent)
  assert.equal(older.rows[0].id,first)
  const receipt=judge.run(feed('submitted')).rows[0].receipt
  assert.equal(judge.run({type:'feature',call,id:first,receipt,on:true}).status,200)
  assert.equal(member.run(review).state,'featured')
  const retract={type:'retractEntry',id:first,call,intent:result.intent}
  assert.equal(member.run(retract).status,200)
  assert.equal(member.run(enter(first,member.run(feed('mine')).call.intent)).status,200)
  assert.equal(member.run(review).status,409)
  assert.equal(member.run(retract).status,409)
  assert.equal(member.run(feed('mine')).call.myEntry.state,'pending')
})

test('review rechecks removal, reciprocal block, expiry and session before any off-page disclosure',t=>{
  for(const cause of ['remove','block','expire','leave']){
    const {join,move,db}=setup(t)
    const judge=join('curator','moderator'),member=join('artist'),other=join('listener')
    const call=judge.run({type:'openCall',theme:'Instrumentals'}).id
    const id=member.run({...release(),days:1}).id
    const intent=member.run(feed('mine')).call.intent
    assert.equal(member.run({type:'enterCall',id,on:true,call,intent}).status,200)
    // A one-day session normally shares this deadline. Expire only the
    // link to isolate review authorization from sign-out.
    db.exec('UPDATE link_terms SET expires=expires-10000')
    move(day-13500)
    const none=member.run(feed('mine','empty page'))
    assert.equal(none.validFor,3500)
    const review={type:'reviewEntry',call,review:none.call.myEntry.review}
    assert.equal(member.run(review).validFor,3500)
    if(cause==='remove'){
      const reportId=other.run(report(id)).id
      assert.equal(judge.run({type:'review',id:reportId,decision:'remove'}).status,200)
      assert.equal(member.run(feed()).call.myEntry.state,'hidden')
      const hidden=member.run(review)
      assert.equal(hidden.state,'hidden')
      assert.equal(hidden.title,undefined)
      assert.equal(hidden.link,undefined)
      assert.equal(member.run({type:'retractEntry',id,call,intent:hidden.intent}).status,200)
      assert.equal(member.run(feed()).call.myEntry,null)
    }else{
      if(cause==='block')assert.equal(judge.run({type:'block',id:member.actor.id,on:true}).status,200)
      if(cause==='leave')assert.equal(member.run({type:'leave'}).status,200)
      if(cause==='expire')move(3500)
      assert.deepEqual(member.run(review),{status:cause==='expire'?409:cause==='leave'?401:404})
    }
  }
})

const reviewWithdrawal={type:'reviewWithdrawal'}
const confirmWithdrawal=receipt=>({type:'confirmWithdrawal',receipt})

test('reserved withdrawal never lists an off-page link and consumes only the reviewed entry',t=>{
  const {join,db}=setup(t)
  const curator=join('curator','moderator'),member=join('artist'),observer=join('other')
  const call=curator.run({type:'openCall',theme:'Instrumentals'}).id
  const id=member.run(release()).id
  const intent=member.run(feed('mine')).call.intent
  assert.equal(member.run({type:'enterCall',call,id,on:true,intent}).status,200)
  const reference=member.run(feed('mine','missing')).call.myEntry.review
  db.prepare('UPDATE budget SET n=? WHERE key=?').run(limits.normal,'all')
  db.prepare('UPDATE budget SET n=? WHERE key=?').run(limits.perViewer,member.actor.id)
  assert.equal(member.run(feed('mine')).status,429)
  assert.equal(member.run({type:'reviewEntry',call,review:reference}).status,429)
  assert.equal(member.run({...reviewWithdrawal,id}).status,400)
  assert.deepEqual(observer.run(reviewWithdrawal),{status:200,state:'none'})
  const review=member.run(reviewWithdrawal)
  assert.deepEqual(Object.keys(review).sort(),['receipt','state','status','validFor'])
  assert.equal(review.state,'pending')
  assert.equal(review.validFor,30000)
  assert.match(review.receipt,/^[0-9]+\.[0-9a-f]{64}$/)
  const request=confirmWithdrawal(review.receipt)
  assert.equal(observer.run(request).status,409)
  assert.equal(member.run({...request,id}).status,400)
  assert.equal(member.run(request).status,200)
  assert.equal(member.run(request).status,409)
  assert.deepEqual(member.run(reviewWithdrawal),{status:200,state:'none'})
  assert.equal(db.prepare('SELECT count(*) n FROM tracks WHERE owner=?').get(member.actor.id).n,1)
  assert.equal(db.prepare('SELECT count(*) n FROM submission_intents').get().n,0)
  db.prepare('UPDATE budget SET n=? WHERE key=?').run(limits.daily,'all')
  assert.equal(member.run(reviewWithdrawal).status,429)
})

test('reserved withdrawal rechecks expiry, moderation, changed selections, re-entry and session ownership',t=>{
  const {join,room,move,db}=setup(t)
  const curator=join('curator','moderator'),owner=join('artist'),listener=join('listener')
  const call=curator.run({type:'openCall',theme:'Instrumentals'}).id
  const id=owner.run({...release(),days:1}).id
  const enter=()=>owner.run({type:'enterCall',call,id,on:true,intent:owner.run(feed('mine')).call.intent})
  assert.equal(enter().status,200)
  const first=owner.run(reviewWithdrawal)
  const action=confirmWithdrawal(first.receipt)
  const [stamp,signature]=first.receipt.split('.')
  assert.equal(owner.run(confirmWithdrawal((Number(stamp)-1)+'.'+signature)).status,409)
  move(30000)
  assert.equal(owner.run(action).status,409)
  const pending=owner.run(reviewWithdrawal)
  const receipt=curator.run(feed('submitted')).rows[0].receipt
  assert.equal(curator.run({type:'feature',call,id,on:true,receipt}).status,200)
  assert.equal(owner.run(confirmWithdrawal(pending.receipt)).status,409)
  const selected=owner.run(reviewWithdrawal)
  assert.equal(selected.state,'featured')
  assert.equal(owner.run(confirmWithdrawal(selected.receipt)).status,200)
  assert.equal(enter().status,200)
  assert.equal(owner.run(confirmWithdrawal(selected.receipt)).status,409)
  const second=owner.run(reviewWithdrawal)
  const ticket=listener.run(report(id)).id
  assert.equal(curator.run({type:'review',id:ticket,decision:'remove'}).status,200)
  assert.equal(owner.run(confirmWithdrawal(second.receipt)).status,409)
  const hidden=owner.run(reviewWithdrawal)
  assert.equal(hidden.state,'hidden')
  assert.deepEqual(Object.keys(hidden).sort(),['receipt','state','status','validFor'])
  const fresh=room.handle('',{type:'recover',code:owner.next,next:code()})
  assert.equal(room.handle(fresh.token,confirmWithdrawal(hidden.receipt)).status,409)
  db.exec('UPDATE link_terms SET expires=expires-10000')
  move(day-30000-15000)
  const remaining=room.handle(fresh.token,reviewWithdrawal)
  assert.equal(remaining.validFor,5000)
  assert.equal(room.handle(fresh.token,confirmWithdrawal(remaining.receipt)).status,200)
})

// Simulate a deadline passing while waiting to authorize the actual command
// after metering. Advance at the locked session read, not the first token lookup.
function crossLinkDeadline(t,{db,move}){
  db.exec('UPDATE link_terms SET expires=expires-5000')
  move(day-5001)
  const prepare=db.prepare.bind(db)
  let advanced=false
  t.mock.method(db,'prepare',sql=>{
    if(!advanced&&db.isTransaction&&sql.includes('FROM sessions WHERE key=')){
      advanced=true
      move(1)
    }
    return prepare(sql)
  })
  return ()=>assert.equal(advanced,true,'The deadline must pass inside the command lock')
}

test('link expiry during authorization removes owner counts and showcase state before reads or decisions',t=>{
  for(const action of ['mine','export','submit','feature']){
    const host=setup(t)
    const curator=host.join('curator','moderator'),artist=host.join('artist'),listener=host.join('listener')
    const call=curator.run({type:'openCall',theme:'Instrumentals'}).id
    const id=artist.run({...release(),days:1}).id
    assert.equal(listener.run(comment(id)).status,200)
    const submit={type:'enterCall',call,id,on:true,intent:artist.run(feed('mine')).call.intent}
    if(action!=='submit')assert.equal(artist.run(submit).status,200)
    const receipt=listed(curator,feed('submitted'))[0]?.receipt
    if(action!=='submit')assert.ok(receipt)
    const crossed=crossLinkDeadline(t,host)
    if(action==='mine'){
      const page=artist.run(feed('mine'))
      assert.equal(page.status,200)
      assert.equal(page.activity.links,0)
      assert.equal(page.activity.comments,0)
      assert.deepEqual(page.rows,[])
      assert.equal(page.call.myEntry,null)
    }else if(action==='export'){
      const {data}=artist.run({type:'export'})
      assert.deepEqual(data.releases,[])
      assert.deepEqual(data.releaseActivity,[])
      assert.deepEqual(data.entries,[])
      assert.equal(data.activity.comments,0)
    }else if(action==='submit')assert.equal(artist.run(submit).status,404)
    else assert.equal(curator.run({type:'feature',call,id,on:true,receipt}).status,404)
    crossed()
    for(const table of ['tracks','comments','entries','entry_reviews'])
      assert.equal(host.db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n,0)
  }
})

test('committed expiry does not consume an unrelated withdrawal permit on rejection',t=>{
  const {db,join}=setup(t)
  const curator=join('curator','moderator'),artist=join('artist')
  const call=curator.run({type:'openCall',theme:'Instrumentals'}).id
  const id=artist.run(release()).id
  const other=artist.run({...release('artist','expired'),days:1}).id
  assert.equal(artist.run({type:'enterCall',call,id,on:true,intent:artist.run(feed('mine')).call.intent}).status,200)
  const intent=artist.run(feed('mine')).call.intent
  db.exec('UPDATE link_terms SET expires=0')
  assert.equal(artist.run({type:'retractEntry',call,id:other,intent}).status,409)
  assert.equal(db.prepare('SELECT id FROM tracks WHERE id=?').get(other),undefined)
  assert.equal(artist.run({type:'retractEntry',call,id,intent}).status,200)
})

test('revoking a curator retires pending reviews and late submissions even with another moderator',t=>{
  const {join,db}=setup(t)
  const curator=join('curator','moderator'),next=join('successor','moderator')
  const owner=join('owner'),late=join('late')
  const open={type:'openCall',theme:'Original tracks'}
  const call=curator.run(open).id
  function submit(user,slug){
    const id=user.run(release(slug,slug)).id
    return {type:'enterCall',call,id,on:true,intent:user.run(feed('mine')).call.intent}
  }
  const first=submit(owner,'owner'),second=submit(late,'late')
  assert.equal(owner.run(first).status,200)
  const [pending]=listed(curator,feed('submitted'))
  assert.equal(pending.entry,'pending')
  // An operator changes the curator's role while both actions are in flight.
  db.prepare("UPDATE artists SET role='member' WHERE id=?").run(curator.actor.id)
  assert.equal(late.run(second).status,404)
  for(const table of ['showcase','entries','entry_reviews','submission_intents'])
    assert.equal(db.prepare('SELECT count(*) AS n FROM '+table).get().n,0)
  assert.equal(curator.run({type:'feature',id:first.id,call,on:true,receipt:pending.receipt}).status,404)
  assert.deepEqual(listed(curator,feed('submitted')),[])
  assert.deepEqual(curator.run({type:'export'}).data.showcase,[])
  assert.deepEqual(owner.run({type:'export'}).data.entries,[])
  assert.equal(listed(owner,feed('mine'))[0].entry,undefined)
  assert.equal(listed(owner,feed('all','Sky')).length,2)
  assert.equal(next.run(open).status,200)
  assert.equal(curator.run(feed('submitted')).status,403)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})
