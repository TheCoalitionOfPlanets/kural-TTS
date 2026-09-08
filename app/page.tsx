'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Copy, Download, ExternalLink, GitFork, Heart, LoaderCircle, Moon, Play, Square, Sun } from 'lucide-react';
import { wav } from '../lib/audio';
import { planText } from '../lib/text';
import type { WorkerReply } from '../lib/types';

const INITIAL_TEXT='When I arrived at the station, the platform was unusually quiet and the little coffee shop beside the entrance had already closed for the evening. I checked my ticket and looked at the clock. Had I missed the train?';
const VOICES=[['Bella','Voice 2 Female'],['Jasper','Voice 2 Male'],['Luna','Voice 3 Female'],['Bruno','Voice 3 Male'],['Rosie','Voice 4 Female'],['Hugo','Voice 4 Male'],['Kiki','Voice 5 Female'],['Leo','Voice 5 Male']];
type Clip={key:string;pcm:Float32Array;url:string;rate:number};
let sessionTheme:boolean|undefined;
function readTheme(){
  if(sessionTheme!==undefined)return sessionTheme;
  try{return localStorage.getItem('kitten-demo-theme')==='dark';}catch{return false;}
}
function subscribeTheme(callback:()=>void){
  const changed=()=>{sessionTheme=undefined;callback();};
  window.addEventListener('storage',changed);window.addEventListener('kitten-theme',callback);
  return()=>{window.removeEventListener('storage',changed);window.removeEventListener('kitten-theme',callback);};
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
  const [speed,setSpeed]=useState(1);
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
  const engine=useRef<Worker|null>(null);
  const player=useRef<AudioContext|null>(null);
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

  function finishIfDone(){
    if(!generating.current&&pendingSources.current===0){
      active.current=false;setPhase('idle');
      const context=player.current;player.current=null;void context?.close();
    }
  }
  function queueAudio(pcm:Float32Array,jobId:string){
    const context=player.current;if(!context||jobId!==job.current)return;
    const buffer=context.createBuffer(1,pcm.length,24000);buffer.getChannelData(0).set(pcm);
    const source=context.createBufferSource();source.buffer=buffer;source.connect(context.destination);
    const at=Math.max(context.currentTime+.04,scheduledUntil.current);scheduledUntil.current=at+buffer.duration;
    pendingSources.current++;source.onended=()=>{if(jobId!==job.current)return;pendingSources.current--;finishIfDone();};
    source.start(at);setPhase('playing');
  }
  useEffect(()=>{
    const instance=new Worker('/engine/tts.worker.js',{type:'module'});engine.current=instance;
    instance.onmessage=async(event:MessageEvent<WorkerReply>)=>{
      const data=event.data;
      if(data.type==='loading'){setLoading(data.message);setProgress(data.progress);}
      if(data.type==='ready'){setReady(true);setLoading('Ready');setProgress(100);}
      if(data.type==='error'){
        setError(data.message);generating.current=false;active.current=false;setPhase('idle');
        job.current='';void player.current?.close();player.current=null;
      }
      if(data.type==='chunk'&&data.job===job.current)queueAudio(data.chunk,data.job);
      if(data.type==='complete'&&data.job===job.current){
        generating.current=false;
        try{
          const url=await audioFile(data.pcm,outputRate.current);
          if(data.job!==job.current){URL.revokeObjectURL(url);return;}
          objectUrls.current.forEach(URL.revokeObjectURL);objectUrls.current=[url];
          setClip({key:outputKey.current,pcm:data.pcm,url,rate:outputRate.current});
        }catch{setError('Audio played, but the download could not be prepared. Try the native sample rate.');}
        finishIfDone();
      }
    };
    instance.onerror=()=>{setError('The voice could not load. Please retry in a current Chrome or Edge browser.');active.current=false;generating.current=false;setPhase('idle');void player.current?.close();player.current=null;};
    instance.postMessage({type:'load'});
    return()=>{instance.terminate();engine.current=null;};
    // The worker callbacks use refs for the current playback job.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[engineVersion]);
  useEffect(()=>{
    return()=>{objectUrls.current.forEach(URL.revokeObjectURL);void player.current?.close();if(copyTimer.current)clearTimeout(copyTimer.current);};
  },[]);

  function toggleTheme(){
    const next=!dark;sessionTheme=next;
    try{localStorage.setItem('kitten-demo-theme',next?'dark':'light');}catch{/* The theme still works for this visit. */}
    window.dispatchEvent(new Event('kitten-theme'));
  }
  async function copyText(){
    try{await navigator.clipboard.writeText(text);setCopied(true);if(copyTimer.current)clearTimeout(copyTimer.current);copyTimer.current=setTimeout(()=>setCopied(false),1800);}
    catch{setError('Copy is unavailable in this browser. Select the text to copy it manually.');}
  }
  function stop(){
    const wasGenerating=generating.current;job.current='';generating.current=false;active.current=false;pendingSources.current=0;scheduledUntil.current=0;
    const context=player.current;player.current=null;void context?.close();setPhase('idle');
    if(wasGenerating){setReady(false);setLoading('Getting ready…');setProgress(0);setEngineVersion(v=>v+1);}
  }
  function retry(){stop();setError('');setReady(false);setLoading('Loading model…');setProgress(0);setEngineVersion(v=>v+1);}
  async function play(){
    if(active.current){stop();return;}if(!ready)return;
    try{planText(text,'enhanced');}catch(e){setError((e as Error).message.replace('compare','speak'));return;}
    active.current=true;setPhase('generating');setError('');
    const id=crypto.randomUUID();job.current=id;pendingSources.current=0;scheduledUntil.current=0;outputRate.current=sampleRate;outputKey.current=clipKey;
    try{
      const context=new AudioContext({sampleRate});player.current=context;await context.resume();
      if(job.current!==id)return;
      if(clip?.key===clipKey){
        generating.current=false;queueAudio(clip.pcm,id);
        if(clip.rate!==sampleRate){const url=await audioFile(clip.pcm,sampleRate);if(job.current!==id){URL.revokeObjectURL(url);return;}objectUrls.current.forEach(URL.revokeObjectURL);objectUrls.current=[url];setClip({...clip,url,rate:sampleRate});}
      }else{
        generating.current=true;setClip(null);engine.current?.postMessage({type:'generate',job:id,text,voice,speed});
      }
    }catch(e){stop();setError(e instanceof Error?e.message:'Playback could not start. Please try again.');}
  }
  const canDownload=clip?.key===clipKey&&clip.rate===sampleRate;
  const words=text.trim()?text.trim().split(/\s+/).length:0;

  return <div className={'demo-shell'+(dark?' dark':'')}>
    <header className="site-header"><div className="header-inner">
      <div className="brand"><span className="kitten" aria-hidden="true">😻</span><div><h1>Kitten TTS Nano Demo</h1><p>Local text-to-speech in your browser</p></div></div>
      <nav aria-label="Project links"><a className="sponsor-link" href="https://github.com/sponsors/clowerweb" target="_blank" rel="noreferrer" title="Support the original demo creator"><Heart size={19}/>Sponsor</a><a className="github-link" href="https://github.com/KittenML/KittenTTS" target="_blank" rel="noreferrer"><GitFork size={19}/>GitHub<ExternalLink size={14}/></a><button className="theme-button" onClick={toggleTheme} aria-label={dark?'Switch to light mode':'Switch to dark mode'}>{dark?<Sun size={23}/>:<Moon size={23}/>}</button></nav>
    </div></header>
    <main className="demo-main"><section className="speech-card" aria-label="Text to speech">
      <div className="text-input"><label className="sr-only" htmlFor="speech-text">Text to speak</label><textarea id="speech-text" value={text} onChange={e=>{setText(e.target.value);setError('');}} disabled={busy} maxLength={1500} spellCheck={false} placeholder="Write something you’d like to hear…"/><button className={'copy-button'+(copied?' copied':'')} onClick={()=>void copyText()} aria-label={copied?'Text copied':'Copy text'} title={copied?'Copied!':'Copy text'}>{copied?<Check size={19}/>:<Copy size={19}/>}</button></div>
      <div className="text-counts"><span>Words: <b data-testid="word-count">{words}</b></span><span>Characters: <b data-testid="character-count">{text.length}</b></span></div>
      <div className="voice-controls"><div className="control-group"><label htmlFor="voice">Voice:</label><select id="voice" value={voice} disabled={busy} onChange={e=>setVoice(e.target.value)}>{VOICES.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></div><div className="control-group speed-control"><label htmlFor="speed">Speed:</label><input id="speed" type="range" min="0.5" max="2" step="0.1" value={speed} disabled={busy} onChange={e=>setSpeed(Number(e.target.value))} aria-valuetext={speed+' times normal speed'}/><output htmlFor="speed">{speed}x</output></div><div className="control-group"><label htmlFor="sample-rate">Sample Rate:</label><select id="sample-rate" value={sampleRate} disabled={busy} onChange={e=>setSampleRate(Number(e.target.value))}><option value={24000}>24 kHz (Native)</option><option value={44100}>44.1 kHz</option><option value={48000}>48 kHz</option></select></div></div>
      <div className="actions"><button className="play-button" onClick={()=>void play()} disabled={!ready} aria-label={busy?'Stop playback':ready?'Play':'Loading model'}>{busy?<Square size={21}/>:!ready?<LoaderCircle className="spinner" size={22}/>:<Play size={24}/>}<span>{busy?'Stop':ready?'Play':'Loading…'}</span></button><button className="download-button" disabled={!canDownload} onClick={()=>{if(!clip||!canDownload)return;const anchor=document.createElement('a');anchor.href=clip.url;anchor.download='kitten-'+voice.toLowerCase()+'.wav';anchor.click();}}><Download size={20}/>Download Audio</button><span className={ready&&!busy?'sr-only':'playback-status'} role="status" data-testid="engine-status">{!ready?`${loading} ${progress}%`:phase==='generating'?'Preparing your audio…':phase==='playing'?'Playing…':'Ready'}</span></div>
      {error&&<p className="error-message" role="alert">{error}{!ready&&<button onClick={retry}>Retry</button>}</p>}
    </section><p className="demo-footer">Want more TTS demos? Explore the <a href="https://clowerweb.github.io/piper-tts-web-demo/" target="_blank" rel="noreferrer">Piper TTS web demo.</a></p></main>
  </div>;
}
