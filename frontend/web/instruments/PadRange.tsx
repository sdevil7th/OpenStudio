import type {PadRangeProps} from '../../src/components/builtin/StudioMotionPad'

export function PadRange({onValueChange,...props}:PadRangeProps) {
  return <input type="range" {...props} onChange={event=>onValueChange(event.currentTarget.valueAsNumber)}/>
}
