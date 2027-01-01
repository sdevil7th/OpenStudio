import { end, FRAME_LIMIT, TRACK_LIMIT, PROJECT_LIMIT, RATE, storageBytes, validate, uid, colors, bounded, type Track, type Session, type Sound } from '../session'
import type { Snapshot } from '../library'
import { defaults, setMeter } from '../metronome/preferences'
import { canAdoptClock, songClock, songSlice, type SongClock, type Window } from './songClock'
import {controlsFor,expressionSlice} from './zoneImport'
import { sliceControls } from './expression'
import { noteLimit, type Control, atStep, patternFrames, stereoPattern, lanes, pitchName, validatePattern, voices, type Note, type Pattern, type Voice } from './pattern'
import {isStudioKit,studioKitPitches} from './studioKit'
import { drumPatch,checkPitch,importDrumHits,noteEnd, type MidiSong, type Part } from './midi'
import type { TimedSong } from './passage'
export { sessionMidi, hasSessionMidi } from './sessionMidi'

export interface ArrangementContext {
  state: Snapshot
  frame: number
  budget: number
  commit(snapshot: Snapshot, selected: string): Promise<void>
}

export interface Choice { index: number; voice: Voice; quantize?:boolean }
interface Segment { start: number; pattern: Pattern; key: string; offset:number; length:number }
interface Lane { name: string; segments: Segment[]; volume?:number }
export interface Sequence {
  clock?:SongClock
  lanes: Lane[]
  tempo: number
  tempoRounded: boolean
  bars: number
  adjusted: number
  divided: number
  clips: number
  bytes: number
  trailingRest: boolean
  sources: Map<string, Pattern>
}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message)
}

function empty(context: ArrangementContext, bars: number, tempo: number, tempoRounded: boolean,
  tracks: number, frames=atStep(tempo,bars*16)): Sequence {
  check(Number.isInteger(tracks) && tracks > 0, 'Choose a MIDI part.')
  check(context.state.doc.tracks.length + tracks <= TRACK_LIMIT, 'Not enough free tracks. Select fewer parts.')
  check(Number.isSafeInteger(bars) && bars > 0 && bars <= 4096, 'Choose a valid song length.')
  check(Number.isSafeInteger(context.frame) && context.frame >= 0 &&
    context.frame + frames <= FRAME_LIMIT, 'This placement exceeds 30 minutes. Move the playhead earlier or shorten the selection.')
  return { lanes: [], bars, tempo, tempoRounded, adjusted:0, divided:0, clips:0, bytes:0, trailingRest:false, sources:new Map() }
}

// Reduce the origin modulo the period of the rounding error. At an integral
// step duration, one immutable PCM source can represent every repetition.
function phase(tempo: number, step: number) {
  let a = RATE * 150, b = Math.round(tempo*10)
  while (b > 0) { const remainder = a % b; a = b; b = remainder }
  return step % (Math.round(tempo*10) / a)
}

function append(plan: Sequence, lane: Lane, step: number, voice: Voice, bars: Pattern['bars'], notes: Note[],
  patch?:Pick<Pattern,'starter'|'synth'|'kit'|'acoustic'|'studio'|'rhythm'>, controls?:Control[], slice?:ReturnType<typeof songSlice>) {
  const {starter,synth,kit,acoustic,studio,rhythm}=patch ?? {}
  check(plan.clips < 512, 'Too many clips. Import fewer parts or use a shorter file.')
  const origin = slice?.origin ?? phase(plan.tempo, step)
  const pattern = validatePattern({ version:1, voice, bars, notes, tempo:slice?.tempo ?? plan.tempo,
    ...(starter && {starter}), ...(synth && {synth}), ...(kit && {kit}), ...(acoustic && {acoustic}),
    ...(studio && {studio}), ...(rhythm && {rhythm}), ...(controls?.length && {controls}), ...(origin ? { origin } : {}) })
  const key = JSON.stringify(pattern)
  if (!plan.sources.has(key)) {
    plan.sources.set(key, pattern)
    plan.bytes += patternFrames(pattern) * Float32Array.BYTES_PER_ELEMENT * (stereoPattern(pattern) ? 2 : 1)
  }
  lane.segments.push({ start:slice?.start ?? atStep(plan.tempo, step), pattern, key,
    offset:slice?.offset ?? 0, length:slice?.length ?? patternFrames(pattern) })
  plan.clips++
}

function capacity(plan: Sequence, { state, budget }: ArrangementContext) {
  const used = state.doc.tracks.reduce((count,t) => count + t.clips.length, 0)
  check(plan.clips + used <= 512, 'The project would exceed 512 clips. Select fewer parts.')
  check(plan.bytes + storageBytes(state.media) <= Math.min(budget,PROJECT_LIMIT), 'Insufficient project audio space. Select fewer parts.')
}

