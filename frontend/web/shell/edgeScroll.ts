import { useLayoutEffect, useMemo, type RefObject } from 'react'

type ElementRef = RefObject<HTMLDivElement | null>

// The track header stays put while the timeline scrolls underneath it.
// A stationary pointer needs new preview positions even without pointermove.
export function useEdgeScroll(scroll: ElementRef, timeline: ElementRef) {
  const owner = useMemo(() => {
    let frame: number | undefined
    let current: { id: number; velocity: number; limit: number; advance(): void } | undefined
    let last = 0, fraction = 0
    function stop(id?: number) {
      if (id !== undefined && id !== current?.id) return
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = current = undefined
      fraction = 0
    }
    function step(time: number) {
      frame = undefined
      const el = scroll.current
      if (!current || !el || document.hidden) return stop()
      const amount = fraction + current.velocity * Math.min(40, Math.max(0, time - last)) / 1000
      last = time
      const delta = Math.trunc(amount)
      fraction = amount - delta
      if (delta) {
        const before = el.scrollLeft
        // Ghost clips may extend scrollWidth. Never use the preview itself
        // to grow the editable edge while the pointer is held stationary.
        if (delta>0 && before>=current.limit) return stop()
        el.scrollLeft = delta>0 ? Math.min(current.limit,before+delta) : before+delta
        if (el.scrollLeft === before) return stop()
        current.advance()
      }
      if (current) frame = requestAnimationFrame(step)
    }
    function move(id: number, x: number, advance: () => void) {
      const el = scroll.current, ruler = timeline.current
      if (!el || !ruler || current && current.id !== id) return
      const bounds = ruler.getBoundingClientRect()
      const left = bounds.left + el.scrollLeft
      const right = el.getBoundingClientRect().left + el.clientWidth
      const band = Math.min(40, (right - left) / 5)
      const distance = Math.min(x - left, right - x)
      if (band <= 0 || distance >= band) return stop()
      const velocity = (x - left < band ? -1 : 1) * (60 + 660 * (1 - Math.max(0, distance) / band) ** 2)
      current = { id, velocity, limit:Math.max(0,Math.floor(bounds.width-right+left)), advance }
      if (frame === undefined) {
        last = performance.now()
        frame = requestAnimationFrame(step)
      }
    }
    return { move, stop, world: (x: number) => x + (scroll.current?.scrollLeft ?? 0) }
  }, [scroll, timeline])
  useLayoutEffect(() => () => owner.stop(), [owner])
  return owner
}

export type EdgeScroll = ReturnType<typeof useEdgeScroll>
