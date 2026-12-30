import type {CommandManager} from '../../src/store/commands/CommandManager'
import {FRAME_LIMIT} from '../session'
import {linkMetadata,recall,remember,type PictureLink} from './pictureSync'

// Project history retains only a symbol and small placement descriptions.
// Closing a video or replacing the file must release the File immediately.
type Active={token:symbol;link?:PictureLink;history:CommandManager}
export type PictureMotion={token:symbol;delta:number;before:string;after:string}

function shift(link:PictureLink,delta:number){
  const at=link.at+delta
  if(!Number.isSafeInteger(at)||Math.abs(at)>FRAME_LIMIT||!delta)
    throw Error('Choose a nonzero shift within the timeline.')
  return {...link,at,...(link.segments&&{segments:link.segments.map(c=>({...c,at:c.at+delta}))})}
}
const signature=(link:PictureLink)=>JSON.stringify(linkMetadata(link))
export function planMotion(active:Active,delta:number):PictureMotion{
  const {link,token}=active
  if(!link?.length)throw Error('Wait for the local video to load.')
  return {token,delta,before:signature(link),after:signature(shift(link,delta))}
}

// The project write succeeds first. A later relink or independent picture
// edit detaches the picture from history, never a reason to block audio Undo.
export function applyMotion(active:Active,move:PictureMotion,project:string,undo:boolean,
  show:(next:PictureLink)=>void):string{
  const {link}=active
  const expected=undo?move.after:move.before
  if(!link||active.token!==move.token||signature(link)!==expected)
    return 'Audio moved. The picture changed separately and was left in place.'
  const next=shift(link,undo?-move.delta:move.delta)
  active.link=next
  active.history.clear()
  show(next)
  const saved=recall(project)
  if(!saved)return ''
  if(JSON.stringify(saved)!==expected)return 'Moved both here. Another saved picture link was left unchanged.'
  try{remember(project,next)}
  catch{return 'Moved both here. Device storage could not save the new picture position.'}
  return ''
}
