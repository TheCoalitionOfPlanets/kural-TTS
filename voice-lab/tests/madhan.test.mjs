import test from 'node:test';
import assert from 'node:assert/strict';
import * as madhan from '../lib/madhan.ts';
const {prepareMadhanGpu,madhanCharacters,prepareMadhanInput,splitMadhanText,swaySchedule,istft,verifyMadhanAsset}=madhan;

test('legacy and fixed-schedule exports require complete assets and the exact supported schedule',()=>{
  assert.equal(typeof madhan.madhanModelFiles,'function');
  const asset={bytes:1,sha256:'0'.repeat(64)};
  const manifest={sampleRate:24000,steps:32,cfgStrength:2,maxFrames:2048,files:{'diffusion.onnx':asset,'vocoder.onnx':asset,'conditioning.json':asset}};
  assert.deepEqual(madhan.madhanModelFiles(manifest),['diffusion.onnx','vocoder.onnx','conditioning.json']);
  assert.deepEqual(madhan.madhanModelFiles({...manifest,maxRangeRetries:2}),['diffusion.onnx','vocoder.onnx','conditioning.json']);
  assert.throws(()=>madhan.madhanModelFiles({...manifest,maxRangeRetries:3}),/manifest/i);
  const optimized={...manifest,encoder:'encoder.onnx',files:{...manifest.files,'encoder.onnx':asset},frozenSchedule:{indexInput:'step_index',times:Array.from(swaySchedule()).slice(0,32)}};
  assert.deepEqual(madhan.madhanModelFiles(optimized),['diffusion.onnx','vocoder.onnx','conditioning.json','encoder.onnx']);
  assert.throws(()=>madhan.madhanModelFiles({...optimized,files:manifest.files}),/manifest/i);
  assert.throws(()=>madhan.madhanModelFiles({...optimized,encoder:'../private.onnx'}),/manifest/i);
  assert.throws(()=>madhan.madhanModelFiles({...optimized,frozenSchedule:{...optimized.frozenSchedule,times:optimized.frozenSchedule.times.map((value,i)=>i===3?.5:value)}}),/schedule/i);
});

test('shape specialization binds real input sizes and rejects conflicting or incompatible shapes',()=>{
  assert.equal(typeof madhan.madhanDimensionOverrides,'function');
  const metadata=[{name:'x',isTensor:true,shape:[1,'frames',100]},{name:'encoded',isTensor:true,shape:['batch','frames',512]}];
  assert.deepEqual(madhan.madhanDimensionOverrides(metadata,{x:[1,1336,100],encoded:[1,1336,512]}),{frames:1336,batch:1});
  assert.throws(()=>madhan.madhanDimensionOverrides(metadata,{x:[1,1336,100],encoded:[1,1400,512]}),/dimension/i);
  assert.throws(()=>madhan.madhanDimensionOverrides(metadata,{x:[1,1336,99],encoded:[1,1336,512]}),/dimension/i);
  assert.throws(()=>madhan.madhanDimensionOverrides(metadata,{x:[1,1336,100]}),/dimension/i);
});

test('an out-of-range draw retries the phrase and returns accepted samples unchanged',async()=>{
  assert.equal(typeof madhan.generateMadhanPhrase,'function');
  const pcm=new Float32Array([.2,-.3]);let attempts=0;
  const result=await madhan.generateMadhanPhrase(async()=>{if(++attempts===1)throw new madhan.MadhanAudioRangeError();return pcm;},()=>true);
  assert.equal(result.pcm,pcm);assert.equal(result.rangeRetries,1);
});
test('range retries are bounded and do not retry operational errors or cancelled jobs',async()=>{
  assert.equal(typeof madhan.generateMadhanPhrase,'function');
  let attempts=0;
  await assert.rejects(madhan.generateMadhanPhrase(async()=>{attempts++;throw new madhan.MadhanAudioRangeError();},()=>true),/playback range/i);
  assert.equal(attempts,3);
  attempts=0;
  await assert.rejects(madhan.generateMadhanPhrase(async()=>{attempts++;throw new Error('device lost');},()=>true),/device lost/);
  assert.equal(attempts,1);
  let current=true;
  const cancelled=await madhan.generateMadhanPhrase(async()=>{current=false;throw new madhan.MadhanAudioRangeError();},()=>current);
  assert.equal(cancelled.pcm,null);
});

