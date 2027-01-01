import { usesMembers } from './instruments/mpe'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  Plus, History, Save, Flag, Grid3x3, Repeat, Headphones, AudioLines, BadgeCheck, Piano, Layers, WandSparkles, PanelRight, PanelsRightBottom, ChevronDown, CopyPlus, Download, Ellipsis, FileArchive, FolderOpen,
  HardDrive, Import, LoaderCircle, Maximize2, Minimize2, MoveHorizontal, Redo2, Scissors,
  Trash2, Undo2, Users, Mic, MousePointer2, VolumeX, SlidersHorizontal, X, ZoomIn, ZoomOut, type LucideIcon,
} from 'lucide-react'
import {TakeEnvelope} from './wave/take'
import {ProjectSwitcher} from './shell/ProjectSwitcher'
import {Create} from './shell/Create'
import {manageTracks,type TrackAction} from './shell/trackActions'
import {PastePanel} from './shell/PastePanel'
import {TrackManager} from './shell/TrackManager'
import {GluePanel} from './render/GluePanel'
import {SaveAs} from './render/SaveAs'
import {ClockInput} from './hardware/ClockInput'
import {HardwarePanel} from './hardware/HardwarePanel'
import {useThru} from './hardware/ThruPanel'
import {useHardware} from './hardware/useHardware'
import { Button } from '../src/components/ui/Button'
import { NewSession } from './sync/direct/NewSession'
import { Metronome } from './metronome/Metronome'
import {ImportTempoNotice,type TempoReview} from '../src/components/ImportTempo'
import {decideTempo,tempoPolicy} from '../src/utils/importTempo'
import {firstImportEligible,importPulse,sameImportPulseInputs} from './metronome/importPulse'
import { DetectTempo } from './metronome/DetectTempo'
import { TempoEditor } from './metronome/TempoEditor'
import { meterAt,meterMap } from './metronome/meterMap'
import { MeterEditor } from './metronome/MeterEditor'
import { tempoMap } from './metronome/tempoMap'
import { tapTempo } from './metronome/tempo'
import type { PracticeState, PracticeTransport } from './metronome/usePractice'
import { practicing, standalone } from './metronome/Controls'
import { Exchange } from './collaboration/Exchange'
import { members, locked, pickMembers, protectLocked, setClipOption, type ClipOption } from './shell/clipPolicy'
import { allEditable, copyClips, cursorTargets, editClips, moveClipsTo, pasteClips, healSplit, repeatSelection, type Clipboard, type SelectionAction } from './shell/selection'
import { AlternateTakes } from './shell/AlternateTakes'
import { chooseTake, nextTake, takePeers } from './shell/takes'
import { MarkerManager } from './shell/MarkerManager'
import { changeMarker, makeMarker, MARKER_LIMIT, saveEditRange, seekMarker } from './shell/markers'
import { applyClipTool, clipTools, type ClipTool, type ToolControls } from './shell/clipTool'
import { readTools, sequence, settingsKey, labels, problem, type Tools, type CustomAction } from './shell/actions'
import { Toolbar, ToolsEditor } from './shell/ToolsEditor'
import { boundaries, moveFocus } from './shell/shortcuts'
import { readMouse, dragSelection, dragTargets, pointerProfile, type DragTarget } from './shell/pointer'
import { KeyboardSettings } from './shell/KeyboardSettings'
import { MenuBar, Palette, useCommands, type Group } from './shell/Commands'
import { Playback, Transport } from './shell/Transport'
import { ProjectSettings } from './shell/ProjectSettings'
import { UndoHistory } from './shell/UndoHistory'
import { readViewport, saveViewport, readDisplay, saveDisplay, divisions, gridFrame, nextGridFrame, type Grid, type Division } from './shell/grid'
import { CommandManager, type Command } from '../src/store/commands/CommandManager'
import { ParkedHistory } from './parkedHistory'
import { audibleTrack, groupMix, feedsGroup } from './groups'
import { Arrangement, focusLaneClip, focusWorkspaceTarget } from './Arrangement'
import { Navigator } from './shell/Navigator'
import { currentEntry,type WorkspaceTarget } from './shell/workspaceEntries'
import { TrackLanePanel } from './LayersPanel'
import { android, androidExport, listenForTake, pendingTake, recorder } from './android'
import { decodeWav } from './longfiles/wav'
import { NativeTransfer } from './NativeTransfer'
import type { NativeMap } from './nativeTemplate'
import { desktopMix } from './desktopMix'
import { archiveAsync, editableArchive, desktopArrangement, desktopReference, desktopOverdub, desktopReturn, nativeReturn, reviewSession, ArchiveRelink } from './archive'
import { RelinkPanel } from './RelinkPanel'
import { JournalRecovery } from './JournalRecovery'
import type { JournalReader } from './journalPrefix'
import {ImportReview} from './ImportReview'
import {stageFiles,arrange,type Stage} from './importBatch'
import { colors, TRACK_LIMIT, blank, clock, edit, end, findClip, RATE, FRAME_LIMIT, storageBytes, PROJECT_LIMIT, type Source, type Sound, uid, validate, type Edit, type Session, type Track } from './session'
import type { Grant } from './sync/folder'
import { hasProjectWork, residentCopy, forWorkspace, recordedTake, type Snapshot } from './library'
import {recordedSummary,type RecordedPrefix} from './recordingProgress'
import { DeviceCheck } from './DeviceCheck'
import { Analysis } from './Analysis'
import { Versions } from './Versions'
import { Picture } from './shell/Picture'
import { PictureSettings } from './shell/PictureSettings'
import { planMotion,applyMotion,type PictureMotion } from './shell/pictureMotion'
import { unlinkPicture,type PictureLink } from './shell/pictureSync'
import { verifySource } from './textJob'
import { translationCue } from './translationCue'
import {deviceTitle} from './deviceRender'
import { TextJobs } from './TextJobs'
import { reviewTrim } from './jobPlacement'
import { CuePanel } from './shell/CuePanel'
import { currentCue, type Cue } from './shell/cues'
import { guidedPlan } from './shell/guidedCue'
import { Balance } from './Balance'
import { assignTake, type CapturePad } from './instruments/padSources'
import { SamplePads } from './instruments/SamplePads'
import { StarterLibrary } from './instruments/StarterLibrary'
import { BeatLibrary } from './instruments/BeatLibrary'
import {tempoAtPosition} from './metronome/tempoMap'
import { Harmony } from './instruments/Harmony'
import { useAppearance, WorkspaceTheme } from './shell/WorkspaceTheme'
import { ProjectView, readProjectView, type ProjectLayout } from './shell/ProjectView'
import { Screensets } from './shell/Screensets'
import { Templates } from './shell/Templates'
import { Tuner } from './live/Tuner'
import { afterTake, checkArmed, routeTake, type TakeRouting } from './live/destinations'
import { TakeDestinations } from './live/TakeDestinations'
import { InputSettings } from './live/InputSettings'
import {chooseRange,finishPunch,type Range,type Span,type TimeSelection,type TransportRanges} from './stream/range'
import { editTime, timeActions, type TimeAction } from './shell/timeSelection'
import {clipRipple,rippleModes,type RippleIntent,type RippleMode} from './shell/clipRipple'
import {editAreas,type RazorAction,type RazorArea} from './shell/razor'
import { RangeSettings } from './stream/RangeSettings'
import { insideSelection } from './shell/insideSelection'
import { inputName, takeSlots, availableFrames, deviceShift, resetShift, withShift, type InputRoute } from './live/input'
import type { MonitorSetup } from './live/monitor'
import {voiceLabel} from './live/tuning'
import { DelayProfiles } from './live/delays'
import { selectedOutput } from './live/output'
import type { RouteStatus } from './live/routeStatus'
import { Queue } from './renderQueue/Queue'
import { RenderRange } from './RenderRange'
import { JoinPatterns } from './JoinPatterns'
import { renderName, type RenderOptions } from './render/plan'
import { ClipProperties, SlipSource } from './ClipProperties'
import { slipSources } from './clipTiming'
import { LinkedMixer, useLinkedMixer } from './shell/LinkedMixer'
import { MixerDock, useMixerDock } from './shell/MixerDock'
import { Mastering } from './render/Mastering'
import { MixControls } from './MixControls'
import { Inspector } from './Inspector'
import { comp, materialize, region, retain } from './editing'
import { listeningSource } from './creator/listeningSource'
import { hasSessionMidi, sessionMidi } from './instruments/sessionMidi'
import Instruments, { type Pattern } from './instruments'
import Processor from './process/Processor'
import { JournalError, type Host } from './host'
import './studio.css'

// The offline cache and Android bundle contain this optional screen as well.
// Loading or updating a creator tool must never interrupt an open recording.
const Artist = lazy(() => import('./Artist').catch(() => ({
  default: ({ onClose }: { onClose(): void }) => <Sheet title="Artist" close={onClose}>
    <p>Artist tools could not load. Finish saving your session before reloading Studio.</p>
  </Sheet>,
})))

function download(blob: Blob, name: string) {
  if (android) return androidExport(blob, name)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name.replace(/[^a-zA-Z0-9 ._-]/g, '_')
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}

async function decodeAudio(file: File, signal: AbortSignal): Promise<Source> {
  const wav = await decodeWav(file, signal)
  if (wav) return forWorkspace(wav, new Map())
  if (!file.size || file.size > 32 * 1024 * 1024) throw Error('Use PCM WAV for files larger than 32 MiB.')
  const buffer = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await file.arrayBuffer())
  if (buffer.numberOfChannels > 2 || !buffer.length) throw Error('Choose a mono or stereo audio file.')
  return Array.from({ length: buffer.numberOfChannels }, (_, ch) => buffer.getChannelData(ch))
}

function Tool({ icon: Icon, label, onClick, disabled = false, className = '', active }: {
  icon: LucideIcon; label: string; onClick(): void; disabled?: boolean; className?: string; active?: boolean
}) {
  return <Button size="icon-lg" className={'shell-button ' + className} aria-label={label} title={label}
    active={active} disabled={disabled} onClick={onClick}>
    <Icon size={16}/>
  </Button>
}

const toolLabels = {select:'Select tool', split:'Split tool', mute:'Mute tool'}
const toolIcons = {select:MousePointer2, split:Scissors, mute:VolumeX}

