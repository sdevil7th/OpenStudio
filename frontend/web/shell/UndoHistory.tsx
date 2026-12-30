import { useState } from 'react'
import type { CommandManager } from '../../src/store/commands/CommandManager'

// Wait for each durable write. Never cross a document replacement as a
// side effect of moving through the current project's edit history.
export function UndoHistory({history,busy}:{history:CommandManager; busy:boolean}) {
  const [moving,setMoving]=useState(false)
  const [error,report]=useState('')
  const undo=history.getUndoStack(), redo=history.getRedoStack().reverse()
  const items=[...undo,...redo]
  const index=undo.length
  async function jump(target:number) {
    if (moving || busy) return
    report('')
    setMoving(true)
    try {
      for(let i=index; i!==target; i+=Math.sign(target-index)) {
        const forward=target>index
        const command=forward ? items[i] : items[i-1]
        const stack=forward ? history.getRedoStack() : history.getUndoStack()
        if(stack.at(-1)!==command || command.documentBoundary) throw Error('Use the main Undo or Redo button to switch projects.')
        if (!(forward ? history.redo() : history.undo()) || !await history.whenIdle())
          throw Error(history.getError() || 'Stopped at the last saved edit.')
      }
    } catch(e) { report(e instanceof Error ? e.message : 'Could not restore this edit.') }
    finally { setMoving(false) }
  }
  return <section className="space-y-2 text-sm" data-saving={moving}>
    <p className="text-neutral-400">Choose a state to undo or redo edits in this workspace. New edits replace the redo list.</p>
    {error && <p role="alert">{error}</p>}
    {Array.from({length:items.length+1},(_,i)=>{
      const item=items[i-1]
      const blocked=items.slice(Math.min(index,i),Math.max(index,i)).some(c=>c.documentBoundary)
      return <button key={i} className="choice" disabled={busy || moving || index===i || blocked}
        aria-current={index===i?'step':undefined} onClick={()=>void jump(i)}>
        <span className="shrink-0 font-mono text-xs">{i}</span>
        <span className="truncate capitalize">{item?.description ?? 'Earliest available state'}</span>
        <span className="ml-auto text-xs text-neutral-400">{index===i ? 'Current' : blocked ? 'Project change' :
          item ? new Date(item.timestamp).toLocaleTimeString() : ''}</span>
      </button>
    })}
  </section>
}
