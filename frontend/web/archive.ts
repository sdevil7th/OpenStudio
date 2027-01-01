import { crc32, directoryEnd, header, storedZip, waveHeader, WAV_HEADER } from './stream/containers'
import {
  createAudioProject, readCollectedProject, readPortableProject, sameFields, toAudioProject, writePortableProject,
  type AudioTrackInput, type DesktopClipMix, type PortableProject,
} from '../src/platform/project/portableProject'
import {
  addTake, blank, end, BYTE_LIMIT, FRAME_LIMIT, PROJECT_LIMIT, RATE, uid, validate, channelsOf, framesOf,
  isDisk, readFrames, storageBytes, type Media, type Session, type Sound, type Source, type Track,
} from './session'
import { cooperate, readBytes } from './longfiles/io'
import type { Snapshot } from './library'
import { ArchiveInventory, CHECKED_PROJECT, INVENTORY, INVENTORY_LIMIT, PAGE_FRAMES as PAGE,
  pageDigest, readInventory, type ArchiveEntry as Entry } from './archiveInventory'
import { ArchiveRelink, type LostSource } from './archiveRelink'
export { ArchiveRelink } from './archiveRelink'

import { rampAt, readLevel, type Level } from './clipLevel'
import { dialogueBank } from './shell/dialogueReturn'
import { dialogueCopy,exchangeIdentities,type Rights } from './shell/approvedDialogue'
import { nativeInventory, mappingReview, needsPrintReview, canSendNotes, mappedMute, insertNative, type NativeMap } from './nativeTemplate'
import { mainOutput } from './groups'
import { extras, restoreSettings } from './settings'
import { arrangementMix, arrangementSession, desktopGrid } from './arrangementTransfer'

// A deliberately narrow, uncompressed ZIP dialect. No filesystem extraction,
// data descriptors, compressed streams, encryption, comments or arbitrary paths.
const DIALOGUE = 'Approved-dialogue.osproj'
const PROJECT = 'OpenStudio.osproj'
const ARRANGEMENT = 'OpenStudio-arrangement.osproj'
const REFERENCE = 'OpenStudio.overdub.json'
const MAX_JSON = 1024 * 1024
const SETTINGS = 'OpenStudio.settings.json'
const MAX_SETTINGS = 2 * MAX_JSON // Includes optional bounded effect recipes and mixer snapshots.
const MAX_FILES = 1027 // Descriptor, desktop reference, portable settings, wet and dry sources for 512 clips.
const MAX_ARCHIVE = PROJECT_LIMIT + MAX_JSON + MAX_SETTINGS + 1024 + MAX_FILES * 512 + 22
const assetPattern = /^media\/take-([A-Za-z0-9_-]{1,128})\.wav$/
const encode = new TextEncoder()
const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function check(valid: unknown, reason = 'Damaged or unsupported OpenStudio archive.'): asserts valid {
  if (!valid) throw Error(reason)
}

function assetKey(path: string) {
  const match = assetPattern.exec(path)
  check(match, 'Invalid audio asset path.')
  return match[1]
}

function matches(bytes: Uint8Array, at: number, expected: Uint8Array) {
  return expected.every((byte, index) => bytes[at + index] === byte)
}

function encodeSamples(sound: Sound) {
  const frames = sound[0].length
  check(sound.every(plane => plane.length === frames), 'Unequal channel lengths.')
  const bytes = new Uint8Array(frames * sound.length * 4)
  const view = new DataView(bytes.buffer)
  let at = 0
  for (let frame = 0; frame < frames; frame++) {
    for (let ch = 0; ch < sound.length; ch++, at += 4) {
      const value = sound[ch][frame]
      if (!Number.isFinite(value)) throw Error('Invalid audio sample.')
      view.setFloat32(at, value, true)
    }
  }
  return bytes
}

class CorruptWave extends Error {}
class ChecksumMismatch extends CorruptWave {}

// An invalid entry whose checksum is already correct cannot be restored
// by finding the original. Keep that incompatible input out of recovery.
async function checksumMatches(entry:Entry,signal?:AbortSignal) {
  let crc=0
  const pause=cooperate(signal)
  for(let offset=0;offset<entry.payload.size;offset+=PAGE*8) {
    crc=crc32(await readBytes(entry.payload,offset,Math.min(PAGE*8,entry.payload.size-offset),signal),crc)
    await pause()
  }
  return crc===entry.crc
}

