import type { TakeEnvelope } from './wave/take'
import {RecordingProgress,recordedSummary,storageWarning,type RecordedPrefix} from './recordingProgress'
import {countIn} from './metronome/countIn'
import {listen} from './hardware/listen'
import {tempoMap} from './metronome/tempoMap'
import {configure,outputs,pairCount,routes,type Hardware} from './hardware/routing'
import {Ensemble,leadFrames} from './hardware/transport'
import { OutputUnavailable, currentOutput, lostOutput, resumeOutput, selectedOutput } from './live/output'
import type { RenderOptions } from './render/plan'
import { requireCapability, type Capabilities } from '../src/platform/capabilities'
import { NativeInputError, protectCapture } from './nativeInput/guard'
import { android } from './android'
import { checkSpan, punchWindow, projectFrame, type Span } from './stream/range'
import type { Touch } from './stream/lanePlayer'
import type { Session } from './session'
import { levels } from './stream/liveMix'
import {spaceBeforeWrite} from './spaceBeforeWrite'
import { openTransport, exportMix } from './stream/host'
import { type Draft, type Library, type Snapshot } from './library'
import { type InputRoute, InputUnavailable, availableFrames, channelCount, patchPins, takeSlots, keepAwake, microphone, releaseInput, readyForInput, watchRecordingSpace } from './live/input'
import type { MonitorSetup } from './live/monitor'
import { delayFrames, verifyRate } from './live/delays'
import { watchInputStream, routeStatus, type RouteStatus } from './live/routeStatus'
import { CapturePackets, sealedDuration } from './live/capturePackets'
import { prepareClick } from './metronome/sounds'
import type { Setup } from './processor'
import { TRACK_LIMIT, BYTE_LIMIT, PROJECT_LIMIT, type DiskSound, FRAME_LIMIT, RATE, end, peaks, storageBytes, uid } from './session'
import worklet from './processor.ts?worker&url'
import kernel from './mixer.wasm?url'

import {mixerLoader} from './live/mixerLoader'
export const loadMixer=mixerLoader(kernel)
// A driver may never settle suspend(), even after all sources have been
// disconnected. Do not hold a finished take or an empty journal hostage.
async function suspendForReuse(context:AudioContext){
  let timer:ReturnType<typeof setTimeout>|undefined
  try{
    return await Promise.race([
      context.suspend().then(()=>true),
      new Promise<false>(resolve=>{timer=setTimeout(()=>resolve(false),500)}),
    ])
  }catch{return false}
  finally{clearTimeout(timer)}
}

export class JournalError extends Error {}
export interface Result { frame: number; take?: { draft: Draft; pcm: DiskSound; prefix:RecordedPrefix }; warning?: string }
export interface Callbacks {
  journaled?(prefix:RecordedPrefix):void
  envelope?:TakeEnvelope
  sampleCapture?:boolean
  dialogue?:boolean
  counting?(beats:number):void
  hardware?:Hardware
  sync?(message:string):void
  muted?(): void
  voicePeriod?(samples:number):void
  inputChanged?(): void
  checkedRoute?(status:RouteStatus):void
  finishing?(): void
  started(stop?: number): void
  position(frame: number, speed?:number): void
  peak(value: number): void
  meters?(peaks:Float32Array):void
}
export interface Host {
  readonly budget: number
  capabilities(): Capabilities
  open: Library['load']
  save: Library['save']
  reserveWorkspace?: Library['reserveWorkspace']
  backups: Library['backups']
  connect: Library['connect']
  previous: Library['previous']
  recoveryVersions: Library['recoveryVersions']
  version: Library['version']
  versions: Library['versions']
  openProjects: Library['openProjects']
  closeProject: Library['closeProject']
  peaks: typeof peaks
  playback(snapshot: Snapshot, start: number, cb: Callbacks, loop?: Span): Promise<Result>
  touchLane?(value:Touch):void
  playbackClick?(enabled:boolean):void
  previewMix?(doc:Session):void
  muteInput(): void
  bypassMonitor(dry:boolean):void
  capture(snapshot: Snapshot, start: number, cb: Callbacks, monitor?: MonitorSetup, punch?: Span, input?: InputRoute): Promise<Result>
  stop(reason?: string): void
  render(snapshot: Snapshot, signal?: AbortSignal, progress?: (fraction: number) => void, range?: Span, options?: RenderOptions): Promise<Blob>
}