function Sheet({ title, close, roomy, children }: { roomy?:boolean; title: string; close(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  function dismiss() {
    const dialog=ref.current
    if(!dialog||dialog.querySelector('[data-saving="true"]'))return
    const guard=dialog.querySelector<HTMLElement>('[data-close-guard]')
    if(guard){
      const details=guard.closest('details')
      if(details)details.open=true
      guard.focus({preventScroll:true})
      guard.scrollIntoView({block:'center'})
      return
    }
    close()
  }
  return <dialog ref={ref} data-roomy={roomy} className="sheet m-auto rounded-lg border border-neutral-700 bg-neutral-900 p-4 text-zinc-100" onCancel={event => { event.preventDefault(); dismiss() }} aria-label={title}>
    <div className="sheet-title mb-3 flex items-center justify-between gap-3">
      <h2 className="font-semibold">{title}</h2>
      <Tool icon={X} label="Close" onClick={dismiss} />
    </div>
    {children}
  </dialog>
}

type RippleReview={owner:Snapshot;plan:ReturnType<typeof clipRipple>}
function RippleConfirmation({plan,close,busy,commit}:{plan:RippleReview['plan'];close():void;busy:boolean;commit():void}) {
  const [agreed,confirm]=useState(false)
  const {rows,removed,shifted,mode,intent,anchors,independent,moves,affected}=plan
  const action=intent.action==='move'?'Move':intent.action==='cut'?'Cut':'Delete'
  const extra=!!anchors.length || independent || !!moves.length
  return <Sheet title="Review clip ripple" close={close}>
    <div className="grid min-w-0 gap-3 text-sm" data-saving={busy}>
      <p className="font-semibold text-amber-200">{mode==='all_tracks'?'All tracks':'Per track'} · {affected} {affected===1?'track':'tracks'} affected</p>
      <p>{removed>0 && <>{action} {removed} {removed===1?'clip':'clips'}. </>}
        {shifted>0 && <>Move {shifted} {shifted===1?'clip':'clips'}. </>}
        Empty tracks keep their settings. Undo restores this edit in one step.</p>
      {!!moves.length && <div className="grid min-w-0 gap-1 rounded border border-amber-700 p-2">
        <p>{intent.action==='move' && intent.delta?'Later clips shift on their original tracks.':'Timing stays fixed.'} Selected clips use the destination mix.</p>
        {moves.map(move=><p key={move.from} className="break-all text-amber-200">
          {move.count} {move.count===1?'clip':'clips'} from track {move.from} → {move.to} · <bdi>{move.name}</bdi>
          {move.created && ' · New · copies source mix'}{move.muted && ' · Muted'}
        </p>)}
      </div>}
      <ol className="max-h-52 min-w-0 overflow-auto rounded border border-neutral-700">
        {rows.map(row=><li key={row.number} className="border-b border-neutral-800 px-2 py-1">
          <details open={rows.length===1}>
            <summary className="min-h-11 cursor-pointer py-2 break-all">{row.number} · {row.name} · {row.items.length} {row.items.length===1?'clip':'clips'}</summary>
            <ul className="text-xs tabular-nums text-neutral-300">{row.items.map(item=><li className="pb-2" key={item.id}>
              <div className="break-all">{item.name}</div>
              {clock(item.from)} – {clock(item.to)}<br/>
              {item.delta===null?<span className="text-amber-200">{action}</span>:!item.delta?'Same time':<>
                → {clock(item.from+item.delta)} ({item.delta>0?'+':''}{item.delta} frames)
              </>}
            </li>)}</ul>
          </details>
        </li>)}
      </ol>
      {anchors.length>0 && <p>Fixed in time · {anchors.join(', ')}. Check alignment. Use Range to splice project time instead.</p>}
      {independent && <p>Group selection is off. Linked clips may move apart.</p>}
      {extra && <label className="flex min-h-11 items-center gap-2 text-amber-200">
        <input className="size-5 shrink-0" type="checkbox" checked={agreed} onChange={e=>confirm(e.target.checked)}/>
        {moves.length?'I reviewed the destinations and what stays in place':'I reviewed what stays in place'}
      </label>}
      <button className="action primary" disabled={busy || extra && !agreed} onClick={commit}>{action} with ripple</button>
      <button className="action secondary" disabled={busy} onClick={close}>Cancel</button>
    </div>
  </Sheet>
}

type Mode = 'finishing' | 'idle' | 'playing' | 'recording' | 'starting' | 'loading' | 'rendering'
type SheetName = 'navigate' | 'ripple' | 'review-ripple' | 'switch' | 'move-to' | 'paste-to' | 'slip' | 'glue' | 'manage-tracks' | 'track-lanes' | 'batch-import' | 'guitar' | 'bass' | 'kit' | 'share' | 'share-track' | 'starters' | 'mastering' | 'screensets' | 'text-jobs' | 'beats' | 'cues' | 'balance' | 'pads' | 'chords' | 'repeat' | 'templates' | 'tuner' | 'clock-input' | 'hardware' | 'queue' | 'detect-tempo' | 'meter-map' | 'tempo-map' | 'custom' | 'toolbar' | 'mix-snapshots' | 'project' | 'history' | 'shortcuts' | 'properties' | 'takes' | 'markers' | 'named-marker' | 'region' | 'collaboration' | 'help' | 'palette' | 'metronome' | 'track' | 'grid' | 'range' | 'render-range' | 'input' | 'add' | 'edits' | 'session' | 'desktop' | 'desktop-mix' | 'artist' | 'export' | 'instrument' | 'edit-pattern' | 'pitch-from-input' | 'process' | 'comp' | 'versions' | 'analysis' | 'transcribed' | 'device' | null
export function Studio({ host, initial, journal:readJournal }: { host: Host; journal?:JournalReader; initial: Snapshot & { recovered: boolean; recoveredPrefix?: RecordedPrefix; pendingRecovery?: boolean; orphan?:boolean; advanced?: boolean; localOnly?:boolean } }) {
  const [checkingTake,checkTake]=useState(false)
  const [picture,linkPicture]=useState<PictureLink>()
  const pictureHistory=useMemo(()=>new CommandManager(24),[picture?.file])
  const pictureToken=useMemo(()=>Symbol(),[picture?.file])
  const activePicture=useRef({token:pictureToken,link:picture,history:pictureHistory})
  useLayoutEffect(()=>{
    activePicture.current={token:pictureToken,link:picture,history:pictureHistory}
  },[pictureToken,picture,pictureHistory])
  const [pictureSpeed,setPictureSpeed]=useState(0)
  const [state, setState] = useState<Snapshot>(initial)
  const { doc, media } = state
  const activeWorkspace=useRef(state)
  useLayoutEffect(()=>{ activeWorkspace.current=state },[state])
  const [history,setHistory] = useState(() => new CommandManager(30))
  const [songHistory] = useState(()=>new ParkedHistory())
  useSyncExternalStore(fn => history.subscribe(fn), () => history.getRevision())
  const [frame, seek] = useState(0)
  const [projectRecall, revealPosition] = useState(0)
  const [scale, zoom] = useState(80)
  const fit=useRef<((span:Span)=>void)|null>(null)
  const [tools,setTools]=useState(()=>readTools())
  const appearance=useAppearance()
  const [view,setView]=useState(readViewport)
  const [mouse,setMouse]=useState(readMouse)
  const pointer = useMemo(()=>pointerProfile(mouse.id,undefined,mouse.bindings),[mouse])
  useEffect(()=>saveViewport(view),[view])
  const returnToStart=useRef(false)
  const endPass=useRef<((at:number)=>void)|undefined>(undefined)
  const [display] = useState(readDisplay)
  const [division, setDivision] = useState<Division>(display.division)
  const [snap, setSnap] = useState(display.snap)
  const [musical, setMusical] = useState(display.musical)
  useEffect(()=>saveDisplay({division,snap,musical}),[division,snap,musical])
  const [practice, setPractice] = useState<PracticeState>({ mode: 'idle', label: '' })
  const practiceTransport = useRef<PracticeTransport>(null)
  const taps = useRef<number[]>([])
  const map=useMemo(()=>doc.tempoMarkers?.length || doc.meterMarkers?.length ? tempoMap(doc.tempo??120,doc.tempoMarkers):undefined,
    [doc.tempo,doc.tempoMarkers,doc.meterMarkers])
  const sections=useMemo(()=>map && doc.meterMarkers?.length ? meterMap(map,doc.metronome,doc.meterMarkers):undefined,
    [map,doc.metronome,doc.meterMarkers])
  const grid: Grid = { division, snap, musical, map, meters:sections, tempo: doc.tempo ?? 120,
    meter: { numerator: doc.metronome?.numerator ?? 4, denominator: doc.metronome?.denominator ?? 4 } }
  const [trackFocus,focusTrack]=useState<string[]>()
  const [selection, setSelection] = useState<string[]>([])
  const [copies,setCopies]=useState('2')
  const [multi, setMulti] = useState(false)
  const [clipboard, setClipboard] = useState<Clipboard>()
  const [pastePoint,pointPaste]=useState<{owner:Snapshot;copy:Clipboard;frame:number;targets:ReturnType<typeof cursorTargets>}>()
  const [linked, setLinked] = useState(true)
  const [clipTool,setClipTool]=useState<ClipTool>('select')
  const [ripple,setRipple]=useState<RippleMode>('off')
  const [rippleReview,stageRipple]=useState<RippleReview>()
  const rippleLabel=ripple==='all_tracks'?'All tracks':ripple==='per_track'?'Per track':'Off'
  const picked = useMemo(()=>members(doc,selection,linked),[doc,selection,linked])
  const selectedIds = useMemo(()=>new Set(picked.map(c=>c.id)),[picked])
  const hasLock = picked.some(locked)
  const grouped = picked.some(c=>c.groupId)
  const sameGroup = !!picked[0]?.groupId && picked.every(c=>c.groupId===picked[0].groupId)
  const selected = selection.find(id => selectedIds.has(id)) ?? ''
  const multiple = selectedIds.size > 1
  function select(id: string) {
    focusTrack(undefined)
    setSelection(id ? [id] : [])
    setMulti(false)
  }
  function pick(id: string, extend: boolean) {
    if ((!multi && !extend) || printSelected || (doc.desktop && doc.tracks[0].clips[0].id === id)) {
      select(id)
      return
    }
    focusTrack(undefined)
    setSelection(pickMembers(doc,selection,id,true,linked))
  }
  const [meters,setMeters]=useState<Float32Array>()
  const [wave, setWave] = useState<TakeEnvelope>()
  const [peak, setPeak] = useState(0)
  const [remainingBeats,counting]=useState(0)
  const [recordStart, setRecordStart] = useState(0)
  const [journal,showJournal] = useState<RecordedPrefix>()
  const [mode, setMode] = useState<Mode>('idle')
  const [folded,fold]=useState<string[]>([])
  const [relink,setRelink]=useState<{plan:ArchiveRelink;workspace:Snapshot}>()
  // Undo owns only accepted media. A retired import must release excluded sources.
  const importReview=useRef<Stage|undefined>(undefined)
  const [sheet, setSheet] = useState<SheetName>(null)
  const [promptLine,promptDialogue]=useState<Cue>()
  const [reviewLine,reviewDialogue]=useState<{cue:Cue;clip:string}>()
  const [laneRequest,askLane]=useState<{track:Track;id?:string}>()
  const laneFocus=useRef('')
  const navigationFocus=useRef<WorkspaceTarget|undefined>(undefined)
  const focusMixer=useRef(false)
  useLayoutEffect(()=>{if(sheet!=='track-lanes')askLane(undefined)},[sheet])
  useLayoutEffect(()=>{if(sheet!=='paste-to')pointPaste(undefined)},[sheet])
  const [trackFolder,openFolder]=useState<{ids:string[];path:string[]}>()
  useLayoutEffect(()=>{if(sheet!=='manage-tracks')openFolder(undefined)},[sheet])
  useEffect(()=>{if(sheet!=='review-ripple')stageRipple(undefined)},[sheet])
  const learnTempo=useMemo(()=>firstImportEligible(doc),[doc,sheet])
  // Preserve the keyboard origin across a menu → sheet → second sheet
  // transition. The intermediate buttons may have unmounted on dismissal.
  const origin=useRef<HTMLElement|null>(null)
  const hadSheet=useRef(false)
  const sessionOpener=useRef<HTMLElement|null>(null)
  useLayoutEffect(()=>{
    // The compact title becomes Project settings on a wide layout. Follow
    // the original command across nested sheets, even if its DOM node stays.
    if(sheet && !hadSheet.current){
      const prior=origin.current
      sessionOpener.current=prior?.getAttribute('aria-label')==='Session options'?prior:null
    }
    const restore=hadSheet.current && !sheet
    hadSheet.current=!!sheet
    if (!restore) return
    const session=sessionOpener.current
    sessionOpener.current=null
    const requested=laneFocus.current
    laneFocus.current=''
    const mixer=focusMixer.current
    focusMixer.current=false
    const destination=navigationFocus.current
    navigationFocus.current=undefined
    const id=requestAnimationFrame(()=>{
      if(destination&&!document.querySelector('dialog[open]')&&focusWorkspaceTarget(workspace.current,destination))return
      if(requested&&!document.querySelector('dialog[open]')&&focusLaneClip(workspace.current,requested))return
      if (document.querySelector('dialog[open]')) return
      // A mixer command explicitly leaves the sheet for the inspector,
      // even when a wide screen keeps the arrangement beside it.
      if (mixer) {
        const target=workspace.current?.querySelector<HTMLButtonElement>('.inspector-head button')
        if (target) {target.focus({preventScroll:true});return}
      }
      if (session && (document.activeElement===document.body || document.activeElement===session)) {
        document.querySelector<HTMLElement>('.studio [aria-label="Session options"]')?.focus({preventScroll:true})
        return
      }
      if (document.activeElement!==document.body) return
      const prior=origin.current
      if (prior?.isConnected && prior.getClientRects().length && !prior.matches(':disabled')) prior.focus({preventScroll:true})
      else document.querySelector<HTMLElement>('.studio [aria-label="Session options"]')?.focus({preventScroll:true})
    })
    return ()=>cancelAnimationFrame(id)
  },[sheet])
  const recoveredAudio=initial.recoveredPrefix?' '+recordedSummary(initial.recoveredPrefix):''
  const [message, report] = useState(initial.pendingRecovery
    ? initial.orphan ? 'The recording is missing its take information. New takes and sync are paused.' : initial.recovered ? 'Could not finish saving the recovered take.'+recoveredAudio : 'Could not read the new take in full. Only the earlier project is open. Check for saved audio separately.'
    : initial.recovered ? 'An interrupted recording was recovered.'+recoveredAudio
    : initial.localOnly ? 'Opened your local copy. Check cloud versions before editing if another device made changes.'
    : initial.advanced ? 'Opened a newer verified project. Restore previous workspace returns to your local copy.' : '')
  const rig=useHardware(host,doc,report)
  const thru=useThru(doc.id,mode==='playing'||mode==='recording'||mode==='starting',report)
  const [offline, setOffline] = useState(false)
  const [recoveryBlocked, setRecoveryBlocked] = useState(!!initial.pendingRecovery)
  const [rescueTake,setRescueTake]=useState(!!initial.pendingRecovery && initial.recovered)
  const [batch,reviewImport]=useState<{doc:Session; review?:TempoReview;partial?:boolean}>()
  const audioPicker = useRef<HTMLInputElement>(null)
  const zipPicker = useRef<HTMLInputElement>(null)
  const returnPicker = useRef<HTMLInputElement>(null)
  const [mix, setMix] = useState(false)
  const [focusTracks, setFocusTracks] = useState(false)
  const [draftNotes, setDraftNotes] = useState<Pattern>()
  const [{active:range,pausedLoop},setTransportRanges]=useState<TransportRanges>({})
  function setRange(next?:Range) {
    setTransportRanges(previous=>chooseRange(previous,next))
  }
  const [areas,stageAreas]=useState<RazorArea[]>([])
  // Razor drafts reference the original immutable clip set. Retire them on
  // undo or publication, even if a replacement clip reuses the same ID.
  const rangeTracks=useMemo(()=>doc.tracks.filter(t=>t.id!==doc.desktop?.trackId),[doc.tracks,doc.desktop?.trackId])
  const areaOwner=useRef(doc.tracks)
  useLayoutEffect(()=>{
    if(areaOwner.current!==doc.tracks){
      areaOwner.current=doc.tracks
      stageAreas(current=>current.length?[]:current)
    }
  },[doc.tracks])
  const [timeSelection,setTimeSelection] = useState<TimeSelection>()
  const [drawRange, setDrawRange] = useState<false|'loop'|'edit'|'punch'|'paint'|'subtract'>(false)
  const painting=drawRange==='paint' || drawRange==='subtract' ? drawRange : undefined
  // Legacy projects and shortcuts use the transport bounds until the user
  // explicitly draws an independent edit span. Only transport sees range.
  const editRange=timeSelection ?? range
  const editMode=drawRange?drawRange==='edit':!!timeSelection
  const [renderSpan, setRenderSpan] = useState<Span>()
  const [routing,setRouting]=useState<TakeRouting>()
  const priorTargets=useRef<Track[]>([])
  const [inputRoute, setRoute] = useState<InputRoute>({ mode:'mono' })
  const splitInput=inputRoute.mode==='stereo' && !!inputRoute.separate
  const [delays]=useState(()=>new DelayProfiles())
  const [lastRoute,checkedRoute]=useState<RouteStatus>()
  const setOffset=(ms:number)=>{
    delays.forget(inputRoute,selectedOutput()?.id)
    setRoute(current=>current===inputRoute?withShift(current,ms):current)
  }
  const [recordLimit,setRecordLimit] = useState(FRAME_LIMIT)
  const [monitor, arm] = useState<MonitorSetup>()
  const voiceBadge=useRef<HTMLSpanElement>(null)
  const dock=useMixerDock()
  const detached=useLinkedMixer(report)
  const [inspector, showInspector] = useState(false)
  const [channelRequest, requestChannel] = useState<string>()
  const workspace=useRef<HTMLDivElement>(null)
  const inspectorToggle=useRef<HTMLButtonElement>(null)
  const fxOrigin=useRef<HTMLButtonElement|null>(null)
  function openMixerFromSheet(){
    focusMixer.current=true
    showInspector(true)
    close()
  }
  function openChannelEffects(id:string,origin:HTMLButtonElement){
    fxOrigin.current=origin
    requestChannel(id)
    showInspector(true)
  }
  // Wide layouts permit explicit clip changes without dismissing the inspector.
  useLayoutEffect(()=>{fxOrigin.current=null},[selected])
  useLayoutEffect(()=>{
    // Clear the origin even when another tool or a shortcut closed the inspector.
    if (!inspector) fxOrigin.current=null
    const area=workspace.current?.querySelector<HTMLElement>('.arrangement')
    if(!area || !inspector) return
    const mobile=matchMedia('(max-width:767px)')
    const update=()=>{
      const covered=mobile.matches
      const inside=area.contains(document.activeElement)
      area.inert=covered
      if(covered && (inside || document.activeElement===inspectorToggle.current))
        workspace.current?.querySelector<HTMLElement>('.inspector-head button')?.focus({preventScroll:true})
    }
    update()
    mobile.addEventListener('change',update)
    return ()=>{mobile.removeEventListener('change',update);area.inert=false}
  },[inspector])
  function restoreLayout(saved?:ProjectLayout){
    zoom(saved?.scale??80)
    showInspector(saved?.inspector??false)
    setMix(saved?.strips??false)
    setFocusTracks(saved?.focus??false)
    fold(saved?.folded.filter(id=>doc.tracks.some(t=>t.id===id))??[])
  }
  useLayoutEffect(()=>{
    // Switching documents restores layout only. Recalling a playhead and
    // selection is explicit so an older saved position never takes ownership.
    restoreLayout(readProjectView(doc.id))
  },[doc.id])
  const printSelected = !!doc.desktop && selected === doc.tracks[0].clips[0].id
  const clipTrack=doc.tracks.find(t=>t.clips.some(c=>c.id===selected))
  const trackIds=trackFocus?.filter(id=>doc.tracks.some(t=>t.id===id))??(clipTrack?[clipTrack.id]:[])
  const channel=doc.tracks.find(t=>t.id===trackIds[0])
  const printChannel=!!channel&&channel.id===doc.desktop?.trackId
  const clip = printSelected ? undefined : findClip(doc, selected)
  const moving = useMemo(()=>{
    if (sheet!=='move-to' || !clip || hasLock || doc.desktop && selectedIds.has(doc.tracks[0].clips[0].id)) return
    return copyClips(state,selectedIds)
  },[sheet,clip,hasLock,doc,state,selectedIds])
  const placement = sheet==='move-to' ? moving : sheet==='paste-to' ? clipboard : undefined
  const job = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<number>()
  const [input, setInput] = useState<Sound>()
  const processing=sheet==='process'||sheet==='pitch-from-input'
  useEffect(() => {
    if (!processing || !clip) { setInput(undefined); return }
    let current = true
    const ready = clip.length > 120 * RATE
      ? Promise.reject(Error('For offline effects select a clip up to two minutes. Split a longer take first.'))
      : region(state, clip)
    ready.then(sound => { if (current) setInput(sound) }).catch(error => {
      if (current) { setSheet(null); report(error.message) }
    })
    return () => { current = false }
  }, [processing, state, clip])
  const bases = doc.tracks.filter(t => t.id !== doc.desktop?.trackId && !t.clips.some(c => c.id === selected))
  const editFrame = gridFrame(frame, grid)
  const inside = !!clip && !hasLock && doc.tracks.some(track => track.clips.some(c =>
    selectedIds.has(c.id) && editFrame > c.start && editFrame < c.start + c.length))
  const duration = end(doc)
  const reviewRevision = useMemo(()=>Symbol(),[doc])
  const playing = mode === 'playing', recording = mode === 'recording'
  const running = playing || recording || mode === 'starting'
  const saving = history.isBusy()
  const busy = mode !== 'idle' || saving || recoveryBlocked
  const toolBlocked=!!drawRange || !!areas.length
  useLayoutEffect(()=>{if(toolBlocked)setClipTool('select')},[toolBlocked])
  function chooseTool(next:ClipTool) {
    if(!busy && !toolBlocked)setClipTool(previous=>next===previous?'select':next)
  }
  const hitClip:ToolControls['onTool']=async(tool,anchor,at)=>{
    if(busy || sheet || toolBlocked || tool!==clipTool || history.isBusy() || activeWorkspace.current!==state)return
    report('')
    try {
      const next=applyClipTool(state,tool,anchor,at,grid,selectedIds,trackFocus)
      await apply(tool==='split'?'split':anchor.level?.muted?'unmute clip':'mute clip',next)
    } catch(error){fail(error)}
  }
  const folderStatus = useSyncExternalStore(host.backups.subscribe, host.backups.getStatus)
  useEffect(() => { host.backups.pause(running || mode !== 'idle') }, [host, running, mode])
  const status = recoveryBlocked ? 'Recovery pending' : saving ? 'Saving…' : recording ? 'Recording locally'
    : mode === 'finishing' ? 'Saving take…' : mode === 'loading' ? 'Opening…' : mode === 'rendering' ? 'Rendering…' : mode === 'starting' ? 'Starting…'
    : folderStatus || (duration ? 'Saved here' : 'Local only')
  const [queueDraft,prepareJob]=useState<{range?:Span;options:RenderOptions}>()
  const openQueue=(range?:Span,options?:RenderOptions)=>{
    prepareJob(options?{range,options}:undefined)
    setSheet('queue')
  }
  function renderRange({from,to}:Span) {
    if (busy || from<0 || to>duration || to<=from) return
    setRenderSpan({from,to})
    setSheet('render-range')
  }
  const close = () => { importReview.current=undefined;reviewDialogue(undefined);setSheet(null) }
  // A range is temporary transport state. Never carry an armed drag into
  // a new document, a modal dialog, playback or an interrupted recording.
  useEffect(()=>{
    if(!drawRange)return
    if(busy || sheet || duration<(painting || drawRange==='edit'?1:RATE/4)){setDrawRange(false);return}
    const cancel=()=>setDrawRange(false)
    const key=(e:KeyboardEvent)=>{
      if(e.key!=='Escape')return
      e.preventDefault()
      e.stopPropagation()
      cancel()
    }
    window.addEventListener('keydown',key,true)
    window.addEventListener('blur',cancel)
    return ()=>{
      window.removeEventListener('keydown',key,true)
      window.removeEventListener('blur',cancel)
    }
  },[busy,drawRange,painting,sheet,duration])
  useEffect(()=>{setDrawRange(false)},[doc.id])
  function fail(reason: unknown) {
    if (reason instanceof JournalError) setRecoveryBlocked(true)
    if (reason instanceof DOMException && reason.name === 'AbortError') {
      report('Cancelled. Your saved session is unchanged.')
    } else if (reason instanceof DOMException && reason.name === 'NotAllowedError') {
      report('Microphone access was denied. You can still import and edit audio.')
    } else report(reason instanceof Error ? reason.message : String(reason))
  }
  const routeChanged=useCallback(()=>{
    arm(undefined)
    setRouting(undefined)
    host.muteInput()
    checkedRoute(undefined)
    delays.clear()
    setRoute(route=>resetShift({...route,deviceLabel:undefined}))
  },[host,delays])
  useEffect(() => {
    const leave = () => { routeChanged(); host.stop('Studio lost focus. Recording and playback were stopped.') }
    const interrupt = () => { if (document.hidden) leave() }
    window.addEventListener('pagehide', leave)
    navigator.mediaDevices?.addEventListener('devicechange', routeChanged)
    document.addEventListener('visibilitychange', interrupt)
    if (android) setOffline(true)
    else if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready)
        .then(() => setOffline(true)).catch(() => report('Offline startup unavailable. Export a backup before leaving.'))
    }
    return () => {
      window.removeEventListener('pagehide', leave)
      navigator.mediaDevices?.removeEventListener('devicechange', routeChanged)
      document.removeEventListener('visibilitychange', interrupt)
      host.stop()
    }
  }, [host,routeChanged])

  const [ticket,offerTake]=useState<string>()
  useEffect(()=>listenForTake(offerTake),[])
  useEffect(()=>{
    if(!ticket||busy||sheet||relink||recoveryBlocked||history.isBusy()||job.current) return
    offerTake(undefined)
    setMode('loading')
    report('')
    const controller=job.current=new AbortController()
    const {signal}=controller
    void pendingTake(ticket,doc.id,media,signal,async(file,asset,position)=>{
      const incoming=await stageFiles([file],state,position,host.budget,signal,decodeAudio,setProgress)
      signal.throwIfAborted()
      incoming.items[0].id=asset
      job.current=null
      await publishImport(state,arrange(incoming,incoming.items,'cursor',false),false)
    }).catch(fail).finally(()=>{
      if(job.current===controller) job.current=null
      setMode('idle')
      setProgress(undefined)
    })
  },[ticket,busy,sheet,relink,recoveryBlocked,saving,state])

  // A restored edit retains only the host and stable setters. Keeping the
  // switch handler would keep the previous project's entire render alive.
  const publishRestored=useCallback(async(snapshot:Snapshot)=>{
    if(activeWorkspace.current.doc.id!==snapshot.doc.id)throw Error('The active song changed.')
    await host.save(snapshot,false)
    setState(snapshot)
    setSelection([])
    setMulti(false)
    focusTrack(undefined)
    stageAreas([])
    reviewImport(undefined)
  },[host])

  async function apply(description: string, next: Snapshot, seal = false, localOnly = false, selectionAfter?: string[]|{ids:string[];motion:PictureMotion}, unlock?:ReadonlySet<string>, connection?:Grant, nextTracks?:string[], tab?:{id?:string}) {
    const after=Array.isArray(selectionAfter)?selectionAfter:selectionAfter?.ids
    const motion=Array.isArray(selectionAfter)?undefined:selectionAfter?.motion
    if (recoveryBlocked) throw new JournalError('Finish recovering the take before editing this project.')
    const boundary = ['new', 'open', 'restore'].includes(description)
    // A confirmed, pinned return replaces the arrangement as a version. It
    // keeps the project, cloud grant and undo stack, unlike opening a file.
    const replacingMix = description === 'desktop mix' && next.doc.id === doc.id && !!next.doc.desktop
    if (!boundary && !replacingMix) protectLocked(doc,next.doc,unlock)
    if (host.budget < PROJECT_LIMIT) next = await residentCopy(next).catch(error => {
      if (seal) throw new JournalError('Could not load the new take. Only the earlier project is available for export.')
      throw error
    })
    validate(next.doc, next.media)
    // A connection is a one-time authorization for this open. History
    // can replay the audio and document, never the provider grant.
    let firstOpen=boundary
    // The reciprocal slot becomes the source for Undo and subsequent Redo.
    // Each swap must still own the visible document and its inactive token.
    const outgoing=tab?crypto.randomUUID():undefined
    const returning=tab?.id ?? (tab?crypto.randomUUID():undefined)
    const publish = async (snapshot: Snapshot, finish: boolean, nextSelection?: string[], undo=false) => {
      if (boundary && activeWorkspace.current!==(undo?next:state)) throw Error('The workspace changed. Open the project again.')
      if (tab && host.backups.hasConnection()) throw Error('Disconnect this project before switching.')
      if (boundary && host.backups.hasConnection()) {
        if (!confirm(host.backups.directInfo() ? 'Switch projects and stop syncing this workspace? Make sure pending edits are synced before continuing.' : 'Switch projects and disconnect this folder? Any pending copy will stop. Verified backups stay in your folder.')) throw Error('Kept this project open.')
      }
      const change=tab && outgoing && returning ? {swap:undo ?
        {from:next.doc.id,park:returning,resume:outgoing} :
        {from:state.doc.id,park:outgoing,resume:firstOpen?tab.id:returning}} :
        firstOpen ? {connection,enroll:description==='new' && !localOnly} : {}
      await host.save(snapshot,finish,boundary ? change : undefined)
      firstOpen=false
      connection=undefined
      if(motion){
        const warning=applyMotion(activePicture.current,motion,snapshot.doc.id,undo,linkPicture)
        if(warning)report(warning)
      }
      if (boundary) {
        seek(0)
        setDrawRange(false)
      }
      if (boundary || replacingMix) {
        linkPicture(undefined)
        thru.stop()
        rig.replace()
        arm(undefined)
        setRange(undefined)
        setTimeSelection(undefined)
        stageAreas([])
        setClipboard(undefined)
        setLinked(true)
        setRipple('off')
        setClipTool('select')
        select('')
      } else if (nextSelection) {
        setSelection(nextSelection)
        focusTrack(undefined)
        setMulti(false)
      }
      if(nextTracks) focusTrack(undo?trackFocus:nextTracks)
      if(boundary||replacingMix) setRouting(undefined)
      // Never move an applied suggestion's Undo button to a later edit.
      const previous=undo?next:state
      reviewImport(current=>!boundary && !replacingMix && current?.doc===previous.doc &&
        current.review?.done && !current.review.applied && sameImportPulseInputs(previous,snapshot)
        ? {...current,doc:snapshot.doc}:undefined)
      setState(snapshot)
    }
    // A recorded take owns its pending draft only until its first successful save.
    // Redo replays a stored snapshot and must not clear another recording.
    let needsSeal=seal
    const parked=tab?songHistory.capture(history,doc):undefined
    const command:Command={
      description, timestamp: Date.now(), type: 'studio.' + description,
      documentBoundary: boundary,
      execute: async () => { await publish(next, needsSeal, after); needsSeal=false }, undo: () => publish(state, false, after ? selection : undefined, true),
    }
    if(outgoing&&returning)songHistory.boundary(command,outgoing,returning)
    songHistory.track(command,state,next)
    const ok=await history.execute(command)
    if(ok && outgoing){
      const restored=songHistory.switch(outgoing,parked,tab?.id,next,publishRestored)
      // New local project retains its immediate undoable creation. Returning
      // to an existing song always opens an independent edit stack.
      if(tab?.id)setHistory(restored??new CommandManager(30))
    }
    if (!ok) {
      if (seal) { setState(next); setRescueTake(true); setRecoveryBlocked(true) }
      throw Error(history.getError().replace(/^Error: /,'') || 'Could not save the edit.')
    }
  }

  function update(next: Session, reason: string) {
    if (busy) return
    report('')
    void apply(reason, retain(next, media)).catch(fail)
  }

  // Only the strip gain matrix can change on the active transport. All
  // document mutations still pass through the durable command manager.
  const live = playing && host.previewMix ? {
    onStop:endPass, warn:report,
    peaks:meters, saving:saving || recoveryBlocked,
    touch:range?.mode==='loop'?undefined:host.touchLane?.bind(host),
    preview:(next:Session)=>host.previewMix?.(next),
    commit:(next:Session,reason:string)=>{
      if(history.isBusy() || recoveryBlocked) {host.previewMix?.(doc);return}
      host.previewMix?.(next)
      void apply(reason,{doc:next,media}).catch(error=>{host.previewMix?.(doc);fail(error)})
    },
  } : undefined

  async function printClip(name: string, audio: Float32Array[], pattern?: Pattern) {
    const replace = processing || sheet === 'edit-pattern'
    if (busy || (replace && !clip)) throw Error('Finish the current edit first.')
    const next = materialize(state, sheet === 'transcribed' && clip ? clip.start : frame, name, audio, pattern, replace ? selected : undefined)
    await apply(pattern ? 'instrument' : 'process', { doc: next.doc, media: next.media })
    report('')
    select(next.selected)
  }

  async function applyAreas(action:RazorAction){
    if(!areas.length||busy||history.isBusy()||activeWorkspace.current!==state||areaOwner.current!==doc.tracks)
      throw Error('The arrangement changed. Mark the areas again.')
    const {next,ids,clipboard}=editAreas(state,areas,action)
    if(action!=='copy') {
      await apply('razor · '+action+' areas',next,false,false,ids)
      setTimeSelection(undefined)
      seek(Math.min(end(next.doc),...areas.map(area=>area.from)))
    }
    if(clipboard) setClipboard(clipboard)
    stageAreas([])
    report(clipboard?'Copied areas with gaps preserved. Paste at the playhead.':'')
    close()
  }

  async function timeEdit(action:TimeAction, span:Span, scope?:ReadonlySet<string>, rows?:ReadonlySet<string>) {
    if (busy) return
    report('')
    try {
      const {next,ids,clipboard}=editTime(state,span,action,scope,rows,linked)
      if (action!=='copy') {
        const description=(scope || rows?'Razor · ':'')+timeActions.find(([code])=>code===action)![2]
        await apply(description,next,false,false,ids)
        if (timeSelection) setTimeSelection(undefined)
        else setRange(undefined)
        seek(Math.min(span.from,end(next.doc)))
      }
      if (clipboard) setClipboard(clipboard)
      close()
    } catch(error) { close(); fail(error) }
  }

  async function setOption(action:ClipOption, description:string) {
    if (busy || !clip) return
    report('')
    try {
      const next=setClipOption(doc,selectedIds,action)
      await apply(description,{doc:next,media},false,false,[selected,...picked.filter(c=>c.id!==selected).map(c=>c.id)],
        action==='unlock' ? selectedIds : undefined)
    } catch(error) { fail(error) }
  }

  function reviewRipple(ids:Set<string>,intent:RippleIntent) {
    if(busy || history.isBusy() || activeWorkspace.current!==state || areas.length || drawRange)
      throw Error('Finish the current edit before using clip ripple.')
    const plan=clipRipple(state,ids,ripple,intent,linked)
    if(picture) plan.anchors.push('picture')
    if(editRange || range || pausedLoop) plan.anchors.push('ranges within the new song length')
    stageRipple({owner:state,plan})
    setSheet('review-ripple')
  }
  async function confirmRipple({owner,plan}:RippleReview) {
    if(busy || history.isBusy()) return
    try {
      if(owner!==state || activeWorkspace.current!==owner || plan.mode!==ripple || areas.length || drawRange)
        throw Error('The project changed. Review the ripple again.')
      await apply('clip ripple · '+plan.intent.action,plan.next,false,false,plan.ids,undefined,undefined,plan.focus)
      if(plan.cut) setClipboard(plan.cut)
      close()
    } catch(error) {close();fail(error)}
  }
  function chooseMoveTracks() {
    setSheet('move-to')
  }
  async function slipClip(id:string,delta:number) {
    if(busy || painting || areas.length || history.isBusy() || activeWorkspace.current!==state)
      throw Error('The selection changed. Select the clips again.')
    report('')
    const result=slipSources(state,selectedIds,id,linked,delta)
    await apply('slip audio',result.next,false,false,result.ids)
  }
  async function dragClip(id:string, delta:number, copy:boolean, rowDelta:DragTarget=0) {
    if (busy || areas.length || (!delta && !rowDelta) || history.isBusy() || activeWorkspace.current!==state) return
    report('')
    try {
      if(!copy && ripple!=='off') {
        const moving=members(doc,selectedIds.has(id)?[...selectedIds]:[id],linked)
        if(!moving.some(c=>c.id===id))throw Error('Select an available clip.')
        const ids=new Set(moving.map(c=>c.id))
        const targets=rowDelta===0?undefined:dragTargets(state,copyClips(state,ids),rowDelta)
        return reviewRipple(ids,{action:'move',delta,targets})
      }
      const next=dragSelection(state,selectedIds,id,delta,copy,linked,grid,rowDelta)
      await apply(copy?'copy clips':'move clips',next.state,false,false,next.ids)
    } catch(error) { fail(error) }
  }

  async function extend(action:'heal split'|'repeat clips'){
    if(busy) return
    close()
    report('')
    try{
      const next=action==='heal split'?healSplit(state,selected):repeatSelection(state,selectedIds,Number(copies))
      await apply(action,next.state,false,false,next.ids)
    } catch(error){fail(error)}
  }
  async function shiftWithPicture(delta:number){
    if(busy||!picked.length||hasLock||printSelected||ripple!=='off'||areas.length)
      throw Error('Select unlocked clips and turn off ripple and area editing first.')
    const motion=planMotion(activePicture.current,delta)
    const start=Math.min(...picked.map(item=>item.start))
    const result=editClips(state,selectedIds,'move',start+delta,grid)
    close()
    try{await apply('move clips and picture',result.state,false,false,{ids:result.ids,motion})}
    catch(error){fail(error)}
  }
  async function selectionEdit(action: SelectionAction) {
    if (busy) return
    if(painting)return
    if(areas.length){setSheet('range');return}
    report('')
    try {
      if (action === 'copy') {
        setClipboard(copyClips(state, selectedIds))
        return
      }
      if(ripple!=='off') {
        if(action==='delete'||action==='cut')return reviewRipple(selectedIds,{action})
        if(action==='align-start'||action==='align-end')throw Error('Turn off clip ripple before aligning clips independently.')
        if(action==='move'||action==='earlier'||action==='later') {
          const start=Math.min(...picked.map(c=>c.start))
          const dir=action==='earlier'?-1:1
          const delta=action==='move'?editFrame-start:snap?nextGridFrame(start,grid,dir,false)-start:dir*RATE/100
          return reviewRipple(selectedIds,{action:'move',delta})
        }
      }
      const cut = action === 'cut' ? copyClips(state, selectedIds) : undefined
      let result
      if (action === 'paste' || action === 'paste-new') {
        if (!clipboard) return
        result = pasteClips(state, clipboard, editFrame, action === 'paste-new')
      } else result = editClips(state, selectedIds, action === 'cut' ? 'delete' : action, editFrame, grid)
      await apply(action, result.state, false, false, result.ids)
      if (cut) setClipboard(cut)
    } catch (error) { fail(error) }
  }
  function change(action: Edit) {
    if(painting)return
    if(areas.length){setSheet('range');return}
    if (action !== 'trim-start' && action !== 'trim-end') return void selectionEdit(action)
    if (multiple) return
    try { update(edit(doc, selected, action, editFrame), action) } catch (error) { fail(error) }
  }
  function trim(id: string, edge: 'trim-start' | 'trim-end', at: number) {
    if (busy || areas.length || !clip || clip.id !== id) return
    try { update(edit(doc, id, edge, at), edge) } catch (error) { fail(error) }
  }
  const patch = (track: Track, change: Partial<Track>) =>
    update({ ...doc, tracks: doc.tracks.map(t => t === track ? { ...t, ...change } : t) }, 'track')
  function replay(redo: boolean) {
    if (busy) return
    report('')
    if (redo) history.redo()
    else history.undo()
    void history.whenIdle().then(ok => { if (!ok) report(history.getError()) })
  }

  function recordLine(cue:Cue){
    if(busy||history.isBusy()||document.hidden||sheet!=='cues'||activeWorkspace.current!==state)
      throw Error('The project changed. Open the saved cue again.')
    guidedPlan(doc,cue,{input:inputRoute,bytes:host.budget-storageBytes(media),following:!!rig.hardware?.follow})
    close()
    arm(undefined)
    setRouting(undefined)
    promptDialogue(cue)
    void run(true,undefined,cue)
  }

  async function run(record: boolean,pad?:CapturePad,line?:Cue) {
    if (busy) return
    if (pad && (routing || splitInput || range?.mode==='punch' || rig.hardware?.follow)) {
      report('Use one input track and disable punch, track assignments and external clock following before recording a pad.')
      return
    }
    if(record && routing && !line) {
      try { checkArmed(doc,routing,inputRoute) }
      catch(error) { setRouting(undefined); fail(error); return }
    }
    const punch = line?{mode:'punch' as const,from:line.from,to:line.to}:
      record && range?.mode === 'punch' ? range : undefined
    const loop = !record && range?.mode === 'loop' ? range : undefined
    returnToStart.current=false
    const start = punch?.from ?? (loop && (frame<loop.from || frame>=loop.to) ? loop.from :
      !record && frame>=duration ? 0 : frame)
    report('')
    seek(start)
    counting(0)
    if(record)showJournal(undefined)
    setPictureSpeed(0)
    setRecordStart(start)
    setMode('starting')
    setPeak(0)
    // Only the transport renders the click while it owns the audio clock.
    // Never persist the temporary monitor choice or apply it to captured audio.
    const release = practiceTransport.current?.begin(record)
    const monitoring = release && !doc.click ? { doc: { ...doc, click: true }, media } : state
    let lastFrame: number | undefined
    let routed=false
    let unsealed:string|undefined
    try {
      const envelope=record ? new TakeEnvelope() : undefined
      setWave(envelope)
      const cb = { envelope,checkedRoute,journaled:showJournal,counting,sampleCapture:!!pad,dialogue:!!line,hardware:rig.hardware, sync:report, position:(at:number,speed=1)=>{
        if(picture)setPictureSpeed(speed)
        seek(at)
      }, peak: setPeak, meters:setMeters, inputChanged: () => { checkedRoute(undefined); delays.clear(); setRoute(route=>resetShift({...route,deviceLabel:undefined})); arm(undefined); setRouting(undefined) }, finishing: () => { arm(undefined); setMode('finishing') },
        voicePeriod:(samples:number)=>{
          const badge=voiceBadge.current
          if(!badge)return
          const label=voiceLabel(samples)
          if(badge.textContent!==label)badge.textContent=label
        },
        muted: () => { arm(undefined); report('Input monitor muted. Dry recording continues.') }, started: (stop?: number) => { setRecordLimit(stop ?? FRAME_LIMIT); setMode(record ? 'recording' : 'playing') } }
      const result = record ? await host.capture(monitoring, start, cb, line?undefined:monitor, punch, inputRoute) : await host.playback(monitoring, start, cb, loop)
      if (!result.warning) {
        lastFrame = result.frame
        if(!record) endPass.current?.(lastFrame)
      }
      seek(!record && returnToStart.current && !result.warning ? start : result.frame)
      if (result.take) {
        unsealed=[result.warning,recordedSummary(result.take.prefix)].filter(Boolean).join(' ')
        const { draft, pcm } = result.take
        const raw=recordedTake(state,draft,await forWorkspace(pcm,media).catch(()=>pcm))
        const selectedTake=raw.doc.tracks.at(-1)!.clips[0].id
        let next=raw
        if(pad && !result.warning) {
          try { next=assignTake(raw,pad) }
          catch { report('Kept this take as a new track. Assign the sample in Sample pads.') }
        }
        if(!line && routing && !result.warning) {
          try { next=routeTake(doc,raw,routing) }
          catch { report('Could not route this take. Kept the recording on new tracks.') }
        }
        if(line&&activeWorkspace.current!==state)throw Error('The workspace changed. Reopen Studio to recover the recorded line.')
        await apply(line?'record dialogue':pad && next!==raw?'record to pad':'record',next,true,false,[selectedTake])
        if(line&&!result.warning&&!document.hidden){
          reviewDialogue({cue:line,clip:selectedTake})
          setSheet('cues')
        }
        routed=!line && !!routing && !result.warning && next!==raw
        if(punch&&!line)setTransportRanges(previous=>finishPunch(previous,punch,result.warning?0:end(next.doc)))
      }
      if (result.warning) report(unsealed??result.warning)
    } catch (error) {
      lastFrame=undefined
      if(unsealed && punch && !line)setTransportRanges(previous=>finishPunch(previous,punch,0))
      // Until seal succeeds, no subsequent edit may replace the workspace
      // beneath its nonempty journal, including a validation or routing error.
      fail(unsealed?new JournalError(unsealed+' '+(error instanceof Error?error.message:'The take could not be saved.')):error)
    } finally {
      if (record) {
        if(line)promptDialogue(undefined)
        setWave(undefined)
        arm(undefined)
        setRouting(current=>afterTake(routing,current,routed))
      }
      setMeters(undefined)
      setMode('idle')
      release?.(lastFrame)
    }
  }

  const reviewing=batch?.doc===doc ? batch : undefined
  const reviewTaps=useMemo(()=>!!reviewing?.review?.done && !decideTempo(reviewing.review.sources),[reviewing])
  useEffect(()=>{
    if(!reviewing || reviewing.review?.done || running || rig.hardware?.follow) return
    const partial=reviewing.partial
    return importPulse(doc,media,(completed,total)=>reviewImport({doc,partial,review:{completed,total,done:false,sources:[]}}),
      (sources,failed,completed,total)=>reviewImport({doc,review:{completed,total,done:true,sources,incomplete:partial||failed}}))
  },[doc,media,!!reviewing,!!reviewing?.review?.done,running,rig.hardware?.follow])
  function acceptImport(bpm:number,keep=false){
    const review=reviewing?.review
    if(!review||busy||history.isBusy()||sheet||rig.hardware?.follow) return
    reviewImport(undefined)
    const next:Session={...doc,tempo:bpm,tempoIntent:keep?'keep':'detected'}
    void apply(keep?'keep tempo':'detected tempo',{doc:next,media}).then(()=>{
      if(!keep) reviewImport({doc:next,review:{...review,applied:bpm}})
    }).catch(fail)
  }
  useEffect(()=>{
    const review=reviewing?.review
    if(!review?.done || review.applied || review.incomplete || tempoPolicy()!=='auto' || doc.tempoIntent!=='unset') return
    const result=decideTempo(review.sources)
    if(result?.safe && !document.hidden && !document.activeElement?.matches('input,textarea,[contenteditable]')) acceptImport(result.bpm)
  },[reviewing?.review?.done])

  const checkTempo=()=>!!(!rig.hardware?.follow && tempoPolicy()!=='off' && (firstImportEligible(doc)||(reviewing&&!reviewing.review?.applied)))
  async function publishImport(workspace:Snapshot,result:ReturnType<typeof arrange>,analyze:boolean){
    if(workspace!==activeWorkspace.current||history.isBusy()) throw Error('The workspace changed. Choose the files again.')
    await apply('import',result.snapshot,false,false,[result.last])
    if(analyze) reviewImport({doc:result.snapshot.doc,partial:result.partial||reviewing?.partial||reviewing?.review?.incomplete})
  }

  async function load(file: File, project: boolean, print?: File, files?: File[]) {
    if (busy) return
    report('')
    close()
    setMode('loading')
    const { signal } = job.current = new AbortController()
    try {
      if (project) {
        const next = print ? await desktopOverdub(file, await decodeAudio(print, signal)) : await reviewSession(file, signal)
        signal.throwIfAborted()
        if(next instanceof ArchiveRelink) {
          setRelink({plan:next,workspace:state})
          return
        }
        const warning='timingWarning' in next ? next.timingWarning : undefined
        const replace=hasProjectWork(doc)?'Replace this workspace? Your current project becomes the recovery copy.':''
        if ((warning || replace) && !confirm([warning,replace].filter(Boolean).join('\n\n'))) return
        signal.throwIfAborted()
        job.current=null
        await apply('open', {doc:next.doc,media:next.media})
        select('')
        seek(0)
        return
      }
      const incoming=await stageFiles(files??[file],state,frame,host.budget,signal,decodeAudio,setProgress)
      signal.throwIfAborted()
      job.current=null
      if(incoming.items.length>1){
        importReview.current=incoming
        setSheet('batch-import')
      } else await publishImport(state,arrange(incoming,incoming.items,'cursor',false),!!files&&checkTempo())
    } catch (error) { fail(error) } finally { job.current = null; setMode('idle'); setProgress(undefined) }
  }

  async function bringBack(project: File, wav: File) {
    if (busy || recoveryBlocked) return
    close()
    setMode('loading')
    report('')
    const {signal} = job.current = new AbortController()
    try {
      const destination = host.backups.desktopDestination(doc.id)
      const next = await desktopMix(doc, project, wav, signal)
      const action = destination ? 'Save the stereo mix to this cloud project and its linked devices?' :
        'Save the stereo mix as the current version on this device?'
      if (!confirm([next.timingWarning,action,
        'This replaces the whole arrangement, including locked clips and edits made after export. Those edits will not merge. The current arrangement stays in Project library on this device. The mix returns as one locked stereo track with timing. You can add takes or Undo.'].filter(Boolean).join('\n\n'))) return
      await host.versions({pin:state})
      signal.throwIfAborted()
      if (destination !== host.backups.desktopDestination(doc.id)) throw Error('Storage changed. Check the project and try again.')
      await apply('desktop mix', {doc:next.doc,media:next.media})
      seek(0)
      report(destination ? 'Desktop mix saved. Wait for synced before reopening on your phone.' : 'Desktop mix saved locally.')
    } catch (error) { fail(error) } finally { job.current = null; setMode('idle') }
  }

  async function saveNotes() {
    if (mode !== 'idle' || !hasSessionMidi(doc)) return
    close()
    setMode('rendering')
    try { await download(sessionMidi(doc), doc.name + '.mid') }
    catch (error) { fail(error) }
    finally { setMode('idle') }
  }
  async function exportFile(target: 'mix' | 'checked' | 'archive' | 'desktop' | 'reference' | File | NativeMap, group?: number, span?: Span, options?: RenderOptions) {
    close()
    setMode('rendering')
    report('')
    const { signal } = job.current = new AbortController()
    try {
      const print = group === undefined ? state : {doc:groupMix(doc,group),media}
      const blob = target === 'mix' ? await host.render(print, signal, p => setProgress(Math.round(p * 100)), span, options)
        : target === 'checked' ? await editableArchive(doc, media, signal, p => setProgress(Math.round(p * 100)))
        : target === 'archive' ? await archiveAsync(doc, media, signal)
        : target === 'reference' ? await desktopReference(doc, media, host, signal, p => setProgress(Math.round(p * 100)))
        : target === 'desktop' ? await desktopArrangement(doc, media, signal)
        : target instanceof File ? await desktopReturn(doc, media, target, signal)
        : await nativeReturn(doc,media,target,signal)
      signal.throwIfAborted()
      job.current = null
      setProgress(undefined)
      const suffix = target === 'checked' ? '-checked.zip' : target === 'archive' ? '.zip' : target === 'reference' ? '-desktop-mix.zip' : target === 'desktop' ? '-desktop.zip'
        : target === 'mix' ? '.wav' : '-return.zip'
      const fileName = options ? renderName(doc, options, span) : doc.name +
        (span ? '-range-' + span.from + '-' + span.to : '') +
        (group === undefined ? '' : '-group-' + (group+1)) + suffix
      await download(blob, fileName)
    } catch (error) { fail(error) } finally { job.current = null; setMode('idle'); setProgress(undefined) }
  }
  async function restorePrevious() {
    close()
    report('')
    setMode('loading')
    try {
      const snapshot = await host.previous()
      if (hasProjectWork(doc) && !confirm('Restore the previous workspace? The current one becomes the recovery copy.')) return
      await apply('restore', snapshot)
      seek(0)
      select('')
    } catch (error) { fail(error) } finally { setMode('idle') }
  }
  function newSession(localOnly = false) {
    if (hasProjectWork(doc) && !confirm('Start a new session? Your current project becomes the recovery copy.')) return
    close()
    report('')
    void apply('new', { doc: blank(true), media: new Map() }, false, localOnly).then(() => { seek(0); select('') }).catch(fail)
  }

  const tempo = (value: number) => {
    const marker=doc.tempoMarkers?.filter(m=>m.frame<=frame).at(-1)
    if (marker) {
      if(value!==marker.tempo) update({...doc,tempoMarkers:doc.tempoMarkers!.map(m=>m===marker?{...m,tempo:value}:m)},'edit tempo marker')
    } else if (value !== (doc.tempo ?? 120)||doc.tempoIntent!=='manual') update({ ...doc, tempo: value,tempoIntent:'manual' }, 'tempo')
  }
  function tap() {
    if (busy) return
    const value = tapTempo(taps.current, performance.now())
    if (value !== undefined) tempo(value)
  }
  const regionSelection = editRange ?? (clip
    ? doc.tracks.reduce((span, t) => {
        for (const c of t.clips) if (selectedIds.has(c.id)) {
          span.from = Math.min(span.from, c.start)
          span.to = Math.max(span.to, c.start + c.length)
        }
        return span
      }, { from: clip.start, to: clip.start + clip.length })
    : undefined)
  const previousMarker = seekMarker(doc, frame, -1)
  const nextMarker = seekMarker(doc, frame, 1)
  const canMark = !busy && (doc.markers?.length ?? 0) < MARKER_LIMIT
  function addMarker() {
    if (canMark) update(changeMarker(doc, makeMarker(doc, editFrame)), 'add marker')
  }
  function selectClips(ids:string[]) {
    focusTrack(undefined)
    setSelection(ids)
    setMulti(false)
  }
  function browseLanes(track:Track,id?:string){
    if(busy||areas.length||drawRange||history.isBusy()||activeWorkspace.current!==state||
        !track.layers||track.id===doc.desktop?.trackId||!doc.tracks.includes(track))return
    askLane({track,id})
    setSheet('track-lanes')
  }
  const selectAll=()=>selectClips(allEditable(doc))
  const containedClips=(span:Span)=>insideSelection(doc,span,linked)
  const liveClick=!!live && !!host.playbackClick && !live.saving && !practicing(practice.mode) && practice.mode!=='starting'
  const toggleClick = () => {
    if(playing){
      if(!liveClick||history.isBusy()) return
      host.playbackClick?.(!doc.click)
      void apply('click',{doc:{...doc,click:!doc.click},media}).catch(error=>{
        host.playbackClick?.(!!doc.click)
        fail(error)
      })
      return
    }
    if (practicing(practice.mode)) {
      practiceTransport.current?.stop()
      if (!doc.click) return
    }
    update({ ...doc, click: !doc.click }, 'click')
  }
  const togglePractice = () => practiceTransport.current?.toggle()
  const changeDisplay = () => setMusical(show => !show)
  const toggleSnap = () => {
    setSnap(!snap)
    if (!snap) setMusical(true)
  }

  useEffect(() => { taps.current = [] }, [doc.id])
  const importAudio = () => audioPicker.current?.click()

  useEffect(() => { if (timeSelection && timeSelection.to > duration) setTimeSelection(undefined) }, [timeSelection, duration])
  useEffect(() => {
    if (range && range.to > duration) setRange(undefined)
    else if(pausedLoop && pausedLoop.to>duration)
      setTransportRanges(previous=>previous.pausedLoop===pausedLoop ? {active:previous.active} : previous)
  }, [range, pausedLoop, duration])
  const start = recording ? recordStart : frame
  const room = Math.max(0, Math.min((recording ? recordLimit : FRAME_LIMIT) - start, availableFrames(host.budget - storageBytes(media),inputRoute))
    - (recording ? Math.max(0,frame - recordStart) : 0))
  const soloed = doc.tracks.some(t => t.soloed)
  const audible = doc.tracks.filter(t => audibleTrack(doc,t,soloed)).length
  function openInputs(){
    arm(undefined)
    showInspector(false)
    setSheet('input')
  }
  async function quickRecord(){
    if(busy||history.isBusy()||job.current)return
    close()
    setMode('loading')
    try{
      await host.reserveWorkspace?.(state)
      if(document.hidden || activeWorkspace.current!==state) throw Error('Reopen Quick recorder from the active project.')
      recorder(doc.id,frame)
    }catch(error){fail(error)}
    finally{setMode('idle')}
  }

  const clipboardSize = clipboard?.rows.reduce((total, row) => total + row.track.clips.length, 0)
  const canArchive=hasProjectWork(doc) && mode==='idle' && !saving
  const canExport = !!duration && mode === 'idle' && !saving
  const alternates = takePeers(doc, clipTrack)
  const alternate = clipTrack && nextTake(alternates, clipTrack)
  async function installTake(next: Session, target: Track, printed?:Snapshot['media'], reason?:string) {
    if (busy) return
    await apply(reason??(next.tracks.length>doc.tracks.length?'comp playlist':'alternate take'), { doc: next, media:printed??media }, false, false, [target.clips[0].id])
    close()
  }
  function cycleTakes() {
    if (!clipTrack || !alternate || busy) return
    void installTake(chooseTake(doc, clipTrack, new Set(alternates.map(t => t.id)), alternate), alternate).catch(fail)
  }
  const channelIndex = channel ? doc.tracks.indexOf(channel) : -1
  const canMoveUp = channelIndex > (doc.desktop ? 1 : 0)
  const canMoveDown = channelIndex >= 0 && !printChannel && channelIndex + 1 < doc.tracks.length
  async function editTrack(remove:boolean) {
    if(busy||!channel) return
    if(remove&&!confirm('Remove '+channel.name+' and all its clips? Undo can restore this track.'))return
    try {
      await batchTracks([channel.id],remove?'remove':'duplicate')
    } catch(error){close();fail(error)}
  }
  async function batchTracks(ids:string[],action:TrackAction) {
    if(busy||history.isBusy()||activeWorkspace.current!==state) throw Error('The project changed. Reopen Tracks.')
    const {next,tracks}=manageTracks(state,ids,action)
    const remaining=action==='remove'?selection.filter(id=>!!findClip(next.doc,id)):undefined
    const label=typeof action==='string'?action+' tracks':
      'move' in action?'move tracks':'folder' in action?'organize track folders':'spacer' in action?'change track spacing':'add tracks'
    if(next!==state) await apply(label,next,false,false,remaining,undefined,undefined,tracks)
    else focusTrack(tracks)
    close()
  }
  async function runTrackCommand(command:string,id:string){
    if(busy || saving || painting || recoveryBlocked || history.isBusy() || activeWorkspace.current!==state)return
    const track=doc.tracks.find(t=>t.id===id)
    if(!track || id===doc.desktop?.trackId)return
    const targets=trackIds.includes(id)?trackIds.filter(key=>key!==doc.desktop?.trackId):[id]
    let action:TrackAction
    switch(command){
      case 'track.toggleSelectedMute': action='toggleMute'; break
      case 'track.toggleSelectedSolo': action='toggleSolo'; break
      case 'track.toggleSelectedSoloSafe': action='toggleSoloSafe'; break
      case 'track.deleteSelected': {
        const label=targets.length===1?track.name+' and all its clips':targets.length+' tracks and all their clips'
        if(!confirm('Remove '+label+'? Undo can restore this edit.'))return
        action='remove'
        break
      }
      default:return
    }
    await batchTracks(targets,action).catch(fail)
  }
  function selectTrack(id:string,extend=false){
    if(extend) focusTrack(trackIds.includes(id)?trackIds.filter(t=>t!==id):[id,...trackIds])
    else focusTrack([id])
  }
  // Preserve an explicit arm across mixer edits. Never silently reuse a
  // destructive Replace destination after the arrangement beneath it changes.
  useEffect(()=>{
    const destinations=doc.tracks.filter(t=>routing?.targets.includes(t.id))
    const previous=priorTargets.current
    priorTargets.current=destinations
    if(!routing||recording) return
    try {
      checkArmed(doc,routing,inputRoute)
      if(routing.replace&&previous.some(t=>destinations.some(d=>d.id===t.id&&d.clips!==t.clips)))
        throw Error('Overlapping audio changed.')
    } catch(error) {
      setRouting(undefined)
      report('Disarmed. '+(error instanceof Error?error.message:'Check recording destinations.'))
    }
  },[doc,routing,inputRoute,recording])
  function armTrack(track:Track) {
    if(busy) return
    if(splitInput){openInputs();return}
    if(routing?.targets.includes(track.id)){setRouting(undefined);return}
    const plan={targets:[track.id],replace:false}
    try{
      checkArmed(doc,plan,inputRoute)
      setRouting(plan)
    }catch(error){fail(error)}
  }
  function moveTrack(dir: -1 | 1) {
    if (!channel || !(dir === -1 ? canMoveUp : canMoveDown)) return
    const tracks = [...doc.tracks]
    tracks.splice(channelIndex, 1)
    tracks.splice(channelIndex + dir, 0, channel)
    update({ ...doc, tracks }, 'reorder track')
  }
  const navigationBlocked=busy||!!areas.length||!!drawRange||!!painting
  const controls = {
    liveClick,busy, duration, playing, recording, running, stop: () => {
      returnToStart.current=true
      host.stop()
    },
    record: () => recording ? host.stop() : void run(true),
    play: () => playing ? host.stop() : void run(false),
  }
  const edge = busy ? { previous: undefined, next: undefined } : boundaries(doc,frame,editRange)
  const advanceGrid = (direction: 1|-1) => seek(nextGridFrame(frame,grid,direction,false))
  const clipOption = (id:string, name:string, action:ClipOption, disabled:boolean) => ({
    id, name, disabled: busy || !!areas.length || !clip || disabled, run:()=>void setOption(action,name),
  })
  const clipOptions = [
    clipOption('edit.toggleClipLock',hasLock?'Unlock selected clips':'Lock selected clips',hasLock?'unlock':'lock',false),
    clipOption('edit.groupClips','Group selected clips','group',!multiple || sameGroup || hasLock),
    clipOption('edit.ungroupClips','Ungroup selected clips','ungroup',!grouped || hasLock),
    {id:'portable.linkedSelection',name:'Select groups together',disabled:busy,checked:linked,run:()=>{
      setLinked(!linked)
      if (linked && grouped) select(selected)
    }},
  ]
  const canDock=dock.wide && !!doc.tracks.length
  // Never hide emergency MIDI controls during routing or live thru.
  const canFocus=!dock.wide && !!doc.tracks.length && !rig.hardware && !thru.description && !inspector
  const focused=canFocus && focusTracks
  const returnMixer=()=>{
    detached.close()
    if(canDock){
      showInspector(false)
      if(!dock.open)dock.toggle()
    }else showInspector(true)
  }
  const toggleMixer=()=>{
    if(detached.child){detached.open();return}
    if (inspector || !canDock) showInspector(!inspector)
    else dock.toggle()
  }
  function saveTools(next:Tools) {
    localStorage.setItem(settingsKey,JSON.stringify(next))
    setTools(next)
    close()
  }
  const customCommand=(id:string,action:CustomAction)=>({
    id,name:action.name,disabled:busy || !!areas.length || !clip || hasLock || !!problem(action) ||
      (action.steps[0]==='edit.splitAtSelection' && !editRange),
    run:async()=>{
      report('')
      try {
        if(ripple!=='off') {
          if(id==='edit.nudgeLeftFine'||id==='edit.nudgeRightFine')
            return reviewRipple(selectedIds,{action:'move',delta:(id==='edit.nudgeLeftFine'?-1:1)*RATE/100})
          if(action.steps.some(step=>step.startsWith('edit.nudge') || step==='edit.quantizeToGrid'))
            throw Error('Turn off clip ripple before quantizing or running a movement sequence.')
        }
        const result=sequence(state,selectedIds,action,editFrame,grid,editRange,linked)
        await apply(id.startsWith('custom.')?'Custom · '+action.name:action.name,result.state,false,false,result.ids)
      } catch(e) {fail(e)}
    },
  })
  const commands: Group[] = [
    { title: 'File', items: [
      { id: 'file.new', name: 'New session', disabled: busy, run: () => newSession() },
      { id: 'portable.newLocal', name: 'New local session', disabled: busy, run: () => newSession(true) },
      { id: 'portable.openArchive', name: 'Open Studio ZIP', disabled: busy, run: () => zipPicker.current?.click() },
      { id: 'portable.templates', name: 'Project templates', disabled: busy, run: () => setSheet('templates') },
      { id: 'portable.switch', name: 'Switch projects', disabled: busy, run: () => setSheet('switch') },
      { id: 'portable.library', name: 'Project library & backup', disabled: busy, run: () => setSheet('versions') },
      { id: 'file.projectSettings', name: 'Project Settings', disabled: busy, run: () => setSheet('project') },
      { id: 'portable.session', name: 'Session options', disabled: busy, run: () => setSheet('session') },
      { id: 'portable.collaboration', name: 'Private collaboration', disabled: busy, run: () => setSheet('collaboration') },
      { id: 'portable.overdub', name: 'Desktop overdub', disabled: busy, run: () => setSheet('desktop') },
      { id: 'portable.restore', name: 'Restore previous workspace', disabled: busy, run: () => void restorePrevious() },
      { id: 'portable.queue', name: 'Render queue', disabled: mode!=='idle' || saving, run: () => openQueue() },
      { id: 'portable.export', name: 'Export session', disabled: !canExport, run: () => setSheet('export') },
    ] },
    { title: 'Edit', items: [
      { id: 'edit.undo', name: 'Undo', disabled: busy || !history.canUndo(), run: () => replay(false) },
      { id: 'edit.redo', name: 'Redo', disabled: busy || !history.canRedo(), run: () => replay(true) },
      ...clipTools.map(tool=>({id:'tools.'+tool+'Tool',name:toolLabels[tool],checked:clipTool===tool,
        disabled:busy||toolBlocked,run:()=>chooseTool(tool)})),
      { id: 'portable.multi', name: 'Select multiple', checked: multi, disabled: busy || !duration, run: () => setMulti(!multi) },
      { id: 'edit.selectAllClips', name: 'Select all clips', disabled: busy || !duration, run: selectAll },
      { id: 'edit.selectClipsInTimeSelection', name: 'Select clips inside time selection',
        disabled: busy || !!areas.length || !editRange, run: () => { if(editRange) selectClips(containedClips(editRange).ids) } },
      { id: 'edit.deselectAll', name: areas.length?'Clear razor areas':'Clear selection', disabled: busy || (!selected && !multi && !areas.length && clipTool==='select'),
        run: () => {setClipTool('select'); if(areas.length)stageAreas([]);else select('')} },
      ...clipOptions,
      ...['edit.muteClips','edit.muteSelectedClips','edit.unmuteSelectedClips','edit.nudgeLeftFine',
        'edit.nudgeRightFine','edit.quantizeToGrid'].map(id=>customCommand(id,{id,name:labels[id],steps:[id]})),
      { id: 'edit.copy', name: 'Copy clips', disabled: busy || !clip, run: () => void selectionEdit('copy') },
      { id: 'edit.cut', name: 'Cut clips', disabled: busy || !clip || hasLock, run: () => void selectionEdit('cut') },
      { id: 'edit.paste', name: 'Paste at playhead', disabled: busy || !clipboard, run: () => void selectionEdit('paste') },
      { id: 'portable.moveToTracks', name: 'Move to tracks', disabled: busy || !clip || hasLock || !!areas.length, run: chooseMoveTracks },
      { id: 'portable.pasteTo', name: 'Paste to tracks', disabled: busy || !clipboard || !!areas.length, run: () => setSheet('paste-to') },
      { id: 'portable.pasteNew', name: 'Paste on new tracks', disabled: busy || !clipboard, run: () => void selectionEdit('paste-new') },
      { id: 'edit.splitAtCursor', name: 'Split at playhead', disabled: busy || !inside, run: () => change('split') },
      { id: 'portable.trimStart', name: 'Trim start', disabled: busy || !inside || multiple, run: () => change('trim-start') },
      { id: 'portable.trimEnd', name: 'Trim end', disabled: busy || !inside || multiple, run: () => change('trim-end') },
      { id:'portable.glue',name:'Glue selected audio',disabled:busy||!!areas.length||!multiple,run:()=>setSheet('glue') },
      { id: 'portable.heal',name:'Join split to right',disabled:busy || !!areas.length || multiple || !clip || hasLock,run:()=>void extend('heal split') },
      { id: 'portable.repeat',name:'Repeat clips',disabled:busy || !!areas.length || !clip || hasLock,run:()=>setSheet('repeat') },
      { id: 'edit.duplicateClips', name: 'Duplicate clip', disabled: busy || !clip || hasLock, run: () => change('duplicate') },
      { id: 'edit.delete', name: 'Delete clips', disabled: busy || !clip || hasLock, run: () => change('delete') },
      ...timeActions.map(([code,id,name])=>({id,name,
        disabled:busy || !!areas.length || !editRange || (!!doc.desktop && (code==='insert' || code==='remove')),
        run:()=>{ if(editRange) void timeEdit(code,editRange) },
      })),
    ] },
    { title: 'View', items: [
      { id: 'view.workspaceNavigator', name: 'Navigate Workspace & Clips', disabled:navigationBlocked, run:()=>setSheet('navigate') },
      { id: 'view.toggleUndoHistory', name: 'Undo History', disabled: busy, run: () => setSheet('history') },
      { id: 'view.regionMarkerManager', name: 'Region/Marker Manager', disabled: busy, run: () => setSheet('markers') },
      { id: 'view.toggleMixer', name: canDock ? 'Mixer' : 'Mixer and recording', checked: !!detached.child || inspector || (canDock && dock.open), run: toggleMixer },
      ...(!android?[{id:'portable.detachMixer',name:detached.child?'Return mixer to Studio':'Open mixer in new window',
        disabled:!detached.child&&(!doc.tracks.length||busy),run:()=>{
          close()
          if(detached.child)returnMixer()
          else if(detached.open()){showInspector(false);setMix(false)}
        }}]:[]),
      { id: 'portable.inspector', name: 'Routing, automation and recording', checked: inspector, run: () => showInspector(!inspector) },
      { id:'portable.textjobs',name:deviceTitle,disabled:busy,run:()=>setSheet('text-jobs') },
      { id:'portable.cues',name:'Lyrics & captions',disabled:busy,run:()=>setSheet('cues') },
      { id: 'portable.balance',name:'Balance tracks',disabled:busy||!duration,run:()=>setSheet('balance') },
      { id:'portable.focusTracks',name:'Focus arrangement',checked:focused,disabled:!canFocus,run:()=>setFocusTracks(!focusTracks) },
      { id:'portable.screensets',name:'Screensets',disabled:busy,run:()=>setSheet('screensets') },
      { id: 'portable.mixSnapshots', name: 'Mix snapshots',disabled:busy || !duration,run:()=>setSheet('mix-snapshots') },
      { id: 'portable.musical', name: 'Bars and beats', checked: musical, run: changeDisplay },
      { id: 'view.zoomToSelection', name: 'Zoom to selection', disabled: !regionSelection,
        run: () => { if(regionSelection) fit.current?.(regionSelection) } },
      { id: 'view.zoomToFit', name: 'Zoom to full project', disabled: !duration, run: () => fit.current?.({from:0,to:duration}) },
      { id: 'view.verticalZoomIn', name: 'Vertical zoom in', disabled:view.enlargement===3, run: () => setView({...view,enlargement:view.enlargement+1}) },
      { id: 'view.verticalZoomOut', name: 'Vertical zoom out', disabled:view.enlargement===0, run: () => setView({...view,enlargement:view.enlargement-1}) },
      { id: 'portable.follow', name:'Follow playhead', checked:view.follow, run:()=>setView({...view,follow:!view.follow}) },
      { id: 'view.zoomIn', name: 'Zoom in', disabled: scale >= 640, run: () => zoom(Math.min(640, scale * 2)) },
      { id: 'view.zoomOut', name: 'Zoom out', disabled: scale <= .04, run: () => zoom(Math.max(.04, scale / 2)) },
      { id: 'portable.artist', name: 'Artist preview', disabled: busy, run: () => setSheet('artist') },
    ] },
    { title: 'Insert', items: [
      { id: 'insert.marker', name: 'Marker at playhead', disabled: !canMark, run: addMarker },
      { id: 'insert.markerNamed', name: 'Marker with name', disabled: !canMark, run: () => setSheet('named-marker') },
      { id: 'insert.regionFromSelection', name: 'Region from selection', disabled: !canMark || !regionSelection, run: () => setSheet('region') },
      { id:'portable.manageTracks',name:'Manage tracks',disabled:busy,run:()=>setSheet('manage-tracks') },
      { id: 'portable.newTrack', name: 'New track', disabled: busy, run: () => setSheet('add') },
      { id: 'file.importAudio', name: 'Import audio', disabled: busy, run: importAudio },
      { id:'portable.starters',name:'Starter Library',disabled:busy,run:()=>setSheet('starters') },
      { id:'portable.beats',name:'Beat library',disabled:busy,run:()=>setSheet('beats') },
      { id:'portable.pads',name:'Sample pads',disabled:busy,run:()=>setSheet('pads') },
      { id:'portable.chords',name:'Chord track',disabled:busy,run:()=>setSheet('chords') },
      { id: 'portable.instrument', name: 'Instruments & drums', disabled: busy, run: () => setSheet('instrument') },
      ...(android ? [{ id: 'portable.quickRecord', name: 'Quick recorder', disabled: busy, run: quickRecord }] : []),
    ] },
    { title: 'Item', items: [
      { id:'portable.slip', name:'Slip audio', disabled:busy||!clip||hasLock||!!areas.length||!!painting, run:()=>setSheet('slip') },
      { id: 'view.clipProperties', name: 'Clip properties', disabled: busy || multiple || !clip || hasLock, run: () => setSheet('properties') },
      { id: 'edit.nudgeLeft', name: 'Nudge earlier', disabled: busy || !clip || hasLock, run: () => void selectionEdit('earlier') },
      { id: 'edit.nudgeRight', name: 'Nudge later', disabled: busy || !clip || hasLock, run: () => void selectionEdit('later') },
      { id: 'portable.alignStart', name: 'Align starts to playhead', disabled: busy || !clip || hasLock, run: () => void selectionEdit('align-start') },
      { id: 'portable.alignEnd', name: 'Align ends to playhead', disabled: busy || !clip || hasLock, run: () => void selectionEdit('align-end') },
      { id: 'portable.editPattern', name: 'Edit pattern', disabled: busy || multiple || !clip?.pattern || hasLock, run: () => setSheet('edit-pattern') },
      { id: 'portable.move', name: 'Move to playhead', disabled: busy || !clip || hasLock, run: () => change('move') },
      { id: 'portable.process', name: 'Effects, pitch & NAM', disabled: busy || multiple || !clip || hasLock, run: () => setSheet('process') },
      { id: 'portable.detectTempo', name: 'Detect tempo', disabled: busy || multiple || !clip, run: () => setSheet('detect-tempo') },
      { id: 'portable.analysis', name: 'Audio to notes & stems', disabled: busy || multiple || !clip, run: () => setSheet('analysis') },
      { id: 'portable.comp', name: 'Comp with another take', disabled: busy || multiple || !clip || !bases.length || doc.tracks.length >= TRACK_LIMIT, run: () => setSheet('comp') },
    ] },
    { title: 'Track', items: [
      { id: 'portable.alternates', name: 'Alternate takes', disabled: busy || !clip, run: () => setSheet('takes') },
      { id: 'portable.nextTake', name: 'Next take', disabled: busy || !alternate, run: cycleTakes },
      { id: 'portable.track', name: 'Track properties', disabled: busy || !channel, run: () => setSheet('track') },
      { id:'track.toggleSelectedMute', name:trackIds.length>1?'Toggle mute on '+trackIds.length+' tracks':'Mute track', checked:trackIds.length===1?!!channel?.muted:undefined, disabled:busy||!channel||printChannel&&trackIds.length===1,
        run:()=>void batchTracks(trackIds.filter(id=>id!==doc.desktop?.trackId),'toggleMute').catch(fail) },
      { id:'track.toggleSelectedSolo', name:trackIds.length>1?'Toggle solo on '+trackIds.length+' tracks':'Solo track', checked:trackIds.length===1?!!channel?.soloed:undefined, disabled:busy||!channel||printChannel&&trackIds.length===1,
        run:()=>void batchTracks(trackIds.filter(id=>id!==doc.desktop?.trackId),'toggleSolo').catch(fail) },
      { id:'track.toggleSelectedSoloSafe',name:trackIds.length>1?'Toggle Solo Safe on selected tracks':'Solo Safe',
        checked:trackIds.length===1?!!channel?.soloSafe:undefined,disabled:busy||!channel||printChannel,
        run:()=>channel&&runTrackCommand('track.toggleSelectedSoloSafe',channel.id) },
      { id:'track.deleteSelected',name:trackIds.length>1?'Remove selected tracks':'Remove selected track',
        disabled:busy||!channel||printChannel,run:()=>channel&&runTrackCommand('track.deleteSelected',channel.id) },
      { id:'portable.firstTrackClip',name:'Select first clip on track',disabled:busy||!channel?.clips.length||printChannel,
        run:()=>{if(channel?.clips.length)select(channel.clips.reduce((a,b)=>a.start<=b.start?a:b).id)} },
      { id: 'portable.up', name: 'Move track up', disabled: busy || !canMoveUp, run: () => moveTrack(-1) },
      { id: 'portable.down', name: 'Move track down', disabled: busy || !canMoveDown, run: () => moveTrack(1) },
    ] },
    { title: 'Options', items: [
      { id: 'portable.meterMap', name: 'Time signatures', disabled: busy, run: () => setSheet('meter-map') },
      { id: 'portable.tempoMap', name: 'Tempo map', disabled: busy, run: () => setSheet('tempo-map') },
      { id: 'portable.tuner', name: 'Tuner', disabled: busy, run: () => setSheet('tuner') },
      { id: 'transport.metronomeSettings', name: 'Metronome settings', disabled: busy, run: () => setSheet('metronome') },
      { id: 'transport.metronome', name: 'Toggle metronome', checked: !!doc.click || practicing(practice.mode), disabled: (busy && !liveClick) || practice.mode === 'starting', run: toggleClick },
      { id:'portable.clockInput', name:'Capture MIDI clock', disabled:busy, run:()=>setSheet('clock-input') },
      { id:'portable.hardware', name:'Hardware routing', disabled:busy, run:()=>setSheet('hardware') },
      { id: 'portable.input', name: 'Input monitoring & latency', disabled: busy, run: openInputs },
      { id: 'portable.range', name: 'Range, loop and punch', disabled: busy || !duration, run: () => setSheet('range') },
      { id: 'view.toggleSnap', name: 'Snap to grid', checked: snap, disabled: busy, run: toggleSnap },
      ...rippleModes.map(([choice,label,id])=>({id,name:'Clip ripple · '+label,checked:ripple===choice,
        disabled:busy || choice==='all_tracks' && !!doc.desktop,run:()=>setRipple(choice)})),
      { id: 'portable.grid', name: 'Grid settings', disabled: busy, run: () => setSheet('grid') },
    ] },
    { title: 'Actions', items: [
      { id: 'view.customActions', name:'Custom Actions',disabled:busy,run:()=>setSheet('custom') },
      { id: 'view.toolbarEditor', name:'Toolbar Editor',disabled:busy,run:()=>setSheet('toolbar') },
      { id: 'view.customToolbar', name:'Show custom toolbar',disabled:!tools.toolbar.length,checked:!!tools.toolbar.length && tools.show,
        run:()=>{try{ saveTools({...tools,show:!tools.show}) } catch{report('Could not save toolbar preferences.')} } },
      ...tools.actions.map(action=>customCommand('custom.'+action.id,action)),
      { id: 'transport.play', name: 'Play or stop', disabled: !running && (!duration || busy), run: () => running ? host.stop() : void run(false) },
      { id: 'transport.record', name: 'Record or stop take', disabled: busy && !recording, run: controls.record },
      { id: 'transport.pause', name:'Pause in place', disabled:!playing, run:()=>host.stop() },
      { id: 'transport.stop', name: 'Stop transport', disabled: !running, run: controls.stop },
      { id: 'navigate.previousBoundary', name: 'Previous timeline boundary', disabled: busy || edge.previous===undefined, run: () => seek(edge.previous!) },
      { id: 'navigate.nextBoundary', name: 'Next timeline boundary', disabled: busy || edge.next===undefined, run: () => seek(edge.next!) },
      { id: 'navigate.previousGridLine', name: 'Previous grid line', disabled: busy || frame===0, run: () => advanceGrid(-1) },
      { id: 'navigate.nextGridLine', name: 'Next grid line', disabled: busy || frame>=FRAME_LIMIT, run: () => advanceGrid(1) },
      { id: 'portable.focusNext', name: 'Next workspace area', run: () => moveFocus(1) },
      { id: 'portable.focusPrevious', name: 'Previous workspace area', run: () => moveFocus(-1) },
      { id: 'view.commandPalette', name: 'Command palette', disabled: running, run: () => setSheet('palette') },
      { id: 'transport.rewind', name: 'Return to start', disabled: busy, run: () => seek(0) },
      { id: 'portable.previousMarker', name: 'Previous marker or region edge', disabled: busy || previousMarker === undefined, run: () => seek(previousMarker!) },
      { id: 'portable.nextMarker', name: 'Next marker or region edge', disabled: busy || nextMarker === undefined, run: () => seek(nextMarker!) },
      { id: 'portable.end', name: 'Go to end', disabled: busy || !duration, run: () => seek(duration) },
      { id: 'portable.tapTempo', name: 'Tap tempo', disabled: busy, run: tap },
      { id: 'transport.metronomePractice', name: 'Practice metronome', checked: standalone(practice.mode), disabled: busy || practice.mode === 'starting', run: togglePractice },
    ] },
    { title: 'Help', items: [
      { id: 'view.keyboardShortcuts', name: 'Keyboard shortcuts', disabled: running, run: () => setSheet('shortcuts') },
      { id: 'help.contextualHelp', name: 'Help reference', disabled: running, run: () => setSheet('help') },
      { id: 'portable.device', name: 'Device check', disabled: busy, run: () => setSheet('device') },
    ] },
  ]

  // Until a stroke ends there may be zero staged areas, but the prior clip
  // is still selected. Consume shortcuts without acting on that old selection.
  const menus=painting?commands.map(group=>({...group,items:group.items.map(item=>({...item,disabled:true}))})):commands
  const { keys, preferences, setPreferences, trackKey } = useCommands(menus, !!sheet||!!relink||checkingTake,runTrackCommand)

  return <><main {...appearance.props}
    data-back-busy={!recording&&(saving||mode==='starting'||mode==='loading'||mode==='finishing'||mode==='rendering')}
    onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()}}
    onDrop={e=>{
      if(!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      if(busy||sheet||relink||checkingTake||document.querySelector('dialog[open]')) return
      const files=Array.from(e.dataTransfer.files)
      if(files.length) void load(files[0],false,undefined,files)
    }} onFocusCapture={event=>{
    if (!event.target.closest('dialog,[role=menu]')) origin.current=event.target
  }} data-review-taps={reviewTaps && !drawRange && !running && !rig.hardware?.follow}
    data-folded-tracks={folded.length>0} data-focus-tracks={focused} data-mix={mix} data-inspecting={inspector}
    data-hardware={!!rig.hardware||!!thru.description} className="studio flex min-h-0 min-w-0 flex-1 flex-col">
    <input type="file" multiple hidden accept="audio/*" aria-label="Import audio file" ref={audioPicker} onChange={e => {
      const files = Array.from(e.target.files??[])
      e.target.value = ''
      if (files.length) void load(files[0], false,undefined,files)
    }}/>
    <input type="file" hidden accept=".zip" aria-label="Open project archive" ref={zipPicker} onChange={e => {
      const file = e.target.files?.[0]
      e.target.value = ''
      if (file) void load(file, true)
    }}/>
    <input type="file" hidden aria-label="Match original project" ref={returnPicker} onChange={e => {
      const file = e.target.files?.[0]
      e.target.value = ''
      if (file) void exportFile(file)
    }}/>
    {dock.wide && <nav className="project-rail" aria-label="Project">
      <button className="active-project" aria-label="Session options" title={doc.name + ' · Session options'}
        onClick={()=>setSheet('session')} disabled={busy}><span className="truncate">{doc.name}</span><ChevronDown className="shrink-0" size={14}/></button>
      <Tool label="Create project" icon={Plus} onClick={()=>newSession()} disabled={busy}/>
      <Tool label="Open project ZIP" icon={FolderOpen} onClick={()=>zipPicker.current?.click()} disabled={busy}/>
      <Tool label="Save editable ZIP" icon={Save} onClick={()=>void exportFile('archive')} disabled={!canArchive}/>
      <Tool label="Browse project history" icon={History} onClick={()=>setSheet('history')} disabled={busy}/>
      <div role="group" aria-label="Clip tools" className="ml-3 flex gap-1 border-l border-neutral-700 pl-3">
        {clipTools.map(tool=>{
          const Icon=toolIcons[tool]
          return <Button key={tool} size="icon-lg" className="shell-button clip-tool" active={clipTool===tool}
            aria-label={toolLabels[tool]} disabled={busy||toolBlocked} onClick={()=>chooseTool(tool)}
            title={keys.hint('tools.'+tool+'Tool',toolLabels[tool])}><Icon size={16}/></Button>
        })}
      </div>
    </nav>}
    <header className="flex shrink-0 items-center gap-1 border-b border-neutral-800 bg-[#121212] px-1 sm:px-2">
      <MenuBar groups={menus} disabled={running || !!painting} search={() => setSheet('palette')}/>
      {ripple!=='off' && <button className="shell-button hidden flex-col items-center justify-center rounded border border-amber-700 md:flex bg-amber-950 px-1 text-[11px] leading-tight text-amber-200"
        aria-label={'Clip ripple · '+rippleLabel} disabled={busy} onClick={()=>setSheet('ripple')}>
        <span>Ripple</span><span>{ripple==='all_tracks'?'All':'Track'}</span>
      </button>}
      <button className="name flex min-w-0 flex-1 items-center justify-start gap-1 rounded-sm px-1 text-[13px] lg:justify-center"
        aria-label={dock.wide ? 'Current project settings' : 'Session options'} disabled={busy}
        aria-description={ripple==='off'?undefined:'Clip ripple · '+rippleLabel}
        title={ripple==='off'?undefined:doc.name+' · Clip ripple · '+rippleLabel}
        onClick={() => setSheet(dock.wide ? 'project' : 'session')}>
        <span className="flex min-w-0 flex-col text-left">
          <span className={ripple==='off'?'truncate':'truncate max-md:border-b max-md:border-amber-400 max-md:text-amber-200'}>{dock.wide?'Project settings':doc.name}</span>
          {ripple!=='off' && !busy && !practice.label && !folderStatus
            ? <span className="truncate text-[10px] font-medium text-amber-200 md:hidden" role="status">{ripple==='all_tracks'?'Ripple all':'Ripple trk'}</span>
            : <span className="truncate text-[11px] text-neutral-400 md:hidden" role="status">{practice.label || status}</span>}
        </span><ChevronDown className={ripple==='off'?'shrink-0':'hidden shrink-0 md:block'} size={14}/>
      </button>
      <div className="hidden min-w-0 max-w-[20vw] items-center gap-1.5 text-xs text-neutral-400 md:flex" role="status">
        {saving || mode === 'loading' || mode === 'rendering' ? <LoaderCircle className="shrink-0 animate-spin" size={14}/> : <HardDrive className="shrink-0" size={14}/>}
        <span className="truncate" title={status}>{practice.label || status}</span>
      </div>
      <button className="hidden min-h-(--touch) items-center gap-1 px-1 text-xs text-neutral-400 hover:bg-neutral-800 xl:flex"
        onClick={() => setSheet('device')} disabled={busy}>
        <BadgeCheck size={14} className="text-emerald-400"/> 48 kHz · {offline ? 'Offline ready' : 'Local audio'}
      </button>
      {canFocus && <Tool icon={focused?Minimize2:Maximize2} label="Focus arrangement" active={focused}
        onClick={()=>setFocusTracks(!focusTracks)}/>}
      {focused?<>
        <Tool icon={Undo2} label="Undo" disabled={busy || !history.canUndo()} onClick={() => replay(false)}/>
        <Tool icon={Redo2} label="Redo" disabled={busy || !history.canRedo()} onClick={() => replay(true)}/>
      </>:<>
      <Button ref={inspectorToggle} variant="ghost" size="icon-lg" className="shell-button" aria-label="Mixer and recording settings"
        title="Mixer and recording settings" active={inspector} onClick={() => showInspector(!inspector)}>
        <PanelRight size={16}/>
      </Button>
      <Button variant="ghost" size="icon-lg" className="shell-button" aria-label="Artist preview" title="Artist preview"
        disabled={busy} onClick={() => setSheet('artist')}><Users size={16}/></Button>
      </>}
      <Button size="icon-lg" variant="ghost" className="shell-button" aria-label="Export" title="Export"
        disabled={!canExport} onClick={() => setSheet('export')}><Download size={16}/></Button>
    </header>
    {!focused && <nav aria-label="Edit" className="tools flex shrink-0 items-center overflow-x-auto border-b border-neutral-950 bg-neutral-900 px-1 py-1 sm:px-3">
      {thru.description && <button className="shell-button shrink-0 rounded border border-sky-700 px-2 text-xs text-sky-300"
        aria-label="Disconnect live MIDI thru" title={thru.description} onClick={thru.stop}>Thru ×</button>}
      {rig.hardware && <button className="shell-button shrink-0 rounded border border-sky-700 px-2 text-xs text-sky-300"
        disabled={busy&&!rig.hardware.midi} onClick={()=>{if(busy){thru.stop();rig.panic()}else setSheet('hardware')}}
        aria-label={busy&&rig.hardware.midi?'MIDI panic':'Active hardware routing'}>{busy&&rig.hardware.midi?'Panic':rig.hardware.follow?'Sync':rig.hardware.midi?'MIDI':'I/O'}</button>}
      <Tool icon={SlidersHorizontal} label="Track mixer" className="mixer-toggle" active={mix} onClick={() => {showInspector(false);setMix(inspector || !mix)}}/>
      <Button size="icon-lg" className="shell-button range-tool" variant="purple" title="Select a range, loop, punch or render" aria-label="Range, loop and punch" aria-description={areas.length?areas.length+' razor areas staged. Open to review, apply or clear.':'Range. Hold the time ruler and drag to select, or open for precise bounds.'}
        disabled={!duration || busy} active={!!drawRange || !!editRange || !!areas.length} onClick={() => setSheet('range')}>
        <Repeat size={15}/><span>{areas.length?'×'+areas.length:'Range'}</span>
      </Button>
      <div className="hidden gap-1 lg:flex"><Playback controls={controls} toolbar hint={keys.hint}/></div>
      <div className="divider"/>
      <Tool icon={Undo2} label="Undo" disabled={busy || !history.canUndo()} onClick={() => replay(false)}/>
      <Tool icon={Redo2} label="Redo" disabled={busy || !history.canRedo()} onClick={() => replay(true)}/>
      <Tool icon={Grid3x3} className="wide-edit" label="Snap to grid" disabled={busy} active={snap} onClick={toggleSnap}/>
      <div className="divider"/>
      <Tool icon={Scissors} className="desktop-split" label="Split at playhead" disabled={!inside || busy} onClick={() => change('split')}/>
      <Tool className="wide-edit" icon={MoveHorizontal} label="Move to playhead" disabled={!clip || busy || hasLock} onClick={() => change('move')}/>
      <Tool className="wide-edit" icon={CopyPlus} label="Duplicate" disabled={!clip || busy || hasLock} onClick={() => change('duplicate')}/>
      <Tool className="wide-edit" icon={Trash2} label="Delete clip" disabled={!clip || busy || hasLock} onClick={() => change('delete')}/>
      <div className="divider"/>
      {dock.wide && <Tool icon={PanelsRightBottom} label="Docked mixer" active={!detached.child && canDock && dock.open && !inspector}
        disabled={!canDock} onClick={()=>{if(detached.child)return returnMixer();if(inspector){showInspector(false); if(!dock.open)dock.toggle()} else dock.toggle()}}/>}
      <Tool icon={Import} label="Import audio" onClick={importAudio} disabled={busy}/>
      {android && <Tool className="wide-edit" icon={Mic} label="Quick recorder" onClick={quickRecord} disabled={busy}/>}
      <Tool className="wide-edit" icon={Piano} label="New instrument" disabled={busy} onClick={() => setSheet('instrument')}/>
      <Tool className="wide-edit" icon={WandSparkles} label="Process clip" disabled={busy || multiple || !clip || hasLock} onClick={() => setSheet('process')}/>
      <div className="ml-auto flex shrink-0 items-center gap-1 max-md:hidden">
        <Button className="min-h-(--touch) shrink-0 gap-1" size="sm" disabled={busy} onClick={() => setSheet('grid')}
          aria-label="Grid settings" title={'Grid · '+division}>Grid<span className="max-lg:hidden">· {division}</span><ChevronDown size={13}/></Button>
        {ripple==='off' && <Button className="min-h-(--touch) shrink-0 max-xl:hidden" size="sm" disabled={busy}
          onClick={()=>setSheet('ripple')} aria-label="Clip ripple · Off">Ripple · Off</Button>}
        <div className="divider"/>
      </div>
      <Tool icon={ZoomOut} label="Zoom out" onClick={() => zoom(Math.max(0.04, scale / 2))} disabled={scale <= 0.04}/>
      <Tool icon={ZoomIn} label="Zoom in" onClick={() => zoom(Math.min(640, scale * 2))} disabled={scale >= 640}/>
    </nav>}
    {!focused && !running && <Toolbar busy={busy} settings={tools} menus={menus} edit={()=>setSheet('toolbar')}/>}
    {(sheet==='toolbar'||sheet==='custom') && <Sheet title={sheet==='custom'?'Custom Actions':'Toolbar Editor'} close={close}>
      <ToolsEditor toolbar={sheet==='toolbar'} settings={tools} menus={menus} save={saveTools}/>
    </Sheet>}
    {(mode === 'rendering' || mode === 'loading') && job.current && <div className="capture-info" role="status">
      <span>{mode === 'loading' ? 'Reading audio…' : 'Rendering…'} {progress !== undefined && progress + '%'}</span>
      <button className="text-choice" onClick={() => job.current?.abort()}>Cancel</button>
    </div>}
    {picture && <Picture link={picture} frame={frame}
      measured={(file,length)=>linkPicture(current=>current?.file===file && current.length!==length?{...current,length}:current)}
      speed={(playing||recording)&&!remainingBeats?pictureSpeed:0} remove={()=>{
      try{
        if(!unlinkPicture(doc.id,picture))report('Picture closed. A different saved picture link was kept on this device.')
      }catch{report('Picture closed. Could not remove the saved device link.')}
      linkPicture(undefined)
    }}/> }
    {!!doc.cues?.length && <button className="line-clamp-2 min-h-8 shrink-0 break-words bg-neutral-950 px-3 py-1 text-sm text-amber-100"
      disabled={busy} aria-label="Current lyric or speech cue"
      aria-description={promptLine?(promptLine.line?promptLine.line.speaker+' · ':'')+promptLine.text:currentCue(doc.cues,frame)}
      onClick={()=>setSheet('cues')}>{promptLine?
        (mode==='finishing'?'Saving':mode==='starting'?'Ready':remainingBeats?'Count-in · '+remainingBeats:
          frame<promptLine.from?'Lead-in · '+((promptLine.from-frame)/RATE).toFixed(1)+' s':'Record')+
          ' · '+(promptLine.line?promptLine.line.speaker+' · ':'')+promptLine.text:
        currentCue(doc.cues,frame)||'Lyrics & captions'}</button>}
    {drawRange ? <div className="range-bar selecting">
      <span role="status">{painting==='paint'?'Drag across a lane to mark audio':painting==='subtract'?'Drag on a lane to erase a mark':
        drawRange==='punch'?'Drag on the ruler to punch · ¼ s minimum':
        editMode?'Drag on the ruler to select for editing':'Drag on the time ruler to loop · ¼ s minimum'}</span>
      <button className="text-choice" aria-label="Cancel range selection" onClick={()=>setDrawRange(false)}>Cancel</button>
    </div> : editRange && <div className="range-bar" data-mode={editRange.mode}>
      <button className="text-choice range-position" disabled={busy} onClick={() => setSheet('range')}>
        <span>{editRange.mode==='edit'?'Edit':editRange.mode==='loop'?'Loop':recording && frame<editRange.from?'Lead-in':'Punch'} · {clock(editRange.from)} – {clock(editRange.to)}
          {editRange.to-editRange.from<48 && ' · '+(editRange.to-editRange.from)+' fr'}</span>
        {timeSelection && range && <span className="transport-caption" data-mode={range.mode}>
          {range.mode==='loop'?'Loop':recording && frame<range.from?'Lead-in':'Punch'} · {clock(range.from)} – {clock(range.to)}</span>}
      </button>
      <button className="text-choice text-sky-300" aria-label="Render range" disabled={busy || !canExport}
        onClick={()=>renderRange(editRange)}><Download size={14}/> Render</button>
      <Tool icon={X} label={timeSelection?'Clear edit selection':'Turn off range'} disabled={busy}
        onClick={()=>timeSelection?setTimeSelection(undefined):setRange(undefined)}/>
    </div>}
    {routing && <div className="capture-info">
      <span className="min-w-0 truncate text-red-200">{routing.replace?'Replace':routing.repeatLayer?'Layer · Keep armed':'Layer'} · {routing.targets.map(id=>
        doc.tracks.find(t=>t.id===id)?.name ?? 'New track').join(' / ')}</span>
      <button className="text-choice" disabled={busy} onClick={()=>setRouting(undefined)}>Disarm</button>
    </div>}
    {monitor && <div className="capture-info" role="status">
      <Headphones size={16} className="shrink-0"/>
      {monitor.tuning && recording
        ? <span className="min-w-0 truncate tabular-nums" aria-live="off" title="Dry input · Note and cents before tuning · A4 = 440 Hz">
          In <span data-voice-pitch ref={voiceBadge}>—</span> · {monitor.db} dB
        </span>
        : <span className="min-w-0 truncate">{monitor.nam ? 'NAM · ' : monitor.tuning ? 'Vocal tuning · ' : ''}{recording ? 'Monitoring input' : 'Monitor next take'} · {monitor.db} dB</span>}
      {(monitor.lowCut || monitor.compress || monitor.nam || monitor.tuning) &&
        <button className="text-choice shrink-0" aria-label="Monitor effects" aria-pressed={!monitor.dry} disabled={mode==='starting'}
          onClick={()=>{host.bypassMonitor(!monitor.dry);arm({...monitor,dry:!monitor.dry})}}>
          {monitor.dry?'Dry':'FX on'}
        </button>}
      <button className="text-choice" disabled={mode === 'starting'} onClick={() => { host.muteInput(); arm(undefined) }}>Mute input</button>
    </div>}
    {(message || recoveryBlocked) && <div className="flex flex-wrap items-center gap-x-3 bg-[#382c22] px-3 text-sm text-amber-100" role="alert">
      <span className={'flex-1 py-2 '+(recoveryBlocked?'basis-full sm:basis-52':'')}>{message} {recoveryBlocked &&
        'The take journal is retained. '+(rescueTake?'Save a rescue ZIP with this take before retrying. ':duration?'The earlier project ZIP excludes this take. ':'')+
        (rescueTake?'Free device space and retry.':'Keep this device’s app data. Export a separate copy before attempting recovery.')}</span>
      {recoveryBlocked && <div className="flex flex-wrap gap-2 py-1">
        {readJournal && <button className="action secondary" disabled={mode!=='idle'} onClick={()=>checkTake(true)}>Recover recording</button>}
        {hasProjectWork(doc) && <button className="action secondary" disabled={!canArchive} onClick={()=>void exportFile('archive')}>
          {rescueTake?'Save rescue ZIP':'Earlier project ZIP'}
        </button>}
        <button className="action secondary" disabled={mode !== 'idle'} onClick={() => location.reload()}>Retry</button>
      </div>}
      {!recoveryBlocked && <Tool label="Dismiss" icon={X} onClick={() => report('')}/>}
    </div>}
    <div ref={workspace} className="relative flex min-h-0 flex-1">
    <Arrangement tool={toolBlocked?'select':clipTool} onTool={hitClip} browseLanes={browseLanes} saving={saving} selectClips={selectClips} areas={areaOwner.current===doc.tracks?areas:undefined} fxOrigin={fxOrigin} projectRecall={projectRecall} focused={focused} mixing={mix} inspecting={inspector} folded={folded} {...state} playing={playing}
      manageTracks={folder=>{openFolder(folder);setSheet('manage-tracks')}}
      compactTracks={(ids,compact)=>fold(previous=>compact?[...new Set([...previous,...ids])]:previous.filter(id=>!ids.includes(id)))}
      painting={painting} painted={next=>{stageAreas(next);setDrawRange(false);report('')}} paintFailure={fail}
      drawPunch={drawRange==='punch'} drawRange={!!drawRange&&!painting} editMode={editMode} transportRange={timeSelection?range:undefined} setRange={next=>{
        if(next.mode==='edit') setTimeSelection(next)
        else {
          setRange(next)
          if(drawRange==='loop'||drawRange==='punch')seek(next.from)
        }
        if(drawRange) setDrawRange(false)
      }} linked={linked} pointer={pointer} dragClip={dragClip}
      slipClip={(id,delta)=>void slipClip(id,delta).catch(fail)}
      pasteAt={clipboard&&!areas.length&&!painting?(at,track)=>{
        if(busy||history.isBusy()||activeWorkspace.current!==state)return
        try{
          pointPaste({owner:state,copy:clipboard,frame:at,targets:cursorTargets(doc,clipboard,track)})
          setSheet('paste-to')
        }catch(error){fail(error)}
      }:undefined}
      resizeTracks={delta=>setView(current=>({...current,enlargement:Math.max(0,Math.min(3,current.enlargement+delta))}))}
      fit={fit} autoScroll={view.follow || !running} enlargement={view.enlargement} openMeter={()=>setSheet('meter-map')} openTempo={()=>setSheet('tempo-map')} openChords={()=>setSheet('chords')} openMarkers={() => setSheet('markers')} range={drawRange==='loop'||drawRange==='punch'?range:editRange} grid={grid} trackSettings={id=>{selectTrack(id);setSheet('track')}} trackIds={trackIds} selectTrack={selectTrack}
      focusId={trackFocus?channel?.id:undefined} routed={routing?.targets??[]} armTrack={armTrack} splitInput={!!splitInput} inputName={inputName(inputRoute)} instrument={() => setSheet('instrument')} frame={frame} selected={selected} scale={scale} busy={busy}
      recording={recording} recordStart={recordStart} wave={wave} peak={peak} seek={seek} select={pick} selectedIds={selectedIds} patch={patch}
      inputSettings={openInputs}
      record={() => void run(true)} importAudio={importAudio} addTrack={() => setSheet('add')}
      zoom={zoom} trim={trim} openProject={() => zipPicker.current?.click()} desktopOverdub={() => setSheet('desktop')} expandMixer={() => {setFocusTracks(false);setMix(true)}}
      openChannel={openChannelEffects}/>
    {inspector && <Inspector selectTrack={selectTrack} activeChannel={channel?.id} openFX={channelRequest} requestFX={requestChannel} media={media} mastering={()=>setSheet('mastering')} balance={()=>setSheet('balance')} transport={controls} blocked={!!sheet || !!relink || recoveryBlocked || mode==='loading' || mode==='rendering'} live={live} range={editRange} metronome={() => setSheet('metronome')} key={doc.id} offset={deviceShift(inputRoute)} measuredSamples={inputRoute.correction?.calibration?.samples}
      following={!!rig.hardware?.follow} setOffset={setOffset} monitor={() => { arm(undefined); showInspector(false); setSheet('input') }} {...{ doc, frame, selected, busy, update }} close={() => {
        showInspector(false)
        const opener=fxOrigin.current
        requestAnimationFrame(()=>{
          // The dock unmounts while inspecting. Restore the launching strip
          // by stable ID, never by visible name or current selection.
          const id=opener?.dataset.stripFx
          const target=opener?.isConnected?opener:id?
            Array.from(document.querySelectorAll<HTMLButtonElement>('.mixer-dock [data-strip-fx]'))
              .find(button=>button.dataset.stripFx===id):undefined
          if(!target||target.matches(':disabled')||!target.getClientRects().length){
            // Focus arrangement replaces the inspector toggle on close.
            const toolbar=inspectorToggle.current ?? workspace.current?.closest('.studio')
              ?.querySelector<HTMLButtonElement>('button[aria-label="Focus arrangement"]')
            toolbar?.focus({preventScroll:true})
            return
          }
          if(target.ownerDocument!==document)target.ownerDocument.defaultView?.focus()
          target.focus({preventScroll:true})
          if(id)target.scrollIntoView({block:'nearest',inline:'nearest'})
        })
      }} seek={seek}/>}
    </div>
    {!running && !sheet && !drawRange && areas.length>0 &&
      <div className="clip-actions flex shrink-0 items-center gap-2 border-y border-black px-2 text-xs">
        <button className="text-choice text-amber-200" disabled={busy} onClick={()=>setSheet('range')}>
          <Scissors size={15}/> Review areas · {areas.length}</button>
        <button className="text-choice ml-auto" disabled={busy} onClick={()=>stageAreas([])}>Clear areas</button>
      </div>}
    {!running && !toolBlocked && !dock.wide && clipTool!=='select' &&
      <div role="group" aria-label="Clip tools" className="flex shrink-0 items-center gap-1 border-y border-black bg-neutral-900 px-1 text-xs">
        {clipTools.map(tool=><Tool key={tool} label={toolLabels[tool]} icon={toolIcons[tool]} active={clipTool===tool}
          disabled={busy} onClick={()=>chooseTool(tool)}/>)}
        <span className="ml-auto text-sky-200">{clipTool==='split'?'Tap to split'+(snap?' · Snap on':''):'Tap to mute or unmute'}</span>
        <Tool label="Exit clip tool" icon={X} disabled={busy} onClick={()=>chooseTool('select')}/>
      </div>}
    {!running && !drawRange && !areas.length && (dock.wide||clipTool==='select') && (clip || printSelected || multi || clipboard) &&
      <div className="clip-actions flex shrink-0 items-center gap-1 overflow-x-auto border-y border-black px-2 text-xs whitespace-nowrap sm:gap-3 sm:px-4">
        {!dock.wide && !printSelected && <label className="clip-tool-picker" title="Clip tool">
          <MousePointer2 size={16}/><ChevronDown size={12}/>
          <select aria-label="Clip tool" value="select" disabled={busy} onChange={event=>chooseTool(event.target.value as ClipTool)}>
            {clipTools.map(tool=><option key={tool} value={tool}>{toolLabels[tool]}</option>)}
          </select>
        </label>}
        {multi || multiple ? <button className="text-choice text-sky-300" aria-pressed={multi}
          onClick={() => setMulti(!multi)} title="Toggle multiple selection">
          {multi ? 'Selecting' : 'Selected'} · {selectedIds.size}
        </button> : <span className="clip-info mr-auto flex items-center gap-2">
          <AudioLines className="shrink-0 text-sky-400" size={16}/>
          <span className="max-w-44 truncate font-medium">{clip?.name ?? (printSelected ? 'Locked desktop print' : 'Clipboard')}</span>
          {clip && <span className="text-zinc-400 tabular-nums">{clock(clip.length)}</span>}
        </span>}
        {clipboard && !printSelected && (!clip || multiple || !multi) && <button disabled={busy} className={'text-choice text-sky-300 ' +
          (clip && !multiple ? 'max-md:hidden' : '')} onClick={() => void selectionEdit('paste')}>Paste · {clipboardSize}</button>}
        {clipboard && !clip && <button className="text-choice text-sky-300" disabled={busy} onClick={()=>setSheet('paste-to')}>Paste to tracks</button>}
        {clip && <>
          {hasLock && <button className="text-choice text-amber-200" disabled={busy}
            onClick={clipOptions[0].run}>Unlock</button>}
          {grouped && <button className="text-choice text-sky-300" aria-pressed={linked} disabled={busy}
            onClick={clipOptions[3].run}>{linked?'Grouped':'Individual'}</button>}
          {!multiple && !multi && !hasLock && <>
            <button className="text-choice text-sky-300" disabled={busy} aria-label={clip.pattern?'Open pattern':'Open clip FX'}
              onClick={()=>setSheet(clip.pattern?'edit-pattern':'process')}>{clip.pattern?'MIDI':'FX'}</button>
            <button className="text-choice compact-split" aria-label="Split at playhead" disabled={busy || !inside} onClick={() => change('split')}><Scissors size={15}/> Split</button>
            <button className="text-choice" disabled={busy || !inside} onClick={() => change('trim-start')}>Trim start</button>
            <button className="text-choice" disabled={busy || !inside} onClick={() => change('trim-end')}>Trim end</button>
          </>}
          {(multi || multiple) && <button className="text-choice" disabled={busy} onClick={() => void selectionEdit('copy')}>Copy</button>}
          {alternate && <button className="text-choice text-sky-300" disabled={busy} onClick={cycleTakes}>Next take</button>}
          <Tool icon={Ellipsis} label="More edits" className="more-edits" disabled={busy} onClick={() => setSheet('edits')}/>
        </>}
        {printSelected && <>
          <button className="text-choice compact-split" aria-label="Split at playhead" disabled><Scissors size={15}/> Split</button>
          <span className="compact-lock text-sky-300">Locked desktop print</span>
          <Button size="icon-lg" className="shell-button more-edits" aria-label="More edits" disabled><Ellipsis size={16}/></Button>
        </>}
        {(multi || multiple) && <Tool label="Clear selection" icon={X} disabled={busy} onClick={() => select('')}/>}
      </div>}
    {(recording || mode==='finishing' || (!running && !editRange && !drawRange && !clip && !printSelected && !multi && !clipboard && duration > 0)) && <div className="capture-info">
      <Mic size={14}/>
      <div className="min-w-0 leading-tight">
        <div>{mode==='finishing'?'Saving take…':recording&&remainingBeats?`Count-in · ${remainingBeats}`:room > 0 && doc.tracks.length + takeSlots(inputRoute) <= TRACK_LIMIT ? `Take ${doc.tracks.length + 1} · ${clock(room).slice(0, 5)} left` : 'Recording limit reached'}</div>
        {(recording||mode==='finishing')&&<div className="text-emerald-200" aria-live="off" data-local-recording>
          {journal?<>Saved through {clock(journal.frames)}<span className="record-block"> · block {journal.blocks}</span></>:'Waiting for local audio'}
        </div>}
      </div>
      {recording||mode==='finishing' ? <meter className="min-w-0 shrink" aria-label="Recording level" min={0} max={1} value={peak}/> : <span>{inputRoute.mode === 'mono' ? 'Use headphones' : inputName(inputRoute)}</span>}
    </div>}
    {reviewing?.review && !drawRange && !running && !rig.hardware?.follow && <ImportTempoNotice review={reviewing.review} disabled={busy}
      accept={acceptImport} tap={tempo} listen={id=>{select(id);setRange(undefined);setSheet('detect-tempo')}}
      dismiss={()=>reviewing.review?.applied?reviewImport(undefined):acceptImport(doc.tempo??120,true)}
      undo={()=>replay(false)}/>}
    <Transport inputs={openInputs} monitoring={!!monitor} learnTempo={learnTempo} editMeter={()=>setSheet('meter-map')} hint={keys.hint} {...{ controls, grid, frame, practice, changeDisplay, toggleClick, togglePractice, tempo, tap }}
      click={!!doc.click} start={() => seek(0)} metronome={() => setSheet('metronome')}/>
    {canDock && dock.open && !inspector && !detached.child && <MixerDock effects={openChannelEffects} live={live} dock={dock} doc={doc} channel={channel?.id}
      choose={selectTrack} update={update} busy={busy}
      snapshots={()=>setSheet('mix-snapshots')} inspect={()=>showInspector(true)}/>}
    {sheet==='text-jobs' && <Sheet title={deviceTitle} close={close}>
      <TextJobs range={editRange} doc={doc} frame={frame} save={download} done={warning=>{close();if(warning)report(warning)}} insert={async({brief,text,sound,trimEnd,local})=>{
        await verifySource(brief,doc)
        if(activeWorkspace.current!==state || history.isBusy()) throw Error('The project changed. Review the reply again.')
        if(sound){
          if(trimEnd!==undefined&&trimEnd!==reviewTrim(brief,sound[0].length,editRange))
            throw Error('The selection or cue changed. Review the returned audio again.')
          const next=materialize(state,brief.start,brief.kind==='speech'?'Narration':'Instrumental',sound)
          if(trimEnd!==undefined){
            // materialize creates a fresh track. Keep the full source so the
            // right edge can be extended without running the job a second time.
            next.doc.tracks.at(-1)!.clips[0].length=trimEnd-brief.start
          }
          await apply(local?'add device render':'add desktop render',{doc:next.doc,media:next.media},false,false,[next.selected])
          return next.selected
        }else if(text){
          const id=uid()
          const {cues}=translationCue(doc,brief,text,id)
          await apply('add translation',{doc:{...doc,cues},media})
          return id
        }
        throw Error('The reply contains no usable text or sound.')
      }}/>
    </Sheet>}
    {sheet==='cues' && <Sheet title="Lyrics & captions" close={close}>
      <CuePanel doc={doc} media={media} frame={frame} span={editRange} save={download}
        guide={{input:inputRoute,bytes:host.budget-storageBytes(media),following:!!rig.hardware?.follow,
          armed:!!(routing||monitor),busy,review:reviewLine,start:recordLine}}
        importDialogue={async({doc:next,media:files,ids})=>{
          if(activeWorkspace.current!==state||history.isBusy()||busy)throw Error('The project changed. Review the dialogue return again.')
          await apply('import dialogue candidates',{doc:next,media:files},false,false,ids)
          close()
        }}
        splitStereo={async({doc:next,media:files,ids})=>{
          if(activeWorkspace.current!==state || history.isBusy() || busy) throw Error('The project changed. Review the microphone pair again.')
          await apply('create two mono takes',{doc:next,media:files},false,false,ids)
          close()
        }}
        commit={async cues=>{
          if(activeWorkspace.current!==state || history.isBusy() || busy) throw Error('The project changed. Review the cues again.')
          await apply('edit cues',{doc:{...doc,cues},media})
        }}
        jump={(at,punch)=>{setRange(punch&&{...punch,mode:'punch'});seek(at);close()}}/>
    </Sheet>}
    {sheet==='balance' && <Sheet title="Balance tracks" close={close}>
      <Balance state={state} commit={async next=>{await apply('balance tracks',{doc:next,media});close()}}/>
    </Sheet>}
    {sheet==='mix-snapshots' && <Sheet title="Mix snapshots" close={close}>
      <MixControls download={download} doc={doc} expanded update={(next,reason)=>{update(next,reason);close()}}/>
    </Sheet>}
    <Metronome key={doc.id} open={sheet === 'metronome'} {...{ state, apply, close, busy }} onPractice={setPractice}
      transport={practiceTransport} interrupted={mode === 'loading' || mode === 'rendering' || (!!sheet && sheet !== 'metronome' && sheet !== 'palette')} budget={host.budget}/>
    {sheet === 'palette' && <Palette groups={menus} close={close}/>}
    {sheet==='navigate'&&<Sheet title="Navigate Workspace & Clips" close={close}>
      <Navigator key={doc.id} doc={doc} busy={navigationBlocked} linked={linked} selected={selectedIds} tracks={trackIds}
        focus={region=>{
          if(navigationBlocked||history.isBusy()||activeWorkspace.current!==state)return
          if(region==='Timeline')showInspector(false)
          navigationFocus.current={region}
          close()
        }}
        choose={(entry,edit)=>{
          if(navigationBlocked||history.isBusy()||activeWorkspace.current!==state||!currentEntry(doc,entry))return false
          const {track,clip}=entry
          if(edit&&(!entry.edit||clip&&members(doc,[clip.id],linked).length!==1))return false
          select(clip?.id??'')
          if(!clip)selectTrack(track.id)
          if(edit&&entry.edit)setSheet(entry.edit)
          else{
            showInspector(false)
            if(clip)laneFocus.current=clip.id
            else navigationFocus.current={trackId:track.id}
            close()
          }
          return true
        }}/>
    </Sheet>}
    {sheet === 'shortcuts' && <Sheet title="Keyboard shortcuts" close={close}>
      <KeyboardSettings download={download} mouse={mouse} saveMouse={next=>{setMouse(next); close()}} groups={menus} value={preferences} save={next=>{setPreferences(next); close()}}/>
    </Sheet>}
    {sheet === 'help' && <Sheet title="Help reference" close={close}>
      <p className="mb-3 text-sm text-neutral-300">Open the command palette from the logo or menu button. Select a clip to edit it. Use the clock to switch between time and bars.</p>
      <p className="mb-3 text-sm text-neutral-300">Use {keys.hint('portable.focusNext','Next workspace area')} to reach clips. Arrow keys explore without moving the playhead. Enter selects a clip. Shift+Enter adds or removes it from the selection.</p>
      <button className="choice" onClick={() => setSheet('shortcuts')}>Keyboard shortcuts</button>
      <dl className="text-sm">
        {menus.flatMap(group => group.items).filter(item => item.shortcut).map(item =>
          <div key={item.name} className="flex justify-between border-t border-neutral-800 py-2">
            <dt>{item.name}</dt><dd>{item.shortcut}</dd>
          </div>)}
      </dl>
      <p className="mt-2 text-xs text-neutral-400">Some shortcuts are reserved by the browser or operating system.</p>
    </Sheet>}
    {sheet === 'project' && <Sheet title="Project Settings" close={close}>
      <ProjectSettings {...{doc,busy,close}} save={next=>apply('project settings',{doc:next,media})}/>
    </Sheet>}
    {sheet === 'history' && <Sheet title="Undo History" close={close}>
      <UndoHistory history={history} busy={busy}/>
    </Sheet>}
    {sheet==='clock-input'&&<Sheet title="Capture MIDI clock" close={close}>
      <ClockInput doc={doc} frame={frame} save={async next=>{await apply('import MIDI clock',{doc:next,media});close()}}/>
    </Sheet>}
    {sheet === 'tempo-map' && <Sheet roomy title="Tempo map" close={close}>
      <button className="action secondary mb-3 w-full" onClick={()=>setSheet('meter-map')}>Time signatures</button>
      <button className="action secondary mb-3 w-full" onClick={()=>setSheet('clock-input')}>Capture MIDI clock</button>
      <TempoEditor {...{doc,frame,grid,busy,close}} jump={seek}
        save={(next,description)=>apply(description,{doc:next,media})}/>
    </Sheet>}
    {sheet === 'meter-map' && <Sheet roomy title="Time signatures" close={close}>
      <MeterEditor {...{doc,frame,grid,busy,close}} jump={seek}
        save={(next,description)=>apply(description,{doc:next,media})}/>
    </Sheet>}
    {sheet === 'grid' && <Sheet title="Grid settings" close={close}>
      <label className="choice">Grid division
        <select className="ml-auto min-h-(--touch) rounded bg-neutral-950 px-3" aria-label="Grid division" value={division}
          onChange={e => { setDivision(e.target.value as Division); setMusical(true) }}>
          {divisions.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <label className="choice"><input type="checkbox" checked={snap} onChange={toggleSnap}/>Snap to grid</label>
      <label className="choice"><input type="checkbox" checked={musical} onChange={changeDisplay}/>Bars and beats ruler</label>
      <label className="choice"><input type="checkbox" checked={view.follow}
        onChange={e=>setView({...view,follow:e.target.checked})}/>Follow playhead during playback</label>
      <label className="choice">Track height
        <select className="ml-auto min-h-11 rounded bg-neutral-950 px-2" value={view.enlargement}
          onChange={e=>setView({...view,enlargement:Number(e.target.value)})}>
          {['Default','Large','Larger','Largest'].map((name,i)=><option key={name} value={i}>{name}</option>)}
        </select>
      </label>
      <button className="choice" disabled={!regionSelection} onClick={()=>{if(regionSelection) fit.current?.(regionSelection);close()}}>Zoom to selection</button>
      <p className="mt-3 text-sm text-neutral-400">Snap affects the ruler, clip trims, splits and Move to playhead. Zooming changes grid visibility only.</p>
    </Sheet>}
    {sheet === 'takes' && clipTrack && clip && <Sheet roomy title="Alternate takes" close={close}>
      <AlternateTakes key={doc.id+':'+clipTrack.id} budget={host.budget} host={host} doc={doc} media={media} frame={editFrame} range={editRange} grid={grid} clip={clip} track={clipTrack} selection={selectedIds} busy={busy} install={installTake}/>
    </Sheet>}
    {sheet==='track-lanes'&&laneRequest&&<Sheet title="Track lanes" close={close}>
      {!doc.tracks.includes(laneRequest.track)?<p role="status">The track changed. Close and reopen its lanes.</p>:
        <TrackLanePanel doc={doc} track={laneRequest.track} initial={laneRequest.id} linked={linked}
          select={ids=>{
            if(busy||history.isBusy()||activeWorkspace.current!==state||areas.length||drawRange)return
            laneFocus.current=ids[0]
            selectClips(ids)
            close()
          }}
          commit={async(next,reason,ids)=>{
            if(busy||history.isBusy()||activeWorkspace.current!==state||areas.length||drawRange)
              throw Error('The workspace changed. Reopen the track lanes.')
            if(next.tracks.length!==doc.tracks.length&&rig.hardware)
              throw Error('Disconnect hardware routing before separating lanes. Review the new tracks before reconnecting.')
            await apply(reason,{doc:next,media},false,false,ids)
            laneFocus.current=ids[0]
            close()
          }}/>}
    </Sheet>}
    {sheet==='manage-tracks'&&<Sheet title="Manage tracks" close={close}>
      <TrackManager doc={doc} folder={trackFolder?.path} selected={trackFolder?.ids??trackIds.filter(id=>id!==doc.desktop?.trackId)} submit={batchTracks}
        keep={ids=>{focusTrack(ids);close()}} properties={track=>{selectTrack(track.id);setSheet('track')}} close={close}/>
    </Sheet>}
    {sheet === 'track' && channel && <Sheet title="Track properties" close={close}>
      <button className="choice" onClick={()=>setSheet('manage-tracks')}>Manage tracks</button>
      {!printChannel && <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="mr-auto">Track {channelIndex + 1} of {doc.tracks.length}</span>
        <button className="action secondary" disabled={busy || !canMoveUp} onClick={() => moveTrack(-1)}>Move track up</button>
        <button className="action secondary" disabled={busy || !canMoveDown} onClick={() => moveTrack(1)}>Move track down</button>
      </div>}
      <form onSubmit={e => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const name = String(form.get('name')).trim()
        const color = String(form.get('color'))
        if (!name || !/^#[0-9a-f]{6}$/i.test(color)) return
        const recordSafe=form.has('recordSafe')?true:undefined
        const soloSafe=form.has('soloSafe')?true:undefined
        if (channel.name !== name || channel.color !== color || channel.recordSafe!==recordSafe || channel.soloSafe!==soloSafe)
          patch(channel, { name, color, recordSafe, soloSafe })
        close()
      }}>
        <label className="flex flex-col gap-2 text-sm">Track name
          <input required className="min-h-(--touch) rounded border border-neutral-700 bg-neutral-950 px-2 select-text"
            name="name" maxLength={100} defaultValue={channel.name}/>
        </label>
        {!printChannel && <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="recordSafe" defaultChecked={!!channel.recordSafe}/>Record-safe · prevent recording onto this track
        </label>}
        {!printChannel && <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="soloSafe" defaultChecked={!!channel.soloSafe}/>Solo Safe · keep this track audible when soloing others
        </label>}
        <fieldset className="my-3 flex flex-wrap gap-1"><legend className="mb-1 text-sm">Track color</legend>
          {[...new Set([channel.color, ...colors])].map(color =>
            <label key={color} className="flex size-(--touch) items-center justify-center rounded has-checked:bg-neutral-700">
              <input type="radio" name="color" aria-label={color} value={color} defaultChecked={channel.color === color}
                className="size-6 appearance-none rounded-full checked:border-2 checked:border-white" style={{ backgroundColor: color }}/>
            </label>)}
        </fieldset>
        <div className="flex justify-end"><button className="action primary" disabled={busy}>Apply</button></div>
      </form>
      {!printChannel && <div className="mt-4 grid grid-cols-2 gap-2 border-t border-neutral-700 pt-3 text-sm">
        <button className="action secondary" disabled={busy} onClick={()=>{requestChannel(channel.id);showInspector(true);close()}}>Channel FX</button>
        <button className="action secondary" disabled={busy} onClick={()=>void editTrack(false)}>Duplicate track</button>
        <button className="action secondary" onClick={()=>{
          fold(f=>f.includes(channel.id)?f.filter(x=>x!==channel.id):[...f,channel.id]);close()
        }}>{folded.includes(channel.id)?'Expand':'Collapse'} track</button>
        <button className="action secondary" disabled={busy||!channel.clips.length} onClick={()=>{
          select(channel.clips.find(c=>c.id===selected)?.id??channel.clips[0].id)
          setSheet('takes')
        }}>Freeze & takes</button>
        <button className="action secondary" disabled={!canExport||!channel.clips.length} onClick={()=>setSheet('share-track')}>Export track</button>
        <button className="action secondary text-red-300" disabled={busy||channel.clips.some(locked)}
          onClick={()=>void editTrack(true)}>Remove track</button>
      </div>}
    </Sheet>}
    {sheet==='starters' && <Sheet title="Starter Library" close={close}>
      <StarterLibrary context={{state,frame,budget:host.budget,commit:async(next,id)=>{
        await apply('Insert starter',next,false,false,[id])
        close()
      }}}/>
    </Sheet>}
    {sheet==='beats' && <Sheet title="Beat library" close={close}>
      {tempoAtPosition(doc,frame)<20?<p>Choose a position with a tempo of 20 BPM or higher.</p>:
        <BeatLibrary download={download} tempo={tempoAtPosition(doc,frame)} insert={async (...args)=>{await printClip(...args);close()}}/>}
    </Sheet>}
    {sheet==='pads' && <Sheet title="Sample pads" close={close}>
      <SamplePads download={download} state={state} start={editFrame} decode={decodeAudio} record={pad=>{close();void run(true,pad)}} commit={async(snapshot,ids,reason)=>{
        await apply(reason??(ids?'insert scene':'save pad bank'),snapshot,false,false,ids)
        close()
      }}/>
    </Sheet>}
    {sheet==='chords' && <Sheet title="Chord track" close={close}>
      <Harmony doc={doc} clip={clip} context={{state,frame:0,budget:host.budget,commit:async(next,id)=>{
        await apply('insert harmony',next,false,false,[id])
        close()
      }}} commit={async(chords,part)=>{
        const session={...doc,chords}
        if(part){
          const next=materialize({doc:session,media},0,part.name,part.sound,part.pattern,part.replace)
          await apply('insert harmony',{doc:next.doc,media:next.media},false,false,[next.selected])
        }else await apply('edit chords',{doc:session,media})
        close()
      }}/>
    </Sheet>}
    {sheet === 'add' && <Sheet title={duration?'Add track':'Create'} close={close}>
      <Create host={host} start={frame} space={room} playable={!!duration} canEdit={!!clip&&!multiple&&!hasLock}
        selected={!!clip&&!multiple} fresh={()=>newSession()} open={id=>{
          if(id==='input'){arm(undefined);showInspector(false)}
          setSheet(id)
        }} record={()=>{close();void run(true)}} importFile={()=>{close();importAudio()}} quick={android?quickRecord:undefined}
        restore={async snapshot=>{
          if(hasProjectWork(doc)&&!confirm('Open this version? Your current workspace becomes the recovery copy.'))return
          await apply('open',snapshot)
          seek(0)
          close()
        }}/>
    </Sheet>}
    {(sheet === 'instrument'||sheet==='kit'||sheet==='bass'||sheet==='guitar'||sheet === 'edit-pattern') &&
      <Instruments meter={sections?meterAt(sections,sheet==='edit-pattern' && clip?clip.start:frame):doc.metronome} save={download} onClose={close} add={printClip}
        starter={sheet==='kit'?'Acoustic kit':sheet==='bass'?'Fingerstyle bass':sheet==='guitar'?'Steel acoustic':undefined}
        context={sheet !== 'edit-pattern' ? { state, frame, budget:host.budget, commit:async (next,id) => {
          await apply('midi', next)
          select(id)
        }} : undefined} initial={sheet === 'edit-pattern' ? clip?.pattern : undefined}/>}
    {sheet === 'detect-tempo' && clip && <Sheet title="Detect tempo" close={close}>
      <DetectTempo onImport={!!reviewing} key={clip.id} {...{doc,clip}} range={editRange} source={media.get(clip.asset)!}
        save={async next=>{await apply('detected tempo',{doc:next,media}); close()}}/>
    </Sheet>}
    {sheet === 'analysis' && clip && <Sheet roomy title="Audio tools" close={close}>
      <Analysis range={editRange} budget={host.budget} current={state} clip={clip} save={download}
        insertNotes={async (next,id) => {
          await apply('midi', next)
          select(id)
          close()
        }}
        notes={pattern => { setDraftNotes(pattern); setSheet('transcribed') }}
        insert={async (next, id) => {
          await apply('stems', next)
          select(id)
          close()
        }}/>
    </Sheet>}
    {sheet === 'transcribed' && draftNotes && <Instruments meter={sections?meterAt(sections,clip?.start??frame):doc.metronome} save={download} onClose={close} add={printClip} initial={draftNotes} asNew/>}
    {processing && clip && input && <Processor startPitch={sheet==='pitch-from-input'} onClose={close} name={clip.name} sound={input} apply={printClip}
      snapshot={state} clip={clip} download={download} install={next => apply('process', next)}/>}
    {sheet === 'comp' && clip && <Sheet title="Build a comp" close={close}>
      <p className="text-sm text-zinc-300">Use {clip.name} from {clock(clip.start)} to {clock(clip.start + clip.length)} over a base take. Both originals stay here muted. Choose the base.</p>
      {bases.map(t => <button key={t.id} className="choice" onClick={() => {
        close()
        update(comp(doc, clip, t), 'comp')
      }}><Layers size={18}/>{t.name}</button>)}
    </Sheet>}
    {sheet === 'repeat' && <Sheet title="Repeat clips" close={close}>
      <p className="text-sm text-neutral-300">Repeat the selection on the same tracks. Gaps between selected clips are included. The original source stays shared.</p>
      <label className="my-4 flex flex-wrap items-center gap-2">Additional copies
        <input className="h-11 w-20 rounded border border-neutral-700 bg-neutral-950 p-2" type="number" inputMode="numeric"
          min={1} max={32} value={copies} onChange={e=>setCopies(e.target.value)}/>
      </label>
      <button className="action primary" disabled={busy || !Number.isInteger(+copies) || +copies<1 || +copies>32}
        onClick={()=>void extend('repeat clips')}>Insert repeats</button>
    </Sheet>}
    {sheet==='review-ripple' && rippleReview && <RippleConfirmation plan={rippleReview.plan}
      busy={busy} close={close} commit={()=>void confirmRipple(rippleReview)}/>}
    {sheet==='ripple' && <Sheet title="Clip ripple" close={close}>
      <p className="mb-3 text-sm">Delete and Cut close each selected span once. Moves and nudges carry later clips in time. Only selected clips change tracks. Review affected tracks before committing.</p>
      {rippleModes.map(([mode,label])=><button key={mode} className="choice" disabled={busy || mode==='all_tracks' && !!doc.desktop}
        aria-pressed={ripple===mode} onClick={()=>{setRipple(mode);close()}}>{label}</button>)}
      <p className="mt-3 text-sm">Per track works independently on the selected tracks. All tracks uses the same timing across the arrangement.</p>
      {doc.desktop && <p className="mt-2 text-sm text-amber-200">The fixed desktop reference prevents All tracks.</p>}
      <p className="mt-3 text-sm text-neutral-300">Clip ripple starts off each time you open a project. Automation and timeline markers stay in place. Use Range to insert or remove project time.</p>
    </Sheet>}
    {sheet === 'edits' && <Sheet title="Clip actions" close={close}>
      <button className="choice" aria-pressed={multi} onClick={() => { close(); setMulti(!multi) }}>
        <Layers size={18}/>{multi ? 'Finish selecting' : 'Select multiple'}
      </button>
      <button className="choice" onClick={()=>setSheet('ripple')}>Clip ripple · {rippleLabel}</button>
      <button className="choice" onClick={() => { close(); selectAll() }}><Grid3x3 size={18}/> Select all clips</button>
      {clipOptions.map(item=><button key={item.id} className="choice" disabled={item.disabled}
        aria-pressed={'checked' in item ? item.checked : undefined}
        onClick={()=>{close();item.run()}}>{item.name}{'checked' in item && item.checked && ' ✓'}</button>)}
      <button className="choice" onClick={() => setSheet('takes')}><Layers size={18}/> Alternate takes</button>
      {!multiple && <>
      <button className="choice" disabled={hasLock} onClick={() => setSheet('properties')}><SlidersHorizontal size={18}/> Clip properties</button>
      {clip?.pattern && <button className="choice" disabled={hasLock} onClick={() => setSheet('edit-pattern')}><Piano size={18}/> Edit pattern</button>}
      <button className="choice" disabled={!clipTrack} onClick={() => {
        if(clipTrack){selectTrack(clipTrack.id);setSheet('track')}
      }}><SlidersHorizontal size={18}/> Track properties</button>
      <button className="choice" disabled={hasLock} onClick={() => setSheet('process')}><WandSparkles size={18}/> Effects, pitch & NAM</button>
      <button className="choice" onClick={() => setSheet('detect-tempo')}><AudioLines size={18}/> Detect tempo</button>
      <button className="choice" onClick={() => setSheet('analysis')}><AudioLines size={18}/> Audio to notes & stems</button>
      <button className="choice" onClick={openMixerFromSheet}><PanelRight size={18}/> Mixer & automation</button>
      <button className="choice" disabled={!bases.length || doc.tracks.length >= TRACK_LIMIT} onClick={() => setSheet('comp')}><Layers size={18}/> Comp with another take</button>
      </>}
      <button className="choice" disabled={busy||hasLock} onClick={()=>setSheet('slip')}><MoveHorizontal size={18}/> Slip audio</button>
      {multiple && <button className="choice" disabled={busy} onClick={()=>setSheet('glue')}><AudioLines size={18}/> Glue selected audio</button>}
      {multiple && <JoinPatterns state={state} selected={selectedIds} busy={busy} commit={async(next,id)=>{
        setMode('loading')
        try {
          await apply('join MIDI clips',next,false,false,[id])
          close()
        } finally { setMode('idle') }
      }}/>}
      {multiple && <button className="choice" disabled={!inside} onClick={() => { close(); change('split') }}>
        <Scissors size={18}/> Split at playhead
      </button>}
      <div className="mt-3 flex flex-wrap gap-2">
        {clipboard && <button className="action secondary grow" onClick={()=>setSheet('paste-to')}>Paste to tracks</button>}
        {([
          ['copy', 'Copy clips'], ['cut', 'Cut clips'], ['paste', 'Paste at playhead'], ['paste-new', 'Paste on new tracks'],
          ['earlier', 'Nudge earlier'], ['later', 'Nudge later'], ['align-start', 'Align starts to playhead'], ['align-end', 'Align ends to playhead'],
        ] as const).map(([action, label]) => <button key={action} className="action secondary grow"
          disabled={action.startsWith('paste') ? !clipboard : hasLock && action!=='copy'} onClick={() => { close(); void selectionEdit(action) }}>{label}</button>)}
      </div>
      <p className="mt-2 text-xs text-neutral-400">Nudge moves the selection {snap ? 'to the next grid line' : 'by 10 ms'}. The clipboard stays in this session.</p>
      <button className="choice" disabled={hasLock} onClick={chooseMoveTracks}><MoveHorizontal size={18}/> Move to tracks</button>
      <button className="choice" disabled={hasLock} onClick={() => { close(); change('move') }}><MoveHorizontal size={18}/> Move to playhead</button>
      {!multiple && <button className="choice" disabled={hasLock} onClick={()=>void extend('heal split')}><Scissors size={18}/> Join split to right</button>}
      <button className="choice" disabled={hasLock} onClick={()=>setSheet('repeat')}><CopyPlus size={18}/> Repeat clips</button>
      <button className="choice" disabled={hasLock} onClick={() => { close(); change('duplicate') }}> <CopyPlus size={18}/> Duplicate</button>
      <button className="choice" disabled={hasLock} onClick={() => { close(); change('delete') }}><Trash2 size={18}/> {multiple ? 'Delete selected clips' : 'Delete clip'}</button>
    </Sheet>}
    {placement && <Sheet title={moving?'Move to tracks':'Paste to tracks'} roomy={placement.rows.length>1} close={close}>
      {pastePoint&&(pastePoint.owner!==state||pastePoint.copy!==placement)?<p role="alert">The project or clipboard changed. Choose the paste location again.</p>:
      <PastePanel doc={doc} clipboard={placement} selected={trackIds} moving={!!moving} frame={moving?.start??pastePoint?.frame??editFrame} busy={busy} close={close}
        cursor={pastePoint&&{targets:pastePoint.targets,addTrack:()=>setSheet('add')}}
        rippleCursor={moving && ripple!=='off'?editFrame:undefined}
        commit={async (targets,at)=>{
          if(busy || history.isBusy() || activeWorkspace.current!==state || areas.length) throw Error('The selection changed. Choose destinations again.')
          if(moving && ripple!=='off')return reviewRipple(selectedIds,{action:'move',delta:at-moving.start,targets})
          const next=moving ? moveClipsTo(state,moving,moving.start,targets) : pasteClips(state,placement,at,targets)
          setMode('loading')
          try {
            const tracks=next.state.doc.tracks
            let added=doc.tracks.length
            const focus=targets.map(id=>id??tracks[added++].id)
            await apply(moving?'move to tracks':'paste to tracks',next.state,false,false,next.ids,undefined,undefined,focus)
            close()
          } finally {setMode('idle')}
        }}/>}
    </Sheet>}
    {sheet==='slip' && clip && <Sheet title="Slip audio" close={close}>
      <SlipSource state={state} ids={selectedIds} linked={linked} clip={clip} busy={busy} close={close}
        commit={async delta=>{await slipClip(clip.id,delta);close()}}/>
    </Sheet>}
    {sheet==='glue' && <Sheet title="Glue selected audio" close={close}>
      <GluePanel state={state} ids={selectedIds} budget={host.budget} busy={busy} close={close}
        apply={async(next,id)=>{
          if(busy || history.isBusy() || activeWorkspace.current!==state) throw Error('The workspace changed. Select the audio again.')
          setMode('loading')
          try{
            await apply('glue selected audio',next,false,false,[id])
            close()
          }finally{setMode('idle')}
        }}/>
    </Sheet>}
    {sheet === 'artist' && <Suspense fallback={<Sheet title="Artist" close={close}><p>Opening artist tools…</p></Sheet>}>
      <Artist onClose={close} listening={listeningSource(doc,reviewRevision,frame,
        (span,signal)=>host.render(state,signal,undefined,span),download,
        async next=>{await apply('listening feedback',{...state,doc:next});close()},
      )} timeline={duration ? { seconds:duration/RATE, jump:seconds => {
        if (!Number.isFinite(seconds) || seconds < 0 || seconds > duration/RATE) return
        seek(Math.round(seconds*RATE))
        close()
      }} : undefined}/>
    </Suspense>}
    {sheet === 'device' && <Sheet title="Device check" close={close}>
      <DeviceCheck host={host} current={state} offline={offline} save={download}/>
    </Sheet>}
    {sheet === 'collaboration' && <Sheet title="Private collaboration" close={close}>
      <Exchange current={state} host={host} frame={frame} save={download} busy={busy} budget={host.budget} install={async (next, open, reason, stay) => {
        await apply(open ? 'open' : reason ?? 'collaborate', next)
        if (open) { seek(0); select('') }
        if(!stay || (reason!=='review mix' && reason!=='review notes')) close()
      }}/>
    </Sheet>}
    {sheet==='screensets' && <Sheet title="Screensets" close={close}>
      <Screensets current={{...view,focus:focusTracks,theme:appearance.theme,scale,snap,musical,division,inspector,mixer:dock.open,height:dock.height,strips:mix}}
        recall={layout=>{
          if(layout.theme) appearance.change(layout.theme)
          zoom(layout.scale)
          setView({follow:layout.follow,enlargement:layout.enlargement})
          setSnap(layout.snap)
          setMusical(layout.musical)
          setDivision(layout.division)
          setMix(layout.strips)
          setFocusTracks(layout.focus??false)
          dock.restore(layout.mixer,layout.height)
          showInspector(layout.inspector)
          close()
        }}/>
      <ProjectView key={doc.id} current={{id:doc.id,scale,inspector,strips:mix,focus:focusTracks,
        location:{frame,...(!multiple && selected && {clip:selected})},
        folded:folded.filter(id=>doc.tracks.some(t=>t.id===id))}} recall={saved=>{
          if(busy || saved.id!==doc.id) return
          restoreLayout(saved)
          if(saved.location){
            const {frame:position,clip:id}=saved.location
            seek(Math.min(position,duration))
            revealPosition(n=>n+1)
            const available=id && findClip(doc,id)
            select(available?id:'')
            if(id && !available) report('Saved clip unavailable. Restored the layout and playhead.')
          }
          close()
        }}/>
      <WorkspaceTheme {...appearance}/>
    </Sheet>}
    {sheet === 'templates' && <Sheet title="Project templates" close={close}>
      <Templates host={host} current={state} start={async snapshot=>{
        if (!confirm('Open a new local project from this template? Your current workspace becomes the recovery copy.')) return
        // Restored media must never inherit a new blank project's sync preference.
        await apply('open',snapshot)
        seek(0)
        close()
      }}/>
    </Sheet>}
    {checkingTake && readJournal && <JournalRecovery read={readJournal} close={()=>checkTake(false)}/>}
    {relink && <RelinkPanel plan={relink.plan} cancel={()=>setRelink(undefined)} open={async snapshot=>{
      if (busy||activeWorkspace.current!==relink.workspace) throw Error('The workspace changed. Close recovery and reopen the archive.')
      if (hasProjectWork(doc)&&!confirm('Open this recovered copy? Your current project becomes the recovery copy.'))
        throw Error('Kept the current workspace. You can retry or close recovery.')
      await apply('open',snapshot)
      select('')
      seek(0)
      setRelink(undefined)
    }}/>}
    {sheet==='batch-import' && importReview.current && <Sheet title="Review audio import" close={close}>
      <ImportReview stage={importReview.current} tempoReview={checkTempo()} cancel={close} submit={async (staged,result)=>{
        if(busy||mode!=='idle') throw Error('Stop playback and finish saving before importing.')
        if(importReview.current!==staged) throw Error('This import has closed. Choose the files again.')
        await publishImport(staged.workspace,result,checkTempo())
        close()
      }}/>
    </Sheet>}
    {sheet==='switch' && <Sheet title="Switch projects" close={close}>
      <ProjectSwitcher host={host} current={state} closed={id=>songHistory.close(id,history)} library={()=>setSheet('versions')}
        activate={async(next,id)=>{
          if (history.isBusy() || busy || activeWorkspace.current!==state) throw Error('Wait for the current edit to finish.')
          await host.reserveWorkspace?.(state)
          await apply('open',next,false,true,undefined,undefined,undefined,undefined,{id})
          close()
        }}/>
    </Sheet>}
    {sheet === 'versions' && <Sheet title="Project library" close={close}>
      <Versions host={host} current={state} save={download} open={async (snapshot, connection, confirmedWorkspace) => {
        if (confirmedWorkspace && confirmedWorkspace!==state) throw Error('This workspace changed. Choose the version again.')
        if (hasProjectWork(doc) && !confirmedWorkspace && !confirm('Open this version? Your current workspace becomes the recovery copy.')) return false
        await apply('open',snapshot,false,false,undefined,undefined,connection)
        seek(0)
        select('')
        close()
        return true
      }}/>
    </Sheet>}
    {(sheet === 'markers' || sheet === 'named-marker' || sheet === 'region') && <Sheet title="Region/Marker Manager" close={close}>
      <MarkerManager doc={doc} frame={editFrame} opening={sheet} selection={regionSelection} busy={busy}
        install={next => apply('markers', { doc: next, media })} finish={close}
        jump={n => { seek(n); close() }} loop={span => { setRange({ ...span, mode: 'loop' }); seek(span.from); close() }}/>
    </Sheet>}
    {sheet === 'range' && <Sheet roomy title="Range, loop and punch" close={close}>
      <RangeSettings pausedLoop={pausedLoop} areas={areas} changeAreas={stageAreas} applyAreas={applyAreas} draw={mode=>{showInspector(false);setDrawRange(mode);close()}} render={renderRange}
        markers={doc.markers} saveRegion={async(span,name)=>{
          if(busy || history.isBusy() || activeWorkspace.current!==state)throw Error('The project changed. Reopen Range.')
          const result=saveEditRange(doc,span,name)
          await apply('save edit range',{doc:result.doc,media})
          return result.id
        }}
        selection={timeSelection} inside={containedClips} select={(span,ids)=>{
          setTimeSelection(span&&{...span,mode:'edit'})
          if(ids) selectClips(ids)
          close()
        }}
        linked={linked} edit={timeEdit} tracks={rangeTracks} locked={!!doc.desktop} busy={busy} active={range} clip={clip} frame={frame} duration={duration} apply={next => {
        setRange(next)
        if (next) seek(next.from)
        close()
      }}/>
    </Sheet>}
    {sheet==='hardware'&&<Sheet title="Hardware routing" close={close}>
      <HardwarePanel seek={!range&&duration?seek:undefined} thru={thru} doc={doc} current={rig.hardware} drafts={rig.drafts} lost={rig.lost} panic={()=>{thru.stop();rig.panic()}}
        apply={(value,used)=>{rig.replace(value,used);close();report(value?'Hardware routing active for this session.':'Hardware disconnected.')}}/>
    </Sheet>}
    {sheet==='tuner' && <Sheet title="Tuner" close={close}><Tuner route={inputRoute}/></Sheet>}
    {sheet === 'input' && <Sheet title="Input monitoring & latency" close={close}>
      <InputSettings routeLost={routeChanged} manualDelay={setOffset} clearDelay={()=>setOffset(0)}
        editPitch={!busy&&clip&&!clip.pattern&&!multiple&&!hasLock&&clip.length<=120*RATE
          ?()=>setSheet('pitch-from-input'):undefined} plan={{
        start:range?.mode==='punch'?range.from:frame,punchEnd:range?.mode==='punch'?range.to:undefined,
        tracks:doc.tracks.length,clips:doc.tracks.reduce((n,t)=>n+t.clips.length,0),
        bytes:host.budget-storageBytes(media),following:!!rig.hardware?.follow,
      }} lastRoute={lastRoute} passage={clip?{clip,source:media.get(clip.asset)!,cursor:frame}:undefined}
        input={inputRoute} change={route=>{setRouting(undefined);checkedRoute(undefined);setRoute(delays.restore(route,selectedOutput()?.id))}} arm={next => { arm(next); close() }} applied={reading => {
        try {
          const route=delays.apply(inputRoute,reading,selectedOutput()?.id)
          setRoute(current=>current===inputRoute?route:current)
          arm(undefined)
          close()
          report((rig.hardware?.follow?'MIDI clock cursor alignment will use ':'New takes on this input will shift earlier by ')+reading.samples+' samples. Disconnect the loopback before recording.')
        } catch(error) {close();fail(error)}
      }}>
        <TakeDestinations doc={doc} pair={splitInput} input={inputRoute} plan={routing} change={setRouting}/>
      </InputSettings>
    </Sheet>}
    {sheet === 'session' && <Sheet title="Session" close={close}>
      {ripple!=='off' && <button className="choice" onClick={()=>setSheet('ripple')}>Clip ripple · {rippleLabel}</button>}
      <form className="mb-4 flex gap-2" onSubmit={e => {
        e.preventDefault()
        const name = String(new FormData(e.currentTarget).get('name')).trim()
        if (name && name !== doc.name) update({ ...doc, name }, 'rename')
        close()
      }}>
        <input name="name" aria-label="Session name" autoComplete="off" required maxLength={80} defaultValue={doc.name} className="min-w-0 flex-1 rounded border border-zinc-600 bg-[#121212] px-2 select-text"/>
        <button className="action primary">Rename</button>
      </form>
      <button className="choice" onClick={()=>setSheet('switch')}><Layers size={18}/> Switch projects</button>
      <button className="choice" disabled={navigationBlocked} onClick={()=>setSheet('navigate')}>Navigate Workspace &amp; Clips</button>
      <button className="choice" onClick={()=>setSheet('add')}><Plus size={18}/> Create & recent versions</button>
      <button className="choice" onClick={() => setSheet('project')}><SlidersHorizontal size={19}/> Project Settings</button>
      <button className="choice" onClick={() => setSheet('custom')}>Custom Actions</button>
      <button className="choice" onClick={() => setSheet('toolbar')}>Toolbar Editor</button>
      <button className="choice" onClick={() => setSheet('history')}><Undo2 size={19}/> Undo History</button>
      <button className="choice" onClick={() => setSheet('tempo-map')}><AudioLines size={19}/> Tempo map</button>
      <button className="choice" onClick={() => setSheet('grid')}><Grid3x3 size={19}/> Grid settings</button>
      <button className="choice" onClick={() => setSheet('versions')}><HardDrive size={19}/> Project library & backup</button>
      <button className="choice" onClick={() => setSheet('collaboration')}><Users size={19}/> Private collaboration</button>
      <button className="choice" onClick={openMixerFromSheet}><PanelRight size={19}/> Mixer, metronome & recording</button>
      <button className="choice" onClick={() => setSheet('metronome')}><Grid3x3 size={19}/> Metronome settings</button>
      <button className="choice" onClick={()=>setSheet('starters')}><Piano size={18}/> Starter Library</button>
      <button className="choice" onClick={()=>setSheet('beats')}><Piano size={18}/> Beat library</button>
      <button className="choice" onClick={()=>setSheet('pads')}><AudioLines size={18}/> Sample pads</button>
      <button className="choice" onClick={()=>setSheet('chords')}><Piano size={18}/> Chord track</button>
      <PictureSettings key={doc.id} history={pictureHistory} selectedCount={picked.length} moveGroup={shiftWithPicture} project={doc.id} frame={frame} link={picture} set={linkPicture} close={close}/>
      <button className="choice" onClick={()=>setSheet('text-jobs')}><AudioLines size={18}/> {deviceTitle}</button>
      <button className="choice" onClick={()=>setSheet('cues')}><AudioLines size={18}/> Lyrics & captions</button>
      <button className="choice" disabled={!duration} onClick={()=>setSheet('balance')}><AudioLines size={18}/> Balance tracks</button>
      <button className="choice" onClick={()=>setSheet('screensets')}><PanelsRightBottom size={19}/> Screensets</button>
      <button className="choice" onClick={()=>setSheet('templates')}><HardDrive size={19}/> Project templates</button>
      <button className="choice" onClick={()=>setSheet('tuner')}><AudioLines size={19}/> Tuner</button>
      <button className="choice" onClick={openInputs}><Headphones size={19}/> Input monitoring & latency</button>
      <button className="choice" onClick={()=>setSheet('hardware')}><Piano size={19}/> Hardware routing</button>
      <button className="choice" onClick={() => zipPicker.current?.click()}><FolderOpen size={19}/> Open Studio ZIP</button>
      <button className="choice" onClick={() => setSheet('desktop')}><AudioLines size={19}/> Desktop overdub</button>
      <button className="choice" onClick={() => setSheet('markers')}><Flag size={19}/> Region/Marker Manager</button>
      <button className="choice" onClick={() => setSheet('device')}><BadgeCheck size={19}/> Device check</button>
      <button className="choice" onClick={() => setSheet('shortcuts')}>Keyboard shortcuts</button>
      <NewSession start={newSession}/>
      <button className="choice" onClick={() => void restorePrevious()}><Undo2 size={19}/> Restore previous workspace</button>
      <p className="mt-4 text-sm leading-6 text-zinc-400">{android ? 'This app' : 'This browser'} keeps your saved versions, the active workspace and one recovery copy before replacing a project or removing source audio. {android ? 'Uninstalling removes it.' : 'Clearing site data removes it.'} Switch projects keeps inactive songs on this device. Save a version before using New or Open to replace a song. Export a copy for backup. Keep Studio open during recording and wear headphones for overdubs.</p>
      <p className="mt-2 text-xs text-zinc-400">Session limits · 30 minutes · {TRACK_LIMIT} tracks · {host.budget < PROJECT_LIMIT ? '64 MiB of audio in this profile' : '1 GiB of audio'}</p>
    </Sheet>}
    {sheet === 'desktop-mix' && <Sheet title="Bring back desktop mix" close={close}>
      <p className="text-sm leading-6 text-zinc-300">In the desktop app, open Project Manager and choose Prepare for phone. Choose both files from that new folder here.</p>
      <form className="mt-4 flex flex-col gap-4 text-sm" onSubmit={event => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const project = data.get('project'), print = data.get('print')
        if (project instanceof File && print instanceof File) void bringBack(project, print)
      }}>
        <label>Collected session.osproj
          <input className="choice cursor-pointer" type="file" required name="project" accept=".osproj"/>
        </label>
        <label>StudioMix WAV
          <input className="choice cursor-pointer" type="file" required name="print" accept=".wav,audio/wav"/>
        </label>
        <p className="text-zinc-400">Your desktop edits play as one stereo track. Keep the desktop folder for full editing. Only the mix and timing data return to the project. The desktop file stays here.</p>
        <button className="action primary">Check files</button>
      </form>
    </Sheet>}
    {sheet === 'desktop' && <Sheet title="Desktop overdub" close={close}>
      <p className="text-sm leading-6 text-zinc-400">In desktop Project Manager, use Collect audio copy. Render the same project from time zero, including all instruments and effects. Keep the collected folder unchanged.</p>
      <form className="mt-4 flex flex-col gap-4 text-sm" onSubmit={event => {
        event.preventDefault()
        const files = new FormData(event.currentTarget)
        const original = files.get('project'), print = files.get('print')
        if (original instanceof File && print instanceof File) void load(original, true, print)
      }}>
        <label>Collected project · .osproj up to 8 MiB
          <input className="choice cursor-pointer" type="file" required name="project" aria-label="Collected project"/>
        </label>
        <label>Full mix · PCM WAV up to 30 minutes
          <input className="choice cursor-pointer" type="file" required name="print" aria-label="Full mix" accept=".wav,audio/wav"/>
        </label>
        <p className="text-zinc-400">Check that the mix matches. Studio locks it for playback and copies the supported tempo map and starting meter. The original project stays on desktop. Add new takes, then choose Return to desktop.</p>
        <button className="action primary">Start overdub</button>
      </form>
    </Sheet>}
    {sheet === 'properties' && clip && <Sheet roomy title="Clip properties" close={close}>
      <ClipProperties browseLanes={browseLanes} download={download} playhead={frame} doc={doc} media={media} budget={host.budget} clip={clip} save={async (next, reason, selectedLayer) => { await apply(reason,next,false,false,selectedLayer?[selectedLayer]:undefined);close() }}/>
    </Sheet>}
    {sheet === 'queue' && <Sheet roomy title="Render queue" close={close}>
      <Queue recovery={recoveryBlocked} state={state} draft={queueDraft} download={download}/>
    </Sheet>}
    {sheet==='mastering' && !recoveryBlocked && <Sheet title="Mastering" close={close}>
      <Mastering state={state} cursor={frame} save={download} decode={decodeAudio} apply={async next=>{await apply('mastering',{doc:next,media});close()}}/>
    </Sheet>}
    {(sheet==='share'||(sheet==='share-track'&&channel&&!printChannel))&&<Sheet title="Save as" close={close}>
      <SaveAs host={host} state={state} picture={picture} track={sheet==='share-track'?channel:undefined} save={download}/>
    </Sheet>}
    {sheet === 'render-range' && renderSpan && <Sheet roomy title="Export session" close={close}>
      {renderSpan.to > duration ? <p role="alert">The song changed. Select the range again.</p> :
        <RenderRange expanded queue={openQueue} doc={doc} selection={renderSpan} timeSelection selected={clip ? [...selectedIds] : []}
          save={(span, options) => void exportFile('mix', undefined, span, options)}/>}
    </Sheet>}
    {sheet === 'export' && <Sheet roomy title="Export session" close={close}>
      {doc.desktop && <>
        <button className="choice" disabled={doc.tracks.length < 2} onClick={() => returnPicker.current?.click()}><Download size={20}/> Return to desktop · ZIP</button>
        <p className="mt-2 mb-4 text-sm text-zinc-400">{doc.tracks.length < 2 ? 'Record or import a new take first.' :
          'Select the same collected .osproj to add new takes, excluding the print. Extract beside the original in a copy of its folder. Open the new .osproj on desktop.'}</p>
      </>}
      <button className="choice" onClick={() => void exportFile('mix')}><AudioLines size={20}/> Stereo mix · WAV</button>
      <p className="mt-2 mb-4 text-sm text-zinc-400">{clock(duration)} · 48 kHz, 16-bit · {audible} of {doc.tracks.length} tracks audible. {audible === 0 && 'This mix will be silent.'}</p>
      <button className="choice" onClick={()=>setSheet('share')}><Download size={20}/> Save as & share</button>
      <RenderRange queue={openQueue} doc={doc} selection={regionSelection} timeSelection={timeSelection?'edit':!!range} transport={timeSelection?range:undefined} selected={clip ? [...selectedIds] : []}
        save={(span, options) => void exportFile('mix', undefined, span, options)}/>
      <button className="choice" disabled={recoveryBlocked} onClick={()=>setSheet('mastering')}><AudioLines size={19}/> Mastering</button>
      {recoveryBlocked&&<p className="mb-3 text-sm text-amber-100">Finish recovering your take before mastering. You can still save an editable ZIP.</p>}
      <button className="choice" onClick={()=>openQueue()}><HardDrive size={19}/> Render queue</button>
      <NativeTransfer doc={doc} save={mapping=>void exportFile(mapping)}/>
      <button className="choice" disabled={!hasSessionMidi(doc)} onClick={() => void saveNotes()}><Piano size={20}/> Session notes · MIDI</button>
      <p className="mt-2 mb-4 text-sm text-zinc-400">Includes editable notes from all instrument clips, even on muted tracks. Audio and mixer effects stay out of the MIDI file.</p>
      {doc.tracks.some(t=>t.clips.some(c=>c.pattern?.notes.some(usesMembers)))&&
        <p className="mb-3 text-sm">MPE layers use separate logical ports. Route each to a lower-zone receiver. Keep an editable ZIP to reopen gestures here.</p>}
      {doc.buses?.map((bus,i)=>feedsGroup(doc,i) && <button key={i} className="choice"
        disabled={!groupMix(doc,i).tracks.some(t=>audibleTrack(doc,t,soloed))} onClick={()=>void exportFile('mix',i)}>
        <AudioLines size={18}/> Group {i+1} · {bus.name} · WAV
      </button>)}
      {doc.tracks.some(t => t.bus !== undefined || t.sends?.length) && <p className="mt-2 mb-4 text-sm text-zinc-400">Group exports include incoming groups, sends and downstream levels. A parent mix already includes its children. Use one level of the routing tree to avoid doubling them.</p>}
      <button className="choice" onClick={() => void exportFile('checked')}><FileArchive size={20}/> Checked backup · ZIP</button>
      <p className="my-2 text-sm leading-6 text-zinc-300">This version checks the audio and settings when you reopen. {doc.desktop ? 'Desktop-linked projects need an intact backup.' : 'To repair missing audio, keep an exact copy from another backup.'} The ZIP includes full takes and dry sources without encryption. For older versions use Editable project.</p>
      <button className="choice" onClick={() => void exportFile('archive')}><FileArchive size={20}/> Editable project · ZIP</button>
      <p className="mt-2 text-sm leading-6 text-zinc-400">Includes full takes, trimmed-out audio and dry sources for saved effects. Studio restores markers, regions, patterns, groups, balance, master, click and automation. Desktop opens the compatibility file with track and group mutes only. Muted clips can play. Use the desktop export for clip mutes and fades. Balance, automation and the web master stay in Studio. Export a stereo WAV to share the exact mix. {doc.desktop
        ? 'Reopen here to resume with the locked print. Keep your original desktop project separately.'
        : 'Reopen here for full editing. The compatibility file inside uses 120 BPM and 4/4 on desktop.'}</p>
      {!doc.desktop && <>
        <button className="choice mt-4" onClick={() => void exportFile('reference')}><FileArchive size={20}/> Desktop mix + tracks · ZIP</button>
        <p className="mt-2 text-sm leading-6 text-zinc-400">Extract and open OpenStudio-reference.osproj on desktop. The stereo mix plays first. Mute it before unmuting the editable audio tracks. The reference includes your effects and routing. Rebuild them when editing individual tracks. The ZIP includes source audio outside clip trims.</p>
        <button className="choice mt-4" onClick={() => void exportFile('desktop')}><FileArchive size={20}/> Desktop arrangement · ZIP</button>
        <p className="mt-2 text-sm leading-6 text-zinc-400">Extract and open the .osproj on desktop for your tempo map, starting meter and audio arrangement. Later time signatures stay in Studio. Includes full source audio, even outside trims. Instruments and rack effects are audio. Clip mutes, gain and fades transfer. Sliced curves are approximated. Track pan, polarity, record protection, assisted EQ and dynamics, master level, mute, mono and the nine new styles transfer. Reopen the original ZIP in Studio to recover the active mix including classic mastering, automation, groups and sends. Keep an editable ZIP for snapshots, instruments and dry sources.</p>
      </>}
      <button className="choice mt-4" onClick={() => setSheet('desktop-mix')}><Download size={20}/> Bring back desktop mix</button>
    </Sheet>}
  </main>
  {detached.child&&<LinkedMixer trackKey={trackKey} effects={openChannelEffects} child={detached.child} close={returnMixer} theme={appearance.props}
    doc={doc} channel={channel?.id} choose={selectTrack} update={update} live={live}
    valid={()=>activeWorkspace.current===state&&!history.isBusy()}
    blocked={!!sheet||!!relink||!!checkingTake||recoveryBlocked||busy&&!live||saving||!!painting||inspector||mix}/>}
  </>
}
