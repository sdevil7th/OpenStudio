import type { GPU } from './gpu'
import { norm, gelu, Parameters } from './attention'
import type { Weights } from './weights'

// These two checkpoints have identical STFT and split geometry. The first
// band overlaps. The other two are centred, non-overlapping strided bands.
export const time=174
export const widths=[[359,803,887],[108,242,266]]
const kernels=[3,4,16]
const strides=[1,4,16]
const depths=[3,2,1]

function gated(g:GPU,w:Parameters,name:string,x:GPUBuffer,height:number,c:number) {
  const rows=height*time,hidden=c/4
  const input=norm(g,w,name+'norm_in',x,height,c,time)
  const columns=g.temp(rows*c*3)
  g.map([input],columns,rows*c*3,`
    let row=i/${c*3}u;
    let offset=i%3u;
    let t=(row%${time}u)+offset;
    if(t>0u && t<=${time}u){y[i]=s0[(row+offset-1u)*${c}u+(i/3u)%${c}u];}else{y[i]=0.;}
  `)
  g.free(input)
  const expanded=g.temp(rows*hidden*2)
  g.product(columns,w.get(name+'expand.weight'),expanded,rows,3*c,hidden*2,{bias:w.get(name+'expand.bias')})
  g.free(columns)
  const gl=g.temp(rows*hidden)
  g.map([expanded],gl,rows*hidden,`
    let pos=(i/${hidden}u)*${hidden*2}u+i%${hidden}u;
    y[i]=s0[pos]/(1.+exp(-s0[pos+${hidden}u]));`)
  g.free(expanded)
  const filtered=g.temp(rows*hidden)
  g.map([gl,w.get(name+'depthwise.weight'),w.get(name+'depthwise.bias')],filtered,rows*hidden,`
    let t=i/${hidden}u%${time}u;
    let j=i%${hidden}u;
    var val=s2[j]+s0[i]*s1[j*3u+1u];
    if (t>0u){val+=s0[i-${hidden}u]*s1[j*3u];}
    if (t+1u<${time}u){val+=s0[i+${hidden}u]*s1[j*3u+2u];}
    y[i]=val;`)
  g.free(gl)
  const act=norm(g,w,name+'norm_hidden',filtered,height,hidden,time)
  g.free(filtered)
  g.map([],act,rows*hidden,'y[i]=y[i]/(1.+exp(-y[i]));')
  g.product(act,w.get(name+'project.weight'),x,rows,hidden,c,{bias:w.get(name+'project.bias'),add:true})
  g.free(act)
}

export async function encode(g:GPU,model:Weights,x:GPUBuffer,level:number,input:number,c:number) {
  const w=await Parameters.load(g,model,'encoder.'+level+'.')
  const freq=level===0?616:186
  const skip=g.alloc(freq*time*c), result=g.alloc(freq*time*c)
  let first=0,offset=0
  for(const [b,len] of widths[level].entries()) {
    const stride=strides[b],kernel=kernels[b],size=Math.ceil(len/stride)
    const pad=Math.floor((size*stride-len+kernel-stride)/2)
    for(let start=0;start<size;start+=16) {
      const height=Math.min(16,size-start),rows=height*time
      const col=g.temp(rows*input*kernel)
      g.map([x],col,rows*input*kernel,`
        let row=i/${input*kernel}u;
        let f=(p.x+row/${time}u)*${stride}u+(i%${kernel}u);
        let addr=((${first}u+f-${pad}u)*${time}u+row%${time}u)*${input}u+(i/${kernel}u)%${input}u;
        if(f>=${pad}u && f<${len+pad}u){y[i]=s0[addr];}else{y[i]=0.;}`,[start])
      const band=g.temp(rows*c)
      g.product(col,w.get('band_convs.'+b+'.weight'),band,rows,input*kernel,c,{bias:w.get('band_convs.'+b+'.bias')})
      g.free(col)
      for(let d=0;d<depths[b];d++) gated(g,w,'band_mixers.'+b+'.layers.'+d+'.',band,height,c)
      gelu(g,band,rows*c)
      g.copy(band,0,skip,(offset+start)*time*c,rows*c)
      g.free(band)
      if(start%64===0) await g.wait()
    }
    first+=len
    offset+=size
  }
  g.trim()
  for(let f=0;f<freq;f+=12) {
    const rows=Math.min(freq-f,12)*time
    const col=g.temp(rows*c*9)
    g.map([skip],col,rows*c*9,`
      let row=i/${9*c}u;
      let bin=p.x+row/${time}u+(i/3u)%3u;
      let t=(row%${time}u)+i%3u;
      let addr=((bin-1u)*${time}u+t-1u)*${c}u+(i/9u)%${c}u;
      if(bin>0u && bin<=${freq}u && t>0u && t<=${time}u){y[i]=s0[addr];}else{y[i]=0.;}`,[f])
    g.product(col,w.get('merge.weight'),result,rows,c*9,c,{bias:w.get('merge.bias'),output:f*time*c})
    g.free(col)
    if(f%48===0) await g.wait()
  }
  await g.wait()
  g.trim()
  w.release()
  x.destroy()
  return {skip,result}
}

// Transposed convolutions are an independent channel projection for each
// kernel tap followed by centred overlap-add inside the original band.
export async function up(g:GPU,model:Weights,x:GPUBuffer,slot:number,level:number,c:number,output:number) {
  const prefix=level===1?'upsamplers.0.':'upsamplers.1.slots.'+slot+'.'
  const w=await Parameters.load(g,model,prefix)
  const y=g.alloc((level===1?616:2049)*time*output)
  let first=0,offset=0
  for(const [b,len] of widths[level].entries()) {
    const stride=strides[b],kernel=kernels[b],n=kernel*output
    const size=Math.ceil(len/stride), pad=Math.floor((size*stride-len+kernel-stride)/2)
    const weight=g.temp(c*n)
    g.map([w.get('band_convs.'+b+'.weight')],weight,c*n,`y[i]=s0[(i%${c}u)*${n}u+i/${c}u];`)
    // Maximum projection is 17 x 174 x (16 x 256) float values.
    const cols=g.temp(size*time*n)
    g.product(x,weight,cols,size*time,c,n,{input:first*time*c})
    g.map([cols,w.get('band_convs.'+b+'.bias')],y,len*time*output,`
      let f=i/${time*output}u+${pad}u;
      let t=(i/${output}u)%${time}u;
      let j=i%${output}u;
      var val=s1[j];
      for(var tap=f%${stride}u;tap<${kernel}u;tap+=${stride}u){
        let source=(f-tap)/${stride}u;
        if(source<${size}u){val+=s0[(source*${time}u+t)*${n}u+j*${kernel}u+tap];}
      }
      y[i+p.x]=val;`,[offset*time*output])
    g.free(weight,cols)
    first+=size
    offset+=len
  }
  await g.wait()
  g.trim()
  w.release()
  x.destroy()
  return y
}
