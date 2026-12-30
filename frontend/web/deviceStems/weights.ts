// Data-only page index, generated from the trusted originals. Never interpret
// a ZIP entry, pickle, operator or tensor shape supplied by the selected file.
export type Layout={file:string;size:number;pages:string[];tensors:Record<string,number[]>}
export type Progress=(fraction:number,stage:string)=>void
const pageBytes=4*1024*1024
export interface ModelSource {size:number;read(start:number,end:number):Promise<ArrayBuffer>}
export class Weights {
  private file:ModelSource
  readonly layout:Layout
  private cache=new Map<number,ArrayBuffer>()
  constructor(file:ModelSource,layout:Layout) {
    if (file.size!==layout.size) throw Error('Choose the verified '+layout.file+' checkpoint. File size differs.')
    this.file=file
    this.layout=layout
  }
  private async page(index:number) {
    let bytes=this.cache.get(index)
    if (!bytes) {
      bytes=await this.file.read(index*pageBytes,Math.min(this.file.size,(index+1)*pageBytes))
      const digest=await crypto.subtle.digest('SHA-256',bytes)
      const hex=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
      if (hex!==this.layout.pages[index]) throw Error('Checkpoint verification failed. Select the original '+this.layout.file+' file.')
      if (this.cache.size>=5) this.cache.delete(this.cache.keys().next().value!)
    }
    this.cache.delete(index)
    this.cache.set(index,bytes)
    return bytes
  }
  async verify(progress:Progress) {
    for(let i=0;i<this.layout.pages.length;i++) {
      await this.page(i)
      progress((i+1)/this.layout.pages.length,'Verifying checkpoint')
    }
  }
  async tensor(name:string) {
    const [offset,...shape]=this.layout.tensors[name]
    const length=shape.reduce((a,b)=>a*b,1)
    const page=Math.floor(offset/pageBytes),start=offset%pageBytes
    if(start+length*4<=pageBytes) return new Float32Array(await this.page(page),start,length)
    const out=new Float32Array(length)
    for(let at=offset;at<offset+length*4;) {
      const part=await this.page(Math.floor(at/pageBytes))
      const count=Math.min(offset+length*4-at,part.byteLength-at%pageBytes)
      out.set(new Float32Array(part,at%pageBytes,count/4),(at-offset)/4)
      at+=count
    }
    return out
  }
}
