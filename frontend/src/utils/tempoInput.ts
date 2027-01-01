// Keep the project's starting tempo in desktop Project Settings units.
// Use the same validation for typed input, restored projects and the renderer.
export const tempoRange = { min: 20, max: 300, step: .1 } as const
export const tempoHelp = 'Choose a tempo of 20–300 BPM in steps of 0.1.'

export function validTempo(value: unknown): value is number {
  return typeof value === 'number' && value >= tempoRange.min && value <= tempoRange.max &&
    Number.isInteger(value * 10)
}

// Ignore double taps. A gap longer than the slowest supported beat starts
// a new phrase. Average at most six intervals, then quantize once.
export function tapTempo(history: number[], now: number): number | undefined {
  const last = history[history.length-1]
  if (last === undefined || now < last || now - last > 60000 / tempoRange.min) {
    history.splice(0, history.length, now)
    return
  }
  if (now - last < 60000 / tempoRange.max) return
  if (history.length >= 7) history.shift()
  history.push(now)
  return Math.round(600000 * (history.length - 1) / (now - history[0])) / 10
}
