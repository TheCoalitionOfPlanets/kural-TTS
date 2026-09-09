'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Copy, Download, LoaderCircle, Moon, Play, Radio, Square, Sun } from 'lucide-react';
import { wav } from '../lib/audio';
import { planText } from '../lib/text';
import { LIVE_PARAGRAPH, LIVE_WORD_INTERVAL, LiveTextQueue } from '../lib/live-stream';
import type { SpeechConfiguration, WorkerReply } from '../lib/types';

const INITIAL_TEXT='When I arrived at the station, the platform was unusually quiet and the little coffee shop beside the entrance had already closed for the evening. I checked my ticket and looked at the clock. Had I missed the train?';
const VOICES=[['Bella','Bella · Female'],['Jasper','Jasper · Male'],['Luna','Luna · Female'],['Bruno','Bruno · Male'],['Rosie','Rosie · Female'],['Hugo','Hugo · Male'],['Kiki','Kiki · Female'],['Leo','Leo · Male']];
type Clip={key:string;pcm:Float32Array;url:string;rate:number};
type SpeechInput={text:string;voice:string;speed:number;sampleRate:number};
type LiveSession={id:string;queue:LiveTextQueue;voice:string;speed:number;pieces:Float32Array[];timer:ReturnType<typeof setTimeout>|null;flushTimer:ReturnType<typeof setTimeout>|null};
const AUTO_PLAY_DELAY=700;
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
  const [text,setText]=useState(INITIAL_TEXT);
  const [voice,setVoice]=useState('Bella');
  const [speed,setSpeed]=useState(1.2);
  const [sampleRate,setSampleRate]=useState(24000);
  const dark=useSyncExternalStore(subscribeTheme,readTheme,()=>false);
  const [copied,setCopied]=useState(false);
  const [ready,setReady]=useState(false);
  const [loading,setLoading]=useState('Loading model…');
  const [progress,setProgress]=useState(0);
  const [error,setError]=useState('');
  const [phase,setPhase]=useState<'idle'|'generating'|'playing'>('idle');
  const [clip,setClip]=useState<Clip|null>(null);
  const [engineVersion,setEngineVersion]=useState(0);
  const [serverMode,setServerMode]=useState(false);
  const [forceBrowser,setForceBrowser]=useState(false);
  const [gpuAcceleration,setGpuAcceleration]=useState(false);
  const [accelerationStatus,setAccelerationStatus]=useState('');
  const [autoPlay,setAutoPlay]=useState(false);
  const [liveStreaming,setLiveStreaming]=useState(false);
  const [liveTyping,setLiveTyping]=useState(false);
  const live=useRef<LiveSession|null>(null);
  const textArea=useRef<HTMLTextAreaElement|null>(null);
  const [autoRequest,setAutoRequest]=useState<SpeechInput|null>(null);
  const pendingAuto=useRef<SpeechInput|null>(null);
  const engine=useRef<Worker|null>(null);
  const readyRef=useRef(false);
  const composing=useRef(false);
  const player=useRef<AudioContext|null>(null);
  const sources=useRef(new Set<AudioBufferSourceNode>());
  const active=useRef(false);
  const job=useRef('');
  const generating=useRef(false);
  const outputRate=useRef(24000);
  const outputKey=useRef('');
  const scheduledUntil=useRef(0);
  const pendingSources=useRef(0);
  const objectUrls=useRef<string[]>([]);
  const copyTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const clipKey=JSON.stringify([text,voice,speed]);
  const busy=phase!=='idle';
  const requestAuto=useCallback((input:SpeechInput|null)=>{pendingAuto.current=input;setAutoRequest(input);},[]);

  const finishIfDone=useCallback(()=>{
    if(!generating.current&&pendingSources.current===0){
      active.current=false;setPhase('idle');setLiveStreaming(false);
    }
  },[]);
  const queueAudio=useCallback((pcm:Float32Array,jobId:string)=>{
    const context=player.current;if(!context||jobId!==job.current)return;
    const buffer=context.createBuffer(1,pcm.length,24000);buffer.getChannelData(0).set(pcm);
    const source=context.createBufferSource();source.buffer=buffer;source.connect(context.destination);
    const lead=live.current?.id===jobId ? .015 : .04;
    const at=Math.max(context.currentTime+lead,scheduledUntil.current);scheduledUntil.current=at+buffer.duration;
    sources.current.add(source);
    pendingSources.current++;source.onended=()=>{sources.current.delete(source);source.disconnect();if(jobId!==job.current)return;pendingSources.current--;finishIfDone();};
    source.start(at);setPhase('playing');
  },[finishIfDone]);
  const stop=useCallback(()=>{
    const stream=live.current;live.current=null;
    if(stream){if(stream.timer!==null)clearTimeout(stream.timer);if(stream.flushTimer!==null)clearTimeout(stream.flushTimer);stream.queue.cancel();}
    setLiveStreaming(false);setLiveTyping(false);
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
  const saveClip=useCallback(async(pcm:Float32Array,id:string)=>{
    try{
      const rate=outputRate.current,key=outputKey.current;
      const url=await audioFile(pcm,rate);
      if(job.current!==id){URL.revokeObjectURL(url);return;}
      objectUrls.current.forEach(URL.revokeObjectURL);objectUrls.current=[url];
      setClip({key,pcm,url,rate});
    }catch{if(job.current===id)setError('Audio played, but the download could not be prepared. Try the native sample rate.');}
    if(job.current===id)finishIfDone();
  },[finishIfDone]);
  const pumpLive=useCallback(function pump(){
    const stream=live.current;
    if(!stream||job.current!==stream.id)return;
    if(stream.flushTimer!==null){clearTimeout(stream.flushTimer);stream.flushTimer=null;}
    const now=performance.now(),ahead=Math.max(0,scheduledUntil.current-(player.current?.currentTime??0))*1000;
    const phrase=stream.queue.takePhrase(now,ahead);
    if(phrase!==null){
      engine.current?.postMessage({type:'generate',job:stream.id,text:phrase,voice:stream.voice,speed:stream.speed,continuation:stream.queue.hasMoreText});
    }else if(stream.queue.done){
      live.current=null;generating.current=false;
      const pcm=new Float32Array(stream.pieces.reduce((sum,piece)=>sum+piece.length,0));
      let offset=0;for(const piece of stream.pieces){pcm.set(piece,offset);offset+=piece.length;}
      void saveClip(pcm,stream.id);
    }else if(stream.queue.waiting){
      stream.flushTimer=setTimeout(pump,Math.max(1,Math.min(100,stream.queue.waitMs(now,ahead))));
    }
  },[saveClip]);
  useEffect(()=>{
    const controller=new AbortController();let instance:Worker|undefined;
    void(async()=>{
    let configuration:SpeechConfiguration;
    if(forceBrowser)configuration={mode:'browser'};
    else{
      const response=await fetch('/api/tts',{cache:'no-store',signal:controller.signal});
      configuration=await response.json() as SpeechConfiguration;
      if(controller.signal.aborted)return;
      setServerMode(configuration.mode==='native');
      if(!response.ok)throw new Error(configuration.error??'The speech engine could not load. Please retry.');
    }
    if(controller.signal.aborted)return;
    setServerMode(configuration.mode==='native');
    instance=new Worker(configuration.mode==='native'?'/engine/native.worker.js':gpuAcceleration?'/engine/webgpu.worker.js':'/engine/tts.worker.js',{type:'module'});engine.current=instance;
    instance.onmessage=async(event:MessageEvent<WorkerReply>)=>{
      const data=event.data;
      if(data.type==='ready'||data.type==='backend')setAccelerationStatus(data.info.fallbackReason?'Using CPU fallback':data.info.provider==='WebGPU + WebAssembly'?'GPU acceleration active':'');
      if(data.type==='loading'){setLoading(data.message);setProgress(data.progress);}
      if(data.type==='ready'){readyRef.current=true;setReady(true);setLoading('Ready');setProgress(100);}
      if(data.type==='error'){
        if(data.job&&data.job!==job.current)return;
        stop();requestAuto(null);setError(data.message);
        if(!data.job){readyRef.current=false;setReady(false);}
      }
      if(data.type==='chunk'&&data.job===job.current){
        queueAudio(data.chunk,data.job);
      }
      if(data.type==='complete'&&data.job===job.current){
        const stream=live.current;
        if(stream?.id===data.job){
          stream.pieces.push(data.pcm);stream.queue.completePhrase();pumpLive();
        }else{
          generating.current=false;await saveClip(data.pcm,data.job);
        }
      }
    };
    instance.onerror=()=>{stop();requestAuto(null);readyRef.current=false;setReady(false);setError('The voice could not load. Please retry in a current Chrome or Edge browser.');};
    instance.postMessage({type:'load',info:configuration.info});
    })().catch(error=>{if(controller.signal.aborted)return;readyRef.current=false;setReady(false);setError(error instanceof Error?error.message:'The speech engine could not load. Please retry.');});
    return()=>{controller.abort();instance?.terminate();engine.current=null;readyRef.current=false;};
  },[engineVersion,forceBrowser,gpuAcceleration,pumpLive,queueAudio,requestAuto,saveClip,stop]);
  useEffect(()=>{
    return()=>{
      const stream=live.current;live.current=null;
      if(stream){if(stream.timer!==null)clearTimeout(stream.timer);if(stream.flushTimer!==null)clearTimeout(stream.flushTimer);stream.queue.cancel();}
      objectUrls.current.forEach(URL.revokeObjectURL);void player.current?.close();if(copyTimer.current)clearTimeout(copyTimer.current);
    };
  },[]);
  useEffect(()=>{
    if(liveStreaming&&textArea.current)textArea.current.scrollTop=textArea.current.scrollHeight;
    if(liveStreaming)pumpLive();
  },[text,liveStreaming,pumpLive]);

  function toggleTheme(){
    const next=!dark;sessionTheme=next;
    try{localStorage.setItem('kural-theme',next?'dark':'light');}catch{/* The theme still works for this visit. */}
    window.dispatchEvent(new Event('kural-theme'));
  }
  async function copyText(){
    try{await navigator.clipboard.writeText(text);setCopied(true);if(copyTimer.current)clearTimeout(copyTimer.current);copyTimer.current=setTimeout(()=>setCopied(false),1800);}
    catch{setError('Copy is unavailable in this browser. Select the text to copy it manually.');}
  }
  function retry(){requestAuto(null);stop();setError('');readyRef.current=false;setReady(false);setLoading('Loading model…');setProgress(0);setEngineVersion(v=>v+1);}
  const startSpeech=useCallback(async(input:SpeechInput)=>{
    if(!readyRef.current)return;
    try{planText(input.text,'enhanced');}catch(e){setError((e as Error).message);return;}
    stop();
    active.current=true;setPhase('generating');setError('');
    const key=JSON.stringify([input.text,input.voice,input.speed]);
    const id=crypto.randomUUID();job.current=id;outputRate.current=input.sampleRate;outputKey.current=key;
    try{
      const context=getPlayer(input.sampleRate);await context.resume();
      if(job.current!==id)return;
      if(clip?.key===key){
        generating.current=false;queueAudio(clip.pcm,id);
        if(clip.rate!==input.sampleRate){const url=await audioFile(clip.pcm,input.sampleRate);if(job.current!==id){URL.revokeObjectURL(url);return;}objectUrls.current.forEach(URL.revokeObjectURL);objectUrls.current=[url];setClip({...clip,url,rate:input.sampleRate});}
      }else{
        generating.current=true;setClip(null);engine.current?.postMessage({type:'generate',job:id,text:input.text,voice:input.voice,speed:input.speed});
      }
    }catch(e){if(job.current!==id)return;stop();setError(e instanceof Error?e.message:'Playback could not start. Please try again.');}
  },[clip,getPlayer,queueAudio,stop]);
  useEffect(()=>{
    if(!autoPlay||!autoRequest||!ready)return;
    const timer=setTimeout(()=>{
      // Input events invalidate the old request immediately, even before effect cleanup runs.
      if(pendingAuto.current!==autoRequest||composing.current)return;
      requestAuto(null);void startSpeech(autoRequest);
    },AUTO_PLAY_DELAY);
    return()=>clearTimeout(timer);
  },[autoPlay,autoRequest,ready,requestAuto,startSpeech]);
  function play(){
    requestAuto(null);
    if(active.current){stop();return;}
    void startSpeech({text,voice,speed,sampleRate});
  }
  async function startLive(){
    if(liveStreaming){stop();return;}
    if(!readyRef.current||active.current)return;
    requestAuto(null);setAutoPlay(false);stop();setClip(null);setError('');setText('');
    const id=crypto.randomUUID();job.current=id;active.current=true;generating.current=true;
    outputRate.current=sampleRate;outputKey.current=JSON.stringify([LIVE_PARAGRAPH,voice,speed]);
    const stream:LiveSession={id,queue:new LiveTextQueue(LIVE_PARAGRAPH),voice,speed,pieces:[],timer:null,flushTimer:null};
    live.current=stream;setLiveStreaming(true);setLiveTyping(true);setPhase('generating');
    try{
      await getPlayer(sampleRate).resume();
      if(live.current!==stream)return;
      const tick=()=>{
        if(live.current!==stream||job.current!==id)return;
        if(!stream.queue.backlogged){stream.queue.appendWord();setText(stream.queue.text);}
        if(!stream.queue.typingDone)stream.timer=setTimeout(tick,LIVE_WORD_INTERVAL);
        else{stream.timer=null;setLiveTyping(false);}
      };
      tick();
    }catch(e){if(job.current!==id)return;stop();setError(e instanceof Error?e.message:'Live streaming could not start. Please try again.');}
  }
  function editText(value:string,isComposing=false){
    setText(value);setError('');
    if(autoPlay){stop();requestAuto(!isComposing&&value.trim()?{text:value,voice,speed,sampleRate}:null);}
  }
  function toggleAutoPlay(){
    requestAuto(null);stop();
    const next=!autoPlay;setAutoPlay(next);
    if(next){
      // Unlock audio during the toggle gesture, then reuse this context from typing timers.
      void getPlayer(sampleRate).resume().catch(()=>{setAutoPlay(false);requestAuto(null);setError('Audio could not start. Please enable auto-play again.');});
    }
  }
  function changeVoice(value:string){setVoice(value);requestAuto(pendingAuto.current?{...pendingAuto.current,voice:value}:null);}
  function changeSpeed(value:number){setSpeed(value);requestAuto(pendingAuto.current?{...pendingAuto.current,speed:value}:null);}
  function changeSampleRate(value:number){
    setSampleRate(value);requestAuto(pendingAuto.current?{...pendingAuto.current,sampleRate:value}:null);
    if(autoPlay)void getPlayer(value).resume().catch(()=>{setAutoPlay(false);requestAuto(null);setError('Audio could not start at this sample rate. Try 24 kHz.');});
  }
  const canDownload=clip?.key===clipKey&&clip.rate===sampleRate;
  const words=text.trim()?text.trim().split(/\s+/).length:0;

  return <div className={'demo-shell'+(dark?' dark':'')}>
    <header className="site-header"><div className="header-inner">
      <div className="brand"><span className="brand-symbol" aria-hidden="true"><i/><i/><i/><i/></span><div><h1>Kural <span>TTS</span></h1><p>Give your words a voice.</p></div></div>
      <button className="theme-button" onClick={toggleTheme} aria-label={dark?'Switch to light mode':'Switch to dark mode'} title={dark?'Switch to light mode':'Switch to dark mode'}>{dark?<Sun size={20}/>:<Moon size={20}/>}</button>
    </div></header>
    <main className="demo-main"><section className="speech-card" aria-label="Text to speech">
      <div className="text-input"><label className="input-label" htmlFor="speech-text">Text to speak</label><textarea ref={textArea} id="speech-text" value={text} onChange={e=>editText(e.target.value,composing.current)} onCompositionStart={()=>{composing.current=true;if(autoPlay){requestAuto(null);stop();}}} onCompositionEnd={e=>{composing.current=false;editText(e.currentTarget.value);}} disabled={busy&&!autoPlay&&!liveStreaming} readOnly={liveStreaming} maxLength={1500} spellCheck={false} placeholder="Write something you’d like to hear…"/><button className={'copy-button'+(copied?' copied':'')} onClick={()=>void copyText()} aria-label={copied?'Text copied':'Copy text'} title={copied?'Copied!':'Copy text'}>{copied?<Check size={18}/>:<Copy size={18}/>}</button><button type="button" className="live-stream-button" disabled={!ready||(busy&&!liveStreaming)} aria-pressed={liveStreaming} title={liveStreaming?'Stop typing and streaming speech':'Type a sample paragraph word by word and speak it as it arrives'} onClick={()=>void startLive()}>{liveStreaming?<Square size={14}/>:<Radio size={15}/>}<span>{liveStreaming?'Stop streaming':'Live Streaming'}</span></button></div>
      <div className="text-meta"><button className="auto-play-toggle" type="button" role="switch" aria-checked={autoPlay} aria-label="Auto-play while typing" disabled={liveStreaming} title="Speak the text after a short typing pause" onClick={toggleAutoPlay}><span className="toggle-track" aria-hidden="true"><span/></span>Auto-play</button><div className="text-counts"><span>Words: <b data-testid="word-count">{words}</b></span><span>Characters: <b data-testid="character-count">{text.length}</b></span></div></div>
      <div className="voice-controls"><div className="control-group"><label htmlFor="voice">Voice:</label><select id="voice" value={voice} disabled={busy} onChange={e=>changeVoice(e.target.value)}>{VOICES.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></div><div className="control-group speed-control"><label htmlFor="speed">Speed:</label><input id="speed" type="range" min="0.5" max="2" step="0.1" value={speed} disabled={busy} onChange={e=>changeSpeed(Number(e.target.value))} aria-valuetext={speed+' times normal speed'}/><output htmlFor="speed">{speed}x</output></div><div className="control-group"><label htmlFor="sample-rate">Sample Rate:</label><select id="sample-rate" value={sampleRate} disabled={busy} onChange={e=>changeSampleRate(Number(e.target.value))}><option value={24000}>24 kHz (Native)</option><option value={44100}>44.1 kHz</option><option value={48000}>48 kHz</option></select></div></div>
      <div className="actions"><button className="play-button" onClick={play} disabled={!ready} aria-label={busy?'Stop playback':ready?'Play':'Loading model'}>{busy?<Square size={19}/>:!ready?<LoaderCircle className="spinner" size={20}/>:<Play size={21}/>}<span>{busy?'Stop':ready?'Play':'Loading…'}</span></button><button className="download-button" disabled={!canDownload} onClick={()=>{if(!clip||!canDownload)return;const anchor=document.createElement('a');anchor.href=clip.url;anchor.download='kural-'+voice.toLowerCase()+'.wav';anchor.click();}}><Download size={19}/>Download Audio</button><span className={ready&&!busy&&!autoRequest?'sr-only':'playback-status'} role="status" data-testid="engine-status">{!ready?`${loading} ${progress}%`:liveStreaming?(liveTyping?(phase==='generating'?'Typing and preparing audio…':'Typing and streaming…'):'Finishing the streamed audio…'):phase==='generating'?'Preparing your audio…':phase==='playing'?'Playing…':autoRequest?'Waiting for a typing pause…':'Ready'}</span></div>
      {!serverMode&&<p className="service-note"><label><input type="checkbox" checked={gpuAcceleration} onChange={event=>{setGpuAcceleration(event.target.checked);setAccelerationStatus('');setClip(null);retry();}}/> Use GPU acceleration (experimental)</label>{gpuAcceleration&&ready&&<span role="status"> · {accelerationStatus}</span>}</p>}
      {serverMode&&<p className="service-note">Speech is generated on the server and requires an internet connection. <button type="button" onClick={()=>{setForceBrowser(true);retry();}}>Use on-device speech</button></p>}
      {error&&<p className="error-message" role="alert">{error}{!ready&&<button onClick={retry}>Retry</button>}</p>}
    </section></main>
  </div>;
}