/** Canonical project WAV only. Preserve source bits, even samples above full scale. */
async function decodeSource(entry: Omit<Entry,'crc'> & {crc?:number}, materialize: boolean, signal?: AbortSignal): Promise<Source> {
  const header = await readBytes(entry.payload, 0, WAV_HEADER, signal)
  const channels = new DataView(header.buffer).getUint16(22, true)
  const frames = (entry.payload.size - WAV_HEADER) / (channels * 4)
  if (![1,2].includes(channels) || !Number.isSafeInteger(frames) || frames<1 || frames>FRAME_LIMIT ||
      !matches(header, 0, waveHeader(channels, frames))) throw new CorruptWave('Invalid project WAV format.')
  if(entry.fingerprint && entry.fingerprint.channels!==channels)
    throw new ChecksumMismatch('Project WAV channel count does not match the inventory.')
  let crc = crc32(header)
  const pause = cooperate(signal)
  const sound = materialize ? Array.from({ length: channels }, () => new Float32Array(frames)) : null
  const parts: Blob[][] = Array.from({ length: channels }, () => [])
  for (let first = 0; first < frames; first += PAGE) {
    const count = Math.min(PAGE, frames - first)
    const bytes = await readBytes(entry.payload, WAV_HEADER + first * channels * 4, count * channels * 4, signal)
    if(entry.fingerprint && entry.fingerprint.pages[first/PAGE]!==await pageDigest(bytes))
      throw new ChecksumMismatch('Project WAV checksum does not match the inventory.')
    crc = crc32(bytes, crc)
    const view = new DataView(bytes.buffer)
    for (let ch = 0; ch < channels; ++ch) {
      const plane = sound ? sound[ch].subarray(first, first + count) : new Float32Array(count)
      for (let frame = 0; frame < count; frame++) {
        const value = view.getFloat32((frame * channels + ch) * 4, true)
        if (!Number.isFinite(value)) throw new CorruptWave('Invalid audio sample.')
        plane[frame] = value
      }
      if (!sound) parts[ch].push(new Blob([plane]))
    }
    await pause()
  }
  if(entry.crc!==undefined && crc!==entry.crc) throw new ChecksumMismatch('Project WAV checksum failed.')
  return sound ?? { kind: 'pcm-f32', frames, planes: parts.map(p => new Blob(p)) }
}

/** Split and duplicated clips share one file. Never derive a path from a title. */
// A split can start midway through a curved fade. Native fade controls
// restart at the clip edge, so sample only the remaining curved parts into
// a bounded desktop gain envelope. Ordinary whole fades remain native.
function desktopMix(level:Level,length:number):DesktopClipMix {
  const {muted,gain,fadeIn,fadeOut,skip,span,fadeInShape=0,fadeOutShape=0}=readLevel(level,length,FRAME_LIMIT)
  if(skip===0 && length===span) return {
    gain,muted,fadeIn:fadeIn/RATE,fadeOut:fadeOut/RATE,fadeInShape,fadeOutShape,
  }
  const knots=new Set<number>([0,length-1])
  function edge(start:number,stop:number) {
    const a=Math.max(0,start-skip), b=Math.min(length-1,stop-skip)
    if(a>b) return
    for(let i=0;i<=32;i++) knots.add(a+Math.round((b-a)*i/32))
  }
  edge(0,fadeIn)
  edge(span-1-fadeOut,span-1)
  const points=[...knots].sort((a,b)=>a-b).map(frame=>({time:frame/RATE,gain:rampAt(level,frame)}))
  return {gain,muted,fadeIn:0,fadeOut:0,fadeInShape:0,fadeOutShape:0,
    ...(points.some(p=>p.gain!==1) && {gainEnvelope:points})}
}

// Desktop understands track volume and mute. Flatten the group once into
// those scalars. The web ZIP also saves the original independent controls.
function collect(doc: Session, tracks: Track[], media: Media | undefined, folder: string, desktop=false) {
  const files = new Map<string, Source>()
  const audio: AudioTrackInput[] = tracks.map(track => ({
    ...track,
    ...mainOutput(doc,track),
    clips: track.clips.map(clip => {
      const name = '/take-' + clip.asset + '.wav'
      const filePath = folder + name
      if(media) files.set(filePath, media.get(assetKey('media' + name))!)
      return {
        id: clip.id, name: clip.name, filePath, sampleRate: RATE,
        ...(desktop && clip.level && {desktopMix:desktopMix(clip.level,clip.length)}),
        startTime: clip.start / RATE, offset: clip.offset / RATE, duration: clip.length / RATE,
      }
    }),
  }))
  return { audio, files }
}

