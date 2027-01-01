import { afterEach, expect, it, vi } from 'vitest'
import { unpack } from '../archive'
import { addTake, blank, uid } from '../session'
import { folderRequest, hasAndroidFolder } from './androidFolder'
import { backupAndroid, FolderBlocked } from './androidFolderJob'
import { Backups, type Grant } from './folder'
import { importCode, ledgerHash, newCode, unseal } from './private'

async function setup() {
  const code = newCode()
  const grant: Grant = { directory: uid(), key: await importCode(code), project: uid(), copies: [], audit: [] }
  const samples = new Float32Array(50000)
  samples[5] = 0.375
  const snapshot = { doc: addTake(blank(), 'A', 'private track', 0, samples.length),
    media: new Map([['A', [samples]]]) }
  snapshot.doc.id = grant.project
  const updates: Partial<Grant>[] = []
  const persist = async (patch: Partial<Grant>) => { updates.push(patch); Object.assign(grant, patch) }
  return { code, grant, snapshot, persist, updates }
}

afterEach(() => vi.unstubAllGlobals())

it('sends an authenticated private ZIP in bounded chunks after durable intent and verifies on reopen', async () => {
  const { code, grant, snapshot, persist, updates } = await setup()
  const parts: Blob[] = []
  const commands: string[] = []
  async function request(command: string) {
    commands.push(command)
    expect(command).not.toContain(code)
    expect(command).not.toContain('private track')
    if (!command.startsWith('verify:')) expect(grant.pending?.revision).toBe(7)
    if (command.startsWith('data:')) {
      const part = Uint8Array.from(atob(command.slice(5)), c => c.charCodeAt(0))
      expect(part.length).toBeLessThanOrEqual(96 * 1024)
      parts.push(new Blob([part]))
    }
    return 'ok'
  }
  await backupAndroid(grant, snapshot, 7, request, persist)
  expect(updates).toHaveLength(2)
  expect(commands[0]).toMatch(/^begin:copy-[0-9a-f-]{36}\.osprivate:\d+:pages:[0-9a-f]{64}$/)
  expect(commands.at(-1)).toBe('finish')
  expect(parts).toHaveLength(3)
  const file = new Blob(parts)
  expect(await ledgerHash(file)).toBe(grant.copies[0].hash)
  expect(file.size).toBe(grant.copies[0].bytes)
  const restored = await unpack(await unseal(file, await importCode(code)))
  expect(restored.doc.tracks[0].name).toBe('private track')
  expect(restored.media.values().next().value).toEqual(snapshot.media.get('A'))
  const count = commands.length
  await backupAndroid(grant, snapshot, 7, request, persist)
  expect(commands).toHaveLength(count + 1)
  expect(commands.at(-1)).toBe('verify:' + commands[0].slice(6))
  expect(updates).toHaveLength(2)
})

it('reconciles a lost acknowledgement and never replaces a changed or unavailable document', async () => {
  const { grant, snapshot, persist } = await setup()
  await expect(backupAndroid(grant, snapshot, 3, async cmd => cmd === 'finish' ? 'error' : 'ok',
    persist)).rejects.toThrow()
  expect(grant.pending?.revision).toBe(3)
  expect(grant.latest).toBeUndefined()
  for (const result of ['changed', 'access', 'full', 'space']) {
    const send = vi.fn(async () => result)
    await expect(backupAndroid(grant, snapshot, 4, send, persist)).rejects.toThrow(FolderBlocked)
    expect(send).toHaveBeenCalledTimes(1)
  }
  const verify = vi.fn(async () => 'ok')
  await backupAndroid(grant, snapshot, 4, verify, persist)
  expect(verify).toHaveBeenCalledTimes(1)
  expect(grant.latest).toBe(3)
  expect(grant.pending).toBeUndefined()
  expect(grant.copies).toHaveLength(1)
  grant.copies[0].bytes = 256 * 1024 * 1024
  await expect(backupAndroid(grant, snapshot, 4, verify, persist)).rejects.toThrow(FolderBlocked)
  expect(verify).toHaveBeenCalledTimes(1)
})

it('uses a fresh name after interruption before publication and keeps both attempts separate', async () => {
  const { grant, snapshot, persist } = await setup()
  await expect(backupAndroid(grant, snapshot, 1, async () => 'paused', persist)).rejects.toThrow()
  const first = grant.pending?.name
  await backupAndroid(grant, snapshot, 2, async command => command.startsWith('verify:') ? 'missing' : 'ok', persist)
  expect(first).toBeTruthy()
  expect(grant.copies[0].name).not.toBe(first)
  expect(grant.latest).toBe(2)
})

