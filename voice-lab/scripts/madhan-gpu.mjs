// Experimental benchmark only: the laptop control showed no useful isolated speed gain.
export async function createMadhanGpuState(device,initial){
  if(!(initial instanceof Float32Array)||initial.length<1||initial.some(value=>!Number.isFinite(value)))throw new Error('Invalid diffusion state.');
  const usage=globalThis.GPUBufferUsage,bytes=Math.ceil(initial.byteLength/16)*16,owned=[];
  const buffer=(size,flags)=>{const result=device.createBuffer({size,usage:flags});owned.push(result);return result;};
  device.pushErrorScope('validation');device.pushErrorScope('out-of-memory');let scopesOpen=true;
  const check=async()=>{
    if(!scopesOpen)return;scopesOpen=false;
    const errors=await Promise.all([device.popErrorScope(),device.popErrorScope()]);
    const error=errors.find(Boolean);if(error)throw new Error('Diffusion GPU command failed: '+error.message);
  };
  try{
    const states=[buffer(bytes,usage.STORAGE|usage.COPY_DST|usage.COPY_SRC),buffer(bytes,usage.STORAGE|usage.COPY_DST|usage.COPY_SRC)];
    const velocity=buffer(bytes,usage.STORAGE|usage.COPY_DST),params=buffer(16,usage.UNIFORM|usage.COPY_DST);
    device.queue.writeBuffer(states[0],0,initial);
    const shader=device.createShaderModule({code:`
struct Params {dt:f32, length:u32, padding:vec2<u32>}
@group(0) @binding(0) var<storage,read> current:array<f32>;
@group(0) @binding(1) var<storage,read> velocity:array<f32>;
@group(0) @binding(2) var<storage,read_write> next:array<f32>;
@group(0) @binding(3) var<uniform> params:Params;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3<u32>){
  if(id.x<params.length){next[id.x]=current[id.x]+velocity[id.x]*params.dt;}
}`});
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module:shader,entryPoint:'main'}});
    const bindings=states.map((state,index)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
      {binding:0,resource:{buffer:state}},{binding:1,resource:{buffer:velocity}},
      {binding:2,resource:{buffer:states[1-index]}},{binding:3,resource:{buffer:params}},
    ]}));
    const uniform=new ArrayBuffer(16),view=new DataView(uniform);view.setUint32(4,initial.length,true);
    let index=0,disposed=false;
    const valid=()=>{if(disposed)throw new Error('Diffusion GPU state was disposed.');};
    return {
      get input(){valid();return states[index];},velocity,
      integrate(dt){
        valid();if(!Number.isFinite(dt)||dt<=0||dt>1)throw new Error('Invalid diffusion timestep.');
        view.setFloat32(0,dt,true);device.queue.writeBuffer(params,0,uniform);
        const command=device.createCommandEncoder(),pass=command.beginComputePass();
        pass.setPipeline(pipeline);pass.setBindGroup(0,bindings[index]);pass.dispatchWorkgroups(Math.ceil(initial.length/64));pass.end();
        device.queue.submit([command.finish()]);index=1-index;
      },
      async read(isCurrent=()=>true){
        valid();const staging=device.createBuffer({size:bytes,usage:usage.COPY_DST|usage.MAP_READ});
        try{
          const command=device.createCommandEncoder();command.copyBufferToBuffer(states[index],0,staging,0,bytes);device.queue.submit([command.finish()]);
          await staging.mapAsync(globalThis.GPUMapMode.READ);
          await check();
          if(!isCurrent())return null;
          return new Float32Array(staging.getMappedRange().slice(0,initial.byteLength));
        }finally{if(staging.mapState==='mapped')staging.unmap();staging.destroy();}
      },
      async dispose(){if(!disposed){disposed=true;for(const item of owned)item.destroy();await check();}},
    };
  }catch(error){for(const item of owned)item.destroy();await check();throw error;}
}
