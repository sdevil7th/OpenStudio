import type { Host } from '../host'
import type { Snapshot } from '../library'

export interface ExchangeProps {
  current: Snapshot
  host?:Pick<Host,'playback'|'stop'|'previewMix'>
  frame?:number
  save(blob:Blob, name:string):void | Promise<void>
  busy:boolean
  budget:number
  install(next:Snapshot,open:boolean,reason?:'review notes'|'review mix',stay?:boolean):Promise<void>
}
