import {useEffect,useRef,useState} from 'react'
import {Play,Star,X} from 'lucide-react'
import {starters} from './starters'
import {voices} from './pattern'

const storage='studio.sound-stars.v1'
const list=Object.entries(starters).sort(([,a],[,b])=>Number(!!b.studio)-Number(!!a.studio))
const categories=['All','Favorites','Studio voices',...new Set(list.map(([,s])=>s.studio?.category??s.family))]
function readStars(){
  try{
    const saved=JSON.parse(localStorage.getItem(storage)??'[]')
    if(Array.isArray(saved)) return new Set<string>(saved.filter(k=>typeof k==='string'&&Object.hasOwn(starters,k)))
  }catch{/* Private browsing can disable persistent preferences. */}
  return new Set<string>()
}
export function BrowseSounds({current,choose,close,preview}:{
  current?:string;choose(name:string):void;close():void;preview(name:string):Promise<void>
}){
  const [term,search]=useState('')
  const [category,filter]=useState('All')
  const [stars,setStars]=useState(readStars)
  const [issue,warn]=useState('')
  const ref=useRef<HTMLDialogElement>(null)
  const results=useRef<HTMLDivElement>(null)
  useEffect(()=>{const d=ref.current!;d.showModal();return()=>d.close()},[])
  useEffect(()=>{if(results.current)results.current.scrollTop=0},[term,category])
  function star(name:string){
    const next=new Set(stars)
    if(next.has(name)) next.delete(name)
    else next.add(name)
    setStars(next)
    try{localStorage.setItem(storage,JSON.stringify([...next]))}
    catch{warn('Favorites are temporary. Browser storage is unavailable.')}
  }
  const words=term.toLowerCase().trim().split(/\s+/)
  const found=list.filter(([key,s])=>{
    const group=s.studio?.category??s.family
    if (category!=='All' && category!==group && !(category==='Favorites'&&stars.has(key)) &&
        !(category==='Studio voices'&&s.studio)) return false
    const keywords=[key,group,s.studio?.description??voices[s.voice],
      key==='Driven electric'?'distorted distortion overdrive':'',key==='Tenor sax'?'saxophone':'']
      .join(' ').toLowerCase()
    return words.every(t=>keywords.includes(t))
  })
  return <dialog ref={ref} aria-label="Find a sound" className="sheet os-find m-auto rounded-lg border border-neutral-600 bg-neutral-900 p-3 text-white"
    onCancel={e=>{e.preventDefault();e.stopPropagation();close()}} onKeyDown={e=>e.stopPropagation()}>
    <header className="flex items-center justify-between"><strong>Instruments</strong>
      <button aria-label="Close sound browser" onClick={close}><X size={18}/></button></header>
    <input aria-label="Search sounds" className="w-full px-3" type="search" placeholder="Search keys, bass, drums…" value={term} onChange={e=>search(e.target.value)}/>
    <div className="my-2 flex gap-1 overflow-x-auto" role="group" aria-label="Instrument families">
      {categories.map(c=><button className="shrink-0" aria-pressed={category===c} key={c} onClick={()=>filter(c)}>{c}</button>)}
    </div>
    {issue&&<p role="alert">{issue}</p>}
    <div ref={results} className="os-sound-results">
      {!found.length&&<p role="status" className="py-4">No sounds here. Try another category or search.</p>}
      {found.map(([name,s])=><div key={name} className="os-sound-option">
        <button aria-label={'Preview '+name} onClick={()=>void preview(name).catch(()=>warn('Check your audio output.'))}><Play size={15}/></button>
        <button aria-label={'Choose '+name} aria-pressed={current===name} onClick={()=>choose(name)}>
          <span>{name}<small>{s.studio ? s.studio.category+' · '+s.studio.description : s.family+' · '+voices[s.voice]}</small></span>
        </button>
        <button aria-label={'Favorite '+name} aria-pressed={stars.has(name)} onClick={()=>star(name)}>
          <Star size={16} fill={stars.has(name)?'currentColor':'none'}/></button>
      </div>)}
    </div>
  </dialog>
}
