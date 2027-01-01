// Disposable Hub and Xet transports for the browser test. This fixture accepts
// only the synthetic user's own projects. It has no external network client.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

export function hfFixture() {
  const projects = new Map()
  const ident = '0123456789abcdef01234567'
  const account = { type:'user', id:ident, name:'Artist', canPay:false, isPro:false }
  const json = (obj,status=200) => ({status,headers:{'content-type':'application/json'},body:JSON.stringify(obj)})
  const xet = 'fixture-xet-write'
  const casUrl = 'https://cas-server.xethub.hf.co'
  let staged
  return async request => {
    const url = new URL(request.url())
    const path = url.pathname
    const method = request.method()
    const headers = request.headers()
    if (url.origin === casUrl) {
      assert.equal(headers.authorization,'Bearer '+xet)
      if (method === 'GET' && path.startsWith('/v1/chunks/default/')) return json({},404)
      assert.equal(method,'POST')
      if (path.startsWith('/v1/xorbs/default/')) {
        const bytes = request.postDataBuffer()
        const parts = []
        for (let i = 0; i<bytes.length;) {
          assert.equal(bytes[i],0)
          assert.equal(bytes[i+4],0,'The fixture expects incompressible encrypted test pages')
          const length = bytes.readUIntLE(i+1,3)
          assert.equal(length,bytes.readUIntLE(i+5,3))
          i += 8
          assert.ok(length && i+length<=bytes.length)
          parts.push(bytes.subarray(i,i+length))
          i += length
        }
        staged = Buffer.concat(parts)
        assert.equal(staged.subarray(0,8).toString(),'OSPRIV01')
      } else assert.equal(path,'/v1/shards')
      return json({})
    }
    assert.equal(url.origin,'https://huggingface.co')
    assert.match(headers.authorization || '',/^Bearer /)
    if (path === '/api/whoami-v2') return json(account)
    if (path === '/api/buckets/Artist') return json([...projects.values()].map(p=>p.meta))
    const match = path.match(/^\/(api\/)?buckets\/(Artist\/openstudio-[a-f\d-]{36})(.*)$/)
    assert.ok(match,'Unexpected Hub path')
    const [,api,id,suffix] = match
    if (method === 'POST' && api && !suffix) {
      assert.equal(request.postDataJSON().visibility,'private')
      assert.ok(!projects.has(id))
      const meta = {id,_id:createHash('sha256').update(id).digest('hex').slice(0,24),
        author:'Artist',repoType:'bucket',private:true,cdnRegions:[],size:0,totalFiles:0}
      projects.set(id,{meta,files:new Map()})
      return json({id:meta._id,name:id.split('/')[1],url:'https://huggingface.co/buckets/'+id})
    }
    if (api && !suffix && method==='GET' && !projects.has(id)) return json({},404)
    const {meta,files} = projects.get(id)
    if (api && !suffix) return json(meta)
    if (api && suffix === '/tree') return json([...files.values()].map(f=>f.item))
    if (api && suffix === '/xet-write-token')
      return json({accessToken:xet,casUrl,exp:Math.floor(Date.now()/1000)+1800})
    if (api && suffix === '/batch') {
      assert.equal(method,'POST')
      const event = JSON.parse(request.postData())
      assert.equal(event.type,'addFile')
      assert.ok(staged)
      assert.ok(event.path.endsWith('.'+createHash('sha256').update(staged).digest('hex')))
      assert.ok(!files.has(event.path))
      files.set(event.path,{item:{path:event.path,type:'file',size:staged.length,xetHash:event.xetHash},bytes:staged})
      meta.size += staged.length
      meta.totalFiles++
      staged = undefined
      return json({success:true,processed:1,succeeded:1,failed:[]})
    }
    assert.ok(!api && suffix.startsWith('/resolve/'))
    const file = files.get(suffix.slice('/resolve/'.length))
    return file ? {status:200,headers:{'content-type':'application/octet-stream'},body:file.bytes} : json({},404)
  }
}
