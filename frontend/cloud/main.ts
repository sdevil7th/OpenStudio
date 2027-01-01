import {readFileSync} from 'node:fs'
import {dispatch} from './engine'
import {vault} from './vault'
import {Pause,Retry} from '../web/sync/direct/transport'
import {MirrorFull} from '../web/sync/mirror'

// Fixed stdin/stdout protocol. Never forward raw exceptions, provider bodies,
// keys, account session capabilities or URLs to logs or command line arguments.
async function main(){
  try {
    const {root,key,command}=JSON.parse(readFileSync(0,'utf8'))
    const store=await vault(root,key)
    const data=await dispatch(store,command)
    return {ok:true,...data}
  } catch(error){
    const retry=error instanceof Retry
    return {ok:false,error:retry||error instanceof Pause||error instanceof MirrorFull ? error.message :
      'The cloud copy could not be verified. Check the recovery code, available space and project files.',
      ...(retry?{retry:Math.max(60000,error.delayMs)}:{})}
  }
}
const result=await main()
process.stdout.write(JSON.stringify(result),()=>process.exit(0))