export class BrowserHost implements Host {
  private context?: AudioContext
  private currentStop?: (reason?: string) => void
  private activeInput?: MessagePort
  private midi?:Ensemble
  private playbackMix?:{id:string;port:MessagePort;tracks:string[]}
  touchLane(value:Touch) {
    this.playbackMix?.port.postMessage({...value,type:'touch'})
  }
  playbackClick(enabled:boolean){this.playbackMix?.port.postMessage({type:'playback-click',enabled})}
  previewMix(doc:Session) {
    const active=this.playbackMix
    if (!active || active.id!==doc.id || active.tracks.length!==doc.tracks.length ||
        doc.tracks.some((t,i)=>t.id!==active.tracks[i])) return
    this.midi?.update(doc)
    active.port.postMessage({type:'levels',gains:levels(doc).gains})
  }
  muteInput() { this.activeInput?.postMessage('mute-input') }
  bypassMonitor(dry:boolean) { this.activeInput?.postMessage({type:'monitor-dry',dry}) }
  private safe=false
  private loaded = false
  constructor(private library: Library) {}
  capabilities(): Capabilities {
    const render = typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined'
    const playback = render && typeof AudioContext !== 'undefined' && typeof AudioWorkletNode !== 'undefined'
    return { open: true, save: true, peaks: true, playback, render,
      capture: playback && typeof navigator.mediaDevices?.getUserMedia === 'function' }
  }
  get budget() { return this.library.largeFiles ? PROJECT_LIMIT : BYTE_LIMIT }
  open = (options?:Parameters<Library['load']>[0]) => this.library.load(options)
  get backups() { return this.library.backups }
  connect = (code: string, snapshot: Snapshot) => this.library.connect(code, snapshot)
  previous = () => this.library.previous()
  recoveryVersions = () => this.library.recoveryVersions()
  openProjects = () => this.library.openProjects()
  closeProject = (id:string) => this.library.closeProject(id)
  versions: Library['versions'] = change => this.library.versions(change)
  version = (id: string) => this.library.version(id)
  reserveWorkspace: Library['reserveWorkspace'] = snapshot => this.library.reserveWorkspace(snapshot)
  save: Library['save'] = (...args) => this.library.save(...args)
  peaks = peaks
  playback = (data: Snapshot, start: number, cb: Callbacks, loop?: Span) => this.run(data, start, cb, false, undefined, loop)
  capture = (data: Snapshot, start: number, cb: Callbacks, monitor?: MonitorSetup, punch?: Span, input?: InputRoute) => this.run(data, start, cb, true, monitor, punch, input)
  stop(reason?: string) { this.currentStop?.(reason) }

  async render(snapshot: Snapshot, signal?: AbortSignal, progress?: (fraction: number) => void, range?: Span, options?: RenderOptions) {
    requireCapability(this.capabilities(), 'render')
    const wasm = await loadMixer(signal)
    return exportMix(snapshot, wasm, signal, progress, range, options)
  }

