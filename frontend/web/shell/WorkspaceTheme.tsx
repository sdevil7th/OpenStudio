import {useState,type CSSProperties} from 'react'

const key='openstudio.portable.appearance.v1'
export const original={surface:'studio',accent:'#0078d4',focus:false}
export type Appearance=typeof original

export function validAppearance(value:unknown):value is Appearance {
  const v=value as Appearance
  return !!v && Object.keys(v).length===3 && ['studio','slate','black'].includes(v.surface)
    && typeof v.accent==='string' && /^#[0-9a-f]{6}$/i.test(v.accent) && typeof v.focus==='boolean'
}
function read(){
  try {
    const v=JSON.parse(localStorage.getItem(key)??'null')
    if(validAppearance(v)) return v
  } catch { /* Storage is optional for the editor. */ }
  return original
}

function ink(hex:string){
  const [r,g,b]=[1,3,5].map(start=>{
    const c=parseInt(hex.slice(start,start+2),16)/255
    return c<=.04045?c/12.92:((c+.055)/1.055)**2.4
  })
  // Choose the higher contrast of black and white against the accent.
  return (.2126*r+.7152*g+.0722*b+.05)**2>1.05*.05?'#000':'#fff'
}

export function useAppearance(){
  const [theme,set]=useState<Appearance>(read)
  const [temporary,warn]=useState(false)
  function change(next:Appearance) {
    if(!validAppearance(next)) return
    set(next)
    try {localStorage.setItem(key,JSON.stringify(next));warn(false)}
    catch {warn(true)}
  }
  const style={'--primary-accent':theme.accent,'--primary-text':ink(theme.accent)} as CSSProperties
  return {theme,change,temporary,props:{style,'data-surface':theme.surface,'data-bold-focus':theme.focus}}
}

export function WorkspaceTheme({theme,change,temporary}:ReturnType<typeof useAppearance>){
  return <details className="mt-3 text-sm">
    <summary className="cursor-pointer py-3">Workspace theme</summary>
    <label className="choice">Surface
      <select className="min-w-0 flex-1 rounded bg-neutral-950 p-2" value={theme.surface}
        onChange={e=>change({...theme,surface:e.target.value})}>
        <option value="studio">OpenStudio</option>
        <option value="slate">Slate</option>
        <option value="black">Black</option>
      </select>
    </label>
    <label className="choice">Button accent
      <input type="color" className="h-10 flex-1" value={theme.accent}
        onChange={e=>change({...theme,accent:e.target.value})}/>
    </label>
    <label className="choice"><input type="checkbox" checked={theme.focus}
      onChange={e=>change({...theme,focus:e.target.checked})}/>Strong keyboard focus</label>
    <button className="action primary my-3" onClick={()=>change(original)}>Reset workspace theme</button>
    <p>Applies to this device. Save a screenset to recall these colors with a layout.</p>
    {temporary&&<p role="alert">Could not save the theme on this device. Changes last until you reload.</p>}
  </details>
}