// Build an entire starter as one insertion, sharing the same capacity and
// render checks as MIDI import. Match the desktop starting level of -5 dB.
export function patternGroup(context:ArrangementContext,patterns:Pattern[]) {
  const first=patterns[0]
  check(first,'Choose a starter with one or more parts.')
  const plan=empty(context,first.bars,first.tempo,false,patterns.length)
  for(const p of patterns){
    check(p.starter && p.bars===first.bars && p.tempo===first.tempo && p.notes.length,'Incomplete starter arrangement.')
    const lane:Lane={name:p.starter,segments:[],volume:10**(-5/20)}
    append(plan,lane,0,p.voice,p.bars,p.notes,p,p.controls)
    plan.lanes.push(lane)
  }
  capacity(plan,context)
  return plan
}

// Keep each mute with its open voice. A separate track would render the
// strokes in independent banks, bypassing StudioPerformance's choke.
const sharedPieces:Partial<Record<number,number>>={22:42,26:42,44:42,46:42,63:62,79:78,81:80}
const pieceNames:Partial<Record<number,string>>={42:'Hats',62:'High conga',78:'Cuica',80:'Triangle'}

export function repeatPattern(context: ArrangementContext, source: Pattern, count: number, splitDrums=false): Sequence {
  const pattern = validatePattern(source)
  check(pattern.notes.length, 'Add a note before repeating.')
  check(Number.isInteger(count) && count > 0 && count <= 512, 'Choose 1–512 repetitions.')
  check(!splitDrums || pattern.voice==='drums','Only drum patterns can split by piece.')
  // Every lane starts at the same rounded repetition boundary.
  const pitches=isStudioKit(pattern.starter)?studioKitPitches:lanes
  const grouped=(p:number)=>sharedPieces[p]??p
  const parts = splitDrums ? pitches.filter(p=>p===grouped(p)).map(p=>({
    name:pieceNames[p]??pitchName(p,true),
    controls:p===42 ? pattern.controls : undefined,
    notes:pattern.notes.filter(n=>grouped(n.pitch)===p),
  })).filter(part=>part.notes.length) : [{name:pattern.starter ?? voices[pattern.voice],notes:pattern.notes,controls:pattern.controls}]
  // A kit can retain CC4 after the last hat was removed. Keep those points
  // on the first occupied piece without creating a silent track.
  if (splitDrums && pattern.controls && !parts.some(part=>part.controls)) parts[0].controls=pattern.controls
  const result = empty(context, pattern.bars * count, pattern.tempo, false, parts.length)
  for (const {name,notes,controls} of parts) {
    const lane: Lane = {name, segments:[]}
    for (let i=0; i<count; ++i)
      append(result, lane, i * pattern.bars * 16, pattern.voice, pattern.bars, notes, pattern, controls)
    result.lanes.push(lane)
  }
  capacity(result, context)
  return result
}

// Quantize once in the file's timebase. Limit note expansion before allocation.
// A sustained note that cannot fit in one recipe is explicitly rearticulated.
function quantize(song: MidiSong, plan: Sequence, part: Part, choice: Choice, remaining: number, longHolds:boolean) {
  const {voice}=choice
  const steps=plan.clock?.windows.at(-1)?.stop ?? 16*song.bars
  if (voice==='drums') {
    const drums=importDrumHits(part.notes,song.ppq,0,steps,choice.quantize!==false,remaining,'Too many notes. Select fewer parts.')
    plan.adjusted+=drums.adjusted
    return drums.notes
  }
  const until = new Map<number,number>()
  const result: Note[] = []
  for (const event of part.notes) {
    const { pitch, velocity } = event
    checkPitch(voice,pitch)
    const start = event.start * 4 / song.ppq, finish = noteEnd(song,event,voice) * 4 / song.ppq
    let step = Math.min(steps - 1, Math.round(start))
    const stop = Math.max(step + 1, Math.round(finish))
    check(step >= (until.get(pitch) ?? 0), 'Notes overlap after snapping to sixteenths.')
    until.set(pitch, stop)
    if (start !== step || finish !== stop) ++plan.adjusted
    const attack=step
    while (step < stop) {
      check(result.length < remaining, 'Too many notes. Select fewer parts.')
      const length = longHolds ? stop-step : Math.min(stop-step,16)
      const trim=step+length===stop?event.releaseTrim:undefined
      result.push({ step, length, pitch, velocity,...(trim&&{releaseTrim:trim}),...expressionSlice(event.mpe,step-attack,length) })
      step += length
      if (step < stop) ++plan.divided
    }
  }
  return result.sort((a,b) => a.step - b.step || a.pitch - b.pitch)
}

function strikeCount(notes:Note[]) {
  return notes.reduce((count,n)=>count+1+(n.roll?.length??0),0)
}