function zipBuilder(name: string, project: PortableProject, files: Media, reference?: Session['desktop'], settings?: ReturnType<typeof extras>) {
  const json = encode.encode(writePortableProject(project))
  check(json.length <= (name === PROJECT || name === CHECKED_PROJECT ? MAX_JSON : 16 * MAX_JSON), 'Project metadata is too large.')
  check(new Set([...files.keys()].map(name => name.toLowerCase())).size === files.size, 'Ambiguous asset names.')
  const zip=storedZip()
  const inventory=name===CHECKED_PROJECT ? new ArchiveInventory(project.data.projectPersistentId) : undefined
  function append(path:string,payload:Blob,crc:number,fingerprint?:Entry['fingerprint']) {
    if(inventory) inventory.append({path,payload,crc,fingerprint})
    else zip.append(path,payload,crc)
  }
  function add(name: string, payload: Uint8Array<ArrayBuffer>) {
    append(name, new Blob([payload]), crc32(payload))
  }
  add(name, json)
  if (reference) {
    const bytes = encode.encode(JSON.stringify(reference))
    check(bytes.length <= 1024, 'Project reference is too large.')
    add(REFERENCE, bytes)
  }
  if (settings) {
    const bytes = encode.encode(JSON.stringify(settings))
    check(bytes.length <= MAX_SETTINGS, 'Project settings are too large.')
    add(SETTINGS, bytes)
  }
  return { files, append, finish:zip.finish, inventory }
}

/** Include playback audio, never the desktop descriptor or paths in a web backup. */
function prepare(doc: Session, media: Media, checked=false) {
  validate(doc, media)
  const { audio, files } = collect(doc, doc.tracks, media, 'media')
  const project = createAudioProject({ id: doc.id, name: doc.name, sampleRate: RATE, tracks: audio })
  // Originals are private ZIP assets. Only the rendered clips go into the
  // standalone desktop descriptor and the separate desktop return operation.
  for (const track of doc.tracks) for (const c of track.clips) {
    if (c.processing) files.set('media/take-' + c.processing.dry + '.wav', media.get(c.processing.dry)!)
  }
  return zipBuilder(checked ? CHECKED_PROJECT : PROJECT, project, files, doc.desktop, extras(doc))
}

/** Synchronous compatibility path for legacy in-memory sessions only. */
export function archive(doc: Session, media: Media): Blob {
  const zip = prepare(doc, media)
  for (const [path, sound] of zip.files) {
    check(!isDisk(sound), 'Use the asynchronous ZIP writer for disk sources.')
    const header = waveHeader(sound.length, sound[0].length)
    const body = encodeSamples(sound)
    zip.append(path, new Blob([header, body]), crc32(body, crc32(header)))
  }
  return zip.finish()
}

async function writeZip(zip: ReturnType<typeof zipBuilder>, signal?: AbortSignal, wrote?:(bytes:number)=>void) {
  const pause = cooperate(signal)
  for (const [path, sound] of zip.files) {
    signal?.throwIfAborted()
    const frames = framesOf(sound)
    check(isDisk(sound) || sound.every(p => p.length === frames), 'Unequal channel lengths.')
    const header = waveHeader(channelsOf(sound), frames)
    const fingerprint=zip.inventory ? {channels:channelsOf(sound),pages:[] as string[]} : undefined
    const parts = [new Blob([header])]
    let crc = crc32(header)
    for (let i = 0; i < frames; i += PAGE) {
      const samples = await readFrames(sound, i, Math.min(PAGE, frames - i))
      const bytes = encodeSamples(samples)
      if(fingerprint) fingerprint.pages.push(await pageDigest(bytes))
      crc = crc32(bytes, crc)
      parts.push(new Blob([bytes]))
      wrote?.(bytes.length)
      await pause()
    }
    zip.append(path, new Blob(parts), crc, fingerprint)
  }
  signal?.throwIfAborted()
  return zip.inventory ? zip.inventory.finish(signal) : zip.finish()
}

export async function desktopDialogue(doc:Session,media:Media,rights:Rights,evidence:string,signal?:AbortSignal,includeAlternates=false){
  signal?.throwIfAborted()
  const ids=await exchangeIdentities(doc,includeAlternates,signal)
  const {project,files}=dialogueCopy(doc,media,rights,evidence,includeAlternates,ids)
  return writeZip(zipBuilder(DIALOGUE,project,files),signal)
}

export async function archiveAsync(doc: Session, media: Media, signal?: AbortSignal) {
  signal?.throwIfAborted()
  return writeZip(prepare(doc, media), signal)
}

/** Checked manual export only. The established archiveAsync bytes are also
 * the sync and collaboration protocols and must remain stable. */
export async function editableArchive(doc:Session,media:Media,signal?:AbortSignal,progress?:(fraction:number)=>void) {
  signal?.throwIfAborted()
  const zip=prepare(doc,media,true)
  // Count each included source once, including dry rack audio. Keep 100%
  // for a successfully finalized inventory and central directory.
  const total=storageBytes(zip.files)
  let written=0, last=0
  progress?.(0)
  const file=await writeZip(zip,signal,bytes=>{
    written+=bytes
    const percent=Math.min(99,Math.floor(100*written/total))
    if(percent>last) {
      last=percent
      progress?.(percent/100)
    }
  })
  signal?.throwIfAborted()
  progress?.(1)
  return file
}

