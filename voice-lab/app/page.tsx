'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight, Check, ChevronDown, Copy, LoaderCircle, Moon, Settings, Square, Sun, Volume2 } from 'lucide-react';
import { wav } from '../lib/audio';
import { playbackFor, wordCues, type SpeechPhrase, type PhraseCue, type TranscriptPlayback } from '../lib/speech-stream';
import { AnswerSegmenter, cloneReserveSeconds, cloneTempo, combineClonePhrases, streamAnswer } from '../lib/chat-stream';
import type { SpeechConfiguration, WorkerReply } from '../lib/types';

/** Hugo is KittenTTS 0.8; Jack and Female Student are fine-tuned KittenTTS 2 nano voices (public/jack, public/female-student). */
const VOICES=[
  {name:'Hugo',detail:'Built-in · runs on your device'},
  {name:'Jack',detail:'Fine-tuned · runs on your device'},
  {name:'Female Student',detail:'Fine-tuned · FP32 · runs on your device'},
  {name:'Madhan-tuned',detail:'Fine-tuned · runs in your browser'},
  {name:'Kavi-tuned',detail:'Fine-tuned · runs in your browser'},
] as const;
// A tuned-voice phrase starts only with this much audio ready ahead of it, which absorbs the engine's
// occasional stalls (up to about 1.2 s between 0.4 s chunks, measured in the browser on all cores).
const CLONE_START_SECONDS=1.5;
// Until a phrase has been spoken, assume a slow ~14 characters per second so the first reserve is not too small.
const CLONE_SECONDS_PER_CHARACTER=.07;
// Before its first audio, a tuned voice waits until the rest of the answer can play without a pause, but no longer than this.
const CLONE_MAX_WAIT_MS=6000;
// Measured tuned-voice engine speed, kept across answers: steady chunk time, natural-pace audio made in it, prefills, spoken phrases.
type CloneTiming={ms:number;natural:number;prefillMs:number;prefills:number;spoken:number;characters:number};
const cloneTimingStart=():CloneTiming=>({ms:0,natural:0,prefillMs:0,prefills:0,spoken:0,characters:0});
function cloneRates(timing:CloneTiming){
  return {natural:timing.ms?timing.natural*1000/timing.ms:0,prefill:timing.prefills?timing.prefillMs/timing.prefills/1000:2,
    perCharacter:timing.characters?timing.spoken/timing.characters:CLONE_SECONDS_PER_CHARACTER};
}
/** Audio that must be ready so `characters` not yet requested, plus `phraseLeft` seconds still to make of the phrase
 * in progress, play without a pause at `rate` audio seconds per second, paying a prefill per later request and
 * still leaving every later phrase its CLONE_START_SECONDS. */
function cloneLead(timing:CloneTiming,characters:number,phraseLeft:number,rate:number,speed:number){
  const {prefill,perCharacter}=cloneRates(timing);
  return cloneReserveSeconds({remainingSeconds:phraseLeft+characters*perCharacter/speed,speed:rate,waitSeconds:Math.ceil(characters/320)*prefill},0)+CLONE_START_SECONDS;
}
type Voice=typeof VOICES[number]['name'];
/** Fine-tuned Kural Qwen voices on the Q7 browser runtime, keyed as in lib/qwen-source.mjs. */
const FINETUNED:Partial<Record<Voice,'madhan'|'kavi'>>={'Madhan-tuned':'madhan','Kavi-tuned':'kavi'};
const SUGGESTIONS=[
  {title:'Learn something',prompt:'Why does the sky look blue?'},
  {title:'Find inspiration',prompt:'Tell me a two-sentence bedtime story.'},
  {title:'Make a little plan',prompt:'What should I cook with rice and eggs?'},
];
/** Speed range every engine accepts; the control moves in 0.01× steps. */
const MIN_SPEED=0.5,MAX_SPEED=2;
const roundSpeed=(value:number)=>Math.min(MAX_SPEED,Math.max(MIN_SPEED,Math.round(value*100)/100));
type Message={id:string;role:'user'|'assistant';text:string;voice?:string;audio?:{url:string;rate:number}};
type Reveal={id:string;start:number;end:number};
/** One answer being written by the model and spoken phrase by phrase at the same time. */
type Session={id:string;phrases:SpeechPhrase[];cursor:number;inFlight:boolean;voice:string;speed:number;streaming:boolean;pieces:Float32Array[];samples:number;text:string;textDone:boolean;pending:{pcm:Float32Array;cues:PhraseCue[];phrase:number}[];requestStarted:number;generationMs:number;phraseSamples:number;lastChunkAt:number;phraseLive:boolean;requestSpeed:number;planned:number;askedAt:number;heard:boolean;timer?:ReturnType<typeof setTimeout>};

let sessionTheme:boolean|undefined;
function readTheme(){
  if(sessionTheme!==undefined)return sessionTheme;
  try{return localStorage.getItem('kural-theme')==='dark';}catch{return false;}
}
function subscribeTheme(callback:()=>void){
  const changed=()=>{sessionTheme=undefined;callback();};
  window.addEventListener('storage',changed);window.addEventListener('kural-theme',callback);
  return()=>{window.removeEventListener('storage',changed);window.removeEventListener('kural-theme',callback);};
}

