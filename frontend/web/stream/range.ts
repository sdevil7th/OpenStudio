// At 48 kHz, rounding seconds to five decimals stays within 0.24 frames.
// Converting the field back with Math.round always restores the exact frame.
export function rangeSeconds(frame: number) {
  return String(Number((frame / 48000).toFixed(5)))
}

export interface Span { from: number; to: number }
export interface Range extends Span { mode: 'loop' | 'punch' }
// Editing can be as short as one frame. Never hand a selection to transport.
export interface TimeSelection extends Span { mode: 'edit' }
export type TimelineRange = Range | TimeSelection

// UI, disk recovery and worklet share these integer endpoints. The loop
// stream uses a monotonically advancing cursor even when the playhead wraps.
export function checkSpan(span: Span, end: number) {
  if (!Number.isSafeInteger(span.from) || !Number.isSafeInteger(span.to) ||
      span.from < 0 || span.to > end || span.to - span.from < 12000)
    throw Error('Choose at least 250 ms within the song.')
}
export function projectFrame(span: Span | undefined, frame: number) {
  return span ? span.from + (frame - span.from) % (span.to - span.from) : frame
}
export function punchWindow(span: Span, correction: number) {
  return {
    cue: Math.max(0, span.from - 96000),
    first: span.from + correction,
    stop: span.to + correction,
  }
}

// A temporary punch can cover an existing loop, never play it during
// capture. Neither transport selection belongs to a saved project.
export interface TransportRanges { active?:Range; pausedLoop?:Range }

export function chooseRange(previous:TransportRanges,next?:Range):TransportRanges {
  if(!next)return {}
  if(next.mode==='loop')return {active:next}
  const loop=previous.active?.mode==='loop'?previous.active:previous.pausedLoop
  return {active:next,pausedLoop:loop}
}

export function finishPunch(previous:TransportRanges,punch:Range,duration:number):TransportRanges {
  if(previous.active!==punch || punch.mode!=='punch')return previous
  const loop=previous.pausedLoop
  if(loop?.mode==='loop' && loop.to<=duration && loop.from>=0 && loop.to-loop.from>=12000)
    return {active:loop}
  return {}
}
