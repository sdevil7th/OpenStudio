import { it, expect, vi } from 'vitest'
import { runJob, serveJobs, openEditor } from './androidSync'

const held=async ():Promise<()=>void>=>{throw Error('Workspace in use')}

it.each(['done','retry','inactive'] as const)('leaves the lock in the editor on %s',async state=>{
  const request=vi.fn(()=>state)
  const close=serveJobs(request)
  const flush=vi.fn(async ()=>'inactive' as const)
  try {
    expect(await runJob(held,flush)).toBe(state==='done'?'done':'retry')
    expect(request).toHaveBeenCalledTimes(1)
    expect(flush).not.toHaveBeenCalled()
  } finally { close() }
})
it('allows only the exclusive reader to retire the schedule, releases after errors',async()=>{
  const release=vi.fn()
  expect(await runJob(async()=>release,async()=>'inactive')).toBe('inactive')
  expect(await runJob(async()=>release,async()=>{throw Error('Unavailable')})).toBe('retry')
  expect(release).toHaveBeenCalledTimes(2)
})
it('cancels a running background pass on editor resume and waits for the lock',async()=>{
  let locked=true
  let running!:()=>void
  const started=new Promise<void>(done=>{running=done})
  const job=runJob(async()=>()=>{locked=false},async signal=>{
    running()
    await new Promise<void>(done=>signal.addEventListener('abort',()=>done(),{once:true}))
    return 'retry'
  })
  await started
  const release=vi.fn()
  const acquire=vi.fn(async()=>locked ? held() : release)
  expect(await openEditor(acquire,true)).toBe(release)
  expect(await job).toBe('retry')
  expect(acquire.mock.calls.length).toBeGreaterThan(1)
  expect(locked).toBe(false)
})
it('keeps ordinary browser lock errors immediate',async()=>{
  const acquire=vi.fn(held)
  await expect(openEditor(acquire,false)).rejects.toThrow(/in use/)
  expect(acquire).toHaveBeenCalledTimes(1)
})