/** Standalone desktop copy. Editable ZIP readers require a 120 BPM, 4/4 descriptor. */
export async function desktopArrangement(doc: Session, media: Media, signal?: AbortSignal): Promise<Blob> {
  signal?.throwIfAborted()
  check(!doc.desktop, 'Use Return to desktop for a desktop overdub.')
  validate(doc, media)
  const {project,files}=arrangementDescriptor(doc,media,true)
  return writeZip(zipBuilder(ARRANGEMENT, project, files),signal)
}

interface ReferenceRenderer {
  render(snapshot:{doc:Session;media:Media}, signal:AbortSignal|undefined, progress:((fraction:number)=>void)|undefined,
    range:undefined, options:{source:'master';channels:2;rate:48000;depth:32}):Promise<Blob>
}

// The reference is the only live path. Preserve the editable source clips
// alongside it, muted and unsoloed. Use a distinct descriptor and no portable
// extension so reopening as a working ZIP cannot duplicate the master bus.
export async function desktopReference(doc:Session, media:Media, host:ReferenceRenderer,
  signal?:AbortSignal, progress?:(fraction:number)=>void):Promise<Blob> {
  signal?.throwIfAborted()
  validate(doc,media)
  check(!doc.desktop,'Use Return to desktop for a desktop overdub.')
  const frames=end(doc)
  check(frames && !doc.masterMuted && doc.master!==0,'Unmute the master and add audio before exporting a reference.')
  const {project,files}=arrangementDescriptor(doc,media,false)
  const path='media/studio-reference.wav'
  const name='Studio mix reference · Mute before remixing'
  const track:AudioTrackInput={id:uid(),name,color:'#42b8b2',volume:1,muted:false,soloed:false,clips:[{
    id:uid(),name,filePath:path,sampleRate:RATE,startTime:0,offset:0,duration:frames/RATE,
  }]}
  const reference=createAudioProject({id:doc.id,name:doc.name,sampleRate:RATE,tracks:[track]}).data.tracks[0]
  const copy=readPortableProject(JSON.stringify({
    ...project.data,masterVolume:1,isMasterMuted:false,masterMono:false,masterPan:0,masterFinish:undefined,
    tracks:[{...reference,recordSafe:true},...project.data.tracks.map(t=>({...t,muted:true,soloed:false}))],
  }))
  const filename='OpenStudio-reference.osproj'
  const zip=zipBuilder(filename,copy,files)
  const pcmBytes=frames*8
  let sourceBytes=0
  let bytes=22+76+2*filename.length+encode.encode(copy.json).length+76+2*path.length+WAV_HEADER+pcmBytes
  for(const [file,source] of files) {
    const size=framesOf(source)*channelsOf(source)*4
    sourceBytes+=size
    bytes+=76+2*file.length+WAV_HEADER+size
  }
  check(bytes<=PROJECT_LIMIT,'Reference and original files exceed 1 GiB. Use Desktop arrangement or export a stereo WAV.')
  const print=await host.render({doc,media},signal,progress && (fraction=>progress(.7*fraction)),undefined,
    {source:'master',channels:2,rate:RATE,depth:32})
  signal?.throwIfAborted()
  check(print.size===WAV_HEADER+pcmBytes,'Incomplete stereo reference. The project is unchanged.')
  const header=await readBytes(print,0,WAV_HEADER,signal)
  check(matches(header,0,waveHeader(2,frames)),'Unexpected reference format. Use stereo 48 kHz float WAV.')
  // Validate and checksum one interleaved page at a time. Append the original
  // Blob without decoding, normalizing or duplicating a long stereo buffer.
  let checksum=crc32(header), peak=0, scanned=0
  const pause=cooperate(signal)
  const advance=(size:number)=>{
    scanned+=size
    progress?.(.7+.29*scanned/(pcmBytes+sourceBytes))
  }
  for(let offset=0;offset<pcmBytes;offset+=PAGE*8) {
    const part=await readBytes(print,WAV_HEADER+offset,Math.min(PAGE*8,pcmBytes-offset),signal)
    checksum=crc32(part,checksum)
    const view=new DataView(part.buffer,part.byteOffset,part.byteLength)
    for(let i=0;i<part.length;i+=4) peak=Math.max(peak,Math.abs(view.getFloat32(i,true)))
    check(Number.isFinite(peak),'Invalid reference samples. Check the project audio.')
    check(peak<=1,'The stereo mix exceeds 0 dBFS. Lower the master level and try again.')
    advance(part.length)
    await pause()
  }
  check(peak>0,'The entire reference is silent. Check solos, mutes and routing before exporting.')
  zip.append(path,print,checksum)
  const result=await writeZip(zip,signal,advance)
  check(result.size===bytes,'The desktop reference archive is incomplete.')
  progress?.(1)
  return result
}