  private async run({ doc, media }: Snapshot, start: number, cb: Callbacks, record: boolean, monitor?: MonitorSetup, range?: Span, input?: InputRoute): Promise<Result> {
    requireCapability(this.capabilities(), record ? 'capture' : 'playback')
    const slots = record?takeSlots(input):1
    const channels=channelCount(input)
    if (record && doc.tracks.reduce((n, t) => n + t.clips.length, 0) + slots > 512)
      throw Error('This workspace reached the 512 clip limit. Start a new session before recording.')
    if (this.currentStop) throw Error('The transport is busy.')
    const following=record && !!cb.hardware?.follow
    if (range) checkSpan(range, end(doc))
    const loop = record ? undefined : range
    const punch = record ? range : undefined
    // Punch always starts at its in point. A loop can also begin at a
    // seek or paused cursor within the half-open playback range.
    if (range && (record || start < range.from || start >= range.to)) start = range.from
    const limit = record ? Math.min(FRAME_LIMIT, start + availableFrames(this.budget - storageBytes(media), input)) : end(doc)
    if ((punch && punch.to > limit) || limit <= start || (record && doc.tracks.length + slots > TRACK_LIMIT)) throw Error('No room at this position. Move the playhead or start a new session.')
    const correction = record ? delayFrames(input,selectedOutput()?.id) : 0
    const windowFrames = punch && punchWindow(punch, following?0:correction)
    const cue = windowFrames?.cue ?? start
    const sampleEnd=record && cb.sampleCapture && !punch ? start+RATE*30 : Infinity
    let stop = loop ? Number.MAX_SAFE_INTEGER : windowFrames?.stop ?? Math.min(limit,sampleEnd)
    if(cb.dialogue&&(!punch||monitor||following||slots!==1||cb.sampleCapture))
      throw Error('Use a single dry track and the internal clock for a dialogue take.')
    const draft: Draft = {
      channels,
      ...(cb.dialogue&&{dialogue:1 as const}),
      ...(slots>1 && {secondAsset:uid(),inputPins:patchPins(input?.patch)}),
      ...(slots>2 && {extraAssets:Array.from({length:slots-2},()=>uid())}),
      name: (cb.dialogue ? 'ADR take ' : punch ? 'Punch ' : 'Take ') + (doc.tracks.length + 1), start, asset: uid(), correction: punch || following ? 0 : correction,
      ...(following&&{speed:cb.hardware!.follow!.varispeed?'tape':'pitch'}) }
    const safe=record&&!!input?.safe
    if (this.context && (this.safe!==safe || this.context.state==='closed' || !currentOutput(this.context))) {
      const lost=lostOutput(this.context)
      if(this.context.state!=='closed') void this.context.close().catch(()=>{})
      this.context = undefined
      this.loaded = false
      if(lost){
        // A stale arm plan can also belong to a dry take. Do not proceed
        // with assignments captured before an idle output change.
        cb.inputChanged?.()
        if(record)throw Error('Playback output changed. Recheck routing, monitoring and delay before recording.')
      }
    }
    this.safe=safe
    const ctx = this.context ??= new AudioContext({ latencyHint: safe?'playback':'interactive', sampleRate: RATE })
    let restoreAudio:(()=>void)|undefined
    const journal = new RecordingProgress(cb.journaled)
    const cancel = new AbortController()
    let feed: Awaited<ReturnType<typeof openTransport>> | undefined
    let stream: MediaStream | undefined, node: AudioWorkletNode | undefined, source: MediaStreamAudioSourceNode | undefined
    let stopSpaceWatch:(()=>void)|undefined
    let releaseCapture: (() => void) | undefined
    let lease:ReturnType<typeof watchInputStream>|undefined
    let intakeClosed=false
    let draftOpen = false, cancelled = false, warning: string | undefined
    let timeout: number | undefined, routeCheck:number|undefined, writes = Promise.resolve()
    let interrupted = false
    function noteWarning(message?:string) {
      if(message&&!warning?.includes(message))warning=warning?warning+' '+message:message
    }
    let abortStart!: (error: unknown) => void
    const stopped = new Promise<never>((_, reject) => { abortStart = reject })
    let capturePosted=false
    function releaseRecordingInput() {
      lease?.close()
      releaseInput(stream)
      releaseCapture?.()
      if (capturePosted) {
        capturePosted=false
        try {window.OpenStudioFiles?.postMessage('capture-end')} catch { /* Activity detached. */ }
      }
    }
    this.currentStop = reason => {
      cancelled = true
      cancel.abort(reason ? Error(reason) : undefined)
      abortStart(cancel.signal.reason)
      // A strict journal transaction may still be waiting on disk. Release
      // the mic immediately but keep the transport busy until draft cleanup.
      // Running takes install their own Stop below to drain the worklet.
      releaseRecordingInput()
    }
    // Native and Web Audio notifications can be delivered after teardown,
    // including a queued processorerror after the next take has started.
    // Never forward a retired run's stop or mute to the current transport.
    let retired=false
    const stopRun=(reason?:string)=>{if(!retired)this.stop(reason)}
    const onInterrupt = () => stopRun('Input or playback was interrupted. Check the audio route.')
    // A default mic can switch sources without an ended event. Treat every
    // capture as route-sensitive, even an unmonitored, uncalibrated take.
    const watchRoute = record || !!(selectedOutput() || cb.hardware?.audio)
    let routeLost=false
    const invalidateRoute=()=>{
      if(retired||routeLost)return
      routeLost=true
      cb.inputChanged?.()
    }
    const routeFault=(error:unknown)=>error instanceof NativeInputError &&
      (error.reason==='route'||error.reason==='headphones')
    const loseInput = (reason:string,routeChanged=false) => {
      if(retired)return
      // Failed transfers and storage pressure say nothing about the user's
      // delay profile. Still invalidate it if a real route change follows.
      if(routeChanged)invalidateRoute()
      if(intakeClosed)return
      intakeClosed=true
      // The final packet can arrive after a user Stop. Preserve that warning
      // even when the transport is already waiting for its end message.
      if(record)noteWarning(reason)
      this.muteInput()
      stopRun(reason)
    }
    const onRouteChange = () => loseInput('Input or playback was interrupted. Check the audio route.',true)
    if (watchRoute) navigator.mediaDevices?.addEventListener('devicechange', onRouteChange)
    const checkOutput = () => { if (!currentOutput(ctx)) onRouteChange() }
    const onState = () => { if (ctx.state !== 'running') onRouteChange() }
    try {
      if (ctx.sampleRate !== RATE || !ctx.audioWorklet) throw Error('48 kHz AudioWorklet is unavailable in this browser.')
      // Resume within the user gesture. Prepare code in parallel, but never
      // open an input or connect a signal until the selected sink is ready.
      const deadline=window.setTimeout(()=>stopRun('Audio startup timed out. Check the output and try again.'),15000)
      let wasm:WebAssembly.Module
      try {
        const ready=Promise.all([resumeOutput(ctx),loadMixer(cancel.signal),
          this.loaded ? undefined : Promise.resolve().then(()=>ctx.audioWorklet.addModule(worklet))])
        const [,module]=await Promise.race([stopped,ready])
        cancel.signal.throwIfAborted()
        if(!currentOutput(ctx))throw new OutputUnavailable()
        if(!readyForInput(ctx))throw Error('Playback device changed. Check Hardware routing.')
        ctx.addEventListener('sinkchange', checkOutput)
        wasm=module
        this.loaded=true
      } catch(error) {
        if(error instanceof OutputUnavailable)invalidateRoute()
        // Retire this context even if registration succeeds after timeout.
        cancelled=true
        throw error
      } finally { clearTimeout(deadline) }
      const hardware=cb.hardware
      const patch=hardware && outputs(doc,hardware,pairCount(ctx))
      const count=patch?.count??2
      restoreAudio=configure(ctx,count)
      const split=patch && (count>2 || patch.silent.some(Boolean)) ? patch : undefined
      const live=!record || (!!split && !!doc.tracks.length)
      feed = await openTransport({ doc, media }, wasm, cue, stop, cancel.signal, loop,live)
      cancel.signal.throwIfAborted()
      if (record) {
        if (!navigator.mediaDevices?.getUserMedia) throw Error('Microphone unavailable. Use HTTPS or localhost.')
        const space=await spaceBeforeWrite('No recording started. Try again.',cancel.signal)
        cancel.signal.throwIfAborted()
        if(!currentOutput(ctx) || !readyForInput(ctx)){
          invalidateRoute()
          throw Error('Audio route changed. Recheck input, monitoring and delay before recording.')
        }
        const room = availableFrames(this.budget - storageBytes(media), input, space,following)
        if (punch ? punch.to - punch.from > room : room < RATE)
          throw Error('Insufficient device storage for a recoverable take. Free some space before recording.')
        if (!punch) stop = Math.min(stop, start + room)
        try {
          stream=await microphone(cancel.signal,input)
          cancel.signal.throwIfAborted()
          const track=stream.getAudioTracks()[0]
          lease=watchInputStream(stream,track,onRouteChange,input?.correction?.calibration?ctx:undefined)
          verifyRate(input,track,ctx)
        } catch(error) {
          // A cancelled or denied permission prompt isn't evidence of a
          // different input. A rejected grant or failed rate check is.
          if(error instanceof InputUnavailable || (stream&&!cancel.signal.aborted))invalidateRoute()
          throw error
        }
        try {
          releaseCapture=await protectCapture(!!monitor,cancel.signal,(reason,error)=>loseInput(reason,routeFault(error)))
        } catch(error) {
          if(routeFault(error))invalidateRoute()
          throw error
        }
        cancel.signal.throwIfAborted()
        if (!android) keepAwake(cancel.signal)
        if (android && window.OpenStudioFiles) {
          window.OpenStudioFiles.postMessage('capture-start')
          capturePosted=true
        }
        source = ctx.createMediaStreamSource(stream)
        await this.library.begin(draft)
        draftOpen = true
      }
      if (cancelled || document.hidden) throw Error('Transport cancelled. Keep this window in front.')
      if(hardware?.midi) this.midi=new Ensemble(routes(hardware),doc,cue,stop,loop,stopRun)
      const intro=record&&!following?countIn(doc,cue):undefined
      const setup: Setup = { intro, wasm, monitor, inputMode:input?.mode, inputPatch:input?.patch, pages: feed.pages, levels:live?{...levels(doc),split}:undefined,
        follow:hardware?.follow?{map:tempoMap(doc.tempo??120,doc.tempoMarkers),channels:count,varispeed:hardware.follow.varispeed,delay:correction}:undefined,
        lead:Math.max(this.midi?leadFrames:0,intro?.frames??0),clickPair:patch?.click,voices: [], start: cue, stop, record,
        captureFrom: windowFrames?.first, loop, clickEnabled:!!doc.click, click: !record || doc.click ? prepareClick(doc.tempo, doc.metronome, doc.tempoMarkers, doc.meterMarkers) : undefined }
      const processor = node = new AudioWorkletNode(ctx, 'studio-mixer', {
        numberOfInputs: record ? 1 : 0, numberOfOutputs: 1, outputChannelCount: [count],
        channelCount: input && input.mode !== 'mono' ? (input.patch?.width??2) : 1,
        channelCountMode: input && input.mode !== 'mono' ? 'max' : 'explicit', processorOptions: setup,
      })
      const follow=hardware?.follow && await Promise.race([stopped,listen(hardware.follow,ctx,processor.port,cancel.signal,
        stopRun,text=>{if(!retired)cb.sync?.(text)})])
      if (!record) this.playbackMix={id:doc.id,port:processor.port,tracks:doc.tracks.map(t=>t.id)}
      if (monitor) this.activeInput = processor.port
      const packets=record?new CapturePackets(channels,following,stop-(windowFrames?.first??start)):undefined
      const frame = await new Promise<number>(resolve => {
        let latest = start, stopping = false, speed=1, voiceTick=0
        this.currentStop = reason => {
          if (stopping) return
          stopping = true
          noteWarning(reason)
          if(this.midi?.finish(!!reason)===false) noteWarning('MIDI output reset failed. Check the external instrument.')
          processor.port.postMessage('stop')
          timeout = window.setTimeout(() => {
            warning ??= 'The audio engine was interrupted.'
            resolve(latest)
          }, 1200)
        }
        processor.onprocessorerror = onInterrupt
        const transferError='Recording transfer was interrupted. Only consecutive blocks were kept.'
        processor.port.onmessageerror=()=>record?loseInput(transferError):onInterrupt()
        processor.port.onmessage = ({ data }) => {
          if (retired) return
          if (data == null) return record?loseInput(transferError):onInterrupt()
          // The render graph can lose an input before MediaStream settings
          // or a devicechange event reflect it. Retire the route but keep
          // complete quanta already sent before that interruption.
          if (record && data.type==='end' && data.inputLost===true) invalidateRoute()
          if (record && (data.type==='position'||data.type==='end') &&
              (!Number.isSafeInteger(data.frame)||data.frame<cue||data.frame>stop)) {
            loseInput(transferError)
            if(data.type==='end')resolve(latest)
            return
          }
          if (data === 'page-consumed') feed?.consumed()
          else if (data.type==='motion' && !stopping) {
            speed=data.speed
            this.midi?.motion(ctx,data.sample,data.frame,speed)
          }
          else if (data.type === 'anchor' && !stopping) this.midi?.arm(ctx,data.sample)
          else if(data.type==='count-in'&&!stopping) cb.counting?.(data.beats)
          else if (data.type === 'monitor-muted') cb.muted?.()
          else if (data.type === 'end') {
            noteWarning(data.error)
            if(packets && !intakeClosed && !interrupted && !packets.complete(data.blocks)) noteWarning(transferError)
            resolve(data.frame)
          } else if (data.type === 'position') {
            if (!stopping) checkOutput()
            // Piggyback on existing positions, about 8 updates/s. Silence
            // clears the reading on the very next packet.
            if(monitor?.tuning && !stopping && (!data.voicedPeriod || ++voiceTick%4===0))
              cb.voicePeriod?.(data.voicedPeriod??0)
            if (data.peaks instanceof Float32Array) cb.meters?.(data.peaks)
            latest = data.frame
            cb.position(projectFrame(loop, punch ? Math.min(punch.to, latest) : latest),speed)
          } else if (data.type === 'pcm') {
            // Keep queued writes for packets already accepted. Do not append a
            // flushed tail from a changed source or skip over a transfer gap.
            if(intakeClosed || interrupted)return
            if(!lease?.valid() || !currentOutput(ctx))return onRouteChange()
            if(!packets?.accept(data))return loseInput(transferError)
            const buffer: Float32Array = data.buffer
            const left = buffer.slice(0, data.count)
            const right = data.rightOffset ? buffer.slice(data.rightOffset, data.rightOffset + data.count) : undefined
            const extra = channels>2 ? Array.from({length:channels-2},(_,i)=>{
              const start=(i+2)*data.rightOffset
              return buffer.slice(start,start+data.count)
            }) : undefined
            writes = writes.then(async () => {
              if (interrupted) return
              const timing=following?new Uint16Array(buffer.subarray(data.timingOffset,data.timingOffset+Math.ceil(data.count/128))):undefined
              try {
                const frames=await this.library.append(journal.blocks,timing
                  ? {audio:right?[left,right,...(extra??[])]:[left],timing}
                  : right?{left,right,...(extra && {extra})}:left)
                journal.committed(frames)
              } catch(error) {
                interrupted=true
                const cause=storageWarning(error)
                noteWarning(cause)
                stopRun(cause)
                return
              }
              processor.port.postMessage(buffer, [buffer.buffer])
              // Envelope and meter are independent of journal continuity.
              try {
                if (cb.envelope) cb.peak(cb.envelope.append(left,right,timing,extra))
                else {
                  let peak = 0
                  for (const value of left) peak = Math.max(Math.abs(value), peak)
                  if (right) for (const value of right) peak = Math.max(Math.abs(value), peak)
                  if(extra) for(const plane of extra) for(const value of plane) peak=Math.max(Math.abs(value),peak)
                  cb.peak(peak)
                }
              } catch { /* Keep recording even if a display fails. */ }
            }).catch(() => {
              interrupted = true
              const cause='Audio transfer was interrupted.'
              noteWarning(cause)
              stopRun(cause)
            })
          }
        }
        feed!.attach(processor.port,stopRun)
        ctx.addEventListener('statechange', onState)
        if (!currentOutput(ctx) || !readyForInput(ctx, stream) || (lease && !lease.valid())) {
          invalidateRoute()
          throw Error('Audio route changed before startup. Recheck the device and try again.')
        }
        const track=stream?.getAudioTracks()[0]
        if(track || count>2) {
          routeCheck=window.setInterval(()=>{
            if(!stopping && ((lease && !lease.valid()) || !currentOutput(ctx) || count>pairCount(ctx)*2)) onRouteChange()
          },500)
        }
        if (record) stopSpaceWatch=watchRecordingSpace(channels,()=>journal.prefix.frames,warning=>{
          if(!stopping) stopRun(warning)
        })
        const status=routeStatus(ctx.sampleRate,selectedOutput(),patch,input,track,ctx)
        source?.connect(processor)
        processor.connect(ctx.destination)
        cb.checkedRoute?.(status)
        cb.started(record ? punch?.to ?? stop : undefined)
        follow?.()
      })
      processor.onprocessorerror=null
      processor.port.onmessage = processor.port.onmessageerror = null
      // Stop can win the race with the last route poll. Check before closing
      // our own track, even when no final PCM packet was needed.
      if(record && !routeLost && (!lease?.valid() || !currentOutput(ctx))) {
        invalidateRoute()
        noteWarning('Input or playback was interrupted. Check the audio route.')
      }
      lease?.close()
      stopSpaceWatch?.()
      clearInterval(routeCheck)
      if(this.midi){
        const ok=!warning && frame===stop?await this.midi.drain():this.midi.finish(!!warning)
        if(!ok) noteWarning('MIDI output reset failed. Check the external instrument.')
      }
      source?.disconnect()
      node.disconnect()
      releaseInput(stream)
      if (record) cb.finishing?.()
      await writes
      if (record && journal.blocks) {
        journal.finish()
        if(interrupted)noteWarning('Only saved recording blocks were kept.')
        if (!punch && frame === stop && stop!==sampleEnd && !warning) warning = 'Reached the session recording limit.'
        const pcm = await this.library.recorded().catch(() => {
          throw new JournalError([warning,'Could not read the new take. Only the earlier project is available for export.',recordedSummary(journal.prefix)].filter(Boolean).join(' '))
        })
        if(!sealedDuration(pcm,channels,journal.prefix.frames))
          throw new JournalError('Recording duration changed during readback. The original journal is retained. '+recordedSummary(journal.prefix))
        return { frame: start + pcm.frames, take: { draft, pcm, prefix:journal.prefix }, warning }
      }
      if(record)noteWarning(interrupted?'No recording audio was saved.':'No audio was captured.')
      return { frame: projectFrame(loop, frame), warning }
    } finally {
      retired=true
      if (node) {
        node.onprocessorerror=null
        node.port.onmessage=node.port.onmessageerror=null
      }
      this.midi?.finish(true)
      if(cb.hardware?.follow) cb.sync?.('')
      this.midi=undefined
      this.activeInput = undefined
      this.playbackMix = undefined
      if (watchRoute) navigator.mediaDevices?.removeEventListener('devicechange', onRouteChange)
      clearTimeout(timeout)
      stopSpaceWatch?.()
      clearInterval(routeCheck)
      feed?.close()
      releaseRecordingInput()
      cancel.abort()
      ctx.removeEventListener('statechange', onState)
      ctx.removeEventListener('sinkchange', checkOutput)
      source?.disconnect()
      node?.disconnect()
      restoreAudio?.()
      node?.port.close()
      try {
        if (cancelled || routeLost || (ctx.state==='running' && !await suspendForReuse(ctx))) {
          if(this.context===ctx){
            this.context=undefined
            this.loaded=false
          }
          // Closing the old driver must not delay journal cleanup either.
          if(ctx.state!=='closed'){
            try{void ctx.close().catch(()=>{})}catch{/* Already detached. */}
          }
        }
        if (draftOpen && !journal.blocks) await this.library.discardEmptyDraft()
      } finally { this.currentStop = undefined }
    }
  }
}
