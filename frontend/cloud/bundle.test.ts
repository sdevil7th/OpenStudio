import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {expect,it} from 'vitest'

it('builds both isolated workers and returns a single JSON response without desktop startup output',()=>{
  const dir=mkdtempSync(join(tmpdir(),'openstudio-private-workers-'))
  try {
    // Use the actual isolation plugin and no runtime-copy target. Malformed
    // stdin exercises startup without opening a vault or contacting a provider.
    const build=fileURLToPath(new URL('./build.mjs',import.meta.url))
    execFileSync(process.execPath,[build,dir],{cwd:dir,timeout:12000,stdio:'pipe'})
    const stdout=execFileSync(process.execPath,[join(dir,'sync.mjs')],{
      cwd:dir,input:'{',encoding:'utf8',timeout:5000,
    })
    expect(JSON.parse(stdout)).toEqual({ok:false,error:expect.any(String)})
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
})
