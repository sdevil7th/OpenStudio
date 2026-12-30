import {randomUUID} from 'node:crypto'
import {lstat,open,link,unlink} from 'node:fs/promises'
import {basename,dirname} from 'node:path'
import {pipeline} from 'node:stream/promises'

const identity=path=>lstat(path,{bigint:true})
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino

// Only the one-shot worker calls this. Its working directory pins the selected
// folder across renames. No external process is launched after this point.
// Relative paths keep staging, publication and cleanup in the same directory.
export function publisher(folder){
  return async function deliverReply(_work,target,sealed,signal){
    const path=dirname(target),name=basename(target)
    const staged='.'+name+'.'+randomUUID()+'.tmp'
    async function check(){
      const current=await identity(path)
      if(!current.isDirectory()||!same(current,folder)||!same(await identity('.'),folder))
        throw Error('Destination changed.')
    }
    signal.throwIfAborted()
    process.chdir(path)
    await check()
    const file=await open(staged,'wx',0o600)
    const owned=await file.stat({bigint:true})
    try{
      await pipeline(sealed.stream(),file.createWriteStream({flush:true}),{signal})
      await check()
      if(!same(owned,await identity(staged)))throw Error('Staged output changed.')
      signal.throwIfAborted()
      await link(staged,name)
    }finally{
      await file.close()
      const current=await identity(staged).catch(()=>undefined)
      if(current&&same(owned,current))await unlink(staged)
    }
  }
}
