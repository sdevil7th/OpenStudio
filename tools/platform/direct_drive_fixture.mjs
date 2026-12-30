// Disposable in-memory Drive for browser tests. Intercept every provider
// request in the test context. Never forward a credential or write to disk.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const folderType = 'application/vnd.google-apps.folder'
const mediaType = 'application/octet-stream'
const json = (value,status=200)=>({status,body:JSON.stringify(value),headers:{'content-type':'application/json'}})
const privateFile = metadata=>({
  ...metadata, ownedByMe:true, shared:false, trashed:false, isAppAuthorized:true,
  capabilities:{canAddChildren:true,canEdit:true,canDownload:true,canTrash:true},
})

export function driveFixture() {
  const rows = new Map()
  const blobs = new Map()
  const ids = new Set()
  return async function serveDrive(request) {
    const {origin,pathname,searchParams} = new URL(request.url())
    const method = request.method()
    assert.equal(origin,'https://www.googleapis.com')
    assert(['GET','POST','PATCH'].includes(method))
    const headers = await request.allHeaders()
    if (!/^Bearer [!-~]+$/.test(headers.authorization ?? '')) return json({},401)
    if (pathname === '/drive/v3/about' && method === 'GET') {
      const usage = [...blobs.values()].reduce((total,data)=>total+data.length,0)
      return json({user:{me:true,permissionId:'drive-test-owner'},storageQuota:{usage:String(usage),limit:'16106127360'}})
    }
    if (pathname === '/drive/v3/files/generateIds' && method === 'GET') {
      assert.equal(searchParams.get('count'),'1')
      assert.equal(searchParams.get('space'),'drive')
      const id = 'app_'+ids.size
      ids.add(id)
      return json({ids:[id]})
    }
    if (pathname === '/drive/v3/files' && method === 'POST') {
      const folder = request.postDataJSON()
      assert(ids.has(folder.id))
      if (rows.has(folder.id)) return json({},409)
      assert.equal(folder.mimeType,folderType)
      assert.deepEqual(folder.appProperties,{studioFormat:'working-v1',studioWorkspace:folder.id})
      const row = privateFile(folder)
      rows.set(row.id,row)
      return json(row)
    }
    if (pathname === '/upload/drive/v3/files' && method === 'POST') {
      assert.equal(searchParams.get('uploadType'),'multipart')
      const boundary = headers['content-type']?.match(/^multipart\/related;\s*boundary=([\w-]+)$/)?.[1]
      assert(boundary)
      const body = request.postDataBuffer()
      assert(body)
      const prefix = Buffer.from('--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n')
      const separator = Buffer.from('\r\n--'+boundary+'\r\nContent-Type: '+mediaType+'\r\n\r\n')
      const suffix = Buffer.from('\r\n--'+boundary+'--\r\n')
      const split = body.indexOf(separator)
      assert(split > prefix.length && body.subarray(0,prefix.length).equals(prefix) && body.subarray(-suffix.length).equals(suffix))
      const metadata = JSON.parse(body.subarray(prefix.length,split).toString('utf8'))
      assert(ids.has(metadata.id))
      if (rows.has(metadata.id)) return json({},409)
      const parent = rows.get(metadata.parents[0])
      assert.equal(parent?.mimeType,folderType)
      assert.deepEqual(metadata.appProperties,parent.appProperties)
      assert.equal(metadata.mimeType,mediaType)
      const data = body.subarray(split+separator.length,-suffix.length)
      assert.equal(data.subarray(0,8).toString(),'OSPRIV01')
      assert(data.length > 36 && data.length <= 4194340)
      const row = privateFile({...metadata,version:'1',size:String(data.length),
        sha256Checksum:createHash('sha256').update(data).digest('hex')})
      rows.set(row.id,row)
      blobs.set(row.id,data)
      return json(row)
    }
    if (pathname === '/drive/v3/files' && method === 'GET') {
      const q = searchParams.get('q')
      assert(q?.includes('trashed = false'))
      const parent = q.match(/'([^']+)' in parents/)?.[1]
      const name = q.match(/name = '([^']+)'/)?.[1]
      if (!parent) assert(q.includes('working-v1') && q.includes('mimeType'))
      const files = [...rows.values()].filter(item=>!item.trashed).filter(item=>parent
        ? item.parents?.[0] === parent && (!name || item.name === name)
        : item.mimeType === folderType)
      const start = Number(searchParams.get('pageToken') ?? 0)
      const limit = Number(searchParams.get('pageSize'))
      assert(limit > 0 && limit <= 512)
      return json({files:files.slice(start,start+limit),incompleteSearch:false,
        nextPageToken:start+limit < files.length ? String(start+limit) : undefined})
    }
    const file = pathname.match(/^\/drive\/v3\/files\/(app_\d+)$/)?.[1]
    const tag='"'+file+'-'+rows.get(file)?.version+'"'
    if (headers['if-match'] && headers['if-match']!==tag) return json({},412)
    if (file && method === 'PATCH') {
      assert.equal(headers['if-match'],tag)
      assert.deepEqual(request.postDataJSON(),{trashed:true})
      const item=rows.get(file)
      assert(item && !item.trashed && /\.(osrevision|oschunk)$/.test(item.name))
      assert.equal(item.mimeType,mediaType)
      item.trashed=true
      item.version=String(Number(item.version)+1)
      return json(item)
    }
    assert(file && method === 'GET')
    if (!rows.has(file)) return json({},404)
    if (searchParams.get('alt') === 'media') {
      assert(blobs.has(file))
      return {status:200,headers:{'content-type':mediaType},body:blobs.get(file)}
    }
    const response=json(rows.get(file))
    response.headers.etag=tag
    response.headers['access-control-expose-headers']='ETag'
    return response
  }
}
