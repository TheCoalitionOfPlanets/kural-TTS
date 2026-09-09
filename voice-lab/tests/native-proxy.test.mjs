import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {once} from 'node:events';
await build({entryPoints:['app/api/tts/route.ts'],outfile:'outputs/native/proxy-test.mjs',bundle:true,platform:'node',format:'esm',packages:'external',logLevel:'silent'});
const {GET,POST}=await import('../outputs/native/proxy-test.mjs');
const payload={text:'Hello there.',voice:'Bella',speed:1};

test('proxy preserves browser mode and keeps backend credentials out of responses',async t=>{
  const saved={url:process.env.KURAL_NATIVE_URL,token:process.env.KURAL_NATIVE_TOKEN};
  t.after(()=>{for(const [key,value]of [['KURAL_NATIVE_URL',saved.url],['KURAL_NATIVE_TOKEN',saved.token]])if(value===undefined)delete process.env[key];else process.env[key]=value;});
  delete process.env.KURAL_NATIVE_URL;
  assert.deepEqual(await(await GET(new Request('http://localhost/api/tts'))).json(),{mode:'browser'});
  const received=[];let upstreamStatus=200;
  const server=createServer((req,res)=>{
    const entry={authorization:req.headers.authorization,url:req.url,body:''};received.push(entry);
    req.on('data',chunk=>{entry.body+=chunk.toString();});req.resume();
    if(upstreamStatus!==200){res.writeHead(upstreamStatus);res.end('private backend details');return;}
    if(req.url==='/health'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ready:true,info:{provider:'Native CPU',warmed:true,sampleRate:24000}}));return;}
    res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':4,'X-Speech-Format':'f32','X-Speech-Samples':'1','X-Speech-Sample-Rate':'24000'});res.end(Buffer.from(Float32Array.of(.5).buffer));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
  process.env.KURAL_NATIVE_URL='http://127.0.0.1:'+server.address().port;
  process.env.KURAL_NATIVE_TOKEN='private-test-service-token-with-32-characters';
  const config=await(await GET(new Request('http://localhost/api/tts'))).json();assert.equal(config.mode,'native');assert.ok(!JSON.stringify(config).includes('private-test'));
  const make=(body=payload,headers={})=>new Request('http://localhost/api/tts',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  assert.equal((await POST(make(payload,{Origin:'https://untrusted.example'}))).status,403);
  assert.equal((await POST(make({...payload,voice:'__proto__'}))).status,400);
  assert.equal(received.length,1);
  const response=await POST(make());assert.equal(response.status,200);assert.equal((await response.arrayBuffer()).byteLength,4);
  assert.equal(received.at(-1).authorization,'Bearer '+process.env.KURAL_NATIVE_TOKEN);assert.equal(response.headers.get('authorization'),null);
  const continued=await POST(make({...payload,text:'The morning light',continuation:true}));
  assert.equal(continued.status,200);await continued.arrayBuffer();
  assert.equal(JSON.parse(received.at(-1).body).continuation,true);
  assert.equal((await POST(make({...payload,continuation:'true'}))).status,400);
  upstreamStatus=401;const failed=await POST(make());assert.equal(failed.status,502);assert.ok(!(await failed.text()).includes('private backend'));
  upstreamStatus=503;assert.equal((await POST(make())).status,503);
});