function arrangementDescriptor(doc:Session,media:Media|undefined,withMix:boolean) {
  const { audio, files } = collect(doc, doc.tracks, media, 'media', true)
  check(!media || files.size, 'Add an audio or instrument clip first.')
  const base = createAudioProject({
    id: doc.id, name: doc.name, sampleRate: RATE, tempo: doc.tempo ?? 120, tracks: audio,
  })
  // Both transports count quarter notes per minute. Clip positions stay in
  // seconds. Copy only the meter, never custom click samples or recipes.
  const { numerator, denominator } = doc.metronome ?? { numerator: 4, denominator: 4 }
  const tempoMarkers = doc.tempoMarkers?.map(({id,frame,tempo})=>({id,time:frame/RATE,tempo}))
  // Extend only the standalone descriptor. Keep the editable archive's
  // canonical audio subset and collected desktop templates untouched.
  const tracks = base.data.tracks.map((track,index)=>{
    const source=doc.tracks[index]
    // Desktop stores these flags on AudioClip itself. Match by the original
    // order, including overlapping layers, never by display name or start.
    const clips=track.clips!.map((clip,i)=>{
      const {groupId,locked}=source.clips[i]
      return {...clip,...(groupId && {groupId}),...(locked && {locked:true})}
    })
    return {...track,clips,pan:source.pan ?? 0,phaseInverted:!!source.phase,recordSafe:!!source.recordSafe,
      ...(source.soloSafe && {soloSafe:true}),
      ...(source.assistedMix&&{assistedMix:source.assistedMix})}
  })
  const project = readPortableProject(JSON.stringify({ ...base.data, tracks, timeSignature: { numerator, denominator },
    ...(doc.tempoIntent && {tempoIntent:doc.tempoIntent}),
    ...(withMix&&{studioMix:arrangementMix(doc)}),
    ...(doc.tone?.finish && {masterFinish:{...doc.tone.finish,bypass:doc.tone.bypass||doc.tone.finish.bypass}}),
    masterVolume:doc.master ?? 1, isMasterMuted:!!doc.masterMuted, masterMono:!!doc.masterMono,
    ...(tempoMarkers?.length && {tempoMarkers}) }))
  return {project,files}
}

async function descriptor(file: Blob) {
  check(file.size > 0 && file.size <= 8 * MAX_JSON, 'Choose a collected .osproj file up to 8 MiB.')
  const bytes = await file.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const projectHash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
  return { projectHash, json:decode.decode(bytes) }
}

// Load the desktop schema only for explicit interchange. A saved print or
// mapped ZIP must still have a structurally usable return path to desktop.
async function preflight(project:PortableProject) {
  const {checkDesktop}=await import('./desktopCheck')
  return checkDesktop(project)
}

async function collected(file:Blob) {
  const {projectHash,json}=await descriptor(file)
  return {projectHash,project:readCollectedProject(json)}
}

async function template(doc:Session,original:File,expected?:string) {
  const {projectHash,json}=await descriptor(original)
  check(!doc.desktop || doc.desktop.projectHash===projectHash,'Choose the same collected project as the desktop overdub.')
  check(!expected || projectHash===expected,'Desktop project changed. Review its tracks again.')
  const project={json,data:readCollectedProject(json).data}
  return {project,hash:projectHash,...nativeInventory(project)}
}

export async function inspectTemplate(doc:Session,file:File) {
  const {targets,master,monitor,hash,project,warnings}=await template(doc,file)
  return {targets,master,monitor,hash,warnings,dependencies:await preflight(project)}
}

export async function nativeReturn(doc:Session,media:Media,map:NativeMap,signal?:AbortSignal) {
  signal?.throwIfAborted()
  validate(doc,media)
  check(map.hash && map.routes.length && map.routes.length<=doc.tracks.length,'Select tracks to transfer.')
  const {targets,project}=await template(doc,map.original,map.hash)
  signal?.throwIfAborted()
  const review=mappingReview(map.routes,targets,map.requireBackups)
  check(!review.issue,review.issue)
  const used=new Set<string>()
  const pairs=map.routes.flatMap(route=>{
    const source=doc.tracks.find(t=>t.id===route.source)
    const target=targets.find(t=>t.id===route.destination)
    check(source?.clips.length && source.id!==doc.desktop?.trackId && !used.has(source.id),'Choose each editable track once.')
    used.add(source.id)
    check(target?.kind && (target.kind==='clips' || canSendNotes(source)),'Choose a compatible empty desktop track.')
    check(target.kind!=='midiClips'||!needsPrintReview(source,route),
      'Choose a muted audio backup or review which clip edits will be omitted from the notes.')
    const mute=map.muteAll===true || !!mappedMute(doc,source)
    if(route.backup===undefined) return [{source,target,mute}]
    const backup=targets.find(t=>t.id===route.backup)
    check(target.kind==='midiClips' && backup?.kind==='clips','Choose an empty audio track for the instrument backup.')
    // Keep the original note identities on the instrument. Separate muted
    // audio clips share their rendered source files without doubling playback.
    const print={...source,clips:source.clips.map(c=>({...c,id:uid(),level:{
      ...(c.level??{gain:1,fadeIn:0,fadeOut:0,skip:0,span:c.length}),muted:true,
    }}))}
    return [{source,target,mute},{source:print,target:backup,mute:true}]
  })
  const folder='transfer-'+uid()
  const {audio,files}=collect(doc,pairs.filter(p=>p.target.kind==='clips').map(p=>p.source),media,folder,true)
  const plain=createAudioProject({id:doc.id,name:doc.name,sampleRate:RATE,tracks:audio})
  const result=insertNative(project,pairs,plain)
  await preflight(result)
  signal?.throwIfAborted()
  return writeZip(zipBuilder('OpenStudio-'+folder+'.osproj',result,files),signal)
}

