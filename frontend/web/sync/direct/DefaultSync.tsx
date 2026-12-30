import { useEffect, useState } from 'react'
import type { Authorization } from './auth'
import { configureDefault, libraryKey, newLibraryCode, readDefault } from './defaults'
import { services } from '../companion'

export function CleanupChoice({ enabled, change }: { enabled:boolean; change(value:boolean):void }) {
  return <label className="flex items-start gap-2">
    <input className="mt-1 size-5 shrink-0" type="checkbox" checked={enabled} onChange={e => change(e.target.checked)}/>
    <span>Manage Drive history automatically
      <small className="mt-1 block">Keep recent recovery points. Move eligible older Studio files to Drive trash after verification. Older Studio builds can’t open managed projects. This choice applies when a project is created.</small>
    </span>
  </label>
}

export function DefaultSync({ auth, run, follow }: {
  auth:Authorization; follow:boolean; run(task:()=>Promise<void>):Promise<void>
}) {
  const [owner, setOwner] = useState<Authorization>()
  const [ready, setReady] = useState(false)
  const [code, setCode] = useState('')
  const [cleanup, setCleanup] = useState(false)
  const title = services[auth.provider]
  useEffect(() => {
    let active = true
    void readDefault().then(item => {
      if (active) { setOwner(item?.auth); setReady(true) }
    }).catch(() => {})
    return () => { active = false }
  }, [])
  if (!ready) return null
  if (owner?.id === auth.id) return <div className="flex flex-col gap-2">
    <p>New sessions on this device sync to {title}. Choose New local session to skip one.</p>
    <button className="action secondary" onClick={() => void run(async () => {
      await configureDefault(auth)
      setOwner(undefined)
    })}>Keep future sessions local</button>
  </div>
  if (!code) return <button className="action secondary" onClick={() => setCode(newLibraryCode())}>
    Use {title} for new sessions</button>
  return <form className="flex flex-col gap-3" onSubmit={event => {
    event.preventDefault()
    void run(async () => {
      const key = await libraryKey(code)
      await configureDefault(auth, { key, cleanup, follow })
      setCode('')
      setOwner(auth)
    })
  }}>
    <h3 className="font-semibold">Automatic sync for new sessions</h3>
    <p>When you choose New session on this device, Studio will send full recordings, including trimmed audio, to {title} after the first track. Existing projects and opened files keep their own settings.</p>
    {owner && <p>This replaces {services[owner.provider]} as the default for future sessions.</p>}
    <label>Library recovery code
      <textarea className="mt-2 w-full rounded border border-zinc-600 bg-zinc-950 p-2 font-mono select-text"
        rows={3} readOnly value={code} spellCheck={false} onFocus={event => event.currentTarget.select()}/>
    </label>
    <p>Save this separate code outside Studio. It unlocks every new session created with this setting. Studio cannot reset it. Keep earlier codes for older projects.</p>
    {auth.provider === 'google' && <CleanupChoice enabled={cleanup} change={setCleanup}/>}
    <label className="flex items-center gap-2"><input type="checkbox" required className="size-5 shrink-0"/>
      I saved the library code and approve automatic uploads for new sessions.</label>
    <button className="action primary">Enable for new sessions</button>
    <button type="button" className="action secondary" onClick={() => setCode('')}>Cancel automatic setup</button>
  </form>
}