it('limits the channel to packaged Android and isolates stale replies from newer commands', async () => {
  const sent: string[] = []
  const channel = { postMessage: (message: string) => sent.push(message), onmessage: (_: { data: string }) => {} }
  const location = { origin: 'https://example.org' }
  vi.stubGlobal('window', { OpenStudioFolder: channel, location, setTimeout, clearTimeout })
  expect(hasAndroidFolder()).toBe(false)
  location.origin = 'https://appassets.androidplatform.net'
  const id = uid()
  const first = folderRequest(id, 'abort'), second = folderRequest(id, 'disconnect')
  channel.onmessage({ data: sent[0].slice(0,37) + 'ok' })
  channel.onmessage({ data: sent[0].slice(0,37) + 'stale' })
  channel.onmessage({ data: sent[1].slice(0,37) + 'access' })
  expect(await Promise.all([first, second])).toEqual(['ok','access'])
})

it('respects picker cancellation and revokes the tree after a failed IndexedDB commit', async () => {
  const { code, snapshot } = await setup()
  const commands: string[] = []
  let pick = 'cancel'
  const channel = {
    onmessage: (_: { data: string }) => {},
    postMessage(message: string) {
      const command = message.slice(74)
      commands.push(command)
      channel.onmessage({ data: message.slice(0, 37) + (command === 'pick' ? pick : 'ok') })
    },
  }
  vi.stubGlobal('window', { OpenStudioFolder: channel, location: { origin: 'https://appassets.androidplatform.net' },
    setTimeout, clearTimeout })
  const persist = vi.fn(async () => { throw Error('Workspace full') })
  const backups = new Backups(persist)
  backups.resume(undefined,snapshot,1)
  await expect(backups.connect(code, snapshot, 1)).rejects.toThrow('cancelled')
  expect(persist).not.toHaveBeenCalled()
  pick = 'ok'
  await expect(backups.connect(code, snapshot, 1)).rejects.toThrow('Workspace full')
  expect(backups.getStatus()).toBe('')
  expect(commands).toEqual(['pick', 'disconnect', 'pick', 'disconnect'])
})

it('aborts Android work on capture and revokes only the grant on disconnect', async () => {
  const { grant, snapshot } = await setup()
  const commands: string[] = []
  const channel = {
    onmessage: (_: { data: string }) => {},
    postMessage(message: string) {
      commands.push(message.slice(74))
      channel.onmessage({ data: message.slice(0, 37) + 'ok' })
    },
  }
  vi.useFakeTimers()
  try {
    vi.stubGlobal('window', { OpenStudioFolder: channel, location: { origin: 'https://appassets.androidplatform.net' },
      setTimeout, clearTimeout })
    vi.stubGlobal('document', { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const stopped = vi.fn(), job = vi.fn()
    vi.stubGlobal('Worker', class { terminate = stopped; postMessage = job })
    const persist = vi.fn(async () => {})
    const backups = new Backups(persist)
    backups.resume(grant, snapshot, 1)
    vi.advanceTimersByTime(501)
    expect(job).toHaveBeenCalledTimes(1)
    backups.pause(true)
    expect(stopped).toHaveBeenCalledTimes(1)
    backups.schedule(snapshot, 2)
    vi.advanceTimersByTime(5000)
    expect(job).toHaveBeenCalledTimes(1)
    backups.pause(false)
    vi.advanceTimersByTime(2501)
    expect(job).toHaveBeenCalledTimes(2)
    await backups.disconnect()
    expect(commands).toEqual(['abort', 'abort', 'disconnect'])
    expect(persist).toHaveBeenCalledExactlyOnceWith()
    expect(backups.getStatus()).toBe('')
  } finally { vi.useRealTimers() }
})

it('holds the single writer while picking and releases a delayed Android grant after an edit',async()=>{
  const {code,snapshot}=await setup()
  const commands:string[]=[]
  let resume!:()=>void
  const channel={
    onmessage:(_: {data:string})=>{},
    postMessage(message:string){
      const op=message.slice(74)
      commands.push(op)
      const reply=()=>channel.onmessage({data:message.slice(0,37)+'ok'})
      if(op==='pick')resume=reply
      else reply()
    }
  }
  vi.stubGlobal('window',{OpenStudioFolder:channel,location:{origin:'https://appassets.androidplatform.net'},setTimeout,clearTimeout})
  const persist=vi.fn(async()=>{})
  const backups=new Backups(persist)
  backups.resume(undefined,snapshot,1)
  const pending=backups.connect(code,snapshot,1)
  await expect(backups.replaceWorkspace({doc:blank(),media:new Map()},2,{},persist)).rejects.toThrow(/connection change/)
  backups.schedule({...snapshot,doc:{...snapshot.doc,name:'Edited'}},2)
  resume()
  await expect(pending).rejects.toThrow(/changed during/)
  expect(commands).toEqual(['pick','disconnect'])
  expect(persist).not.toHaveBeenCalled()
  expect(backups.hasConnection()).toBe(false)
})