/** The user supplies a complete render starting at timeline zero. The original stays on disk. */
export async function desktopOverdub(file: Blob, print: Source) {
  const {projectHash,json}=await descriptor(file)
  const project=readCollectedProject(json)
  await preflight({json,data:project.data})
  const length = framesOf(print)
  check(length && length + 1 >= project.endTime * RATE, 'Choose the full desktop mix rendered from time zero.')
  const asset = uid()
  const doc = addTake(blank(), asset, 'Desktop print (locked)', 0, length)
  // A collected project can have valid desktop timing outside the portable
  // range. Keep its descriptor opaque and require consent before replacing
  // the current workspace with a print on an independent default grid.
  let timingWarning:string|undefined
  try { Object.assign(doc,desktopGrid(project.data,false)) }
  catch {
    timingWarning='Studio cannot reproduce this desktop tempo or meter map. Open the print with a separate 120 BPM, 4/4 grid? The click and snapping may be out of time. Return to desktop keeps your original map.'
  }
  doc.name = 'Desktop overdub'
  doc.desktop = { version: 1, projectHash, trackId: doc.tracks[0].id }
  const media: Media = new Map([[asset, print]])
  validate(doc, media)
  return { doc, media, timingWarning }
}

/** Return a new descriptor with adjacent additions. Never append the monitoring print. */
export async function desktopReturn(doc: Session, media: Media, original: Blob, signal?: AbortSignal) {
  signal?.throwIfAborted()
  validate(doc, media)
  check(doc.desktop && doc.tracks.length > 1, 'Add a take to the desktop overdub first.')
  check(doc.tracks.slice(1).every(t=>t.clips.length),
    'Return to desktop needs audio on every added track. Save a version first, then fill the empty tracks or choose a version with audio on each track.')
  const { project, projectHash } = await collected(original)
  check(projectHash === doc.desktop.projectHash, 'Choose the same collected .osproj revision used for this overdub.')
  const folder = 'overdub-' + uid()
  const { audio, files } = collect(doc, doc.tracks.slice(1), media, folder, true)
  const result=project.append(audio)
  await preflight(result)
  signal?.throwIfAborted()
  return writeZip(zipBuilder('OpenStudio-' + folder + '.osproj', result, files), signal)
}

