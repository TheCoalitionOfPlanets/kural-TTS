// Exercise real GPU arithmetic and readback; mocked buffers cannot validate this path.
import {chromium} from '@playwright/test';
import {build} from 'esbuild';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';

const bundle=await build({stdin:{contents:`import {createMadhanGpuState} from './scripts/madhan-gpu.mjs';window.createMadhanGpuState=createMadhanGpuState;`,resolveDir:process.cwd()},bundle:true,format:'iife',platform:'browser',write:false,logLevel:'silent'});
const server=createServer((_req,res)=>res.end('<!doctype html><title>GPU integration check</title>'));
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu','--use-angle=vulkan','--enable-features=Vulkan','--disable-vulkan-surface']});
try{
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const results=await page.evaluate(async()=>{
    const adapter=await navigator.gpu.requestAdapter({powerPreference:'high-performance'});
    if(!adapter||adapter.info.isFallbackAdapter)throw Error('A hardware WebGPU adapter is required.');
    const device=await adapter.requestDevice(),results=[];
    try{
      for(const length of [3,257,1025]){
        const expected=Float32Array.from({length},(_,i)=>Math.cos(i)*.2);
        const state=await window.createMadhanGpuState(device,expected);
        try{
          for(let step=0;step<32;step++){
            const dt=Math.fround((step+1)/1000),velocity=Float32Array.from({length},(_,i)=>Math.sin(i+step)*.3);
            device.queue.writeBuffer(state.velocity,0,velocity);
            state.integrate(dt);
            for(let i=0;i<length;i++)expected[i]+=velocity[i]*dt;
          }
          const actual=await state.read();let maxAbsError=0;
          if(actual.length!==length)throw Error('Readback has wrong length.');
          for(let i=0;i<length;i++)maxAbsError=Math.max(maxAbsError,Math.abs(expected[i]-actual[i]));
          if(!Number.isFinite(maxAbsError)||maxAbsError>1e-6)throw Error('GPU integration differs from CPU: '+maxAbsError);
          let rejected=false;try{state.integrate(NaN);}catch{rejected=true;}if(!rejected)throw Error('Invalid timestep accepted.');
          results.push({length,maxAbsError});
        }finally{await state.dispose();}
      }
      const broken=await window.createMadhanGpuState(device,new Float32Array([.2,.3,.4]));
      try{
        broken.velocity.destroy();broken.integrate(.1);
        let failure;try{await broken.read();}catch(error){failure=error.message;}
        if(!failure)throw Error('Failed GPU commands produced an accepted latent.');
        results.push({invalidGpuCommandRejected:true,message:failure});
      }finally{await broken.dispose();}
      const cancelled=await window.createMadhanGpuState(device,new Float32Array([.2,.3,.4]));
      try{
        let current=true;const pending=cancelled.read(()=>current);current=false;
        if(await pending!==null)throw Error('Cancelled readback returned a latent for decoding.');
        results.push({readbackCancellationPassed:true});
      }finally{await cancelled.dispose();}
      return {gpu:{vendor:adapter.info.vendor,architecture:adapter.info.architecture},results};
    }finally{device.destroy();}
  });
  assert.equal(results.results.length,5);assert.equal(results.results[3].invalidGpuCommandRejected,true);assert.equal(results.results[4].readbackCancellationPassed,true);console.log(JSON.stringify(results,null,2));
}finally{await browser.close();server.closeAllConnections();await new Promise(done=>server.close(done));}
