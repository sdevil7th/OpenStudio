/// <reference types="@webgpu/types" />
// Restricted to worker-owned, locally generated pipelines. File bytes can
// only enter storage buffers. No strings or dimensions come from the caller.
export const unavailable='DeFormer needs hardware WebGPU in a secure browser worker. Try BS-RoFormer or the optional paired desktop.'
export const failure='The device could not finish DeFormer. Close other apps or use the smaller model or paired desktop. No tracks changed.'
const storage=typeof GPUBufferUsage==='undefined'?0:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST
const limit=128*1024**2
const capacity=128
export class GPU {
  private device:GPUDevice
  private kernels=new Map<string,GPUComputePipeline>()
  private encoder?:GPUCommandEncoder
  private params:GPUBuffer
  private uniforms=new Uint32Array(capacity*64)
  private used=0
  private pool:GPUBuffer[]=[]
  private issue=''
  private nextCheck=0
  private constructor(device:GPUDevice,private readonly thermal?:()=>Promise<void>) {
    this.device=device
    device.onuncapturederror=e=>{if(!this.issue) this.issue=e.error.message || failure}
    void device.lost.then(()=>{this.issue=failure})
    this.params=device.createBuffer({size:this.uniforms.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  }
  static async open(thermal?:()=>Promise<void>) {
    const a=await navigator.gpu?.requestAdapter()
    if(!a || !storage || a.limits.maxStorageBufferBindingSize<limit || a.limits.maxBufferSize<limit || a.info?.isFallbackAdapter) throw Error(unavailable)
    return new GPU(await a.requestDevice(),thermal)
  }
  private check() {
    if(this.issue) throw Error(this.issue)
  }
  // Never pool a permanent weight or activation with the transient tiles.
  alloc(elements:number) {
    this.check()
    const size=elements*4
    if(size<4 || size>limit || !Number.isSafeInteger(size)) throw Error(failure)
    return this.device.createBuffer({size,usage:storage})
  }
  temp(elements:number) {
    const idx=this.pool.findIndex(b=>b.size>=elements*4)
    return idx===-1 ? this.alloc(elements) : this.pool.splice(idx,1)[0]
  }
  free(...buffers:GPUBuffer[]) {
    this.pool.push(...buffers)
    this.pool.sort((a,b)=>a.size-b.size)
  }
  trim() {
    this.submit()
    for(const b of this.pool) b.destroy()
    this.pool=[]
  }
  upload(data:Float32Array) {
    const buf=this.device.createBuffer({size:data.byteLength,usage:storage,mappedAtCreation:true})
    new Float32Array(buf.getMappedRange()).set(data)
    buf.unmap()
    return buf
  }
  private commands() {return this.encoder??=this.device.createCommandEncoder()}
  copy(src:GPUBuffer,at:number,dst:GPUBuffer,offset:number,count:number) {
    this.commands().copyBufferToBuffer(src,at*4,dst,offset*4,count*4)
  }
  private submit() {
    if(!this.encoder) return
    if(this.used) this.device.queue.writeBuffer(this.params,0,this.uniforms.buffer,0,this.used*256)
    this.device.queue.submit([this.encoder.finish()])
    this.encoder=undefined
    this.used=0
  }
  async wait() {
    this.submit()
    await this.device.queue.onSubmittedWorkDone()
    this.check()
    if(this.thermal&&performance.now()>=this.nextCheck){
      await this.thermal()
      this.nextCheck=performance.now()+1000
    }
  }
  close() {this.device.destroy()}
  async download(buf:GPUBuffer,count:number) {
    const read=this.device.createBuffer({size:count*4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})
    this.copy(buf,0,read,0,count)
    this.submit()
    try{
      await read.mapAsync(GPUMapMode.READ)
      this.check()
      return new Float32Array(read.getMappedRange().slice(0))
    }finally{read.destroy()}
  }
  run(inputs:GPUBuffer[],target:GPUBuffer,shader:string,groups:number[],values:number[]=[],packed=false){
    this.check()
    const element=packed?'vec4f':'f32'
    const key=element+'|'+inputs.length+'|'+shader
    let kernel=this.kernels.get(key)
    if(!kernel) {
      const declarations=inputs.map((_,i)=>'@group(0) @binding('+i+') var<storage, read> s'+i+':array<'+element+'>;').join('\n')
      const code=declarations+'\n@group(0) @binding('+inputs.length+') var<storage,read_write> y:array<'+element+'>;\n'+
        '@group(0) @binding('+(inputs.length+1)+') var<uniform> p:vec4<u32>;\n'+shader
      const module=this.device.createShaderModule({code})
      // An explicit layout keeps the same uniform slot when no offsets are used.
      const layout=this.device.createBindGroupLayout({entries:[
        ...inputs.map((_,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,buffer:{type:'read-only-storage' as const}})),
        {binding:inputs.length,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}},
        {binding:inputs.length+1,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform'}},
      ]})
      kernel=this.device.createComputePipeline({layout:this.device.createPipelineLayout({bindGroupLayouts:[layout]}),compute:{module,entryPoint:'main'}})
      this.kernels.set(key,kernel)
    }
    const offset=this.used*256
    this.uniforms.set(values,this.used*64)
    const bind=this.device.createBindGroup({layout:kernel.getBindGroupLayout(0),entries:[
      ...[...inputs,target].map((buffer,binding)=>({binding,resource:{buffer}})),
      {binding:inputs.length+1,resource:{buffer:this.params,offset,size:16}},
    ]})
    const pass=this.commands().beginComputePass()
    pass.setPipeline(kernel)
    pass.setBindGroup(0,bind)
    pass.dispatchWorkgroups(groups[0],groups[1],groups[2])
    pass.end()
    if(++this.used===capacity) this.submit()
  }
  map(inputs:GPUBuffer[],target:GPUBuffer,count:number,body:string,offsets:number[]=[]) {
    const blocks=Math.ceil(count/256)
    this.run(inputs,target,`@compute @workgroup_size(256)
      fn main(@builtin(global_invocation_id) g:vec3u){
        let i=g.x+g.y*8388608u;
        if(i>=p.w){return;}
        ${body}
      }`,[Math.min(blocks,32768),Math.ceil(blocks/32768)],[offsets[0]??0,offsets[1]??0,offsets[2]??0,count])
  }

  // Batched A[M,K] times B[N,K] (or B[K,N] for values). Each lane
  // computes a 4x4 microtile, sharing K slabs across the workgroup.
  product(a:GPUBuffer,b:GPUBuffer,out:GPUBuffer,m:number,k:number,n:number,
    opts:{bias?:GPUBuffer;add?:boolean;batch?:number;start?:number;values?:boolean;input?:number;output?:number}={}) {
    const {bias,add,batch=1,start=0,values=false,input=0,output=0}=opts
    // Every channel count, sequence length and slice offset in both
    // checkpoints is four-aligned. Keep the trailing 4 to 60 columns of
    // a partial tile bounded even when the scratch allocation is larger.
    if((k|n|input|output)&3) throw Error('Unaligned DeFormer matrix.')
    const K=k/4, N=n/4, lanes=[0,1,2,3]
    const sums=lanes.map(i=>`var v${i}=vec4f(0.);`).join('\n')
    const update=lanes.map(i=>`let a${i}=aa[l.y*16u+${i*4}u+j];
      v${i}+=${values?`a${i}.x*b0+a${i}.y*b1+a${i}.z*b2+a${i}.w*b3`:
      `vec4f(dot(a${i},b0),dot(a${i},b1),dot(a${i},b2),dot(a${i},b3))`};`).join('\n')
    const write=lanes.map(i=>`if(r+${i}u<p.x){
      let dest=p.z+(matrix*p.x+r+${i}u)*${N}u+c;
      y[dest]=v${i}${bias?'+s2[c]':''}${add?'+y[dest]':''};
    }`).join('\n')
    this.run(bias?[a,b,bias]:[a,b],out,`
     var<workgroup> aa:array<vec4f,256>;
     var<workgroup> bb:array<vec4f,256>;
     @compute @workgroup_size(16,16)
     fn main(@builtin(workgroup_id) wid:vec3u,@builtin(local_invocation_id) l:vec3u){
       let matrix=wid.z;
       let r=wid.y*64u+l.y*4u;
       let c=wid.x*16u+l.x;
       let lane=l.y*16u+l.x;
       let row=wid.y*64u+lane/4u;
       let col=wid.x*64u+lane/4u;
       ${sums}
       for(var z=0u;z<${K}u;z+=4u) {
         let d=z+lane%4u;
         aa[lane]=vec4f(0.);
         if(row<p.x && d<${K}u){aa[lane]=s0[p.y+(matrix*p.x+row)*${K}u+d];}
         bb[lane]=vec4f(0.);
         let start=(matrix+p.w)*${k*N}u;
         ${values?`if(c<${N}u && z*4u+l.y<${k}u){bb[lane]=s1[start+(z*4u+l.y)*${N}u+c];}`:
          `if(col<${n}u && d<${K}u){bb[lane]=s1[start+col*${K}u+d];}`}
         workgroupBarrier();
         for(var j=0u;j<4u;j++){
           ${lanes.map(i=>`let b${i}=bb[${values?`j*64u+${i*16}u+l.x`:`l.x*16u+${i*4}u+j`}];`).join('\n')}
           ${update}
         }
         workgroupBarrier();
       }
       if(c<${N}u){${write}}
     }`,[Math.ceil(n/64),Math.ceil(m/64),batch],[m,input/4,output/4,start],true)
  }
}
