import { GPU } from './gpu'
import type { Weights } from './weights'

export class Parameters {
  private buffers=new Map<string,GPUBuffer>()
  private constructor() {}
  static async load(g:GPU,w:Weights,prefix:string) {
    const p=new Parameters()
    for(const name of Object.keys(w.layout.tensors)) if(name.startsWith(prefix)) {
      p.buffers.set(name.slice(prefix.length),g.upload(await w.tensor(name)))
    }
    return p
  }
  get(name:string) {
    const value=this.buffers.get(name)
    if(!value) throw Error('Missing local tensor '+name)
    return value
  }
  release() {for(const b of this.buffers.values()) b.destroy()}
}

function reduction(n:number,op:string) {
  let code=''
  for(let j=n/2;j>=1;j/=2){
    code+=`workgroupBarrier();
      if(l<${j}u){s[l]=${op==='+'?`s[l]+s[l+${j}u]`:`max(s[l],s[l+${j}u])`};}\n`
  }
  return code+'workgroupBarrier();'
}

// Group normalization spans a full time row in the encoder. All other
// normalizations here operate on the channel axis.
export function norm(g:GPU,w:Parameters,name:string,x:GPUBuffer,rows:number,c:number,time=1) {
  const count=c*time
  const out=g.temp(rows*count)
  g.run([x,w.get(name+'.weight'),w.get(name+'.bias')],out,`
    var<workgroup> s:array<f32,128>;
    @compute @workgroup_size(128)
    fn main(@builtin(local_invocation_index) l:u32,@builtin(workgroup_id) group:vec3u){
      let base=group.x*${count}u;
      var a=0.;
      for(var i=l;i<${count}u;i+=128u){a+=s0[base+i];}
      s[l]=a;
      ${reduction(128,'+')}
      let mean=s[0]/${count}.;
      workgroupBarrier();
      var v=0.;
      for(var i=l;i<${count}u;i+=128u){let d=s0[base+i]-mean;v+=d*d;}
      s[l]=v;
      ${reduction(128,'+')}
      let inv=inverseSqrt(s[0]/${count}.+0.00001);
      for(var i=l;i<${count}u;i+=128u){
        y[base+i]=(s0[base+i]-mean)*inv*s1[i%${c}u]+s2[i%${c}u];
      }
    }`,[rows])
  return out
}

export function gelu(g:GPU,x:GPUBuffer,count:number) {
  // Normal CDF via a five-term approximation, including the negative tail.
  g.map([],x,count,`
    let z=y[i];let a=abs(z);
    let t=1./(1.+0.2316419*a);
    let tail=0.3989422804*exp(-0.5*a*a)*t*(0.319381530+t*(-0.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));
    y[i]=z*select(tail,1.-tail,z>=0.);
  `)
}

function split(g:GPU,w:Parameters,name:string,x:GPUBuffer,c:number,len:number,batch:number,period:number) {
  const n=batch*len*c
  const q=g.temp(n),k=g.temp(n),v=g.temp(n)
  const heads=c/64
  // Q and K each have RMS scaling per head and two rotary position axes.
  for(const [i,out] of [q,k].entries()) {
    g.run([x,w.get(name+(i===0?'.q_norm.scale':'.k_norm.scale'))],out,`
      var<workgroup> s:array<f32,32>;
      @compute @workgroup_size(32)
      fn main(@builtin(local_invocation_index) l:u32,@builtin(workgroup_id) group:vec3u){
        let t=group.x; let h=group.y; let b=group.z;
        let a=((b*${len}u+t)*3u+p.x)*${c}u+h*64u+l*2u;
        let r=s0[a];let im=s0[a+1u];
        s[l]=r*r+im*im;
        ${reduction(32,'+')}
        let gain=inverseSqrt(s[0]/64.+0.000001);
        let re=gain*r*s1[2u*l];let ix=gain*im*s1[2u*l+1u];
        let phase=f32(select(t,t%${period}u,l>=16u))*pow(10000.,-f32(l%16u)/16.);
        let j=((b*${heads}u+h)*${len}u+t)*64u+l*2u;
        y[j]=re*cos(phase)-ix*sin(phase);
        y[j+1u]=re*sin(phase)+ix*cos(phase);
      }`,[len,heads,batch],[i])
  }
  g.map([x],v,n,`
     let head=i/64u/${len}u;
     let row=(head/${heads}u)*${len}u+(i/64u)%${len}u;
     y[i]=s0[(row*3u+2u)*${c}u+(head%${heads}u)*64u+i%64u];`)
  return {q,k,v}
}

export function attention(g:GPU,w:Parameters,prefix:string,x:GPUBuffer,c:number,period:number,streams:number,batch:number){
  const len=streams*period, rows=batch*len, n=rows*c
  const name=prefix+'attn'
  const normalized=norm(g,w,prefix+'norm',x,rows,c)
  const qkv=g.temp(n*3)
  g.product(normalized,w.get(name+'.qkv.weight'),qkv,rows,c,c*3,{bias:w.get(name+'.qkv.bias')})
  g.free(normalized)
  const {q,k,v}=split(g,w,name,qkv,c,len,batch,period)
  g.free(qkv)
  const joined=g.temp(n)
  // Chunk by head, never by token. All twelve streams still interact.
  const heads=batch*c/64
  const chunk=Math.min(heads,Math.floor(20_000_000/(len*len)))
  const scores=g.temp(chunk*len*len)
  for(let first=0;first<heads;first+=chunk) {
    const size=Math.min(chunk,heads-first)
    g.product(q,k,scores,len,64,len,{batch:size,start:first,input:first*len*64})
    g.run([],scores,`
      var<workgroup> s:array<f32,128>;
      @compute @workgroup_size(128)
      fn main(@builtin(local_invocation_index) l:u32,@builtin(workgroup_id) group:vec3u) {
        let base=group.x*${len}u;
        var top=-1e30;
        for(var j=l;j<${len}u;j+=128u){top=max(top,y[base+j]);}
        s[l]=top;
        ${reduction(128,'max')}
        let peak=s[0];
        workgroupBarrier();
        var sum=0.;
        for(var j=l;j<${len}u;j+=128u){
          let prob=exp((y[base+j]-peak)*0.125);
          y[base+j]=prob;sum+=prob;
        }
        s[l]=sum;
        ${reduction(128,'+')}
        let gain=1./s[0];
        for(var j=l;j<${len}u;j+=128u){y[base+j]*=gain;}
      }`,[size*len])
    g.product(scores,v,joined,len,len,64,{values:true,batch:size,start:first,output:first*len*64})
  }
  g.free(q,k,v,scores)
  const flat=g.temp(n)
  g.map([joined],flat,n,`let t=i/${c}u;let h=(i%${c}u)/64u;
    y[i]=s0[((t/${len}u*${c/64}u+h)*${len}u+t%${len}u)*64u+i%64u];`)
  g.product(flat,w.get(name+'.out.weight'),x,rows,c,c,{bias:w.get(name+'.out.bias'),add:true})
  g.free(flat,joined)
}

export function mlp(g:GPU,w:Parameters,x:GPUBuffer,rows:number,c:number) {
  const normalized=norm(g,w,'mlp.norm',x,rows,c)
  const hidden=g.temp(rows*c*4)
  g.product(normalized,w.get('mlp.mlp.0.weight'),hidden,rows,c,c*4,{bias:w.get('mlp.mlp.0.bias')})
  gelu(g,hidden,rows*c*4)
  g.product(hidden,w.get('mlp.mlp.2.weight'),x,rows,c*4,c,{bias:w.get('mlp.mlp.2.bias'),add:true})
  g.free(normalized,hidden)
}
