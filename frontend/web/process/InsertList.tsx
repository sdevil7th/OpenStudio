import { ArrowDown, ArrowUp, RotateCcw } from 'lucide-react'
import { Slider } from './Slider'
import { boundary, parallel, withoutNested, resetOrder, isDefault, moveInsert, names, setBypass, type Branch, type Chain, type Insert } from './chain'

export function InsertList({ chain, initial, visible, change }: {
  chain: Chain; initial: Chain; visible: Insert[]; change(next: Chain): void
}) {
  const bypassed = visible.filter(k => chain.bypassed.includes(k))
  const enabled = visible.filter(k => !chain.bypassed.includes(k))
  const { branch,nested } = chain
  const reset=resetOrder(chain,initial)
  const hidden=chain.bypassed.filter(k=>!visible.includes(k))
  const options: Insert[] = visible.filter(boundary)
  function controls(path:Branch, inner:boolean) {
    const endpoints=inner && branch
      ? options.slice(options.indexOf(branch.first),options.indexOf(branch.last)+1) : options
    function update(next:Branch) {
      change(inner?parallel(chain,branch,next):parallel(chain,next))
    }
    return <>
      <div className="fx-line flex-wrap">
        {(['first','last'] as const).map(edge => <label className="fx-endpoint" key={edge}>
          {inner ? edge==='first'?'Inner start':'Inner end' : edge==='first'?'Start at':'End at'}
          <select value={path[edge]} onChange={e=>{
            const key=e.currentTarget.value as Insert
            const other=edge==='first'?'last':'first'
            const crossed=edge==='first'?options.indexOf(key)>options.indexOf(path.last)
              :options.indexOf(key)<options.indexOf(path.first)
            update({...path,[edge]:key,...(crossed && {[other]:key})})
          }}>
            {endpoints.map(key=><option key={key} value={key} disabled={!inner && !!nested &&
              (edge==='first'?options.indexOf(key)>options.indexOf(nested.first)
                :options.indexOf(key)<options.indexOf(nested.last))}>{names[key]}</option>)}
          </select>
        </label>)}
      </div>
      <Slider name={inner?'Inner wet':'Parallel wet'} value={path.wet} min={0} max={100} unit="%"
        update={wet=>update({...path,wet})}/>
      <p>{inner?'Inside inner path':'In range'} · {visible.slice(visible.indexOf(path.first),visible.indexOf(path.last)+1)
        .filter(k=>enabled.includes(k)).map(k=>names[k]).join(' → ') || 'All bypassed'}</p>
    </>
  }
  return <div className="fx-inserts">
    <details>
      <summary>Signal order &amp; bypass · {enabled.length} of {visible.length} on</summary>
      <ol>
        {visible.map((key, index) => {
          const bypass = chain.bypassed.includes(key)
          const earlier=moveInsert(chain,key,-1,visible), later=moveInsert(chain,key,1,visible)
          return <li key={key}>
            <span className={bypass ? 'fx-skipped' : ''}>{index + 1}. {names[key]}</span>
            <button aria-label={'Bypass ' + names[key]} aria-pressed={bypass}
              onClick={() => change(setBypass(chain, key, !bypass))}>{bypass ? 'Bypassed' : 'On'}</button>
            <button aria-label={'Move ' + names[key] + ' earlier'} disabled={earlier===chain}
              onClick={() => change(earlier)}><ArrowUp size={16}/></button>
            <button aria-label={'Move ' + names[key] + ' later'} disabled={later===chain}
              onClick={() => change(later)}><ArrowDown size={16}/></button>
          </li>
        })}
      </ol>
      {nested && <p>Reordering must keep the inner path inside the outer range.</p>}
      <div className="fx-line flex-wrap">
        <button onClick={() => change({ ...chain, bypassed: enabled.length ? [...hidden,...visible] : hidden })}>
          {enabled.length ? 'Bypass all' : 'Enable all'}
        </button>
        <button disabled={reset===chain || isDefault(parallel(chain),initial)} onClick={() => change(reset)}>
          <RotateCcw size={14}/> Reset order &amp; bypass
        </button>
      </div>
    </details>
    <details>
      <summary>Parallel effects · {branch
        ? names[branch.first] + (branch.first === branch.last ? '' : ' → ' + names[branch.last]) + ' · ' + branch.wet + '% wet'
        : 'Off'}{nested && ' · Inner '+nested.wet+'% wet'}</summary>
      <button disabled={!!nested} aria-pressed={!!branch} onClick={() => change(parallel(chain, branch ? undefined :
        { first:'compressor', last:'compressor', wet:50 }))}>{branch ? 'Remove parallel path' : 'Add parallel path'}</button>
      {branch && <>
        {controls(branch,false)}
        <p>Blend the selected range with its input before the next effect. Moving inserts changes what falls inside the range.</p>
        {nested ? <div className="mt-3 rounded border border-sky-800 p-2">
          <b>Inner path</b>
          <p>The inner blend runs first. The outer range must contain it. Remove the inner path to move an insert across that boundary.</p>
          {controls(nested,true)}
          <button onClick={()=>change(withoutNested(chain))}>Remove inner path</button>
          <p>Two active blends support up to 1 minute of stereo or 2 minutes of mono. Older editors need a printed copy.</p>
        </div> : <button onClick={()=>change(parallel(chain,branch,{first:branch.last,last:branch.last,wet:50}))}>
          Add inner path
        </button>}
      </>}
    </details>
    <p aria-live="polite">{enabled.length ? enabled.map(key => names[key]).join(' → ') : 'All inserts bypassed'}
      {bypassed.length > 0 && enabled.length > 0 && ' · Bypassed ' + bypassed.map(key => names[key]).join(', ')}</p>
  </div>
}
