import kernel from './mixer.wasm?url'
import { analyzeKey, previewKey, type DuckInput } from './sidechain'

self.onmessage=async({data}:MessageEvent<{input:DuckInput;listen:boolean}>)=>{
  try{
    const response=await fetch(kernel)
    if(!response.ok) throw Error('Reopen Studio to refresh its offline files.')
    const wasm=await WebAssembly.compile(await response.arrayBuffer())
    if(data.listen){
      const preview=await previewKey(wasm,data.input)
      self.postMessage(preview,{transfer:[preview.left.buffer,preview.right.buffer]})
    }else self.postMessage(await analyzeKey(wasm,data.input))
  }catch(error){
    self.postMessage({error:error instanceof Error?error.message:'Could not analyze the key track.'})
  }
}