async function parseEntries(file: Blob, signal?: AbortSignal, allowArrangement=false,dialogue=false) {
  const end = file.size - 22
  check(end >= 0)
  const footer = await readBytes(file, end, 22, signal)
  const view = new DataView(footer.buffer)
  const count = view.getUint16(10, true), directory = view.getUint32(16, true)
  check(count > 0 && count <= MAX_FILES+1 && directory < end && end - directory <= count * (46 + 160) &&
    matches(footer, 0, directoryEnd(count, end - directory, directory)))
  const centralBytes = await readBytes(file, directory, end - directory, signal)
  const entries = new Map<string, Entry>(), names = new Set<string>()
  let local = 0, central = 0, decoded = 0
  for (let i = 0; i < count; i++) {
    check(local + 30 <= directory && central + 46 <= centralBytes.length)
    const record = new DataView(centralBytes.buffer, central)
    const size = record.getUint32(24, true), pathSize = record.getUint16(28, true)
    const offset = local + 30 + pathSize
    check(pathSize <= 160 && offset + size <= directory && central + 46 + pathSize <= centralBytes.length)
    const path = decode.decode(centralBytes.subarray(central + 46, central + 46 + pathSize))
    check(!names.has(path.toLowerCase()), 'Duplicate archive entry.')
    names.add(path.toLowerCase())
    const checked=entries.has(CHECKED_PROJECT)
    const position=i-(checked?1:0)
    if(i===0&&dialogue)check(path===DIALOGUE && size<=16*MAX_JSON && count<=513,'Use the original approved dialogue ZIP.')
    else if (i === 0) check((path===CHECKED_PROJECT || count<=MAX_FILES) &&
      (((path===PROJECT || path===CHECKED_PROJECT) && size<=MAX_JSON) ||
      (allowArrangement && path===ARRANGEMENT && size<=16*MAX_JSON)))
    else if (checked && i===1) check(path===INVENTORY && size<=INVENTORY_LIMIT,'Missing or invalid project inventory.')
    else if (position===1 && path===REFERENCE && (checked || entries.has(PROJECT))) check(size<=1024)
    else if (path===SETTINGS && (checked || entries.has(PROJECT)) && position===(entries.has(REFERENCE)?2:1)) check(size<=MAX_SETTINGS)
    else {
      assetKey(path)
      decoded += size - WAV_HEADER
      check(size > WAV_HEADER && decoded <= (dialogue?BYTE_LIMIT:PROJECT_LIMIT))
    }
    // Require canonical headers and paths, no alternate offsets or hidden bytes.
    // Validate each CRC while consuming that file, never by reading the full ZIP.
    const crc = record.getUint32(16, true)
    const localBytes = await readBytes(file, local, offset - local, signal)
    check(matches(localBytes, 0, header(path, size, crc)) &&
      matches(centralBytes, central, header(path, size, crc, local)))
    entries.set(path, { payload: file.slice(offset, offset + size), crc })
    local = offset + size
    central += 46 + pathSize
  }
  check(central === centralBytes.length && local === directory)
  return { entries, materialize: decoded <= BYTE_LIMIT }
}

// This dialect has exactly one descriptor and the original recorded voices.
// Never resolve, fetch or open a path from the returned desktop document.
export async function readDialogueReturn(original:Blob,updated?:Blob,signal?:AbortSignal){
  signal?.throwIfAborted()
  check(original.size<=BYTE_LIMIT+17*MAX_JSON&&(!updated||updated.size<=16*MAX_JSON),'The dialogue exchange is too large.')
  const {entries}=await parseEntries(original,signal,false,true)
  const source=await metadata(entries.get(DIALOGUE)!,signal)
  const replacement=updated?decode.decode(await readBytes(updated,0,updated.size,signal)):undefined
  const media:Media=new Map()
  for(const [path,entry] of entries){
    if(path!==DIALOGUE)media.set(path,await decodeSource(entry,false,signal))
  }
  signal?.throwIfAborted()
  return dialogueBank(source,media,replacement)
}

async function metadata(record: Entry, signal?: AbortSignal) {
  const bytes = await readBytes(record.payload, 0, record.payload.size, signal)
  check(crc32(bytes) === record.crc)
  return decode.decode(bytes)
}

function frames(seconds: number) {
  const value = seconds * RATE
  check(Math.abs(value - Math.round(value)) < 1e-6, 'Fractional frame position.')
  return Math.round(value)
}

// Only the user's explicit Open project action accepts desktop arrangements.
// Sync, collaboration and backups retain the narrower editable ZIP contract.
export function openSession(file:Blob,signal?:AbortSignal) {
  return readSession(file,signal,true)
}

export function unpack(file:Blob,signal?:AbortSignal){
  return readSession(file,signal,false)
}

// Recovery is interactive and deliberately unavailable to unattended readers.
export function reviewSession(file:Blob,signal?:AbortSignal) {
  return readSession(file,signal,true,true)
}

