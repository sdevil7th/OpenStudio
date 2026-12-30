// Build a separate, application-owned process. No Node modules or credentials
// are loaded into the DAW WebView, and the user never runs a companion.
import {rolldown} from 'rolldown'
import {checkSyncRuntime} from './node-runtime.mjs'
import {fileURLToPath} from 'node:url'
import {copyFileSync,mkdirSync,existsSync,chmodSync,constants,lstatSync,renameSync,unlinkSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {join,resolve} from 'node:path'

const root=fileURLToPath(new URL('.',import.meta.url))
if (!process.argv[2]) throw Error('Choose a private build directory.')
checkSyncRuntime()
const dir=resolve(process.argv[2])
mkdirSync(dir,{recursive:true})
function owned(path){
  const info=lstatSync(path,{throwIfNoEntry:false})
  if(info && (!info.isFile() || info.nlink!==1))throw Error('Invalid worker output file.')
}
if(lstatSync(dir).isSymbolicLink())throw Error('Linked build directory.')
for(const file of ['sync.mjs','mixer.wasm','inbox.mjs'])owned(join(dir,file))
// stdout is a single JSON response. A desktop service import initializes
// native logging before the worker can read a request, breaking every action.
const isolate={
  name:'isolate-private-worker',
  generateBundle(){
    for(const id of this.getModuleIds())if(id.replaceAll('\\','/').endsWith('/src/services/NativeBridge.ts'))
      this.error('Private workers must not import the JUCE bridge. Use pure data helpers.')
  },
}
const bundle=await rolldown({plugins:[isolate],
  input:join(root,'main.ts'),platform:'node',
  transform:{define:{'import.meta.env.MODE':'"production"'}},
})
await bundle.write({dir,entryFileNames:'sync.mjs',format:'esm',codeSplitting:false})
await bundle.close()
const inbox=await rolldown({plugins:[isolate],input:join(root,'../../tools/platform/inbox.mjs'),platform:'node'})
await inbox.write({dir,entryFileNames:'inbox.mjs',format:'esm',codeSplitting:false})
await inbox.close()
copyFileSync(resolve(root,'../web/mixer.wasm'),join(dir,'mixer.wasm'))
if (process.argv[3]) {
  const target=resolve(process.argv[3])
  mkdirSync(target,{recursive:true})
  if(lstatSync(target).isSymbolicLink())throw Error('Linked helper directory.')
  const binary=join(target,'OpenStudioSyncNode')
  owned(binary)
  if(!existsSync(binary)||process.argv.includes('--runtime')){
    // APFS can clone the executable without rewriting the whole runtime.
    // Never sign or overwrite a link to the developer's Node installation.
    const stage=binary+'.'+randomUUID()
    try{
      copyFileSync(process.execPath,stage,constants.COPYFILE_EXCL|constants.COPYFILE_FICLONE)
      chmodSync(stage,0o755)
      renameSync(stage,binary)
    }finally{if(existsSync(stage))unlinkSync(stage)}
  }
}
