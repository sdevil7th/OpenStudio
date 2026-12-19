import {createContext,useContext,useEffect,useId,useRef,useState,useSyncExternalStore,type ReactNode} from "react";
import {Button} from "./ui";
class HelpOwner {
 entries=new Map<string,{title:string;read:()=>ReactNode}>();private listeners=new Set<()=>void>();private revision=0;open=false;
 subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
 snapshot=()=>this.revision;
 private publish(){++this.revision;for(const listener of this.listeners)listener();}
 register(id:string,title:string,read:()=>ReactNode){this.entries.set(id,{title,read});this.publish();return()=>{this.entries.delete(id);this.publish();};}
 toggle=()=>{this.open=!this.open;this.publish();};
}
const HelpContext=createContext<HelpOwner|null>(null);
export function WorkflowHelpProvider({children}:{children:ReactNode}){const [owner]=useState(()=>new HelpOwner());return <HelpContext.Provider value={owner}>{children}</HelpContext.Provider>;}
export function WorkflowHelpButton(){const owner=useContext(HelpContext)!;useSyncExternalStore(owner.subscribe,owner.snapshot,owner.snapshot);return <Button size="sm" aria-expanded={owner.open} onClick={owner.toggle}>Help</Button>;}
export function WorkflowHelpPanel(){
 const owner=useContext(HelpContext)!;useSyncExternalStore(owner.subscribe,owner.snapshot,owner.snapshot);const panel=useRef<HTMLElement>(null);useEffect(()=>{if(owner.open)panel.current?.scrollIntoView({block:"nearest"});},[owner.open]);if(!owner.open)return null;
 const groups=new Map<string,Array<{id:string;content:ReactNode}>>();for(const [id,entry] of owner.entries){const items=groups.get(entry.title)??[];items.push({id,content:entry.read()});groups.set(entry.title,items);}
 return <aside ref={panel} aria-label="Editor help" className="max-h-72 space-y-4 overflow-y-auto rounded border border-daw-border bg-daw-dark p-4 text-xs leading-relaxed text-daw-text-secondary">{[...groups].map(([title,items])=><section key={title} className="space-y-2"><h3 className="font-medium text-daw-text">{title}</h3>{items.map(item=><p key={item.id}>{item.content}</p>)}</section>)}</aside>;
}
// In project editors explanations live in one Help panel, not between controls.
// Other consumers retain a local disclosure without a global registry.
export function WorkflowHelp({title,children}:{title:string;children:ReactNode}) {
 const owner=useContext(HelpContext),id=useId(),content=useRef(children);content.current=children;
 useEffect(()=>owner?.register(id,title,()=>content.current),[owner,id,title]);
 if(owner)return null;
 return <details className="rounded text-xs text-daw-text-secondary"><summary className="w-fit cursor-pointer rounded py-1 focus-visible:outline-2 focus-visible:outline-daw-accent">{title}</summary><div className="max-w-prose space-y-2 py-2 leading-relaxed">{children}</div></details>;
}
