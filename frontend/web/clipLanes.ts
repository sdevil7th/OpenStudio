import type { Clip, Track } from './session'

export const layerLimit=4

// Audio occupies [start, stop). Reuse the first free lane at a shared edge.
// Clip order is stable for simultaneous starts and never depends on zoom.
// Keep lane numbers out of project data so cuts, undo and re-import cannot
// leave holes, references to deleted clips or expensive idle voices.
export function clipLanes(items: readonly Pick<Clip,'start'|'length'>[]) {
  const until:number[]=[]
  let previous=0
  const lanes=items.map(c=>{
    if(c.start<previous) throw Error('Keep track clips in start order.')
    previous=c.start
    let lane=until.findIndex(stop=>stop<=c.start)
    if (lane<0) lane=until.length
    if (lane>=layerLimit) throw Error('Up to four clips can play together per track. Move one to another track.')
    until[lane]=c.start+c.length
    return lane
  })
  return {lanes,count:Math.max(1,until.length)}
}

export function checkPlacement(t:Pick<Track,'layers'|'clips'>,print=false) {
  if(t.layers!==undefined && (print || t.layers!==true))
    throw Error('Invalid track layering setting.')
  if(clipLanes(t.clips).count>1 && !t.layers)
    throw Error('This placement overlaps another clip. Choose Clip properties → Track layers to allow overlaps.')
}
