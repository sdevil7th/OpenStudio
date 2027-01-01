import { useState } from 'react'
import { Cable } from 'lucide-react'
import type { Session } from '../session'
import type { LiveStrips } from '../MixerStrips'
import { inputSupported } from '../instruments/controllerInput'
import { InputPanel } from './InputPanel'

export interface LearnTransport {
  busy:boolean; playing:boolean; duration:number; running:boolean; recording:boolean
  play():void; stop():void
}
export interface LearnProps {
  doc:Session; live?:LiveStrips; transport:LearnTransport; blocked:boolean
  update(next:Session,reason:string):void
}

// Mount only while explicitly open. Closing the inspector, changing projects
// or switching to a modal such as Instruments releases the port on this turn.
export function MidiLearn(props:LearnProps) {
  const [open,setOpen]=useState(false)
  const supported=inputSupported()
  return <section aria-label="Mixer MIDI Learn" className="my-2 rounded border border-neutral-700 bg-neutral-900 px-2">
    <button aria-label="MIDI Learn" className="text-choice flex w-full items-center gap-2" aria-expanded={open}
      onClick={()=>setOpen(!open)}><Cable size={16}/>MIDI Learn
      <span aria-hidden className="ml-auto text-neutral-400">{open?'Close':'Mixer & transport'}</span>
    </button>
    {open && (!supported?<p>This browser lacks Web MIDI. Use the mixer by touch or open Studio in a secure browser with MIDI input.</p>
      :props.blocked || props.transport.recording?<p>Finish this operation before connecting a controller.</p>
      :<InputPanel key={props.doc.id} {...props}/>)}
  </section>
}
