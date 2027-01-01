// CC0 controls from Source/BuiltInInstrumentFactoryPresets.h. The parity test
// checks every value. Studio models share the desktop bank and stereo image.
import { usesMembers } from './mpe'
import type { Pattern, Voice, StudioSettings } from './pattern'
import {studioVoices,type StudioVoice} from '../../src/data/studioVoices'

export type Starter = { family:string; voice:Voice; controls:number[]; studio?:StudioVoice }
export const starters: Record<string, Starter> = {
  'Round bass': { family:'Basic Synth', voice:'bass', controls:[4, 180, .55, 100, 850, .35, .38, .2] },
  'Soft pad': { family:'Basic Synth', voice:'pad', controls:[450, 600, .8, 1100, 2300, .45, .08, .5] },
  'Glass pluck': { family:'Basic Synth', voice:'pluck', controls:[2, 230, .12, 160, 6500, .8, 0, .65] },
  'Clear lead': { family:'Basic Synth', voice:'lead', controls:[8, 280, .75, 200, 5200, .68, .08, .4] },
  'Studio keys': { family:'Piano', voice:'keys', controls:[.58, .65, .42, 650, .28, .55, 0, 1] },
  'Felt sketch': { family:'Piano', voice:'keys', controls:[.32, .7, .2, 1000, .32, .6, 2, 1] },
  'Bright keys': { family:'Piano', voice:'keys', controls:[.8, .5, .65, 500, .18, .5, 1, 1] },
  'Clean pick': { family:'Clean Guitar', voice:'pluck', controls:[0, .63, .4, 240, 1, 2.4, 0, 0] },
  'Muted pulse': { family:'Clean Guitar', voice:'pluck', controls:[1, .5, .35, 120, 1, .8, .7, 0] },
  'Wide chorus': { family:'Clean Guitar', voice:'pluck', controls:[3, .58, .45, 350, 1, 3, 0, .22] },
  'Studio kit': { family:'Drums', voice:'drums', controls:[0, 0, .12, .75, .5, .65, 0, 1] },
  'Electronic kit': { family:'Drums', voice:'drums', controls:[2, -1, .05, .85, .7, .6, 0, 1] },
}
for (const studio of studioVoices) {
  const {name,role,family,model,colour,vibrato,glide,release,gain}=studio
  starters[name]={family,voice:role==='guitar'?'pluck':role,studio,
    controls:[model,colour,vibrato,glide,release,gain,'attack' in studio?studio.attack:0,0]}
}
export function factoryStudio(name:string):StudioSettings {
  const entry=Object.prototype.hasOwnProperty.call(starters,name)&&starters[name].studio
  if (!entry) throw Error('Choose a Studio voice first.')
  const {colour,vibrato,glide,release,gain}=entry
  return {colour,vibrato,glide,release,gain,...('attack' in entry&&{attack:entry.attack})}
}

// Use the same polyphonic setting for the grid, Play keys and printing.
// Per-note member bends must not turn a second finger into a glide target.
// A separate fret technique or a new take makes its own choice.
export function patternPlayback(pattern:Pattern):Pattern {
  const name=pattern.starter
  if (!name || !starters[name]?.studio || !pattern.notes.some(usesMembers)) return pattern
  const settings=pattern.studio??factoryStudio(name)
  return settings.glide>0 ? {...pattern,studio:{...settings,glide:0}} : pattern
}
