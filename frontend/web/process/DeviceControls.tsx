import { limits, modes, type Device, type Devices } from './devices'
import { Slider } from './Slider'
import { names } from './chain'

interface Props {
  device: Device
  rack: Devices
  mono: boolean
  update: (change: Devices) => void
  remove: () => void
}

export function DeviceControls({device,rack,mono,update,remove}: Props) {
  function controls<K extends Device>(key: K) {
    type Field = keyof (typeof limits)[K] & string
    const values = rack[key] as Record<Field,number>
    function change(field: Field, value: number) {
      update({ [key]:{ ...values, [field]:value } })
    }
    return {
      slider(field: Field, name: string, unit: string) {
        const [min,max,step] = limits[key][field] as readonly number[]
        return <Slider numeric name={name} value={values[field]} min={min} max={max} step={step}
          unit={unit} update={value => change(field,value)} />
      },
      choose(field: Field, name: string, choices: string[]) {
        return <label className="fx-choice">{name}
          <select aria-label={name} value={values[field]} onChange={e => change(field,Number(e.target.value))}>
            {choices.map((option,index) => <option key={option} value={index}>{option}</option>)}
          </select>
        </label>
      },
    }
  }
  function panel() {
    switch (device) {
      case 'gate': {
        const {choose,slider} = controls('gate')
        return <>
          {choose('mode','Gate mode',modes.gate)}
          {choose('detector','Gate detector',modes.detector)}
          {slider('threshold','Gate threshold',' dB')}
          {slider('range','Closed range',' dB')}
          {rack.gate!.mode === 0 ? <>
            {slider('hysteresis','Hysteresis',' dB')}
            {slider('hold','Hold',' ms')}
          </> : <>
            {slider('ratio','Expansion ratio','∶1')}
            {slider('knee','Soft knee',' dB')}
          </>}
          {slider('attack','Gate attack',' ms')}
          {slider('release','Gate release',' ms')}
          {slider('mix','Gate mix','%')}
          <details><summary>Detector filters</summary>
            <p>Filters affect detection only. Set both at the outer limits to bypass.</p>
            {slider('lowCut','Detector low cut',' Hz')}
            {slider('highCut','Detector high cut',' Hz')}
          </details>
        </>
      }
      case 'modulation': {
        const {choose,slider} = controls('modulation')
        const phaser = rack.modulation!.mode === 2
        return <>
          {choose('mode','Modulation mode',modes.modulation)}
          {choose('shape','LFO shape',modes.shape)}
          {slider('rate','Rate',' Hz')}
          {slider('depth','Depth','%')}
          {slider('feedback','Modulation feedback','%')}
          {slider('voices','Voices','')}
          {phaser && <p>{2 * rack.modulation!.voices} all-pass stages</p>}
          {mono ? <p>Stereo spread requires a stereo source.</p> : slider('spread','Stereo spread','%')}
          {slider('mix','Modulation mix','%')}
        </>
      }
      case 'saturator': {
        const {choose,slider} = controls('saturator')
        return <>
          {choose('type','Saturation type',modes.saturator)}
          {slider('drive','Saturation drive',' dB')}
          {slider('lowCut','Low cut',' Hz')}
          {slider('tone','Tone',' Hz')}
          {slider('output','Saturation output',' dB')}
          {slider('mix','Saturation mix','%')}
          <p>2× oversampling · tone and output affect the wet path.</p>
        </>
      }
      case 'limiter': {
        const {slider} = controls('limiter')
        return <>
          {slider('threshold','Limiter threshold',' dB')}
          {slider('ceiling','Ceiling',' dB')}
          {slider('lookahead','Lookahead',' ms')}
          {slider('release','Limiter release',' ms')}
          <p>Sample peaks only. Keep last to cap this clip before mixing.</p>
        </>
      }
    }
  }
  return <>
    {panel()}
    <button className="fx-remove" onClick={remove}>Remove {names[device]}</button>
  </>
}
