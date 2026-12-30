import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {verifyTestBundle} from './qa_bundle.mjs'

test('alternate QA path still rejects a linked root and linked asset directories',t=>{
  const temp=mkdtempSync(join(tmpdir(),'bundle-root-'))
  t.after(()=>rmSync(temp,{recursive:true,force:true}))
  const root=join(temp,'bundle')
  mkdirSync(root)
  const alias=join(temp,'alias')
  const kind=process.platform==='win32'?'junction':'dir'
  symlinkSync(root,alias,kind)
  assert.throws(()=>verifyTestBundle(alias),/Use a local build directory/)
  const target=join(temp,'outside')
  mkdirSync(target)
  symlinkSync(target,join(root,'assets'),kind)
  assert.throws(()=>verifyTestBundle(root),/directory or link/)
})
