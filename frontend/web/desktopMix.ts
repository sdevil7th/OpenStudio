import { readCollectedProject } from '../src/platform/project/portableProject'
import { phoneMixName } from '../src/platform/project/phoneMix'
import { desktopOverdub } from './archive'
import { decodeWav } from './longfiles/wav'
import type { Session } from './session'
import { RATE } from './session'

// A collected descriptor can contain private paths, plug-in settings and Undo
// history. Validate it locally. Only the print, timing and hash can enter sync.
export async function desktopMix(current: Session, project: File, wav: File, signal: AbortSignal) {
  if (!project.size || project.size > 8 * 1024 * 1024)
    throw Error('Choose the collected session.osproj up to 8 MiB.')
  const {data,endTime} = readCollectedProject(await project.text())
  signal.throwIfAborted()
  if (data.projectPersistentId !== current.id)
    throw Error('This mix belongs to another project. Open the matching Studio project first.')
  if (wav.name !== phoneMixName(current.id, data.savedAt))
    throw Error('Choose the StudioMix WAV from the same folder. Keep its original file name.')
  const source = await decodeWav(wav, signal, true)
  if (!source || source.planes.length !== 2) throw Error('Choose the prepared stereo WAV.')
  if (source.frames > Math.ceil((endTime + 3) * RATE) + 1)
    throw Error('The WAV is longer than this project and its effects tail. Check the collected folder.')
  const result = await desktopOverdub(project, source)
  signal.throwIfAborted()
  // Preserve the cloud destination and title. Do not apply the original bus or
  // master processing over audio which has already passed through the master.
  return {...result, doc: {...result.doc, id: current.id, name: current.name}}
}
