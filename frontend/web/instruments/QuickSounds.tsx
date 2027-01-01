import {useLayoutEffect,useRef,useState} from 'react'
import {AudioWaveform,ChevronLeft,ChevronRight,Drum,Guitar,Piano,type LucideIcon} from 'lucide-react'
import {voices,type Voice} from './pattern'

const icons: Record<Voice,LucideIcon> = {
  keys:Piano, pluck:Guitar, bass:AudioWaveform, drums:Drum, organ:Piano,
  lead:AudioWaveform, pad:AudioWaveform, bell:Drum,
}
const quick:Partial<Record<Voice,string>>={
  keys:'Concert grand', pluck:'Steel acoustic', drums:'Acoustic kit',
  bass:'Fingerstyle bass', pad:'Velvet horizon', lead:'Analogue lead',
}
const choices=Object.keys(voices) as Voice[]

// All eight shortcuts stay in the tab order. A compact strip shows four
// at once and pages with arrows, swipe, trackpad or focus navigation.
export function QuickSounds({voice,starter,choose}:{
  voice:Voice;starter?:string;choose:(id:Voice,starter?:string)=>void
}){
  const strip=useRef<HTMLDivElement>(null)
  const [start,atStart]=useState(true)
  const [end,atEnd]=useState(false)
  function edges(){
    const row=strip.current!
    // Scroll snapping may leave the 3 px edge padding outside the viewport.
    atStart(row.scrollLeft<=4)
    atEnd(row.scrollLeft+row.clientWidth>=row.scrollWidth-4)
  }
  function move(last:boolean){
    const row=strip.current!
    row.scrollLeft=last?row.scrollWidth:0
    edges()
  }
  useLayoutEffect(()=>{
    const row=strip.current!
    function reveal(){
      // A keyboard user may be paging without changing the active sound.
      const focus=row.querySelector(':focus-visible')
      const selected=focus??row.querySelector('[aria-pressed="true"]')
      if(selected)move(Array.from(row.children).indexOf(selected)>=4)
      else edges()
    }
    reveal()
    const observer=new ResizeObserver(reveal)
    observer.observe(row)
    return ()=>observer.disconnect()
  },[voice,starter])
  return <div className="os-quick" role="group" aria-label="Instrument sound">
    <button className="os-quick-nav" aria-label="Previous instrument shortcuts" disabled={start}
      onClick={()=>move(false)}><ChevronLeft size={18}/></button>
    <div className="os-voices" ref={strip} onScroll={edges}>
      {choices.map(id=>{
        const Icon=icons[id]
        return <button key={id} aria-pressed={voice===id && quick[id]===starter}
          onClick={()=>choose(id,quick[id])}>
          <Icon size={16} aria-hidden/>{voices[id]}
        </button>
      })}
    </div>
    <button className="os-quick-nav" aria-label="Next instrument shortcuts" disabled={end}
      onClick={()=>move(true)}><ChevronRight size={18}/></button>
  </div>
}
