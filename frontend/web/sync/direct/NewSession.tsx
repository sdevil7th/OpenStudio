import { useEffect, useState } from 'react'
import { Cloud, FilePlus2 } from 'lucide-react'
import { services } from '../companion'
import { readDefault } from './defaults'

export function NewSession({ start }: { start(localOnly: boolean): void }) {
  const [label, setLabel] = useState<string>()
  useEffect(() => {
    let active = true
    void readDefault().then(item => {
      if (active) setLabel(item ? services[item.auth.provider] : '')
    }).catch(() => { if (active) setLabel('') })
    return () => { active = false }
  }, [])
  if (label===undefined) return <button className="choice" disabled aria-busy="true">
    <FilePlus2 size={19}/> Checking new session storage…
  </button>
  return <>
    <button className="choice" onClick={() => start(!label)}>
      {label ? <Cloud size={19}/> : <FilePlus2 size={19}/>} New session{label && ' · ' + label}
    </button>
    {label && <button className="choice" onClick={() => start(true)}><FilePlus2 size={19}/> New local session</button>}
  </>
}
