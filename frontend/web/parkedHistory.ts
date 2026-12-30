import {CommandManager, type Command} from '../src/store/commands/CommandManager'
import type {Snapshot} from './library'
import {validate, type Session} from './session'

interface Step { from:Session; to:Session }
interface Entry {type:string;description:string;timestamp:number;doc:string}
interface Parked {doc:string;undo:Entry[];redo:Entry[]}

// A switch must never pin an old audio buffer, processor or grant through a
// command closure. Save only adjacent metadata edits over the very same sources.
// Slots are ephemeral. Closing a song or reloading retires its edit history.
export class ParkedHistory {
  private slots=new WeakMap<Command,{undo:string;redo:string}>()
  private steps=new WeakMap<Command,Step>()
  private parked=new Map<string,Parked>()
  track(command:Command,from:Snapshot,to:Snapshot){
    if(command.documentBoundary||from.doc.id!==to.doc.id||from.media.size!==to.media.size)return
    for(const [id,source] of from.media)if(to.media.get(id)!==source)return
    this.steps.set(command,{from:from.doc,to:to.doc})
  }
  boundary(command:Command,undo:string,redo:string){
    this.slots.set(command,{undo,redo})
  }
  close(id:string,manager?:CommandManager){
    this.parked.delete(id)
    if(!manager)return
    const retire=()=>{
      for(const side of ['undo','redo'] as const){
        const stack=side==='undo'?manager.getUndoStack():manager.getRedoStack()
        const boundary=stack.find(cmd=>this.slots.get(cmd)?.[side]===id)
        if(boundary)manager.retireDocumentBoundary(boundary)
      }
    }
    if(manager.isBusy())void manager.whenIdle().then(retire)
    else retire()
  }
  capture(manager:CommandManager,current:Session){
    if(manager.isBusy())return
    const doc=JSON.stringify(current)
    // At most four slots of 512k UTF-16 units, including the matching key.
    let budget=512*1024-doc.length
    if(budget<=0)return
    const side=(commands:Command[],undo:boolean)=>{
      const entries:Entry[]=[]
      let cursor=current
      for(const cmd of commands.reverse()){
        const step=this.steps.get(cmd)
        if(!step||cursor!==(undo?step.to:step.from))break
        cursor=undo?step.from:step.to
        const json=JSON.stringify(cursor)
        budget-=json.length
        if(budget<0)break
        entries.unshift({doc:json,type:cmd.type,description:cmd.description,timestamp:cmd.timestamp})
      }
      return entries
    }
    const undo=side(manager.getUndoStack(),true)
    const redo=side(manager.getRedoStack(),false)
    if(undo.length||redo.length)return {doc,undo,redo}
  }
  switch(park:string,previous:Parked|undefined,resume:string|undefined,current:Snapshot,
      publish:(snapshot:Snapshot)=>Promise<void>){
    const stored=resume?this.parked.get(resume):undefined
    if(resume)this.close(resume)
    if(previous)this.parked.set(park,previous)
    while(this.parked.size>4)this.close(this.parked.keys().next().value!)
    if(!stored||stored.doc!==JSON.stringify(current.doc))return
    const rebuild=(entries:Entry[],undo:boolean)=>{
      let cursor=current
      return [...entries].reverse().map(({doc,type,description,timestamp})=>{
        const other={doc:JSON.parse(doc) as Session,media:current.media}
        validate(other.doc,other.media)
        const [from,to]=undo?[other,cursor]:[cursor,other]
        const cmd:Command={type,description,timestamp,execute:()=>publish(to),undo:()=>publish(from)}
        this.track(cmd,from,to)
        cursor=other
        return cmd
      }).reverse()
    }
    // Storage is already committed. An invalid optional history must never
    // make the recovered project look as though it failed to open.
    try {return CommandManager.resumeEdits(30,rebuild(stored.undo,true),rebuild(stored.redo,false))}
    catch{return}
  }
}