async function audioFile(pcm:Float32Array,rate:number):Promise<string>{
  let samples=pcm;
  if(rate!==24000){
    const offline=new OfflineAudioContext(1,Math.round(pcm.length*rate/24000),rate);
    const buffer=offline.createBuffer(1,pcm.length,24000);buffer.getChannelData(0).set(pcm);
    const source=offline.createBufferSource();source.buffer=buffer;source.connect(offline.destination);source.start();
    samples=(await offline.startRendering()).getChannelData(0);
  }
  return URL.createObjectURL(new Blob([wav(samples,rate)],{type:'audio/wav'}));
}

export default function Home(){
  const [messages,setMessages]=useState<Message[]>([]);
  const [draft,setDraft]=useState('');
  const [speed,setSpeed]=useState(1.2);
  const [speedText,setSpeedText]=useState<string|null>(null);
  const [naturalPaceOnly,setNaturalPaceOnly]=useState(false);
  const streamingVoice=useRef(false);
  const [sampleRate,setSampleRate]=useState(48000);
  const dark=useSyncExternalStore(subscribeTheme,readTheme,()=>false);
  const [ready,setReady]=useState(false);
  const [loading,setLoading]=useState('Loading model…');
  const [progress,setProgress]=useState(0);
  const [error,setError]=useState('');
  const [phase,setPhase]=useState<'idle'|'generating'|'playing'>('idle');
  const [engineVersion,setEngineVersion]=useState(0);
  const [serverMode,setServerMode]=useState(false);
  const [forceBrowser,setForceBrowser]=useState(false);
  const [gpuAcceleration,setGpuAcceleration]=useState(false);
  const [accelerationStatus,setAccelerationStatus]=useState('');
  const [speaking,setSpeaking]=useState('');
  const [reveal,setReveal]=useState<Reveal|null>(null);
  const [copiedId,setCopiedId]=useState('');
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [voice,setVoice]=useState<Voice>('Hugo');
  const [tunedAvailable,setTunedAvailable]=useState(false);
  const [voiceMenuOpen,setVoiceMenuOpen]=useState(false);
  const voiceMenu=useRef<HTMLDivElement|null>(null);
  const settingsMenu=useRef<HTMLDivElement|null>(null);
  const live=useRef<Session|null>(null);
  const answer=useRef<AbortController|null>(null);
  const log=useRef<HTMLDivElement|null>(null);
  const content=useRef<HTMLDivElement|null>(null);
  const followLatest=useRef(true);
  const [showLatest,setShowLatest]=useState(false);
  const composer=useRef<HTMLTextAreaElement|null>(null);
  const transcriptPlayback=useRef<TranscriptPlayback|null>(null);
  const transcriptFrame=useRef<number|null>(null);
  const engine=useRef<Worker|null>(null);
  const readyRef=useRef(false);
  const player=useRef<AudioContext|null>(null);
  const sources=useRef(new Set<AudioBufferSourceNode>());
  const active=useRef(false);
  const job=useRef('');
  const generating=useRef(false);
  const outputRate=useRef(48000);
  const pendingSources=useRef(0);
  const scheduledUntil=useRef(0);
  const cloneTiming=useRef(cloneTimingStart());
  const objectUrls=useRef<string[]>([]);
  const copyTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const replay=useRef<HTMLAudioElement|null>(null);
  const [replayingId,setReplayingId]=useState('');
  const busy=phase!=='idle';
  const hasMessages=messages.length>0;

  const finishIfDone=useCallback(()=>{
    if(!generating.current&&pendingSources.current===0){
      active.current=false;setPhase('idle');setSpeaking('');
    }else if(generating.current&&pendingSources.current===0)setPhase('generating');
  },[]);
  const syncTranscript=useCallback(function sync(){
    transcriptFrame.current=null;
    const context=player.current,playback=transcriptPlayback.current;
    if(!context||!playback||!job.current)return;
    if(context.state==='running'){
      const timestamp=context.getOutputTimestamp?.();
      const now=timestamp?.performanceTime&&timestamp.contextTime!==undefined
        ?Math.min(context.currentTime,timestamp.contextTime+(performance.now()-timestamp.performanceTime)/1000)
        :Math.max(0,context.currentTime-context.baseLatency-(context.outputLatency||0));
      let changed=false;
      while(playback.cursor<playback.cues.length&&playback.cues[playback.cursor].at<=now){
        playback.active=playback.cues[playback.cursor++];
        playback.end=playback.active.end;changed=true;
      }
      if(playback.active&&now>=playback.active.until){playback.active=null;changed=true;}
      if(changed){
        const id=job.current,start=playback.active?.start??playback.end,end=playback.end;
        setReveal(previous=>previous&&previous.id===id&&previous.start===start&&previous.end===end?previous:{id,start,end});
      }
    }
    if(generating.current||pendingSources.current>0||playback.active||playback.cursor<playback.cues.length)transcriptFrame.current=requestAnimationFrame(sync);
  },[]);
  const queueAudio=useCallback((pcm:Float32Array,jobId:string,cues:PhraseCue[])=>{
    const context=player.current;if(!context||jobId!==job.current)return;
    const buffer=context.createBuffer(1,pcm.length,24000);buffer.getChannelData(0).set(pcm);
    const source=context.createBufferSource();source.buffer=buffer;source.connect(context.destination);
    const at=Math.max(context.currentTime+.015,scheduledUntil.current);scheduledUntil.current=at+buffer.duration;
    sources.current.add(source);
    pendingSources.current++;source.onended=()=>{sources.current.delete(source);source.disconnect();if(jobId!==job.current)return;pendingSources.current--;finishIfDone();};
    source.start(at);setPhase('playing');
    if(transcriptPlayback.current&&cues.length){
      transcriptPlayback.current.cues.push(...cues.map(cue=>({...cue,at:at+cue.at,until:at+cue.until})));
      if(transcriptFrame.current===null)transcriptFrame.current=requestAnimationFrame(syncTranscript);
    }
  },[finishIfDone,syncTranscript]);
  // A tuned voice's held audio plays only when it can go on without a pause. The phrase being made starts once the
  // rest of it is covered, so a sentence never breaks. The first audio also waits until the rest of the answer is
  // covered, for at most CLONE_MAX_WAIT_MS; past that, any unavoidable pause falls between sentences.
  const releaseClone=useCallback(function release(stream:Session){
    if(live.current!==stream||!stream.pending.length)return;
    const timing=cloneTiming.current,{natural,perCharacter}=cloneRates(timing),now=performance.now();
    const ahead=Math.max(0,scheduledUntil.current-(player.current?.currentTime??0));
    const current=stream.inFlight?stream.cursor:-1,phrase=stream.phrases[current],rate=natural/stream.requestSpeed;
    const seconds=(pieces:Session['pending'])=>pieces.reduce((sum,piece)=>sum+piece.pcm.length/24000,0);
    const firstCurrent=stream.pending.findIndex(piece=>piece.phrase===current);
    const finished=firstCurrent<0?stream.pending.length:firstCurrent,buffered=seconds(stream.pending);
    const phraseLeft=phrase?Math.max(0,phrase.text.length*perCharacter/stream.requestSpeed-stream.phraseSamples/24000):0;
    // Audio of finished phrases always may play; the phrase being made also needs its rest covered while that plays.
    const covered=!phrase||stream.phraseLive||rate>0&&buffered+rate*(ahead+seconds(stream.pending.slice(0,finished)))
      >=cloneReserveSeconds({remainingSeconds:phraseLeft,speed:rate,waitSeconds:0},CLONE_START_SECONDS);
    const count=covered?stream.pending.length:finished;
    if(!count)return;
    if(!stream.heard&&now-stream.askedAt<CLONE_MAX_WAIT_MS){
      const characters=Math.max(0,stream.text.length-(phrase?phrase.end:stream.phrases[stream.cursor-1]?.end??0));
      const speed=cloneTempo({speed:stream.speed,natural,covered:false});
      if(buffered<cloneLead(timing,characters,phraseLeft,natural/speed,speed)){
        clearTimeout(stream.timer);stream.timer=setTimeout(()=>release(stream),stream.askedAt+CLONE_MAX_WAIT_MS-now);
        return;
      }
    }
    for(const piece of stream.pending.splice(0,count))queueAudio(piece.pcm,stream.id,piece.cues);
    if(count>finished)stream.phraseLive=true;
    stream.heard=true;
  },[queueAudio]);
  const stop=useCallback(()=>{
    live.current=null;answer.current?.abort();answer.current=null;
    if(transcriptFrame.current!==null)cancelAnimationFrame(transcriptFrame.current);
    transcriptFrame.current=null;transcriptPlayback.current=null;
    setSpeaking('');
    const previousJob=job.current;job.current='';generating.current=false;active.current=false;pendingSources.current=0;scheduledUntil.current=0;
    for(const source of sources.current){try{source.stop();}catch{/* A source may already have ended. */}source.disconnect();}sources.current.clear();
    if(previousJob)engine.current?.postMessage({type:'cancel',job:previousJob});
    setPhase('idle');
  },[]);
  const getPlayer=useCallback((rate:number)=>{
    if(!player.current||player.current.state==='closed'||player.current.sampleRate!==rate){
      void player.current?.close();player.current=new AudioContext({sampleRate:rate,latencyHint:'interactive'});
    }
    return player.current;
  },[]);
  const attachAudio=useCallback(async(pcm:Float32Array,id:string)=>{
    try{
      const rate=outputRate.current,url=await audioFile(pcm,rate);
      if(job.current!==id){URL.revokeObjectURL(url);return;}
      objectUrls.current.push(url);
      setMessages(list=>list.map(message=>message.id===id?{...message,audio:{url,rate}}:message));
    }catch{/* The answer was spoken; only the download could not be prepared. */}
    if(job.current===id)finishIfDone();
  },[finishIfDone]);
  const pumpLive=useCallback(function pump(){
    const stream=live.current;
    if(!stream||job.current!==stream.id)return;
    if(stream.inFlight)return;
    const drained=stream.cursor===stream.phrases.length;
    const done=drained&&stream.textDone;
    const ahead=Math.max(0,scheduledUntil.current-(player.current?.currentTime??0));
    const buffered=stream.pending.reduce((sum,piece)=>sum+piece.pcm.length/24000,0);
    const spokenCharacters=stream.phrases.slice(0,stream.cursor).reduce((sum,phrase)=>sum+phrase.text.length,0);
    const secondsPerCharacter=stream.samples/24000/Math.max(1,spokenCharacters);
    const remainingSeconds=stream.phrases.slice(stream.cursor).reduce((sum,phrase)=>sum+phrase.text.length*secondsPerCharacter,0);
    const nextSeconds=(stream.phrases[stream.cursor]?.text.length??0)*secondsPerCharacter;
    const generationRate=stream.generationMs/Math.max(1,stream.samples/24);
    // The model writes faster than the engine can speak, so a short head start is enough;
    // the adaptive terms still hold playback back when the engine cannot keep ahead.
    const reserve=Math.max(1.5,nextSeconds*generationRate*1.25+.5,remainingSeconds*Math.max(0,generationRate*1.15-1)+1);
    if(done||!stream.streaming&&(ahead>.1||buffered>=reserve)){
      for(const piece of stream.pending)queueAudio(piece.pcm,stream.id,piece.cues);
      stream.pending=[];
    }
    if(done){
      live.current=null;generating.current=false;
      if(!stream.samples){active.current=false;setPhase('idle');setSpeaking('');return;}
      const pcm=new Float32Array(stream.samples);
      let offset=0;for(const piece of stream.pieces){pcm.set(piece,offset);offset+=piece.length;}
      void attachAudio(pcm,stream.id);
      return;
    }
    // A streamed answer waits here until the next words arrive.
    if(drained)return;
    let speed=stream.speed;
    if(stream.streaming){
      const timing=cloneTiming.current,{natural}=cloneRates(timing);
      const characters=stream.text.length-(stream.phrases[stream.cursor-1]?.end??0);
      speed=cloneTempo({speed,natural,covered:ahead+buffered>=cloneLead(timing,characters,0,natural/speed,speed)});
      // Adaptive chunking: an engine near real time merges sentences, since each prefill it saves is a pause avoided;
      // a much slower one speaks sentence by sentence, so its unavoidable waits are short and fall at each sentence end.
      combineClonePhrases(stream.phrases,stream.cursor,stream.text,natural/speed>=.7?320:0);
    }
    stream.inFlight=true;stream.requestStarted=performance.now();stream.phraseSamples=0;stream.phraseLive=false;stream.requestSpeed=speed;stream.planned=speed;
    engine.current?.postMessage({type:'generate',job:stream.id,text:stream.phrases[stream.cursor].text,voice:stream.voice,speed,continuation:!stream.textDone||stream.cursor<stream.phrases.length-1});
  },[attachAudio,queueAudio]);
  useEffect(()=>{
    const controller=new AbortController();
    // Both tuned voices share the hosted configuration, so one probe covers the pair.
    void fetch('/api/clone?voice=kavi',{cache:'no-store',signal:controller.signal})
      .then(async response=>response.ok&&(await response.json() as SpeechConfiguration).browserClone===true)
      .then(available=>{if(!controller.signal.aborted)setTunedAvailable(available);})
      .catch(()=>{});
    return()=>controller.abort();
  },[]);
  useEffect(()=>{
    const controller=new AbortController();let instance:Worker|undefined;
    let computePool:{spawn(message:unknown):Promise<void>;terminate():void}|undefined;
    let spawnCompute:string|undefined;
    // A new engine is measured afresh.
    cloneTiming.current=cloneTimingStart();
    void(async()=>{
    let configuration:SpeechConfiguration;
    const finetuned=FINETUNED[voice];
    if(voice==='Jack'||voice==='Female Student')configuration={mode:'browser'};
    else if(finetuned){
      const response=await fetch('/api/clone?voice='+finetuned,{cache:'no-store',signal:controller.signal});
      configuration=await response.json() as SpeechConfiguration;
      if(!response.ok||!configuration.browserClone)throw new Error(configuration.error??`${voice} could not load.`);
    }
    else if(forceBrowser)configuration={mode:'browser'};
    else{
      const response=await fetch('/api/tts',{cache:'no-store',signal:controller.signal});
      configuration=await response.json() as SpeechConfiguration;
      if(controller.signal.aborted)return;
      setServerMode(configuration.mode==='native');
      if(!response.ok)throw new Error(configuration.error??'The speech engine could not load. Please retry.');
    }
    if(controller.signal.aborted)return;
    if(configuration.browserClone){
      const computeUrl=new URL('/qwen-browser/dist/host/compute.js',window.location.origin).href;
      const {ComputePool, SPAWN_COMPUTE} = await import(/* webpackIgnore: true */ /* @vite-ignore */ computeUrl);
      if(controller.signal.aborted)return;
      spawnCompute=SPAWN_COMPUTE;
      computePool=new ComputePool((message:string)=>{
        stop();readyRef.current=false;setReady(false);setError(message);
        instance?.terminate();computePool?.terminate();
      });
    }
    setServerMode(configuration.mode==='native');
    streamingVoice.current=configuration.browserClone===true||configuration.info?.streaming===true;
    setNaturalPaceOnly(configuration.info?.naturalPaceOnly===true);
    const workerUrl=configuration.browserClone?'/engine/qwen-browser.worker.js'
      :voice==='Female Student'?'/engine/jack.worker.js?voice=female-student&name=Female%20Student'
      :voice==='Jack'?'/engine/jack.worker.js':configuration.mode==='native'?'/engine/native.worker.js'
      :gpuAcceleration?'/engine/webgpu.worker.js':'/engine/tts.worker.js';
    instance=new Worker(workerUrl,{type:'module'});engine.current=instance;
    instance.onmessage=(event:MessageEvent<WorkerReply>)=>{
      const data=event.data;
      if(computePool&&data.type===spawnCompute){void computePool.spawn(data);return;}
      if(data.type==='ready'||data.type==='backend')setAccelerationStatus(data.info.fallbackReason?'Using CPU fallback':data.info.provider==='WebGPU + WebAssembly'?'GPU acceleration active':'');
      if(data.type==='loading'){setLoading(data.message);setProgress(data.progress);}
      if(data.type==='ready'){
        readyRef.current=true;setReady(true);setLoading('Ready');setProgress(100);
        // A tuned voice's warm-up measured this device, so the first answer is planned from its first words.
        const timing=data.info.timing;
        if(timing)cloneTiming.current={...cloneTimingStart(),ms:timing.ms,natural:timing.natural,prefillMs:timing.prefillMs,prefills:1};
      }
      if(data.type==='error'){
        if(data.job&&data.job!==job.current)return;
        stop();setError(data.message);
        if(!data.job){readyRef.current=false;setReady(false);}
      }
      if(data.type==='chunk'&&data.job===job.current&&live.current?.streaming){
        const stream=live.current,phrase=stream.phrases[stream.cursor],timing=cloneTiming.current,now=performance.now();
        stream.pending.push({pcm:data.chunk,phrase:stream.cursor,cues:[{at:0,until:data.chunk.length/24000,start:phrase.start,end:phrase.end}]});
        // Chunk-to-chunk time is the engine's steady speed; the wait before a phrase's first chunk is its prefill.
        if(stream.phraseSamples){timing.ms+=now-stream.lastChunkAt;timing.natural+=data.chunk.length*stream.requestSpeed/24000;}
        else{timing.prefillMs+=now-stream.requestStarted;timing.prefills++;}
        stream.lastChunkAt=now;stream.phraseSamples+=data.chunk.length;
        // Mid-sentence, a stalled engine eases the pace by up to 15% until the audio ready ahead recovers,
        // so speech slows slightly instead of running dry.
        if(stream.heard){
          const ready=Math.max(0,scheduledUntil.current-(player.current?.currentTime??0))+stream.pending.reduce((sum,piece)=>sum+piece.pcm.length/24000,0);
          const next=ready<CLONE_START_SECONDS?Math.max(.5,Math.min(stream.planned,stream.speed*.85)):ready>2*CLONE_START_SECONDS?stream.planned:stream.requestSpeed;
          if(next!==stream.requestSpeed){stream.requestSpeed=next;engine.current?.postMessage({type:'tempo',job:stream.id,speed:next});}
        }
        releaseClone(stream);
      }
      if(data.type==='complete'&&data.job===job.current){
        const stream=live.current;
        if(stream?.id!==data.job)return;
        const phrase=stream.phrases[stream.cursor];
        if(stream.streaming){
          const timing=cloneTiming.current;
          timing.spoken+=data.pcm.length*stream.requestSpeed/24000;timing.characters+=phrase.text.length;
        }else stream.pending.push({pcm:data.pcm,cues:wordCues(data.pcm,stream.text,phrase),phrase:stream.cursor});
        stream.pieces.push(data.pcm);stream.samples+=data.pcm.length;
        stream.generationMs+=performance.now()-stream.requestStarted;
        stream.cursor++;stream.inFlight=false;pumpLive();
        // The finished phrase is held only while starting from silence would still leave a pause ahead.
        if(stream.streaming)releaseClone(stream);
      }
    };
    instance.onerror=()=>{stop();readyRef.current=false;setReady(false);setError('The voice could not load. Please retry in a current Chrome or Edge browser.');};
    instance.postMessage({
      type:'load',
      info:configuration.info,
      ...(configuration.browserClone?{voice:finetuned,modelBaseUrl:configuration.modelBaseUrl}:{}),
    });
    })().catch(error=>{if(controller.signal.aborted)return;readyRef.current=false;setReady(false);setError(error instanceof Error?error.message:'The speech engine could not load. Please retry.');});
    return()=>{controller.abort();instance?.terminate();computePool?.terminate();engine.current=null;readyRef.current=false;};
  },[engineVersion,forceBrowser,gpuAcceleration,pumpLive,releaseClone,stop,voice]);
  useEffect(()=>{
    // The list keeps its identity for the life of the page, so the cleanup sees every URL.
    const urls=objectUrls.current;
    return()=>{
      live.current=null;answer.current?.abort();
      if(transcriptFrame.current!==null)cancelAnimationFrame(transcriptFrame.current);
      transcriptPlayback.current=null;job.current='';
      replay.current?.pause();replay.current=null;urls.forEach(URL.revokeObjectURL);void player.current?.close();if(copyTimer.current)clearTimeout(copyTimer.current);
    };
  },[]);
  useEffect(()=>{
    const view=log.current,thread=content.current;
    if(!view||!thread||!hasMessages)return;
    const observer=new ResizeObserver(()=>{
      if(followLatest.current)view.scrollTop=view.scrollHeight;
      else if(view.scrollHeight<=view.clientHeight){followLatest.current=true;setShowLatest(false);}
    });
    observer.observe(view);observer.observe(thread);
    return()=>observer.disconnect();
  },[hasMessages]);
  useEffect(()=>{
    // Grow the composer with the draft instead of scrolling a one-line box.
    const field=composer.current;
    if(!field)return;
    field.style.height='auto';field.style.height=Math.min(field.scrollHeight,168)+'px';
  },[draft]);

  useEffect(()=>{
    if(!settingsOpen)return;
    settingsMenu.current?.querySelector<HTMLElement>('[role="dialog"]')?.focus();
    const outside=(event:PointerEvent)=>{if(!settingsMenu.current?.contains(event.target as Node))setSettingsOpen(false);};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){setSettingsOpen(false);settingsMenu.current?.querySelector<HTMLButtonElement>('.settings-button')?.focus();}};
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
  },[settingsOpen]);
  useEffect(()=>{
    if(!voiceMenuOpen)return;
    voiceMenu.current?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]')?.focus();
    const outside=(event:PointerEvent)=>{if(!voiceMenu.current?.contains(event.target as Node))setVoiceMenuOpen(false);};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){setVoiceMenuOpen(false);voiceMenu.current?.querySelector<HTMLButtonElement>('.voice-badge')?.focus();}};
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
  },[voiceMenuOpen]);
  function chooseVoice(next:Voice){
    setVoiceMenuOpen(false);
    if(next===voice||busy)return;
    // Each voice has its own engine: switching loads it, as a retry does.
    // The tuned voices start at their natural pace; the slider still changes it.
    if(FINETUNED[next])setSpeed(1);
    stop();stopReplay();setError('');readyRef.current=false;setReady(false);setLoading(FINETUNED[next]?`Loading ${next}…`:next==='Jack'?'Loading Jack…':next==='Female Student'?'Loading Female Student…':'Loading model…');setProgress(0);setAccelerationStatus('');setVoice(next);
  }
  function toggleTheme(){
    const next=!dark;sessionTheme=next;
    try{localStorage.setItem('kural-theme',next?'dark':'light');}catch{/* The theme still works for this visit. */}
    window.dispatchEvent(new Event('kural-theme'));
  }
  function stopReplay(){
    replay.current?.pause();replay.current=null;setReplayingId('');
  }
  function toggleReplay(message:Message){
    if(replayingId===message.id){stopReplay();return;}
    if(!message.audio||busy)return;
    stopReplay();
    // Replays the answer's saved recording, so the model does not run again.
    const audio=new Audio(message.audio.url);replay.current=audio;setReplayingId(message.id);
    const finished=()=>{if(replay.current===audio){replay.current=null;setReplayingId('');}};
    audio.onended=finished;audio.onerror=finished;
    audio.play().catch(()=>{finished();setError('This answer could not be played. Please try again.');});
  }
  async function copyMessage(message:Message){
    try{
      await navigator.clipboard.writeText(message.text);setCopiedId(message.id);
      if(copyTimer.current)clearTimeout(copyTimer.current);
      copyTimer.current=setTimeout(()=>setCopiedId(''),1800);
    }catch{setError('Copy is unavailable in this browser. Select the text to copy it manually.');}
  }
  function retry(){stop();setError('');readyRef.current=false;setReady(false);setLoading('Loading model…');setProgress(0);setEngineVersion(version=>version+1);}
  const ask=useCallback(async(prompt:string)=>{
    if(!readyRef.current)return;
    stop();stopReplay();setError('');
    followLatest.current=true;setShowLatest(false);
    const id=crypto.randomUUID();
    setMessages(list=>[...list,{id:id+':you',role:'user',text:prompt},{id,role:'assistant',text:'',voice}]);
    setSpeaking(id);setReveal({id,start:0,end:0});setPhase('generating');
    job.current=id;active.current=true;generating.current=true;outputRate.current=sampleRate;
    const stream:Session={id,phrases:[],cursor:0,inFlight:false,voice,speed:naturalPaceOnly?1:speed,streaming:streamingVoice.current,pieces:[],samples:0,text:'',textDone:false,pending:[],requestStarted:0,generationMs:0,phraseSamples:0,lastChunkAt:0,phraseLive:false,requestSpeed:1,planned:1,askedAt:performance.now(),heard:false};
    transcriptPlayback.current=playbackFor();live.current=stream;
    const controller=new AbortController();answer.current=controller;
    try{
      await getPlayer(sampleRate).resume();
      if(live.current!==stream)return;
      const segmenter=new AnswerSegmenter({nativeClone:stream.streaming});
      // Hand every completed phrase to the engine the moment the answer allows one.
      const drain=()=>{
        for(let phrase=segmenter.next();phrase;phrase=segmenter.next())stream.phrases.push(phrase);
        stream.text=segmenter.text;
        setMessages(list=>list.map(message=>message.id===id?{...message,text:segmenter.text}:message));
        pumpLive();
      };
      for await(const delta of streamAnswer(prompt,controller.signal)){
        if(live.current!==stream)return;
        segmenter.append(delta);drain();
      }
      if(live.current!==stream)return;
      segmenter.finish();stream.textDone=true;drain();
      if(!stream.phrases.length)throw new Error('The assistant returned an empty answer. Please retry.');
    }catch(e){
      if(live.current!==stream||controller.signal.aborted)return;
      stop();setError(e instanceof Error?e.message:'The assistant could not answer. Please retry.');
      if(!stream.text)setMessages(list=>list.filter(message=>message.id!==id));
    }finally{if(answer.current===controller)answer.current=null;}
  },[getPlayer,naturalPaceOnly,pumpLive,sampleRate,speed,stop,voice]);
  function send(){
    if(busy){stop();return;}
    const prompt=draft.trim();
    if(!prompt||!ready)return;
    setDraft('');void ask(prompt);
  }
  function composerKey(event:React.KeyboardEvent<HTMLTextAreaElement>){
    if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();send();}
  }
  function trackScroll(){
    const view=log.current;if(!view)return;
    const atEnd=view.scrollHeight-view.scrollTop-view.clientHeight<64;
    followLatest.current=atEnd;setShowLatest(!atEnd);
  }
  function scrollToLatest(){
    followLatest.current=true;setShowLatest(false);
    const view=log.current;if(view)view.scrollTop=view.scrollHeight;
  }

  const status=!ready?`${loading} ${progress}%`
    :speaking?(phase==='generating'?'Thinking and preparing speech…':'Speaking the answer…')
    :'Press Enter to send · Shift + Enter for a new line';

  return <div className={'chat-shell'+(dark?' dark':'')}>
    <header className="site-header"><div className="header-inner">
      <div className="brand"><span className="brand-symbol" aria-hidden="true"><i/><i/><i/><i/></span><div><h1>Kural <span>TTS</span></h1><p>Give your words a voice.</p></div></div>
      <div className="header-settings">
        <div className="voice-menu" ref={voiceMenu}>
          <button type="button" className="voice-badge" aria-haspopup="menu" aria-expanded={voiceMenuOpen} aria-controls={voiceMenuOpen?'voice-options':undefined} aria-label={'Voice: '+voice+'. Change voice'} title="Change voice" disabled={busy} onClick={()=>setVoiceMenuOpen(open=>!open)}><span aria-hidden="true"/>{voice}<ChevronDown size={14} aria-hidden="true"/></button>
          {voiceMenuOpen&&<div className="voice-options" id="voice-options" role="menu" aria-label="Choose a voice">
            {VOICES.filter(option=>!FINETUNED[option.name]||tunedAvailable).map(option=><button key={option.name} type="button" role="menuitemradio" aria-checked={option.name===voice} onClick={()=>chooseVoice(option.name)}>
              <span className="voice-option-name">{option.name}{option.name===voice&&<Check size={14} aria-hidden="true"/>}</span><span className="voice-option-detail">{option.detail}</span>
            </button>)}
          </div>}
        </div>
        <div className="settings-menu" ref={settingsMenu}>
          <button type="button" className="theme-button settings-button" aria-haspopup="dialog" aria-expanded={settingsOpen} aria-controls={settingsOpen?'speech-settings':undefined} aria-label="Speech settings" title="Speech settings" onClick={()=>setSettingsOpen(open=>!open)}><Settings size={20}/></button>
          {settingsOpen&&<div className="settings-panel" id="speech-settings" role="dialog" aria-labelledby="speech-settings-title" tabIndex={-1}>
            <div className="settings-heading"><strong id="speech-settings-title">Voice & playback</strong><span>Make yourself comfortable.</span></div>
            <div className="control-group fixed-voice"><span><Volume2 size={16} aria-hidden="true"/>Your voice</span><strong>{voice}</strong></div>
            <div className="control-group speed-control"><label htmlFor="speed">{naturalPaceOnly?'Natural pace':'Speed'}</label><input id="speed" type="range" min={MIN_SPEED} max={MAX_SPEED} step="0.01" value={naturalPaceOnly?1:speed} disabled={busy||naturalPaceOnly} onChange={event=>{setSpeedText(null);setSpeed(roundSpeed(Number(event.target.value)));}} aria-valuetext={(naturalPaceOnly?1:speed).toFixed(2)+' times normal speed'}/><span className="speed-value"><input type="number" min={MIN_SPEED} max={MAX_SPEED} step="0.01" inputMode="decimal" aria-label="Exact speed" title="Type an exact speed" value={speedText??(naturalPaceOnly?1:speed).toFixed(2)} disabled={busy||naturalPaceOnly}
              onChange={event=>{const text=event.target.value,value=Number(text);setSpeedText(text);if(text.trim()&&Number.isFinite(value)&&value>=MIN_SPEED&&value<=MAX_SPEED)setSpeed(roundSpeed(value));}}
              onBlur={()=>{const value=Number(speedText);if(speedText?.trim()&&Number.isFinite(value))setSpeed(roundSpeed(value));setSpeedText(null);}}
              onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}}/>×</span></div>
            <div className="control-group"><label htmlFor="sample-rate">Sample rate</label><select id="sample-rate" value={sampleRate} disabled={busy} onChange={event=>setSampleRate(Number(event.target.value))}><option value={24000}>24 kHz (Native)</option><option value={44100}>44.1 kHz</option><option value={48000}>48 kHz</option></select></div>
            <div className="settings-extra">
              {!serverMode&&voice==='Hugo'&&<label className="gpu-toggle"><input type="checkbox" role="switch" checked={gpuAcceleration} disabled={busy} onChange={event=>{setGpuAcceleration(event.target.checked);setAccelerationStatus('');retry();}}/> GPU acceleration{gpuAcceleration&&ready&&accelerationStatus&&<span role="status">{accelerationStatus}</span>}</label>}
              {serverMode&&voice==='Hugo'&&<button type="button" className="link-button" disabled={busy} onClick={()=>{setForceBrowser(true);retry();}}>Use on-device speech</button>}
            </div>
          </div>}
        </div>
        <button className="theme-button" onClick={toggleTheme} aria-label={dark?'Switch to light mode':'Switch to dark mode'} title={dark?'Switch to light mode':'Switch to dark mode'}>{dark?<Sun size={20}/>:<Moon size={20}/>}</button>
      </div>
    </div></header>

    <main className={'chat-main'+(messages.length===0?' empty':'')}>
      <div className="chat-log" ref={log} role="log" aria-live="off" aria-label="Conversation" tabIndex={0} onScroll={trackScroll}>
        <div className="chat-content" ref={content}>
        {messages.length===0
          ?<div className="chat-empty">
            <span className="empty-symbol" aria-hidden="true"><Volume2 size={24}/></span>
            <h2>What’s on your mind?</h2>
            <p>Ask a question. {voice} will talk you through it.</p>
            <div className="chat-suggestions">{SUGGESTIONS.map(suggestion=>
              <button key={suggestion.prompt} type="button" disabled={!ready||busy} onClick={()=>{setDraft('');void ask(suggestion.prompt);}}><strong>{suggestion.title}<ArrowUpRight size={14} aria-hidden="true"/></strong><span>{suggestion.prompt}</span></button>)}
            </div>
          </div>
          :messages.map(message=>{
            const streaming=message.id===speaking&&reveal?.id===message.id;
            const shown=streaming?message.text.slice(0,reveal.end):message.text;
            const mark=streaming?Math.min(reveal.start,shown.length):shown.length;
            return <article key={message.id} className={'chat-row '+message.role}>
              <div className="chat-message">
              <div className="chat-bubble">
                {message.role==='assistant'&&<span className="chat-voice"><Volume2 size={14} aria-hidden="true"/>{message.voice}</span>}
                <p>{shown
                  ?<>{shown.slice(0,mark)}<mark>{shown.slice(mark)}</mark></>
                  :<span className="chat-thinking" aria-label="Preparing the answer"><i/><i/><i/></span>}</p>
              </div>
                {!streaming&&message.text&&<div className="chat-tools">
                  <button type="button" onClick={()=>void copyMessage(message)} aria-label={copiedId===message.id?'Answer copied':'Copy answer'} title={copiedId===message.id?'Copied!':'Copy'}>{copiedId===message.id?<Check size={15}/>:<Copy size={15}/>}</button>
                  {message.audio&&<button type="button" className={replayingId===message.id?'active':undefined} disabled={busy&&replayingId!==message.id} onClick={()=>toggleReplay(message)} aria-pressed={replayingId===message.id} aria-label={replayingId===message.id?'Stop playing this answer':'Play this answer aloud'} title={replayingId===message.id?'Stop':'Listen'}>{replayingId===message.id?<Square size={14}/>:<Volume2 size={15}/>}</button>}
                </div>}
              </div>
            </article>;
          })}
        </div>
      </div>
      {showLatest&&<button type="button" className="jump-latest" onClick={scrollToLatest} aria-label="Jump to latest message" title="Jump to latest message"><ArrowDown size={18}/></button>}
    </main>

    <footer className="composer-bar"><div className="composer-inner">
      {error&&<p className="error-message" role="alert">{error}{!ready&&<button onClick={retry}>Retry</button>}</p>}
      <div className="composer">
        <label className="sr-only" htmlFor="prompt">Ask the assistant</label>
        <textarea id="prompt" ref={composer} value={draft} onChange={event=>setDraft(event.target.value)} onKeyDown={composerKey} rows={1} maxLength={1500} spellCheck={false} placeholder={ready?'Ask anything…':'Loading the voice…'} disabled={!ready&&!busy}/>
        <button className="send-button" onClick={send} disabled={!ready||(!busy&&!draft.trim())} aria-label={busy?'Stop speaking':'Send'} title={busy?'Stop':'Send'}>
          {busy?<Square size={17}/>:!ready?<LoaderCircle className="spinner" size={18}/>:<ArrowUp size={19}/>}
        </button>
      </div>
      <div className="composer-meta">
        <span className="voice-summary">{voice}<span aria-hidden="true"> · </span>{(naturalPaceOnly?1:speed).toFixed(2)}×<span aria-hidden="true"> · </span>{sampleRate/1000} kHz</span>
        <span className={ready&&!busy?'composer-hint':'playback-status'} role="status" data-testid="engine-status">{status}</span>
      </div>
    </div></footer>
  </div>;
}
