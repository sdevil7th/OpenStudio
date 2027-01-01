// Explicit loopback host for the private room. No static app or cloud Worker
// starts it. The CLI only reads a locally verified build and a dedicated DB.
import { createServer } from 'node:http'
import { isAbsolute, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { readBundle, verify } from '../../tools/platform/static_release.mjs'
import { createRoom } from './room.mjs'

const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.onnx':'application/octet-stream',
  '.wasm':'application/wasm','.png':'image/png','.webmanifest':'application/manifest+json'}
export async function serveRoom({enabled,db,dist,port=0}={}) {
  if (enabled!==true) throw Error('Private rooms are disabled.')
  const {files}=verify(readBundle(dist))
  const headers=Object.fromEntries(files.get('/_headers').toString().split('/sw.js')[0].trim().split('\n').slice(1)
    .map(row=>[row.slice(0,row.indexOf(':')).trim(),row.slice(row.indexOf(':')+1).trim()]))
  // The opt-in testing host may talk only to itself. Never deploy this
  // metadata flag, the private DB or any operator token in a static release.
  headers['Content-Security-Policy']=headers['Content-Security-Policy'].replace(/connect-src [^;]+;/,"connect-src 'self';")
  const index=Buffer.from(files.get('/index.html').toString()
    .replace('<head>','<head><meta name="openstudio-private-room" content="enabled">'))
  const room=createRoom({enabled,db})
  let host
  const server=createServer({requestTimeout:10000,headersTimeout:5000,maxHeaderSize:8192},async (req,res)=>{
    const send=(status,data={})=>{
      res.writeHead(status,{'Content-Type':'application/json','X-Content-Type-Options':'nosniff',
        'Cross-Origin-Resource-Policy':'same-origin','Cache-Control':'no-store'})
      res.end(JSON.stringify(data))
    }
    try {
      if (!host || req.headers.host!==host || req.socket.remoteAddress!=='127.0.0.1') return send(403)
      if(req.method==='GET') {
        const path=req.url==='/'?'/index.html':req.url
        const bytes=path==='/index.html'?index:files.get(path)
        if(!bytes || path==='/_headers')return send(404)
        res.writeHead(200,{...headers,'Content-Type':types[extname(path)]??'text/plain','Cache-Control':'no-store'})
        return res.end(bytes)
      }
      if(req.method!=='POST' || req.url!=='/private-room/v1' || req.headers.origin!=='http://'+host ||
        req.headers['content-type']!=='application/json') return send(403)
      if(Number(req.headers['content-length'])>8192) return send(413)
      const chunks=[]
      let bytes=0
      for await (const chunk of req) {
        bytes+=chunk.byteLength
        if(bytes>8192) return send(413)
        chunks.push(chunk)
      }
      const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))
      const token=req.headers.authorization?.match(/^Bearer ([a-zA-Z0-9_-]{43})$/)?.[1]
      const {status,...data}=room.handle(token,body)
      send(status,data)
    } catch {if(!res.headersSent)send(400)}
  })
  server.maxConnections=32
  await new Promise((resolve,reject)=>{server.once('error',reject); server.listen(port,'127.0.0.1',resolve)})
  host='127.0.0.1:'+server.address().port
  return {origin:'http://'+host,issue:room.issue,close:()=>new Promise(resolve=>{
    server.close(resolve)
    server.closeAllConnections()
  })}
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  const [command,path,arg]=process.argv.slice(2)
  if(!['invite','serve'].includes(command) || !path || !isAbsolute(path) || !path.endsWith('.sqlite'))
    throw Error('Choose invite or serve and an absolute path ending in .sqlite.')
  process.umask(0o077)
  const db=new DatabaseSync(path)
  if(command==='invite'){
    if(!process.stdout.isTTY) throw Error('Open a private terminal for the single-use invitation.')
    process.stdout.write(createRoom({enabled:true,db}).issue(arg??'member')+'\n')
    db.close()
  }else{
    const server=await serveRoom({enabled:true,db,dist:arg??'frontend/dist-web',port:5291})
    console.info('Private Studio room running on '+server.origin)
    const stop=async()=>{await server.close();db.close()}
    process.once('SIGINT',stop)
    process.once('SIGTERM',stop)
  }
}
