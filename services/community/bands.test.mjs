import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRoom} from './room.mjs'

const code=()=>randomBytes(32).toString('base64url')
function setup(t) {
  const folder=mkdtempSync(join(tmpdir(),'band-'))
  let service,db,time=Date.UTC(2026,11,17)
  const restart=()=>{
    db?.close()
    db=new DatabaseSync(join(folder,'room.sqlite'))
    service=createRoom({enabled:true,db,now:()=>time})
  }
  restart()
  t.after(()=>{db.close();rmSync(folder,{recursive:true,force:true})})
  function enter(handle,role='member') {
    const next=code()
    const {actor,token}=service.handle('',{type:'join',handle,code:service.issue(role),next,artist:handle,bio:'',accepted:true})
    const api=c=>service.handle(token,c)
    const act=(action,group,fields={})=>api({type:'bands',action,...(group && {band:group.band,revision:group.revision}),...fields})
    const first=()=>act('list').bands[0]
    return {id:actor.id,handle,api,act,first,next,token}
  }
  const owner=enter('alpha'),editor=enter('beta'),viewer=enter('gamma'),guest=enter('guest')
  const moderator=enter('moderator','moderator')
  assert.equal(owner.act('create').status,200)
  function invite(user,role='viewer'){
    return owner.act('invite',owner.first(),{handle:user.handle,role})
  }
  function admit(user,role='viewer') {
    assert.equal(invite(user,role).status,200)
    assert.equal(user.act('join',user.first()).status,200)
  }
  function recover(user) {
    const fresh=service.handle('',{type:'recover',code:user.next,next:code()})
    assert.equal(fresh.status,200)
    return service.handle(fresh.token,{type:'bands',action:'list'})
  }
  return {owner,editor,viewer,guest,moderator,invite,admit,restart,recover,advance:ms=>time+=ms}
}

test('opt in, least privilege, stale edit refusal and membership revocation across restart and recovery',t=>{
  const {owner,editor,viewer,guest,moderator,admit,invite,restart,recover}=setup(t)
  admit(viewer)
  assert.equal(invite(editor,'editor').status,200)
  const pending=editor.first()
  assert.equal(pending.members,undefined)
  assert.equal(pending.phase,undefined)
  assert.equal(editor.act('phase',pending,{phase:'Recording'}).status,403)
  assert.equal(guest.act('join',pending).status,404)
  assert.equal(moderator.act('dissolve',pending).status,404)
  assert.equal(editor.act('join',pending).status,200)
  assert.equal(viewer.act('phase',viewer.first(),{phase:'Mixing'}).status,403)
  assert.equal(editor.act('remove',editor.first(),{artist:viewer.id}).status,403)
  const old=owner.first()
  assert.equal(editor.act('phase',editor.first(),{phase:'Recording'}).status,200)
  assert.equal(owner.act('remove',old,{artist:editor.id}).status,409)
  assert.equal(owner.act('invite',owner.first(),{handle:'guest',role:'moderator'}).status,400)
  restart()
  assert.equal(viewer.first().phase,'Recording')
  assert.equal(owner.act('remove',owner.first(),{artist:editor.id}).status,200)
  assert.equal(editor.act('phase',old,{phase:'Mixing'}).status,404)
  assert.deepEqual(recover(editor).bands,[])
  assert.equal(editor.act('list').status,401)
  assert.equal(recover(viewer).bands[0].role,'viewer')
  assert.equal(viewer.act('list').status,401)
})

test('transfer requires explicit acceptance and retires pending invitations, without transferring any room privileges',t=>{
  const {owner,editor,viewer,admit,invite,restart}=setup(t)
  admit(editor)
  invite(viewer)
  assert.equal(owner.act('offer',owner.first(),{artist:viewer.id}).status,409)
  assert.equal(owner.act('offer',owner.first(),{artist:editor.id}).status,200)
  assert.equal(editor.first().role,'viewer')
  assert.equal(viewer.act('take',viewer.first()).status,403)
  assert.equal(editor.act('take',editor.first()).status,200)
  restart()
  assert.equal(owner.first().role,'editor')
  assert.equal(editor.first().role,'owner')
  assert.equal(editor.api({type:'me'}).actor.role,'member')
  assert.equal(viewer.first(),undefined)
  const exported=owner.api({type:'export'}).data.bands
  assert.deepEqual(JSON.parse(JSON.stringify(exported)),[{band:owner.first().band,role:'editor',expires:null}])
  assert.equal(owner.act('dissolve',owner.first()).status,403)
  assert.equal(editor.api({type:'erase',confirm:'beta'}).status,200)
  restart()
  assert.equal(owner.first(),undefined)
})

test('block, revocation and expiry disallow a stale transfer or invite',t=>{
  const {owner,editor,viewer,guest,admit,invite,recover,advance}=setup(t)
  admit(editor,'editor')
  owner.act('offer',owner.first(),{artist:editor.id})
  const prior=editor.first()
  assert.equal(owner.api({type:'block',id:editor.id,on:true}).status,200)
  assert.equal(editor.act('take',prior).status,404)
  assert.equal(owner.first().offer,null)
  assert.equal(invite(editor).status,404)
  invite(viewer)
  const pending=viewer.first()
  owner.act('remove',owner.first(),{artist:viewer.id})
  assert.equal(viewer.act('join',pending).status,404)
  assert.equal(invite(guest).status,200)
  advance(86400001)
  assert.deepEqual(recover(guest).bands,[])
})

test('isolates room credentials and a pending invitation cannot expel a current member',t=>{
  const {owner,editor,viewer,admit,invite}=setup(t)
  const other=new DatabaseSync(':memory:')
  t.after(()=>other.close())
  const room=createRoom({enabled:true,db:other})
  assert.equal(room.handle(owner.token,{type:'bands',action:'list'}).status,401)
  admit(editor,'editor')
  invite(viewer)
  assert.equal(viewer.api({type:'block',id:editor.id,on:true}).status,200)
  assert.equal(viewer.first(),undefined)
  assert.equal(editor.first().role,'editor')
  assert.equal(owner.first().members.length,1)
  owner.act('offer',owner.first(),{artist:editor.id})
  const old=editor.first()
  assert.equal(owner.act('cancel',owner.first()).status,200)
  assert.equal(editor.act('take',old).status,409)
  assert.equal(editor.act('take',editor.first()).status,403)
  assert.equal(editor.act('leave',editor.first()).status,200)
  assert.equal(owner.act('dissolve',owner.first()).status,200)
  assert.equal(owner.first(),undefined)
})

test('roster validity is bounded by the current session and visible invitations only',t=>{
  const {owner,editor,viewer,admit,invite,advance,recover}=setup(t)
  admit(viewer)
  assert.equal(invite(editor,'editor').status,200)
  assert.equal(owner.act('list').validFor,300000)
  advance(86400000-900)
  assert.equal(viewer.act('list').validFor,900)
  const fresh=recover(viewer)
  assert.equal(fresh.validFor,300000)
  assert.equal(fresh.bands[0].members.some(row=>row.artist===editor.id),false)
  assert.equal(recover(owner).validFor,900)
  assert.equal(recover(editor).validFor,900)
})
