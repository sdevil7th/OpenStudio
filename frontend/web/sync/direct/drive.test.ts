import { afterEach, describe, expect, it, vi } from 'vitest'
import { drive, reconcileDriveWrites } from './drive'
import { CloudFiles, type Link } from './files'
import { Pause, Reconnect, Retry, type Destination } from './transport'
import { importCode, newCode, seal, unseal } from '../private'

const marker = 'OpenStudio.osmirror'
const chunk = '12345678-1234-1234-abcd-123456789012.oschunk'
const version = '85345678-1234-1234-abcd-123456789012.osrevision'
const FOLDER = 'application/vnd.google-apps.folder'
const MEDIA = 'application/octet-stream'
const token = async ()=>'google-test-token'
const encrypted = (text:string) => new Blob(['OSPRIV01','-'.repeat(64),text])
const json = (data:unknown,status=200,headers?:HeadersInit)=>new Response(JSON.stringify(data),{status,headers})

type Meta = {
  id:string; name:string; mimeType:string; parents?:string[]
  appProperties:{studioWorkspace:string;studioFormat:string}
  size?:string; version?:string; sha256Checksum?:string
}
function owned(meta:Meta) {
  return {...meta,ownedByMe:true,shared:false,trashed:false,isAppAuthorized:true,
    capabilities:{canAddChildren:true,canEdit:true,canDownload:true,canTrash:true}}
}
function fixture() {
  const rows = new Map<string,ReturnType<typeof owned>>()
  const files = new Map<string,Uint8Array<ArrayBuffer>>()
  const created:string[] = []
  const checks:string[] = []
  const user = {me:true,permissionId:'owner123'}
  const storageQuota = {limit:'1000000000',usage:'20000'}
  let pending:Parameters<typeof reconcileDriveWrites>[0] = []
  const journal:NonNullable<Parameters<typeof drive>[2]> = async (scope,seen,add)=>{
    expect(scope).toBe('owner123/gen_0')
    const {next,selected} = reconcileDriveWrites(pending,seen,add)
    pending = next
    return selected
  }
  let counter = 0
  const flags = {validator:'strong',ignoreCondition:false,rejectTrash:false,dropBeforeSend:false,loseFolder:false, loseFile:false, advanceVersion:false, hideFile:false, expire:false, truncated:false, loop:false}
  const http = vi.fn(async (url:string,init:RequestInit) => {
    const {origin,pathname,searchParams:params} = new URL(url)
    expect(origin).toBe('https://www.googleapis.com')
    expect(init).toMatchObject({mode:'cors',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'})
    expect(url).not.toContain('google-test-token')
    expect(['GET','POST','PATCH']).toContain(init.method)
    const auth = new Headers(init.headers).get('Authorization')
    if (flags.expire && auth === 'Bearer google-test-token') return json({},401)
    expect(auth).toMatch(/^Bearer (google-test-token|renewed)$/)
    if (pathname === '/drive/v3/about') {
      checks.push(auth!)
      return json({user,storageQuota})
    }
    if (pathname === '/drive/v3/files/generateIds') return json({ids:['gen_'+counter++]})
    if (pathname === '/drive/v3/files' && init.method === 'POST') {
      const meta = JSON.parse(String(init.body)) as Meta
      expect(meta.mimeType).toBe(FOLDER)
      expect(meta.appProperties).toEqual({studioWorkspace:meta.id,studioFormat:'working-v1'})
      const folder = owned(meta)
      rows.set(meta.id,folder)
      if (flags.loseFolder) throw Error('lost folder ACK')
      return json(folder)
    }
    if (pathname === '/upload/drive/v3/files') {
      expect(params.get('uploadType')).toBe('multipart')
      const boundary = new Headers(init.headers).get('Content-Type')?.split('boundary=')[1]
      expect(init.body).toBeInstanceOf(Uint8Array)
      const body = new Blob([init.body as Uint8Array<ArrayBuffer>])
      const header = (await body.slice(0,2048).text()).split('\r\n')
      const meta = JSON.parse(header[3]) as Meta
      expect(header[0]).toBe('--'+boundary)
      expect(header[4]).toBe('--'+boundary)
      expect(header[5]).toBe('Content-Type: '+MEDIA)
      expect(meta).toMatchObject({parents:['gen_0'],mimeType:MEDIA,
        appProperties:{studioWorkspace:'gen_0',studioFormat:'working-v1'}})
      created.push(meta.id)
      if (flags.dropBeforeSend) throw Error('network offline')
      if (files.has(meta.id)) return json({},409)
      const prefix = header.slice(0,7).join('\r\n')+'\r\n'
      const suffix = '\r\n--'+boundary+'--\r\n'
      expect(await body.slice(-suffix.length).text()).toBe(suffix)
      const data = new Uint8Array(await body.slice(prefix.length,-suffix.length).arrayBuffer())
      files.set(meta.id,data)
      const sha256Checksum = Buffer.from(await crypto.subtle.digest('SHA-256',data)).toString('hex')
      const row = owned({...meta,version:'1',size:String(data.byteLength),sha256Checksum})
      rows.set(meta.id,row)
      if (flags.loseFile) throw Error('lost object ACK')
      const acknowledgement = json(row)
      if (flags.advanceVersion) row.version = '2'
      return acknowledgement
    }
    if (pathname === '/drive/v3/files') {
      const q = params.get('q')!
      const name = q.match(/name = '([^']+)'/)?.[1]
      const folder = q.match(/'([^']+)' in parents/)?.[1]
      const filtered = [...rows.values()].filter(r=>folder
        ? !r.trashed && r.parents?.[0] === folder && !flags.hideFile && (!name || name === r.name)
        : q.includes('mimeType') && q.includes('working-v1') && r.mimeType === FOLDER)
      const index = Number(params.get('pageToken') ?? 0)
      const end=index+(filtered.length>128?512:1)
      const nextPageToken = flags.loop ? '1' : end < filtered.length ? String(end) : undefined
      return json({files:filtered.slice(index,end),nextPageToken,incompleteSearch:flags.truncated})
    }
    const object = pathname.split('/').at(-1)!
    if (!rows.has(object)) return json({},404)
    const tag='"'+object+'-'+rows.get(object)!.version+'"'
    const match=new Headers(init.headers).get('If-Match')
    if (match && match!==tag && !flags.ignoreCondition) return json({},412)
    if (init.method==='PATCH') {
      expect(match).toBe(tag)
      if (flags.rejectTrash) return json({},412)
      expect(JSON.parse(String(init.body))).toEqual({trashed:true})
      const row=rows.get(object)!
      row.trashed=true
      return json(row)
    }
    const headers:Record<string,string>=flags.validator==='missing' ? {} :
      {etag:flags.validator==='weak'?'W/'+tag:tag}
    return params.get('alt') === 'media' ? new Response(files.get(object)) : json(rows.get(object),200,headers)
  })
  vi.stubGlobal('fetch',http)
  const api = drive(token,undefined,journal)
  return {api,http,rows,files,created,user,flags,storageQuota,checks,journal}
}
afterEach(()=>vi.unstubAllGlobals())