async function readContents(file:Blob,signal:AbortSignal|undefined,allowArrangement:boolean,review=false) {
  check(file.size <= MAX_ARCHIVE+INVENTORY_LIMIT+512+(allowArrangement?16*MAX_JSON:0), 'Project archive exceeds this preview’s size limit.')
  const {entries,materialize}=await parseEntries(file,signal,allowArrangement)
  if(entries.has(ARRANGEMENT)){
    const original=readPortableProject(await metadata(entries.get(ARRANGEMENT)!,signal))
    const required=new Set<string>()
    const doc=arrangementSession(original.data,path=>{
      check(review || entries.has(path),'Missing desktop arrangement source.')
      required.add(path)
      return assetKey(path)
    })
    // Rebuild every field before decoding media. FX, arming, alternate routes,
    // foreign versions, unknown fields and stale mix hints must never be lost.
    const projected=arrangementDescriptor(doc,undefined,original.data.studioMix!==undefined)
    check(sameFields(original.data,projected.project.data,true),
      'Incompatible desktop settings. Use the editable ZIP or a collected project and full stereo print.')
    return {doc,entries,required,materialize}
  }
  const checked=entries.has(CHECKED_PROJECT)
  const project = toAudioProject(readPortableProject(await metadata(entries.get(checked ? CHECKED_PROJECT : PROJECT)!, signal)))
  if(checked) check(entries.has(INVENTORY),'Missing project inventory. Use an intact backup.')
  const inventory=checked ? await readInventory(await metadata(entries.get(INVENTORY)!,signal),
    project.id,entries,signal) : undefined
  entries.delete(INVENTORY)
  check(project.sampleRate === RATE && project.tempo === 120, 'Unsupported project rate or tempo.')
  const required = new Set<string>()
  const doc: Session = {
    id: project.id, name: project.name,
    tracks: project.tracks.map(track => ({
      id: track.id, name: track.name, color: track.color, muted: track.muted,
      soloed: track.soloed, volume: track.volume,
      clips: track.clips.map(clip => {
        const asset = assetKey(clip.filePath), bytes = entries.get(clip.filePath)
        check(clip.sampleRate === RATE && (review || bytes), 'Missing or incompatible project audio.')
        required.add(clip.filePath)
        return { id: clip.id, name: clip.name, asset,
          start: frames(clip.startTime), length: frames(clip.duration), offset: frames(clip.offset) }
      }),
    })),
  }
  if (entries.has(REFERENCE)) {
    doc.desktop = JSON.parse(await metadata(entries.get(REFERENCE)!, signal))
    entries.delete(REFERENCE)
  }
  if (entries.has(SETTINGS)) {
    restoreSettings(doc, JSON.parse(await metadata(entries.get(SETTINGS)!, signal)))
    entries.delete(SETTINGS)
    for (const track of doc.tracks) for (const c of track.clips) {
      if (!c.processing) continue
      const path = 'media/take-' + c.processing.dry + '.wav'
      check(review || entries.has(path), 'Missing original audio for a printed rack.')
      required.add(path)
    }
  }
  if(inventory) {
    check(required.size===inventory.size && [...required].every(path=>inventory.has(path)),
      'The inventory does not match the project sources.')
    for(const [path,expected] of inventory) {
      const entry=entries.get(path)
      if(!entry) continue
      if(entry.payload.size!==expected.bytes || entry.crc!==expected.crc) {
        check(review,'Project WAV size or checksum does not match the inventory.')
        entries.delete(path)
      } else entry.fingerprint=expected.fingerprint
    }
  }
  return {doc,entries,required,materialize,inventory}
}

function checkInventory(entries:Map<string,Entry>,required:Set<string>) {
  check(required.size<MAX_FILES && new Set([...required].map(p=>p.toLowerCase())).size===required.size,
    'Ambiguous asset names.')
  for(const path of entries.keys()) {
    check(path===PROJECT || path===CHECKED_PROJECT || path===ARRANGEMENT || required.has(path), 'Unexpected media outside the session.')
  }
}

function readSession(file:Blob,signal:AbortSignal|undefined,allowArrangement:boolean):Promise<Snapshot>
function readSession(file:Blob,signal:AbortSignal|undefined,allowArrangement:true,review:true):Promise<Snapshot|ArchiveRelink>
async function readSession(file:Blob,signal:AbortSignal|undefined,allowArrangement:boolean,review=false) {
  const {doc,entries,required,materialize,inventory}=await readContents(file,signal,allowArrangement,review)
  checkInventory(entries,required)
  const media:Media=new Map(), lost:LostSource[]=[]
  for(const path of required) {
    const asset=assetKey(path), record=entries.get(path)
    signal?.throwIfAborted()
    if(!record) {
      check(review,'Missing project audio.')
      lost.push({asset,expected:inventory?.get(path)})
      continue
    }
    try {
      media.set(asset,await decodeSource(record,materialize,signal))
    } catch(error) {
      signal?.throwIfAborted()
      // Never interpret device read failures, cancellation or allocation errors as bad samples.
      if(!review || !(error instanceof CorruptWave)) throw error
      if(!(error instanceof ChecksumMismatch) && await checksumMatches(record,signal)) throw error
      lost.push({asset,expected:inventory?.get(path)??{bytes:record.payload.size,crc:record.crc}})
    }
  }
  signal?.throwIfAborted()
  if(lost.length) return new ArchiveRelink(doc,media,lost,decodeSource,replacementEntries)
  validate(doc,media)
  return {doc,media}
}

// Parse the donor independently. Only selected audio is consumed. Never
// import another revision's settings, document, or unrelated media.
async function replacementEntries(file:Blob,projectId:string,signal?:AbortSignal) {
  const {doc,entries,required}=await readContents(file,signal,true)
  check(doc.id===projectId,'Choose a backup of the same project.')
  checkInventory(entries,required)
  const sources=new Map<string,Entry>()
  for(const path of required) sources.set(assetKey(path),entries.get(path)!)
  return sources
}