// Dense MPE controller streams can reach the per-pattern gesture budget
// before the note budget. Count only the window, including its chased point.
function fits(active:Note[],start:number,stop:number,bars:Pattern['bars']){
  if(active.length>noteLimit(bars) || strikeCount(active)>noteLimit(bars)) return false
  let points=0
  for(const note of active) if(note.mpe){
    const from=Math.max(start,note.step)
    const length=Math.min(stop,note.step+note.length)-from
    points+=expressionSlice(note.mpe,from-note.step,length).mpe?.length??0
    if(points>1024) return false
  }
  return true
}

// Long MIDI excerpts can span eight bars. Subdivide dense passages only if needed. Long silent
// stretches become timeline gaps, never thousands of empty allocations.
function split(plan: Sequence, lane: Lane, voice: Voice, notes: Note[],longHolds:boolean,controls?:Control[]) {
  let cursor = 0
  const patch=drumPatch(voice,notes,controls)
  function emit(start: number, bars: Pattern['bars'], active: Note[]) {
    if (!active.length) return
    if (!fits(active,start,start+16*bars,bars)) {
      check(bars > 1, 'A single bar has more than 128 notes or 1,024 MPE points.')
      const half = bars === 8 ? 4 : bars === 4 ? 2 : 1
      const middle = start + half * 16
      emit(start, half, active.filter(n => n.step < middle))
      emit(middle, half, active.filter(n => n.step+n.length > middle))
      return
    }
    const events = active.map(note => {
      if (note.step < start) ++plan.divided
      const from = Math.max(note.step, start)
      const length=Math.min(start+16*bars,note.step+note.length)-from
      // A held note may span several clipped tempo windows. Only the
      // segment containing its final grid step owns the early release.
      const {releaseTrim,...rest}=note
      const last=from+length===note.step+note.length
      return {...rest,...(last&&releaseTrim&&{releaseTrim}),step:from-start,length,...expressionSlice(note.mpe,from-note.step,length)}
    })
    append(plan, lane, start, voice, bars, events, patch, sliceControls(controls,start,16*bars))
  }
  let carried: Note[] = []
  for (let bar=0; bar < plan.bars; ) {
    const left = plan.bars - bar
    const bars = longHolds && left>=8 ? 8 : left >= 4 ? 4 : left >= 2 ? 2 : 1
    const stop = (bar+bars)*16
    const active = carried
    while (cursor < notes.length && notes[cursor].step < stop) active.push(notes[cursor++])
    emit(bar * 16, bars, active)
    carried = active.filter(n => n.step + n.length > stop)
    bar += bars
  }
}

// A tempo boundary can bisect a sixteenth. Both sides then use a trimmed
// view of that step. Never stretch the PCM or restart the grid at the cut.
function splitWindows(plan:Sequence, lane:Lane, voice:Voice, notes:Note[], windows:Window[], controls?:Control[]) {
  const patch=drumPatch(voice,notes,controls)
  function emit(window:Window, start:number, stop:number, active:Note[]) {
    if (!active.length) return
    const width=stop-start
    const bars=width<=16 ? 1 : width<=32 ? 2 : width<=64 ? 4 : 8
    if (!fits(active,start,stop,bars)) {
      check(bars>1,'More than 128 notes or 1,024 MPE points in 16 steps. Thin out this part.')
      const middle=start+bars*8
      emit(window,start,middle,active.filter(n=>n.step<middle))
      emit(window,middle,stop,active.filter(n=>n.step+n.length>middle))
      return
    }
    const slice=songSlice(window,start,stop)
    const events=active.map(note=>{
      if (note.step<start || note.step===start && slice.offset>0) ++plan.divided
      const from=Math.max(note.step,start)
      const length=Math.min(stop,note.step+note.length)-from
      // A held note may span several clipped tempo windows. Only the
      // segment containing its final grid step owns the early release.
      const {releaseTrim,...rest}=note
      const last=from+length===note.step+note.length
      return {...rest,...(last&&releaseTrim&&{releaseTrim}),step:from-start,length,...expressionSlice(note.mpe,from-note.step,length)}
    })
    append(plan,lane,start,voice,bars,events,patch,sliceControls(controls,start,width),slice)
  }
  let carried:Note[]=[], cursor=0
  for (const window of windows) {
    for (let start=window.first;start<window.stop;start+=128) {
      const stop=Math.min(start+128,window.stop)
      carried=carried.filter(n=>n.step+n.length>start)
      while(cursor<notes.length && notes[cursor].step<stop) carried.push(notes[cursor++])
      emit(window,start,stop,carried)
    }
  }
}

