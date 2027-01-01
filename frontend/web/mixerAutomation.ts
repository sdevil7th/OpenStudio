import { valueAt } from './mix'
import type { Span } from './stream/range'
import { FRAME_LIMIT, type Point } from './session'

export type Lane = 'automation' | 'panLine'
export const POINT_LIMIT = 128

export function movePoint(points: Point[], source: number, frame: number) {
  if (!Number.isSafeInteger(frame) || frame < 0 || frame > FRAME_LIMIT ||
      !points.some(p => p.frame === source) || points.some(p => p.frame === frame)) return points
  return points.map(p => p.frame === source ? { ...p, frame } : p).sort((a, b) => a.frame - b.frame)
}

// Shift envelope nodes by percentage points. A half-open range needs guard
// points on both sides of each cut so adjacent ramps and held tails stay put.
export function trimLane(points: Point[], lane: Lane, delta: number, range?: Span) {
  const unchanged = { points, limited: false, overflow: false }
  if (!delta || !Number.isFinite(delta) || !points.length) return unchanged
  const min = lane === 'panLine' ? -1 : 0
  let line = points
  if (range) {
    const { from, to } = range
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 ||
        to > FRAME_LIMIT || from >= to) return unchanged
    const nodes = new Map(points.map(p => [p.frame, p]))
    for (const frame of [from - 1, from, to - 1, to]) {
      if (frame >= 0 && !nodes.has(frame)) nodes.set(frame, { frame, gain: valueAt(points, frame) })
    }
    line = [...nodes.values()].sort((a, b) => a.frame - b.frame)
  }
  let limited = false, changed = false
  const next = line.map(p => {
    if (range && (p.frame < range.from || p.frame >= range.to)) return p
    const target = p.gain + delta / 100
    const gain = Math.min(1, Math.max(min, target))
    if (target !== gain) limited = true
    if (gain === p.gain) return p
    changed = true
    return { frame: p.frame, gain }
  })
  if (!changed) return { ...unchanged, limited }
  if (next.length > POINT_LIMIT) return { ...unchanged, overflow: true }
  return { points: next, limited, overflow: false }
}
