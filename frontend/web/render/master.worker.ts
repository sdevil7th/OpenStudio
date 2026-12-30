import {masterPrint} from './master'
self.onmessage=async({data})=>{
  try {
    const {wasm,state,style,amount,cursor,low,high,finish,delivery}=data
    const result=await masterPrint(wasm,state,style,amount,cursor,progress=>self.postMessage({progress}),low,high,finish,delivery)
    self.postMessage({result})
  } catch(e) {self.postMessage({error:e instanceof Error?e.message:'Could not render this mix.'})}
}
