// A missing device means the original rack, including its exact seven-slot
// preset format. Keep control ranges, defaults and validation together.
export const defaults = {
  gate: { mode: 0, detector: 0, threshold: -40, attack: 1, hold: 50, release: 50, range: -80,
    hysteresis: 0, ratio: 2, knee: 6, lowCut: 20, highCut: 20000, mix: 100 },
  saturator: { type: 0, drive: 6, tone: 20000, lowCut: 20, output: -3, mix: 100 },
  modulation: { mode: 0, rate: 1, depth: 50, feedback: 0, mix: 50, voices: 2, shape: 0, spread: 50 },
  limiter: { threshold: -1, ceiling: 0, lookahead: 5, release: 100 },
}
export type Device = keyof typeof defaults
export type Devices = Partial<typeof defaults>
export const devices = Object.keys(defaults) as Device[]

export const modes = {
  gate: ['Gate', 'Downward expander'],
  detector: ['Peak', 'RMS'],
  saturator: ['Tape', 'Tube', 'Clip', 'Foldback'],
  modulation: ['Chorus', 'Flanger', 'Phaser'],
  shape: ['Sine', 'Triangle'],
}

type Range = readonly [number, number, number]
type Limits = { [K in Device]: Record<keyof (typeof defaults)[K], Range> }
const choices = (labels: string[]): Range => [0, labels.length - 1, 1]
const percent: Range = [0,100,1]
export const limits: Limits = {
  gate: {
    mode: choices(modes.gate), detector: choices(modes.detector), threshold: [-80,0,1],
    attack: [.01,50,.01], hold: [0,500,1], release: [5,2000,1], range: [-80,0,1],
    hysteresis: [0,20,.1], ratio: [1,10,.1], knee: [0,12,.1], lowCut: [20,2000,1],
    highCut: [200,20000,10], mix: percent,
  },
  saturator: { type: choices(modes.saturator), drive: [0,30,.1], tone: [200,20000,10],
    lowCut: [20,1000,1], output: [-12,0,.1], mix: percent },
  modulation: {
    mode: choices(modes.modulation), rate: [.01,20,.01], depth: percent, feedback: [-85,85,1],
    mix: percent, voices: [1,6,1], shape: choices(modes.shape), spread: percent,
  },
  limiter: { threshold: [-20,0,.1], ceiling: [-3,0,.1], lookahead: [0,20,.1], release: [10,500,1] },
}

export function checkDevices(rack: Record<string, unknown>) {
  for (const key of devices) {
    if (!(key in rack)) continue
    const value = rack[key] as Record<string,number>
    const bounds: [string,Range][] = Object.entries(limits[key])
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).length !== bounds.length || bounds.some(([k,[min,max,step]]) =>
          !Object.prototype.hasOwnProperty.call(value, k) || !Number.isFinite(value[k]) ||
          value[k] < min || value[k] > max || step === 1 && !Number.isInteger(value[k])))
      throw Error('Invalid OpenStudio ' + key + ' settings.')
  }
}