export function arrangeSong(context: ArrangementContext, song: TimedSong, choices: Choice[], longHolds=false): Sequence {
  const clock=songClock(song,context.state.doc,context.frame)
  const plan = empty(context, song.bars, clock.tempo, clock.tempoRounded, choices.length,clock.frames)
  plan.clock=clock
  const seen = new Set<number>()
  let remaining = 512*128
  for (const choice of choices) {
    const {index,voice}=choice
    const part = song.parts[index]
    check(part && !seen.has(index), 'Choose each part at most once.')
    seen.add(index)
    const name=voices[voice]+' '+(plan.lanes.length + 1)+(part.layer?' · Layer '+part.layer:'')
    const lane: Lane = { name, segments:[] }
    try {
      const events = quantize(song, plan, part, choice, remaining,longHolds || !!clock.windows.length)
      remaining -= strikeCount(events)
      const source=song.useControls ? song.performance?.[controlsFor(part)] : undefined
      const controls=source?.filter(p=>(voice==='drums')===(p.lane==='hat') &&
        (song.sustain!==false || p.lane!=='damper'))
      if (clock.windows.length) splitWindows(plan,lane,voice,events,clock.windows,controls)
      else split(plan, lane, voice, events, longHolds,controls)
      check(lane.segments.length, 'No notes in this part.')
    } catch (e) {
      throw Error('Track ' + part.track + ', channel ' + part.channel + ' · ' + (e instanceof Error ? e.message : 'Invalid notes.'))
    }
    plan.lanes.push(lane)
  }
  // A final blank bar preserves an explicit MIDI end (including skipped
  // parts) without materializing the entire silent tail as PCM.
  const finish = clock.frames
  if (plan.lanes.every(lane => {
    const last = lane.segments.at(-1)!
    return last.start + last.length < finish
  })) {
    const first = plan.lanes[0]
    const tail=clock.windows.at(-1)
    const step=tail ? tail.stop-1 : (plan.bars-1)*16
    append(plan,first,step,first.segments[0].pattern.voice,1,[],undefined,undefined,
      tail ? songSlice(tail,step,tail.stop) : undefined)
    plan.trailingRest = true
  }
  capacity(plan, context)
  return plan
}

export async function materializeSequence(
  context: ArrangementContext, plan: Sequence, render: (pattern:Pattern) => Promise<Float32Array | Sound>,
  signal: AbortSignal, progress: (done:number, total:number) => void,
) {
  capacity(plan,context)
  const { state, frame } = context
  check(!plan.clock?.adopt || canAdoptClock(state.doc),'Project timing changed. Reopen the MIDI file to review this import.')
  const media = new Map(state.media)
  const assets = new Map<string,string>()
  for (const [key,pattern] of plan.sources) {
    signal.throwIfAborted()
    const frames = patternFrames(pattern), channels = stereoPattern(pattern) ? 2 : 1
    const samples = pattern.notes.length ? await render(pattern) :
      Array.from({length:channels}, () => new Float32Array(frames))
    signal.throwIfAborted()
    // Older standalone renderers return a single plane. The worker returns
    // a channel array and must always supply the full requested width.
    const legacy = samples instanceof Float32Array
    const sound = legacy ? [samples] : samples
    check(Array.isArray(sound) && (legacy || sound.length === channels), 'Incomplete instrument audio.')
    for (const plane of sound)
      check(plane instanceof Float32Array && plane.length === frames, 'Incomplete instrument audio.')
    const id = uid()
    media.set(id, bounded(sound,media))
    assets.set(key,id)
    progress(assets.size,plan.sources.size)
  }
  const tracks: Track[] = plan.lanes.map((lane, index) => ({
    id:uid(), name:lane.name, color:colors[(state.doc.tracks.length + index) % colors.length],
    muted:false, soloed:false, volume:lane.volume??1,
    clips:lane.segments.map(({start,key,pattern,length,offset}) => ({
      id:uid(), asset:assets.get(key)!, name:pattern.notes.length ? (pattern.starter ?? voices[pattern.voice]) : 'Rest', start:frame+start,
      length, offset, pattern,
    })),
  }))
  const doc: Session = { ...state.doc, tracks: [...state.doc.tracks, ...tracks] }
  if (plan.clock) {
    if (plan.clock.adopt) {
      const {meter,markers,meters}=plan.clock
      doc.tempo=plan.tempo
      if (meter.numerator!==4 || meter.denominator!==4)
        doc.metronome=setMeter(defaults,meter.numerator,meter.denominator)
      if (meters?.length) doc.meterMarkers=meters.map(m=>({...m,id:uid(),frame:frame+m.frame}))
      if (markers.length) doc.tempoMarkers=markers.map(m=>({...m,id:uid(),frame:frame+m.frame}))
    }
  } else if (!end(state.doc) && doc.tempo === undefined && !doc.tempoMarkers?.length) doc.tempo = plan.tempo
  validate(doc, media)
  signal.throwIfAborted()
  return { snapshot: {doc,media}, selected:tracks[0].clips[0].id }
}