test('GPU preflight selects high-performance graphics and reserves a fresh adapter after its probe',async()=>{
  let consumed=false,destroyed=false,calls=0;
  const info={vendor:'test',architecture:'test',isFallbackAdapter:false},features=new Set(['shader-f16']);
  const probe={info,features,async requestDevice(options){assert.deepEqual(options.requiredFeatures,['shader-f16']);assert.equal(consumed,false);consumed=true;return {lost:new Promise(()=>{}),destroy(){destroyed=true;}};}};
  const fresh={...probe};
  const actual=await prepareMadhanGpu({async requestAdapter(options){if(options?.powerPreference!=='high-performance')return null;return ++calls===1?probe:fresh;}});
  assert.equal(actual,fresh);assert.equal(calls,2);assert.equal(destroyed,true);
});
test('an already-lost GPU device fails preflight before requesting an inference adapter',async()=>{
  let calls=0,destroyed=false;
  const adapter={info:{vendor:'test',architecture:'test',isFallbackAdapter:false},features:new Set(['shader-f16']),async requestDevice(){return {lost:Promise.resolve({reason:'unknown'}),destroy(){destroyed=true;}};}};
  await assert.rejects(prepareMadhanGpu({async requestAdapter(){calls++;return adapter;}}),/GPU device/i);
  assert.equal(calls,1);assert.equal(destroyed,true);
});

const conditioning={audioFrames:10,mel:Array.from({length:11},()=>Array(100).fill(0)),rmsScale:1,text:'Hi. ',vocab:Object.fromEntries([...new Set('Hi. Test! ,"')].map((c,i)=>[c,i]))};
test('English typography and Latin names match the pinned native character preparation',()=>{
  assert.equal(madhanCharacters('Hello—wait… café.').join(''),'Hello— wait… café.');
  assert.equal(madhanCharacters('First–second; “yes”.').join(''),'First– second, "yes".');
  assert.equal(madhanCharacters('café.today').join(''),'café. today');
});
test('English units and math symbols present in the vocabulary reach the model unchanged',()=>{
  const phrase='Set it to 70°F. The map is 3 × 4 meters.';
  const vocab={...conditioning.vocab,...Object.fromEntries([...new Set(conditioning.text+phrase)].map((c,i)=>[c,i]))};
  const input=prepareMadhanInput(phrase,1,{...conditioning,vocab},2048);
  assert.ok(input.tokens.includes(BigInt(vocab['°'])));
  assert.ok(input.tokens.includes(BigInt(vocab['×'])));
});
test('slow short speech obeys native duration rules and rejects excess frames before allocation',()=>{
  const input=prepareMadhanInput('Test.',.5,conditioning,100);
  assert.equal(input.frames,93);
  assert.equal(input.tokens.length,93);
  assert.equal(input.tokens.at(-1),-1n);
  assert.throws(()=>prepareMadhanInput('Test.',.5,conditioning,92),/shorter|long/i);
  assert.throws(()=>prepareMadhanInput('Test.',NaN,conditioning,100),/speed/i);
  assert.throws(()=>prepareMadhanInput('தமிழ்',1,conditioning,100),/English|character/i);
});
test('32-step sway sampling starts at zero, ends at one, and has increasing times',()=>{
  const times=swaySchedule();
  assert.equal(times.length,33);assert.equal(times[0],0);assert.equal(times[32],1);
  assert.ok(Math.abs(times[16]-.292893218)<1e-7);
  for(let i=1;i<times.length;i++)assert.ok(times[i]>times[i-1]);
});
test('long speech is split at words without dropping content or exceeding memory bounds',()=>{
  const text=Array(30).fill('Test.').join(' ');
  const pieces=splitMadhanText(text,.5,conditioning,100);
  assert.ok(pieces.length>1);assert.equal(pieces.join(' '),text);
  for(const piece of pieces)assert.ok(prepareMadhanInput(piece,.5,conditioning,100).frames<=100);
});
test('ISTFT matches an independent PyTorch center-mode fixture',()=>{
  const spectrum=new Float32Array(50);
  for(let i=0;i<25;i++)spectrum[i]=i/10;
  const pcm=istft(spectrum,5,8,2);
  const expected=[0,-.1268131584,0,-.1666666418,0,-.1666666567,0,-.1268131286];
  assert.equal(pcm.length,expected.length);
  expected.forEach((v,i)=>assert.ok(Math.abs(pcm[i]-v)<1e-6,`${i}: ${pcm[i]} vs ${v}`));
  spectrum[2]=NaN;
  assert.throws(()=>istft(spectrum,5,8,2),/invalid|finite/i);
});
test('damaged or truncated downloaded assets fail integrity validation',async()=>{
  const bytes=new TextEncoder().encode('abc');
  const expected={bytes:3,sha256:'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'};
  await verifyMadhanAsset(bytes.buffer,expected);
  await assert.rejects(verifyMadhanAsset(new Uint8Array([1,2,3]).buffer,expected),/integrity|damaged/i);
  await assert.rejects(verifyMadhanAsset(new Uint8Array([1]).buffer,expected),/size|incomplete/i);
});
