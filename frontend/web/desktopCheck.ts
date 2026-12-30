import type { PortableProject } from '../src/platform/project/portableProject'
import { PROJECT_MEDIA_FIELDS } from '../src/utils/projectMedia'
import { parseValidatedProject } from '../src/utils/projectValidation'
import {checkAssistedMix} from '../src/utils/assistedStrip'
import {checkFinish} from '../src/utils/masterFinish'

function invalidMedia():never {
  throw Error('This collected project contains an invalid media reference. Relink the media on desktop, then use Collect audio copy again.')
}

function record(value:unknown):value is Record<string,unknown> {
  return !!value && typeof value==='object' && !Array.isArray(value)
}

// Match Source/ProjectMedia.cpp safeRelative and mediaRoots. Names may use
// either separator. Do not walk unrelated plug-in strings or attempt file I/O.
function relative(value:unknown) {
  if(typeof value!=='string' || !value || value.length>32768 || value.startsWith('~') ||
      /[:<>"|?*\u0000-\u001f]/.test(value)) invalidMedia()
  for(const part of value.split(/[\\/]/)) {
    if(!part || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))
      invalidMedia()
  }
  return value
}

export function collectedMediaPaths(data:PortableProject['data']) {
  const paths=new Set<string>()
  const reference=(value:unknown)=>{
    if(typeof value==='string' && value && !value.startsWith('builtin:')) paths.add(relative(value))
  }
  function walk(value:unknown,depth=0) {
    if(depth>48) invalidMedia()
    if(Array.isArray(value)) {
      for(const child of value) walk(child,depth+1)
    } else if(record(value)) {
      for(const key of Object.keys(value)) {
        const child=value[key]
        if(child && typeof child==='object') walk(child,depth+1)
        else if(PROJECT_MEDIA_FIELDS.has(key)) reference(child)
      }
    }
  }
  for(const key of ['tracks','clipLauncher','stemSeparations','productionDocument']) walk(data[key])
  if(Array.isArray(data.aiGenerationHistory)) {
    for(const item of data.aiGenerationHistory) if(record(item)) {
      walk(item.artifact)
      if(record(item.params)) walk(item.params.source)
    }
  }
  reference(data.metronomeClickPath)
  reference(data.metronomeAccentPath)
  if(data.mediaOrigins!==undefined) {
    if(!Array.isArray(data.mediaOrigins) || data.mediaOrigins.length>10000) invalidMedia()
    for(const origin of data.mediaOrigins) {
      if(!record(origin) || typeof origin.original!=='string') invalidMedia()
      relative(origin.relative)
    }
  }
  return paths
}

// The desktop parser validates a throwaway tree. Never serialize that tree:
// normalization and JS number conversion could change private plug-in state.
// A validated path is a dependency, not evidence that a file exists.
export function checkDesktop(project:PortableProject) {
  const media=collectedMediaPaths(project.data).size
  // Desktop coerces this switch to a boolean when opening a project.
  // Do not admit malformed values such as "false" that defeat isolation.
  if(project.data.tracks.some(t=>t.soloSafe!==undefined && typeof t.soloSafe!=='boolean'))
    throw Error('Invalid desktop Solo Safe setting. Check track solos and save a new collected copy.')
  try { parseValidatedProject(project.json) }
  catch {
    throw Error('Desktop cannot open this project structure. Check routing, linked media and plug-in state on desktop, then make a new collected copy.')
  }
  // The desktop loader also checks these processors outside its general
  // schema. Validate the same active and recalled settings on an opaque
  // return, before producing a ZIP that the native app would refuse.
  const {masterFinish,tracks,mixerSnapshots}=project.data
  try {
    if(masterFinish!==undefined)checkFinish(masterFinish)
    for(const track of tracks)if(track.assistedMix!==undefined)checkAssistedMix(track.assistedMix)
    if(Array.isArray(mixerSnapshots))for(const snapshot of mixerSnapshots) {
      if(snapshot?.masterFinish!=null)checkFinish(snapshot.masterFinish)
      if(Array.isArray(snapshot?.tracks))for(const row of snapshot.tracks){
        if(row==null)throw Error('Missing snapshot channel')
        if(row.assistedMix!=null)checkAssistedMix(row.assistedMix)
      }
    }
  } catch {
    throw Error('Desktop cannot restore the saved balance or mastering settings. Check each mixer snapshot on desktop, then make a new collected copy.')
  }
  const stages=project.data.unavailableFXStages
  const unavailable=record(stages) && ['master','monitor'].some(key=>Array.isArray(stages[key]) && stages[key].length)
  return {media,unavailable}
}
