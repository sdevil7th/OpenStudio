import { useState } from 'react'
import { Download, Gauge, HardDrive } from 'lucide-react'
import { android } from './android'
import { TRACK_LIMIT, FRAME_LIMIT, RATE, storageBytes } from './session'
import type { Snapshot } from './library'
import type { Host } from './host'
import { hasAndroidFolder } from './sync/androidFolder'
import { folderPicker } from './sync/folder'
import pitchKernel from './transcribe/pitch.wasm?url'

type Report = Record<string, string>
const mib = (bytes: number) => (bytes / 1048576).toFixed(1) + ' MiB'
const yes = (flag: boolean) => flag ? 'Available' : 'Unavailable'

async function probe(host: Host, snapshot: Snapshot, offline: boolean): Promise<Report> {
  const capability = host.capabilities()
  const space = await navigator.storage?.estimate?.().catch(() => undefined)
  const free = space?.quota != null && space.usage != null ? Math.max(0, space.quota - space.usage) : undefined
  const durable = await navigator.storage?.persisted?.().catch(() => undefined)
  const capture = await navigator.permissions?.query?.({ name: 'microphone' as PermissionName }).catch(() => undefined)
  const kernel = await fetch(pitchKernel).then(r => r.ok ? r.arrayBuffer() : undefined).catch(() => undefined)
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  const adapter = await gpu?.requestAdapter().catch(() => undefined)
  const shell = android ? 'Android app' : matchMedia('(display-mode: standalone)').matches ? 'Installed web app' : 'Browser'
  const used = storageBytes(snapshot.media)
  return {
    'Host': shell,
    'Offline shell': offline ? 'Ready' : 'Not confirmed',
    'Audio worklet': yes(capability.playback),
    'Microphone API': yes(capability.capture),
    'Microphone permission': capture?.state ?? 'Unknown',
    'Offline export API': yes(capability.render),
    'Basic Pitch kernel': kernel && WebAssembly.validate(kernel) ? 'Supported' : 'Unavailable',
    'NAM': 'A1 · offline or per-take timing check',
    'Desktop stems': 'File handoff only',
    'Session length limit': FRAME_LIMIT / RATE + ' seconds',
    'Tracks used': snapshot.doc.tracks.length + ' / ' + TRACK_LIMIT,
    'Project audio left': mib(host.budget - used),
    'Estimated storage left': free === undefined ? 'Unknown' : mib(free),
    'Persistent storage': durable === undefined ? 'Unknown' : durable ? 'Granted' : 'Best effort',
    'Folder trial': yes(android ? hasAndroidFolder() : !!folderPicker()),
    'WebGPU adapter': yes(!!adapter),
    'Browser ACE-Step XL trial': !adapter ? 'No WebGPU adapter' : free == null ? 'Storage unknown' :
      free < 10800000000 ? 'Insufficient storage' : 'Unqualified · disabled',
  }
}

export function DeviceCheck({ host, current, offline, save }: {
  host: Host; current: Snapshot; offline: boolean; save(blob: Blob, name: string): void | Promise<void>
}) {
  const [report, display] = useState<Report>()
  const [busy, active] = useState(false)
  const [message, notify] = useState('')
  async function run(action: () => Promise<void>) {
    active(true)
    notify('')
    try { await action() }
    catch (e) { notify(e instanceof Error ? e.message : 'Check unavailable.') }
    finally { active(false) }
  }
  return <fieldset disabled={busy} className="text-sm leading-relaxed">
    <p className="text-zinc-300">Check browser features and space on this device. No microphone capture, file upload or model download. Hardware timing still needs a recording test.</p>
    <button className="choice" onClick={() => void run(async () => display(await probe(host,current,offline)))}>
      <Gauge size={18}/>{busy ? 'Checking…' : 'Run local checks'}
    </button>
    {report && <>
      <dl className="my-3 text-xs">{Object.entries(report).map(([key,value]) =>
        <div key={key} className="flex justify-between gap-2 border-b border-zinc-700 py-2">
          <dt className="text-zinc-400">{key}</dt><dd className="text-right">{value}</dd>
        </div>)}</dl>
      <p className="text-xs text-zinc-400">The browser XL trial needs about 10.8 GB of weights. This check does not run generation or test GPU memory. {android&&'The optional Android Turbo engine uses a separate 2.57 GB pack.'}</p>
      <button className="choice" onClick={() => void run(async () => save(
        new Blob([JSON.stringify({ version: 1, measuredAt: new Date().toISOString(), report }, null, 2)], { type: 'application/json' }),
        'openstudio-device.json'))}><Download size={17}/> Save check results</button>
      {report['Persistent storage'] === 'Best effort' && typeof navigator.storage.persist === 'function' &&
        <button className="choice" onClick={() => void run(async () => {
          const granted = await navigator.storage.persist()
          display(await probe(host,current,offline))
          notify(granted ? 'Persistent storage granted. Keep independent backups.' : 'Permission unavailable. Export a backup.')
        })}><HardDrive size={17}/> Request persistent storage</button>}
    </>}
    {message && <p className="mt-2 text-amber-200" role="status">{message}</p>}
  </fieldset>
}
