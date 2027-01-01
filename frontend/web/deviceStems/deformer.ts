import { channels, type Choice } from './catalog'
import { attention, mlp, Parameters } from './attention'
import { encode, time, up } from './bands'
import { GPU } from './gpu'
import { spectrum, type Stereo } from './spectrum'
import type { Weights, Progress } from './weights'

const bins=186, slots=12
async function expand(g:GPU,model:Weights,x:GPUBuffer,c:number) {
  const w=await Parameters.load(g,model,'bottleneck.expand.')
  const embed=g.upload(await model.tensor('bottleneck.embed'))
  const bank=Array.from({length:slots},()=>g.alloc(bins*time*c))
  for(let start=0;start<bins;start+=6) {
    const rows=Math.min(6,bins-start)*time
    const packed=g.temp(rows*slots*c)
    g.product(x,w.get('weight'),packed,rows,c,c*slots,{bias:w.get('bias'),input:start*time*c})
    for(let j=0;j<slots;j++) {
      g.map([packed,embed],bank[j],rows*c,`
        let d=p.x+i%${c}u;
        y[i+p.y]=s0[i/${c}u*${slots*c}u+d]+s1[d];`,[j*c,start*time*c])
    }
    g.free(packed)
    if(start%24===0) await g.wait()
  }
  await g.wait()
  w.release()
  embed.destroy()
  x.destroy()
  g.trim()
  return bank
}

// Gather one complete attention sequence across all twelve physical
// buffers. The other spatial axis is independent. Reuse each slice in place.
async function block(g:GPU,model:Weights,bank:GPUBuffer[],layer:number,c:number,stage:(x:number)=>void) {
  const w=await Parameters.load(g,model,'bottleneck.blocks.'+layer+'.')
  for(const frequency of [false,true]) {
    const size=frequency?bins:time
    const count=frequency?time:bins
    const strip=g.temp(size*c*slots)
    const addr=`let at=(i/${c}u*${time}u+p.x)*${c}u+i%${c}u;`
    for(let row=0;row<count;row++) {
      for(let j=0;j<slots;j++) {
        if(frequency) g.map([bank[j]],strip,c*size,addr+'y[i+p.y]=s0[at];',[row,j*c*size])
        else g.copy(bank[j],row*c*size,strip,j*c*size,c*size)
      }
      attention(g,w,frequency?'freq_attn.':'time_attn.',strip,c,size,slots,1)
      if(frequency) mlp(g,w,strip,size*slots,c)
      for(let j=0;j<slots;j++) {
        if(frequency) g.map([strip],bank[j],c*size,addr+'y[at]=s0[i+p.y];',[row,j*c*size])
        else g.copy(strip,j*c*size,bank[j],row*c*size,c*size)
      }
      if(row%4===0) {
        await g.wait()
        if(row%16===0) stage((Number(frequency)+row/count)/2)
      }
    }
    await g.wait()
    g.free(strip)
    g.trim()
  }
  w.release()
}

async function fusion(g:GPU,w:Parameters,x:GPUBuffer,skip:GPUBuffer,height:number,c:number) {
  for(let f=0;f<height;f+=8) {
    const batch=Math.min(8,height-f)
    const n=batch*time*c
    const both=g.temp(n*2)
    g.map([x,skip],both,n,`let at=(i/${time*c}u)*${2*time*c}u+i%${time*c}u;
      y[at]=s0[p.x+i];y[at+${time*c}u]=s1[p.x+i];`,[f*time*c])
    attention(g,w,'attn.',both,c,time,2,batch)
    mlp(g,w,both,batch*time*2,c)
    const joined=g.temp(n*2)
    g.map([both],joined,n*2,`
      let j=(i/${c}u)%2u;
      let t=i/${2*c}u;
      y[i]=s0[((t/${time}u*2u+j)*${time}u+t%${time}u)*${c}u+i%${c}u];`)
    g.product(joined,w.get('proj.weight'),x,batch*time,c*2,c,{bias:w.get('proj.bias'),output:f*time*c})
    g.free(both,joined)
    if(f%48===0) await g.wait()
  }
  await g.wait()
  g.trim()
}

export async function deformer(model:Weights,choice:Choice,thermal?:()=>Promise<void>) {
  const medium=choice.model==='deformer-m'
  const wanted=new Set(channels(choice).flat())
  const c=medium?768:512,depth=medium?12:6
  return async (signal:Stereo,progress:Progress) => {
    if(signal.some(a=>a.length!==176400)) throw Error('Invalid DeFormer window.')
    const g=await GPU.open(thermal)
    try {
      progress(.01,'Encoding frequency bands')
      const {x,inverse}=spectrum(signal,true)
      const first=await encode(g,model,g.upload(x),0,4,256)
      const second=await encode(g,model,first.result,1,256,c)
      progress(.03,'Preparing twelve parts')
      const bank=await expand(g,model,second.result,c)
      for(let i=0;i<depth;i++) {
        await block(g,model,bank,i,c,p=>progress(.04+.71*(i+p)/depth,'Separating parts · layer '+(i+1)+' of '+depth))
      }
      // Every slot participates in both attention axes. Only after the final
      // block are the decoders independent. Release unrequested slots now.
      for(const [id,slot] of bank.entries()) if(!wanted.has(id)) slot.destroy()
      const contract=await Parameters.load(g,model,'bottleneck.contract.')
      const scale=g.upload(await model.tensor('bottleneck.affine_scale'))
      const shift=g.upload(await model.tensor('bottleneck.affine_shift'))
      const deep=await Parameters.load(g,model,'fusions.0.')
      const shallow=await Parameters.load(g,model,'fusions.1.')
      const output=new Array<Stereo|undefined>(slots)
      let index=0
      for(const j of wanted) {
        progress(.75+.25*index/wanted.size,'Reconstructing part '+(++index)+' of '+wanted.size)
        const latent=g.alloc(bins*time*c)
        g.product(bank[j],contract.get('weight'),latent,bins*time,c,c,{bias:contract.get('bias')})
        g.map([scale,shift],latent,bins*time*c,`let d=p.x+i%${c}u;y[i]=y[i]*s0[d]+s1[d];`,[j*c])
        await g.wait()
        bank[j].destroy()
        await fusion(g,deep,latent,second.skip,bins,c)
        const expanded=await up(g,model,latent,j,1,c,256)
        await fusion(g,shallow,expanded,first.skip,616,256)
        const spec=await up(g,model,expanded,j,0,256,4)
        output[j]=inverse(await g.download(spec,x.length))
        spec.destroy()
      }
      return output
    }finally{g.close()}
  }
}
