import { useRef, useState } from 'react'

interface SliderProps {
  name: string; value: number; min: number; max: number; unit: string; step?: number
  numeric?: boolean|string
  update: (value: number) => void
}

export function Slider(props: SliderProps) {
  const { name, value, min, max, unit, step = 1, update, numeric } = props
  const range = <input aria-label={name} type="range" min={min} max={max} step={step} value={value}
    aria-valuetext={value + unit} onChange={e => update(e.currentTarget.valueAsNumber)} />
  if (numeric) return <div className="fx-control">
    <span>{name}</span>
    <span className="fx-value"><NumberField {...props}/>{unit}</span>
    {range}
  </div>
  return <label className="fx-control">
    <span>{name}</span><span className="fx-value" aria-hidden="true">{value > 0 && min < 0 ? '+' : ''}{value}{unit}</span>
    {range}
  </label>
}

// A 20 Hz sweep with 0.01 Hz precision cannot be set accurately on a
// phone-sized slider. Accept valid edits immediately to retire a stale wet
// render, keep a partial decimal while typing and revert on Escape.
function NumberField({name,min,max,step,value,update,numeric}: SliderProps) {
  const original = useRef(value)
  const [draft,setDraft] = useState<{text:string; valid:boolean}>()
  return <input aria-label={typeof numeric==='string'?numeric:name + ' value'} type="number" min={min} max={max} step={step}
    inputMode={min < 0 ? undefined : 'decimal'} value={draft?.text ?? value}
    aria-invalid={draft && !draft.valid} onBlur={() => setDraft(undefined)}
    onFocus={e => { original.current = value; e.currentTarget.select() }}
    onChange={e => {
      const input = e.currentTarget
      const valid = Number.isFinite(input.valueAsNumber) && input.validity.valid
      setDraft({text:input.value,valid})
      if (valid && value !== input.valueAsNumber) update(input.valueAsNumber)
    }}
    onKeyDown={e => {
      if (e.key !== 'Escape' && e.key !== 'Enter') return
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape' && original.current !== value) update(original.current)
      e.currentTarget.blur()
    }}/>
}
