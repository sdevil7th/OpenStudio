import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Fretboard, FretPages, StringPress } from './Fretboard'

function output() {
  const events: [string, ...number[]][] = []
  const sound = {
    play: (pitch: number, channel: number, velocity: number) => events.push(['on', channel, pitch, velocity]),
    release: (pitch: number, channel: number) => events.push(['off', channel, pitch]),
    bend: (channel: number, value: number) => events.push(['bend', channel, value]),
    velocity: 73,
  }
  return { sound, events }
}

describe('fretted performance', () => {
  it.each([
    { bass: false, open: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] },
    { bass: true, open: ['G2', 'D2', 'A1', 'E1'] },
  ])('offers standard tuning and one roving keyboard stop, bass=$bass', ({ bass, open }) => {
    const board = createElement(Fretboard, { ...output().sound, bass })
    const markup = renderToStaticMarkup(createElement(FretPages, { children: board }))
    open.forEach((note, i) => expect(markup).toContain(`aria-label="${note}, string ${i + 1}, open"`))
    expect(markup.match(/, open"/g)).toHaveLength(open.length)
    expect(markup.match(/tabindex="0"/gi)).toHaveLength(1)
    expect(markup).toContain(bass ? 'F1, string 4, fret 1' : 'F4, string 1, fret 1')
  })
  it('overlaps slides, ignores vertical drift and silences the final pitch only once', () => {
    const { sound, events } = output()
    const finger = new StringPress(sound, 6, 40)
    finger.drag(40, -5)
    finger.drag(41, 4)
    finger.drag(43, 5)
    finger.lift()
    finger.drag(47, 37)
    finger.lift()
    expect(events).toEqual([
      ['on', 6, 40, 73], ['on', 6, 41, 73], ['off', 6, 40],
      ['on', 6, 43, 73], ['off', 6, 41], ['off', 6, 43],
    ])
  })
  it('keeps unisons independent, limits both endpoints and recentres on cancellation', () => {
    const { sound, events } = output()
    const first = new StringPress(sound, 1, 64)
    const second = new StringPress(sound, 2, 64)
    first.drag(64, 44)
    first.drag(64, 600)
    second.drag(64, -44)
    first.lift()
    second.drag(64, 0)
    second.lift()
    expect(events).toEqual([
      ['on', 1, 64, 73], ['on', 2, 64, 73],
      ['bend', 1, 8191], ['bend', 2, -8192],
      ['off', 1, 64], ['bend', 1, 0], ['bend', 2, 0], ['off', 2, 64],
    ])
  })
})