async function pinnedProject() {
  const {api,rows,files,http,created} = fixture()
  const destination = await api.create()
  const link:Link = {auth:{provider:'google',id:crypto.randomUUID()},destination,pins:new Map()}
  const directory = new CloudFiles(api.open(destination),link)
  await directory.refresh()
  for (const name of [marker,chunk,version]) await directory.create(name,encrypted(name))
  const pageHash = 'a'.repeat(64)
  directory.remember(chunk,pageHash)
  http.mockClear()
  const mediaReads = () => http.mock.calls.filter(([url])=>url.includes('alt=media'))
    .map(([url])=>new URL(url).pathname.split('/').at(-1))
  return {directory,link,rows,files,created,pageHash,mediaReads}
}

describe('direct Google Drive working projects',()=>{
  it('uses one complete post-upload inventory and still confirms the actual bytes',async()=>{
    const {api,http}=fixture()
    const destination=await api.create()
    const directory=new CloudFiles(api.open(destination),{auth:{provider:'google',id:crypto.randomUUID()},destination,pins:new Map()})
    await directory.refresh()
    http.mockClear()
    await directory.create(marker,encrypted('check'))
    const calls=http.mock.calls.map(([url])=>new URL(url))
    const after=calls.slice(calls.findIndex(u=>u.pathname.startsWith('/upload/'))+1)
    const inventories=after.filter(u=>u.pathname==='/drive/v3/files')
    expect(inventories).toHaveLength(1)
    expect(inventories[0].searchParams.get('q')).not.toContain('name =')
    expect(after.some(u=>u.pathname.endsWith('/gen_0'))).toBe(true)
    expect(after.filter(u=>u.searchParams.get('alt')==='media')).toHaveLength(1)
  })
  it.each([true,false])('keeps writable projects visible beside a restricted folder (restricted first %s)',async first=>{
    const {api,rows}=fixture()
    const a=await api.create(), b=await api.create()
    const [bad,good]=first?[a,b]:[b,a]
    rows.get(bad.id)!.capabilities.canAddChildren=false
    await expect(api.discover()).resolves.toEqual([good])
    await expect(api.open(bad).list()).rejects.toThrow(Pause)
    rows.get(good.id)!.capabilities.canAddChildren=false
    await expect(api.discover()).rejects.toThrow(Pause)
  })

  it('allows readback but no more uploads when concurrent Drive files exceed the byte budget',async()=>{
    const {api,rows,created}=fixture()
    const target=await api.create()
    const remote=api.open(target)
    await remote.create(marker,encrypted('check'))
    const row=rows.get(created[0])!
    // Metadata only. No gigabyte-scale audio fixture is allocated.
    for(let i=0;i<288;i++)rows.set('page_'+i,{...row,id:'page_'+i,name:crypto.randomUUID()+'.oschunk',size:'4194304'})
    const catalog=await remote.list()
    expect(catalog.size).toBe(289)
    expect((await remote.read(marker,catalog.get(marker)!)).size).toBe(Number(row.size))
    await expect(remote.create(chunk,encrypted('extra'))).rejects.toThrow(Pause)
    expect(created).toHaveLength(1)
  })

  it('resumes the exact reserved working folder after a restart and rejects a different account',async()=>{
    const {api,http,user}=fixture()
    const reserved=await api.reserve!()
    expect(http.mock.calls.every(([,init])=>init.method==='GET')).toBe(true)
    const target=await api.create(reserved)
    expect(await drive(token).create(reserved)).toEqual(target)
    expect(http.mock.calls.filter(([,init])=>init.method==='POST')).toHaveLength(1)
    user.permissionId='another-user'
    await expect(drive(token).create(reserved)).rejects.toThrow(Reconnect)
    expect(http.mock.calls.filter(([,init])=>init.method==='POST')).toHaveLength(1)
  })
  it('moves only exact private Studio object IDs to Drive trash without permanent deletion',async()=>{
    const {api,http,rows}=fixture()
    const remote=api.open(await api.create())
    for (const name of [marker,chunk,version]) await remote.create(name,encrypted(name))
    const catalog=await remote.list()
    await expect(remote.trash!(marker,catalog.get(marker)!)).rejects.toThrow(Pause)
    await expect(remote.trash!(chunk,catalog.get(version)!)).rejects.toThrow(Retry)
    const page=rows.get('gen_2')!
    for (const change of [{version:'2'}, {name:version}, {parents:['other']}, {shared:true}]) {
      rows.set(page.id,{...page,...change})
      await expect(remote.trash!(chunk,catalog.get(chunk)!)).rejects.toThrow(Pause)
    }
    expect(http.mock.calls.filter(([,init])=>init.method==='PATCH')).toHaveLength(0)
    rows.set(page.id,page)
    await remote.trash!(chunk,catalog.get(chunk)!)
    expect(http.mock.calls.filter(([,init])=>init.method==='PATCH').map(([url])=>new URL(url).pathname))
      .toEqual(['/drive/v3/files/gen_2'])
    expect(page.trashed).toBe(true)
    expect(Array.from((await remote.list()).keys())).toEqual([marker,version])
  })
  it.each([false,undefined])('defers cleanup without Trash permission (%s) but accepts another save',async canTrash=>{
    const {api,rows,http}=fixture()
    const remote=api.open(await api.create())
    await remote.create(version,encrypted('source'))
    const known=(await remote.list()).get(version)!
    const page=rows.get(known.version.split(':')[0])!
    Object.assign(page.capabilities,{canTrash})
    await expect(remote.create(version.replace('.osrevision','.oscompact'),encrypted('receipt'))).rejects.toThrow(/cleanup paused/)
    await expect(remote.trash!(version,known)).rejects.toThrow(/cleanup paused/)
    expect(http.mock.calls.filter(([,init])=>init.method==='PATCH')).toHaveLength(0)
    await remote.create(chunk,encrypted('new audio'))
    expect((await remote.list()).has(chunk)).toBe(true)
  })
  it.each(['missing','weak','ignored'])('keeps all revisions without a usable conditional validator (%s)',async kind=>{
    const {api,flags,http,created}=fixture()
    const remote=api.open(await api.create())
    await remote.create(version,encrypted('source'))
    const known=(await remote.list()).get(version)!
    flags.validator=kind
    flags.ignoreCondition=kind==='ignored'
    await expect(remote.create(version.replace('.osrevision','.oscompact'),encrypted('receipt'))).rejects.toThrow(/cleanup paused/)
    await expect(remote.trash!(version,known)).rejects.toThrow(/cleanup paused/)
    expect(http.mock.calls.filter(([,init])=>init.method==='PATCH')).toHaveLength(0)
    expect(created).toHaveLength(1)
    expect(await (await remote.read(version,known)).text()).toBe(await encrypted('source').text())
  })
  it('keeps a raced object on a failed conditional trash without any unconditional retry',async()=>{
    const {api,flags,http,rows}=fixture()
    const remote=api.open(await api.create())
    await remote.create(chunk,encrypted('page'))
    const known=(await remote.list()).get(chunk)!
    flags.rejectTrash=true
    await expect(remote.trash!(chunk,known)).rejects.toThrow(Retry)
    const writes=http.mock.calls.filter(([,init])=>init.method==='PATCH')
    expect(writes).toHaveLength(1)
    expect(new Headers(writes[0][1].headers).get('If-Match')).toBe('"gen_1-1"')
    expect(rows.get('gen_1')?.trashed).toBe(false)
  })
  it('stops before receipt and again before trash if another writer published a branch',async()=>{
    const {api,http,rows}=fixture()
    const target=await api.create(), a=api.open(target), b=api.open(target)
    await a.create(version,encrypted('initial'))
    const known=(await a.list()).get(version)!
    const receipt=version.replace('.osrevision','.oscompact')
    await b.create(crypto.randomUUID()+'.osrevision',encrypted('new branch'))
    await expect(a.create(receipt,encrypted('old plan'))).rejects.toThrow(Retry)
    await expect(a.trash!(version,known)).rejects.toThrow(Retry)
    expect([...rows.values()].some(row=>row.name===receipt || row.trashed)).toBe(false)
    expect(http.mock.calls.some(([,init])=>init.method==='PATCH')).toBe(false)
  })
  it('allows one monotonic metadata advance only on immediate upload readback',async()=>{
    const {api,rows}=fixture()
    const remote=api.open(await api.create())
    const catalog=await remote.create(chunk,encrypted('audio'))
    if(!catalog)throw Error('Missing upload inventory')
    const known=catalog.get(chunk)!
    rows.get('gen_1')!.version='2'
    expect(await (await remote.read(chunk,known)).text()).toEqual(await encrypted('audio').text())
    expect(known.version.split(':')[1]).toBe('1')
    await expect(remote.read(chunk,known)).rejects.toThrow(Retry)
  })
  it('expires the upload exception even if the first read rejects a stale listing',async()=>{
    const {api,rows}=fixture()
    const remote=api.open(await api.create())
    const catalog=await remote.create(chunk,encrypted('audio'))
    if(!catalog)throw Error('Missing upload inventory')
    const known=catalog.get(chunk)!
    rows.get('gen_1')!.version='2'
    await expect(remote.read(chunk,{...known,version:'stale'})).rejects.toThrow(Retry)
    await expect(remote.read(chunk,known)).rejects.toThrow(Retry)
  })
  it.each(['settles','keeps moving','rolls back','digest changes'])(
    'bounds a post-upload readback when the Drive metadata version %s',async condition=>{
      const {api,http,rows}=fixture()
      const remote=api.open(await api.create())
      await remote.create(chunk,encrypted('audio'))
      const known=(await remote.list()).get(chunk)!
      const serve=http.getMockImplementation()!
      let downloads=0
      http.mockImplementation(async(url,init)=>{
        const response=await serve(url,init)
        if(url.includes('alt=media')){
          const row=rows.get('gen_1')!
          downloads++
          if(condition==='digest changes')row.sha256Checksum='0'.repeat(64)
          row.version=downloads===1?'2':condition==='rolls back'?'1':condition==='keeps moving'?'3':'2'
        }
        return response
      })
      if(condition==='settles')
        expect(await (await remote.read(chunk,known)).text()).toEqual(await encrypted('audio').text())
      else await expect(remote.read(chunk,known)).rejects.toThrow(Retry)
      expect(downloads).toBe(condition==='digest changes'?1:2)
      expect(known.version.split(':')[1]).toBe('1')
    })
  it('does not expose downloaded bytes after a file is moved during a read or a folder becomes shared',async()=>{
    const {api,http,rows}=fixture()
    const remote=api.open(await api.create())
    await remote.create(chunk,encrypted('audio'))
    const known=(await remote.list()).get(chunk)!
    const serve=http.getMockImplementation()!
    http.mockImplementation(async(url,init)=>{
      const response=await serve(url,init)
      if (url.includes('alt=media')) rows.get('gen_1')!.parents=['outside']
      return response
    })
    await expect(remote.read(chunk,known)).rejects.toThrow(/private/)
    rows.get('gen_1')!.parents=['gen_0']
    rows.get('gen_0')!.shared=true
    http.mockClear()
    await expect(remote.read(chunk,known)).rejects.toThrow(/private/)
    expect(http.mock.calls.some(([url])=>url.includes('alt=media'))).toBe(false)
  })
  it('will not reuse an ambiguous journal reservation or a file ID bound to another name',()=>{
    const saved={name:chunk,digest:'c'.repeat(64),file:'pinid'}
    expect(()=>reconcileDriveWrites([saved,{...saved,file:'different'}],new Map())).toThrow(/pending/)
    expect(()=>reconcileDriveWrites([saved,{...saved,name:version}],new Map())).toThrow(/pending/)
    const seen=new Map([[version,{size:55,version:'pinid:1:'+saved.digest}]])
    expect(()=>reconcileDriveWrites([saved],seen)).toThrow(/pending/)
    expect(()=>reconcileDriveWrites([],seen,saved)).toThrow(/pending/)
  })
  it('confirms an upload whose Drive version advances before the first search result',async()=>{
    const {api,flags,created,rows,http} = fixture()
    const project = api.open(await api.create())
    flags.advanceVersion = true
    await project.create(marker,encrypted('first upload'))
    expect(created).toEqual(['gen_1'])
    expect(http.mock.calls.some(([url])=>url.includes('/files/gen_1?alt=media'))).toBe(true)
    const pin = (await project.list()).get(marker)!
    expect(pin.version).toBe('gen_1:2:'+rows.get('gen_1')!.sha256Checksum)
  })
  it('re-reads only files with higher Drive versions and keeps verified page hashes across metadata changes',async()=>{
    const {directory,link,rows,created,pageHash,mediaReads} = await pinnedProject()
    const [markerID,pageID,revisionID] = created
    rows.get(pageID)!.version = '9'
    await directory.refresh()
    expect(mediaReads()).toEqual([pageID])
    expect(directory.revalidated).toBe(true)
    expect(directory.verified(chunk,pageHash)).toBe(true)
    rows.get(pageID)!.version = '10'
    rows.get(markerID)!.version = '2'
    rows.get(revisionID)!.version = '2'
    await directory.refresh()
    expect(mediaReads().slice(1).sort()).toEqual([...created].sort())
    for (const id of created) {
      const row = rows.get(id)!
      expect(link.pins.get(row.name)?.version).toBe([id,row.version,row.sha256Checksum].join(':'))
    }
    expect(directory.verified(chunk,pageHash)).toBe(true)
    await directory.refresh()
    expect(mediaReads()).toHaveLength(4)
    expect(created).toHaveLength(3)
    const before = structuredClone(link.pins)
    rows.get(pageID)!.version = '9'
    await expect(directory.refresh()).rejects.toThrow(Pause)
    expect(link.pins).toEqual(before)
  })
  it('pauses on tampered media despite unchanged Drive checksum metadata and a pending local copy',async()=>{
    const {directory,link,rows,files,created,mediaReads} = await pinnedProject()
    const before = structuredClone(link.pins)
    const pageID = created[1]
    rows.get(pageID)!.version = '2'
    files.get(pageID)![0] ^= 1
    await expect(directory.refresh()).rejects.toThrow(Pause)
    expect(mediaReads()).toEqual([pageID])
    expect(link.pins).toEqual(before)
  })
  it.each(['ID','checksum','size','missing file','unrelated file'])(
    'keeps all pins when a metadata update accompanies an unsafe change (%s)',async change=>{
      const {directory,link,rows,files,created,mediaReads} = await pinnedProject()
      const before = structuredClone(link.pins)
      const [markerID,pageID] = created
      rows.get(markerID)!.version = '2'
      const page = rows.get(pageID)!
      page.version = '2'
      if (change==='ID') {
        rows.delete(pageID)
        rows.set('other_id',{...page,id:'other_id'})
        files.set('other_id',files.get(pageID)!)
      }
      if (change==='checksum') page.sha256Checksum = '0'.repeat(64)
      if (change==='size') page.size = String(Number(page.size)+1)
      if (change==='missing file') rows.delete(pageID)
      if (change==='unrelated file') rows.set('extra',{...page,id:'extra',name:'unrelated.wav'})
      await expect(directory.refresh()).rejects.toThrow(Pause)
      expect(link.pins).toEqual(before)
      expect(mediaReads().every(id=>id===markerID)).toBe(true)
      expect(created).toHaveLength(3)
    })

  it('creates, discovers and verifies immutable encrypted files across clients, paginated lists and lost folder responses',async()=>{
    const {api,flags,rows,files,journal} = fixture()
    flags.loseFolder = true
    const folder = await api.create()
    expect(folder).toMatchObject({id:'gen_0',owner:'owner123'})
    const remote = api.open(folder)
    await remote.inspect()
    expect(await remote.list()).toHaveLength(0)
    const key = await importCode(newCode())
    for (const name of [marker,chunk,version]) {
      const clear = new Blob(['music-'+name])
      await remote.create(name,await seal(clear,key))
    }
    expect(files.size).toBe(3)
    const second = drive(token,undefined,journal)
    expect(await second.discover()).toEqual([folder])
    const reader = second.open(folder)
    const inventory = await reader.list()
    expect(inventory.size).toBe(3)
    for (const [name,item] of inventory) {
      const blob = await reader.read(name,item)
      expect(await (await unseal(blob,key)).text()).toBe('music-'+name)
    }
    expect(rows.size).toBe(4)
    await expect(reader.create(marker,encrypted('different'))).rejects.toThrow(Retry)
    expect(files.size).toBe(3)
  })
  it('pins a reserved ID through a timeout, a restart and delayed search visibility',async()=>{
    const {api,flags,created,files,journal} = fixture()
    const folder = await api.create()
    const first = api.open(folder)
    flags.loseFile = true
    const source = encrypted('item')
    await expect(first.create(marker,source)).rejects.toThrow(Retry)
    flags.loseFile = false
    flags.hideFile = true
    const second = drive(token,undefined,journal).open(folder)
    await expect(second.create(marker,encrypted('re-sealed'))).rejects.toThrow(Retry)
    expect(created).toEqual(['gen_1','gen_1'])
    flags.hideFile = false
    const entry = (await second.list()).get(marker)!
    expect(await (await second.read(marker,entry)).text()).toBe(await source.text())
    expect(files.size).toBe(1)
  })
  it('resumes a re-sealed page after an interruption before the first POST reached Drive',async()=>{
    const {api,flags,created,files,journal} = fixture()
    const folder = await api.create()
    const key = await importCode(newCode())
    const plain = new Blob(['same audio'])
    const first = await seal(plain,key), next = await seal(plain,key)
    flags.dropBeforeSend = true
    await expect(api.open(folder).create(chunk,first)).rejects.toThrow(Retry)
    expect(files.size).toBe(0)
    flags.dropBeforeSend = false
    const restarted = drive(token,undefined,journal).open(folder)
    await restarted.create(chunk,next)
    expect(created).toEqual(['gen_1','gen_1'])
    expect(files.size).toBe(1)
    const remote = await restarted.read(chunk,(await restarted.list()).get(chunk)!)
    expect(await (await unseal(remote,key)).text()).toBe('same audio')
  })
  it('pauses if an unconfirmed upload appears under a different Drive ID',async()=>{
    const {api,flags,rows} = fixture()
    const project = api.open(await api.create())
    flags.loseFile = true
    await expect(project.create(marker,encrypted('a'))).rejects.toThrow(Retry)
    rows.get('gen_1')!.id = 'unexpected'
    await expect(project.list()).rejects.toThrow(/pending/)
  })
  it('checks owner before using a newly renewed token',async()=>{
    const {api,user,flags,checks,journal,http} = fixture()
    const folder = await api.create()
    const renew = vi.fn(async (refresh?:boolean)=>{
      if (refresh) user.permissionId='other-user'
      return refresh ? 'renewed' : token()
    })
    flags.expire = true
    const project = drive(renew,undefined,journal).open(folder)
    await expect(project.inspect()).rejects.toThrow(Reconnect)
    expect(renew).toHaveBeenLastCalledWith(true)
    expect(checks.at(-1)).toBe('Bearer renewed')
    expect(http.mock.calls.at(-1)?.[0]).toContain('/about')
  })
  it('renews once on a 401 and refuses a second failure',async()=>{
    const {api,flags,journal} = fixture()
    const folder = await api.create()
    flags.expire = true
    const renew = vi.fn(async (refresh?:boolean)=>refresh ? 'renewed' : token())
    await drive(renew,undefined,journal).open(folder).inspect()
    const denied = vi.fn(token)
    await expect(drive(denied,undefined,journal).open(folder).inspect()).rejects.toThrow(Reconnect)
    expect(denied).toHaveBeenCalledTimes(2)
  })
  it('rejects private-project access changes and moved files before reading any audio',async()=>{
    const {api,rows,http} = fixture()
    const folder = await api.create()
    const project = api.open(folder)
    await project.create(marker,encrypted('a'))
    const inventory = await project.list()
    rows.get('gen_1')!.parents = ['somewhere-else']
    await expect(project.read(marker,inventory.get(marker)!)).rejects.toThrow(Pause)
    expect(http.mock.calls.every(([url])=>!url.includes('alt=media'))).toBe(true)
    rows.get('gen_0')!.shared = true
    expect(await api.discover()).toEqual([])
    await expect(project.create(version,encrypted('b'))).rejects.toThrow(/private/)
    await expect(project.list()).rejects.toThrow(/private/)
    rows.get('gen_0')!.shared = false
    rows.get('gen_0')!.appProperties.studioWorkspace='other'
    await expect(project.inspect()).rejects.toThrow(Pause)
  })
  it('refuses invalid names, local bookkeeping, unbounded profiles, insufficient space and plaintext',async()=>{
    const {api,storageQuota,created} = fixture()
    const folder = await api.create()
    const project = api.open(folder)
    for (const name of ['OpenStudio.oscloud','../escape','song.wav',chunk+"'"]) {
      await expect(project.create(name,encrypted('a'))).rejects.toThrow(Pause)
    }
    await expect(project.create(marker,new Blob(['plain'.repeat(32)]))).rejects.toThrow(Pause)
    storageQuota.usage=storageQuota.limit
    await expect(project.create(marker,encrypted('a'))).rejects.toThrow(/full/)
    storageQuota.limit=''
    await expect(project.inspect()).rejects.toThrow(Pause)
    expect(created).toEqual([])
    expect(()=>api.open({...folder,id:'../bad'})).toThrow(Pause)
  })
  it('rejects duplicates and incomplete or looping searches without overwriting',async()=>{
    const {api,flags,rows} = fixture()
    const project = api.open(await api.create())
    await project.create(marker,encrypted('a'))
    flags.loop = true
    await expect(project.list()).rejects.toThrow(Pause)
    flags.loop = false
    flags.truncated = true
    await expect(project.list()).rejects.toThrow(Retry)
    flags.truncated = false
    rows.set('duplicate',{...rows.get('gen_1')!,id:'duplicate'})
    await expect(project.list()).rejects.toThrow(/duplicate/)
  })
  it('detects changed content, listing metadata and forged sizes',async()=>{
    const {api,files,rows} = fixture()
    const project = api.open(await api.create())
    await project.create(marker,encrypted('a'))
    const item = (await project.list()).get(marker)!
    await expect(project.read(marker,{...item,size:item.size+1})).rejects.toThrow(Retry)
    files.get('gen_1')![0] ^= 1
    await expect(project.read(marker,item)).rejects.toThrow(/verification/)
    rows.get('gen_1')!.version='2'
    await expect(project.read(marker,item)).rejects.toThrow(Retry)
    rows.get('gen_1')!.size='10000000'
    await expect(project.list()).rejects.toThrow(Pause)
  })
  it('respects longer daily holds and caps retry dates without treating a full account as transient',async()=>{
    const {api,http}=fixture()
    const now=Date.UTC(2026,11,29)
    const spy=vi.spyOn(Date,'now').mockReturnValue(now)
    try{
      for(const [status,reason,after,delayMs] of [
        [403,'dailyLimitExceeded','100',3600000],
        [403,'dailyLimitExceeded','7200',7200000],
        [503,'',new Date(now+180000).toUTCString(),180000],
        [429,'',new Date(now+172800000).toUTCString(),86400000],
        [429,'','-2008',60000]
      ] as const){
        http.mockResolvedValueOnce(json({error:{errors:[{reason}]}},status,{'Retry-After':after}))
        await expect(api.discover()).rejects.toMatchObject({delayMs})
      }
      http.mockResolvedValueOnce(json({error:{errors:[{reason:'storageQuotaExceeded'}]}},403,{'Retry-After':'123'}))
      await expect(api.discover()).rejects.toThrow(Pause)
    }finally{spy.mockRestore()}
  })
  it('caps response streams, respects 429 delays, redacts errors and aborts requests',async()=>{
    const {api,http} = fixture()
    http.mockResolvedValueOnce(new Response(new Uint8Array(1048577)))
    await expect(api.discover()).rejects.toThrow(/large/)
    http.mockResolvedValueOnce(json({},429,{'Retry-After':'123'}))
    await expect(api.discover()).rejects.toMatchObject({delayMs:123000})
    http.mockRejectedValueOnce(Error('google-test-token'))
    await expect(api.discover()).rejects.toThrow('Cannot reach Google Drive')
    const controller = new AbortController()
    controller.abort()
    await expect(drive(token,controller.signal).discover()).rejects.toMatchObject({name:'AbortError'})
    expect(http).toHaveBeenCalledTimes(3)
  })
  it('requires persistent transfer records before sending an upload',async()=>{
    const {api,created} = fixture()
    const folder:Destination = await api.create()
    await expect(drive(token).open(folder).create(marker,encrypted('a'))).rejects.toThrow(/device storage/)
    expect(created).toEqual([])
  })
})
