import {useEffect,useState} from 'react'
import {Player} from './player'
import {crc32,storedZip} from '../stream/containers'
import {writeMidi} from './midi'
import {factoryKit,kitFile,kitPresets} from './kit'
import {validatePattern,type Note,type Pattern} from './pattern'

// Original procedural rhythms. No bundled samples, third-party loops or URLs.
const packs=[
  {name:'Sparse',kick:2,snare:1,hat:5},
  {name:'Backbeat',kick:3,snare:2,hat:8},
  {name:'Straight',kick:4,snare:2,hat:8},
  {name:'Broken',kick:5,snare:3,hat:9},
  {name:'Rolling',kick:6,snare:3,hat:12},
  {name:'Off grid accents',kick:7,snare:4,hat:11},
]
function rhythm(style:typeof packs[number],starter:string,tempo:number,turn:number){
  const notes:Note[]=[]
  function sequence(pitch:number,hits:number,offset:number,velocity:number){
    for(let i=0;i<hits;i++){
      const step=(Math.floor(i*16/hits)+offset+turn)%16
      notes.push({step,pitch,length:1,velocity:step%4?velocity-18:velocity})
    }
  }
  sequence(36,style.kick,0,100)
  sequence(38,style.snare,4,94)
  sequence(42,style.hat,0,70)
  return validatePattern({version:1,voice:'drums',tempo,bars:1,starter,kit:factoryKit(starter),notes})
}
// Only the built-in patterns, current rotation and factory patch travel.
// No project tracks, recorded sounds, user presets or project text.
export async function beatPack(kit:string,tempo:number,turn:number){
  if(!Number.isInteger(turn)||turn<0||turn>15)throw Error('Invalid rotation.')
  const zip=storedZip()
  async function add(name:string,data:Blob){
    zip.append(name,data,crc32(new Uint8Array(await data.arrayBuffer())))
  }
  await add('OpenStudio-Drums.json',kitFile({starter:kit,kit:factoryKit(kit)}))
  await add('Readme.txt',new Blob([
    'OpenStudio · '+kit+' · '+tempo+' BPM · rotation '+turn+' of 16 steps\n',
    'Each folder contains one complete drum pattern and three separate parts. Use the full pattern or its parts.\n',
    'Open a MIDI file with Import MIDI. Choose Drums and load the included patch in the drum editor.\n',
    'These are the original local Beat library rhythms. MIDI files contain no audio samples.\n'
  ]))
  for(const style of packs){
    const p=rhythm(style,kit,tempo,turn)
    const path=style.name.replaceAll(' ','-')+'/'
    await add(path+'Pattern.mid',writeMidi(p))
    for(const [pitch,name] of [[36,'Kick'],[38,'Snare'],[42,'Hat']] as const){
      await add(path+name+'.mid',writeMidi({...p,notes:p.notes.filter(n=>n.pitch===pitch)}))
    }
  }
  return zip.finish()
}

export function BeatLibrary({tempo,insert,download}:{tempo:number;download:(blob:Blob,name:string)=>void|Promise<void>;insert:(name:string,data:Float32Array[],pattern:Pattern)=>Promise<void>}){
  const [player]=useState(()=>new Player())
  const [style,choose]=useState(packs[0])
  const [query,search]=useState('')
  const [turn,rotate]=useState(0)
  const [kit,load]=useState(kitPresets[0])
  const [active,play]=useState(-1)
  const [busy,wait]=useState(false)
  const [error,warn]=useState('')
  function stop(){player.stop();play(-1)}
  useEffect(()=>{
    const hide=()=>{if(document.hidden)stop()}
    document.addEventListener('visibilitychange',hide)
    return ()=>{document.removeEventListener('visibilitychange',hide);player.dispose()}
  },[player])
  const list=packs.filter(p=>p.name.toLowerCase().includes(query.trim().toLowerCase()))
  const pattern=rhythm(style,kit,tempo,turn)
  async function pack(){
    stop()
    warn('')
    wait(true)
    try{
      await download(await beatPack(kit,tempo,turn),'OpenStudio-Beats-'+kit+'.zip')
    }catch(e){
      warn(e instanceof Error?e.message:'Cannot save this beat pack.')
    }finally{wait(false)}
  }
  async function run(save:boolean){
    stop();warn('')
    try{
      if(save){
        wait(true)
        await insert(style.name+' · '+kit,[await player.render(pattern)],pattern)
      }else{
        play(0)
        await player.loop(pattern,play)
      }
    }catch(e){
      if(e instanceof DOMException&&e.name==='AbortError') return
      stop()
      warn(e instanceof Error?e.message:'This rhythm could not play.')
    }finally{wait(false)}
  }
  return <fieldset data-saving={busy} disabled={busy} className="grid min-w-0 gap-3 text-sm">
    <p>OpenStudio · Original step patterns with synthesized drums. No external samples. Each beat covers 16 sixteenth notes at {tempo} BPM.</p>
    <input className="h-11 rounded bg-neutral-950 px-2 select-text" aria-label="Search beats" placeholder="Search beats" value={query} onChange={e=>search(e.target.value)}/>
    <div className="grid grid-cols-2 gap-2">
      {list.map(p=><button className={'action '+(p===style?'primary':'secondary')} aria-pressed={p===style} key={p.name}
        onClick={()=>{stop();choose(p)}}>{p.name}</button>)}
    </div>
    {!list.length&&<p>No matching beats.</p>}
    <select className="h-11 rounded bg-neutral-800 px-2" aria-label="Beat kit" value={kit} onChange={e=>{stop();load(e.target.value)}}>
      {kitPresets.map(name=><option key={name}>{name}</option>)}
    </select>
    <strong>{style.name} · {pattern.notes.length} hits</strong>
    {[42,38,36].map((pitch,i)=><div className="flex items-center gap-px" key={pitch}>
      <span className="w-12 shrink-0 text-xs">{['Hat','Snare','Kick'][i]}</span>
      {Array.from({length:16},(_,n)=><i key={n} className={'h-4 flex-1 rounded-sm '+(active===n?'bg-white':pattern.notes.some(e=>e.step===n&&e.pitch===pitch)?'bg-sky-500':'bg-neutral-700')}/>)}
    </div>)}
    <label>Rotate · {turn} steps<input type="range" className="block h-10 w-full" min={0} max={15} value={turn}
      onChange={e=>{stop();rotate(+e.target.value)}}/></label>
    {error&&<p role="alert">{error}</p>}
    <button className="action secondary" onClick={()=>active<0?void run(false):stop()}>{active<0?'Preview beat':'Stop beat'}</button>
    <button className="action primary" onClick={()=>void run(true)}>Insert drum pattern</button>
    <details>
      <summary className="min-h-11 cursor-pointer">Offline beat pack</summary>
      <p>All six beats at {tempo} BPM with the selected rotation. Includes full MIDI patterns, separate kick, snare and hat parts, and the {kit} preset. No session audio.</p>
      <button className="choice" onClick={()=>void pack()}>Save beat pack · ZIP</button>
    </details>
    <p>Use Edit pattern to change individual hits or save a project template to reuse the beat.</p>
  </fieldset>
}
