'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { median, summarize, wav } from '../lib/audio';
import { planText } from '../lib/text';
import type { EngineInfo, Mode, Result, Trial, WorkerReply } from '../lib/types';

const presets = {
  Conversation: 'When I arrived at the station, the platform was unusually quiet and the little coffee shop beside the entrance had already closed for the evening. I checked my ticket and looked at the clock. Had I missed the train?',
  'Numbers & dates': 'Dr. Patel, your appointment is on September 8, 2026 at 10:30 am. The consultation costs ₹1,250.50. Please email hello@example.com if you need to reschedule.',
  Storytelling: 'Beyond the garden wall, where the old oak trees whispered in the wind, a little girl discovered a door that nobody else could see. She reached for the handle. Then she heard it: a quiet voice, calling her name.',
};
const modes:Mode[]=['original','enhanced'];
const names={original:'Original strategy',enhanced:'Enhanced pipeline'};
type RunContext={id:string;text:string;voice:string;repeats:number;live:boolean;startedAt:string};
type Vote={choice:'A'|'B'|'tie';preferred:Mode|'tie';at:string};

function Wave({pcm}:{pcm?:Float32Array}) {
  if(!pcm)return <div className="wave-empty">Your voice will take shape here.</div>;
  const bars=Array.from({length:88},(_,i)=>{const from=Math.floor(i*pcm.length/88),to=Math.floor((i+1)*pcm.length/88);let sum=0;for(let j=from;j<to;j+=12)sum+=pcm[j]*pcm[j];return Math.sqrt(sum/Math.max(1,(to-from)/12));});
  const peak=Math.max(...bars,.001);
  return <div className="waveform" role="img" aria-label="Waveform of the generated audio">{bars.map((v,i)=><i key={i} style={{height:Math.max(3,v/peak*54)+'px'}}/>)}</div>;
}

export default function Home() {
  const [text,setText]=useState<string>(presets.Conversation);
  const [voice,setVoice]=useState('Jasper');const [repeats,setRepeats]=useState(3);const [live,setLive]=useState(false);
  const [info,setInfo]=useState<EngineInfo|null>(null);const [loadProgress,setLoadProgress]=useState(0);const [loadMessage,setLoadMessage]=useState('Preparing your browser…');
  const [loadError,setLoadError]=useState(false);const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState({completed:0,total:6,mode:'original' as Mode});const [status,setStatus]=useState('');
  const [results,setResults]=useState<Partial<Record<Mode,Result>>>({});const [finished,setFinished]=useState(false);
  const [context,setContext]=useState<RunContext|null>(null);const [mapping,setMapping]=useState<Mode[]>(['original','enhanced']);
  const [heard,setHeard]=useState<string[]>([]);const [vote,setVote]=useState<Vote|null>(null);
  const [playing,setPlaying]=useState('');const [engineVersion,setEngineVersion]=useState(0);
  const worker=useRef<Worker|null>(null);const initialized=useRef(false);const urls=useRef<string[]>([]);
  const job=useRef<RunContext|null>(null);const trials=useRef<Trial[]>([]);const activeAudio=useRef<HTMLAudioElement|null>(null);
  const audioContext=useRef<AudioContext|null>(null);const nextAudio=useRef(0);

  useEffect(()=>{
    initialized.current=false;
    const instance=new Worker('/engine/tts.worker.js',{type:'module'});worker.current=instance;
    instance.onmessage=(event:MessageEvent<WorkerReply>)=>{
      const data=event.data;
      if(data.type==='loading'){setLoadProgress(data.progress);setLoadMessage(data.message);}
      if(data.type==='ready'){initialized.current=true;setInfo(data.info);setLoadProgress(100);setLoadMessage('Ready to speak, right here on your device.');}
      if(data.type==='error'){setError(data.message);setBusy(false);setFinished(false);setLoadError(!initialized.current);setStatus('Comparison stopped.');void audioContext.current?.close();audioContext.current=null;}
      if(data.type==='progress'){setProgress(data);}
      if(data.type==='chunk'){
        setStatus(`${names[data.mode]} · phrase ${data.index+1} of ${data.count}`);
        const audio=audioContext.current;
        if(job.current?.live&&data.mode==='enhanced'&&audio&&audio.state==='running'){
          const buffer=audio.createBuffer(1,data.chunk.length,24000);buffer.getChannelData(0).set(data.chunk);
          const source=audio.createBufferSource();source.buffer=buffer;source.connect(audio.destination);
          const at=Math.max(audio.currentTime+.035,nextAudio.current);source.start(at);nextAudio.current=at+buffer.duration;
        }
      }
      if(data.type==='trial'){
        trials.current.push(data.trial);const mode=data.trial.mode;
        const modeTrials=trials.current.filter(t=>t.mode===mode);
        const pcm=data.pcm;
        let url:string|undefined;
        if(pcm){url=URL.createObjectURL(new Blob([wav(pcm)],{type:'audio/wav'}));urls.current.push(url);}
        setResults(previous=>{
          const prior=previous[mode];if(!pcm&&!prior)return previous;
          return {...previous,[mode]:{mode,trials:[...modeTrials],...summarize(modeTrials),pcm:pcm||prior!.pcm,url:url||prior!.url}};
        });
      }
      if(data.type==='complete'&&data.job===job.current?.id){setBusy(false);setFinished(true);setStatus('Comparison complete.');setMapping(crypto.getRandomValues(new Uint8Array(1))[0]%2?['original','enhanced']:['enhanced','original']);}
    };
    instance.onerror=(event)=>{setError(event.message||'The speech engine could not start. Try a current Chrome or Edge browser.');setLoadError(!initialized.current);setBusy(false);setFinished(false);};
    instance.postMessage({type:'load'});
    return()=>{instance.terminate();worker.current=null;};
  },[engineVersion]);
  useEffect(()=>()=>{urls.current.forEach(URL.revokeObjectURL);activeAudio.current?.pause();void audioContext.current?.close();},[]);

  function stopAudio(){activeAudio.current?.pause();activeAudio.current=null;setPlaying('');void audioContext.current?.close();audioContext.current=null;nextAudio.current=0;}
  function retry(){stopAudio();setInfo(null);setLoadError(false);setError('');setLoadProgress(0);setLoadMessage('Restarting from the model cache…');setEngineVersion(v=>v+1);}
  function cancel(){worker.current?.terminate();setBusy(false);setFinished(false);setStatus('Cancelled. Restarting the engine.');retry();}
  async function compare(){
    if(!info||busy)return;
    try{planText(text,'original');planText(text,'enhanced');}catch(e){setError((e as Error).message);return;}
    stopAudio();
    if(live){try{const audio=new AudioContext({sampleRate:24000});audioContext.current=audio;await audio.resume();}catch{setError('Live playback is unavailable. Turn it off and compare using the saved clips.');return;}}
    urls.current.forEach(URL.revokeObjectURL);urls.current=[];trials.current=[];
    const current={id:crypto.randomUUID(),text,voice,repeats,live,startedAt:new Date().toISOString()};job.current=current;setContext(current);
    setResults({});setError('');setFinished(false);setBusy(true);setVote(null);setHeard([]);setStatus('Starting randomized trials…');setProgress({completed:0,total:repeats*2,mode:'original'});
    worker.current?.postMessage({type:'compare',job:current.id,text,voice,repeats});
  }
  async function play(key:string,mode:Mode){
    const result=results[mode];if(!result)return;
    const wasPlaying=playing===key;stopAudio();if(wasPlaying)return;
    const element=new Audio(result.url);activeAudio.current=element;
    element.onended=()=>{setPlaying('');if(key==='A'||key==='B')setHeard(previous=>[...new Set([...previous,key])]);};
    element.onerror=()=>{setPlaying('');setError('Audio playback failed. You can download the WAV clip instead.');};
    try{await element.play();setPlaying(key);}catch{setError('Your browser blocked playback. Select Listen again or download the WAV.');}
  }
  function castVote(choice:'A'|'B'|'tie'){
    const preference=choice==='tie'?'tie':mapping[choice==='A'?0:1];setVote({choice,preferred:preference,at:new Date().toISOString()});stopAudio();
  }
  function exportReport(){
    const report={schemaVersion:1,createdAt:new Date().toISOString(),engine:info,environment:{userAgent:navigator.userAgent,logicalProcessors:navigator.hardwareConcurrency},settings:context,measurement:{firstAudio:'Time until the first PCM chunk is ready in the worker; excludes model loading, playback and device output latency.',total:'Normalization, phonemization and sequential model generation; WAV encoding excluded.',order:'Randomized per pair; shared warmed session; one WASM thread.',baseline:'Browser adaptation of original sentence strategy, not an exact Python runtime benchmark.',quality:'One subjective preference for this pair. No MOS or general quality score is inferred.'},results:Object.fromEntries(modes.map(mode=>[mode,results[mode]?{...summarize(results[mode]!.trials),trials:results[mode]!.trials}:null])),listeningVote:vote};
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='kitten-voice-lab-'+(context?.id||'report')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const baseline=results.original,enhanced=results.enhanced;
  const improvement=baseline&&enhanced?(baseline.firstMs-enhanced.firstMs)/baseline.firstMs*100:null;
  const prepared=(()=>{try{return {original:planText(context?.text||text,'original'),enhanced:planText(context?.text||text,'enhanced')};}catch{return null;}})();

  return <div className="lab-shell">
    <header className="topbar"><Link className="brand" href="/"><span className="brand-mark" aria-hidden="true"><i/><i/><i/><i/></span>kitten<span className="brand-divider">/</span><span className="brand-light">voice lab</span></Link><nav aria-label="Main navigation"><a className="nav-active" href="#studio">Studio</a><a href="#results">Benchmarks</a><a href="#listening">Listening test</a></nav><span className="local-tag"><span className="status-dot"/> On your device</span></header>
    <main>
      <section className="intro"><div><p className="eyebrow">A SMALL MODEL. A BIGGER CONVERSATION.</p><h1>Hear the difference.<br/><span>Measure the progress.</span></h1><p className="intro-copy">A playground for faster, more natural speech. Put the original<br className="desktop-break"/> KittenTTS strategy and an enhanced pipeline to the same test.</p></div><div className="engine-card"><div className="engine-icon" aria-hidden="true">◉</div><div><span className="micro-label">YOUR LOCAL ENGINE</span><h3>KittenTTS Nano <span>0.8</span></h3><p>{info?'Loaded in your browser · CPU / WASM':loadError?'Engine could not start':'Loads automatically · about 60 MB'}</p></div><div className="engine-track" role="progressbar" aria-label="Model loading" aria-valuenow={loadProgress} aria-valuemin={0} aria-valuemax={100}><span style={{width:loadProgress+'%'}}/></div><div className="engine-footer" role="status"><span data-testid="engine-status">{info?'Ready'+(info.cached?' · cached':''):loadError?'Connection needed':loadProgress+'%'}</span><span>24 kHz · 8 voices</span></div><p className="engine-message">{loadMessage}</p>{loadError&&<button className="text-button" onClick={retry}>Retry loading ↻</button>}</div></section>
      <section className="studio" id="studio"><div className="section-heading"><h2><span>01</span> Your words, two ways</h2><span>English · Runs locally</span></div><div className="composer"><div className="composer-toolbar"><span className="micro-label">TEXT TO SPEECH</span><div className="preset-list">{Object.entries(presets).map(([name,value])=><button key={name} disabled={busy} aria-pressed={text===value} onClick={()=>setText(value)}>{name}</button>)}</div></div><label className="sr-only" htmlFor="speech-text">Text to synthesize</label><textarea id="speech-text" maxLength={1500} disabled={busy} value={text} onChange={event=>setText(event.target.value)}/><div className="composer-bottom"><div className="select-wrap"><label htmlFor="voice">Voice</label><select id="voice" disabled={busy} value={voice} onChange={e=>setVoice(e.target.value)}>{['Bella','Jasper','Luna','Bruno','Rosie','Hugo','Kiki','Leo'].map(v=><option key={v}>{v}</option>)}</select></div><div className="select-wrap"><label htmlFor="repeats">Trials</label><select id="repeats" value={repeats} disabled={busy} onChange={e=>setRepeats(Number(e.target.value))}><option value={1}>1 · quick</option><option value={3}>3 · median</option><option value={5}>5 · median</option></select></div><span className="speed-label">1.0× <span>Natural pace</span></span>{busy?<button className="primary-button" onClick={cancel}>Cancel comparison <span>×</span></button>:<button className="primary-button" disabled={!info} onClick={()=>void compare()}>Compare voices <span>↗</span></button>}</div></div><div className="composer-notes"><label><input type="checkbox" checked={live} disabled={busy} onChange={e=>setLive(e.target.checked)}/> Play enhanced audio as it arrives</label><span>{text.length.toLocaleString()} / 1,500</span></div>{live&&<p className="inline-note">Live playback adds device activity. Leave it off for the cleanest timing comparison.</p>}
      {error&&<div className="error-panel" role="alert">{error}</div>}
      <div className="run-status" aria-live="polite">{busy?<><span className="status-dot"/>{status} <span>{progress.completed} / {progress.total} trials</span></>:status||'The first visit downloads the model. After that, your browser can reuse its cache.'}</div>
      </section>
      <div className="comparison-grid">{modes.map((mode,i)=>{const result=results[mode];return <section className={'audio-card '+(i?'enhanced':'')} key={mode}><div className="audio-heading"><div><span className="micro-label">{i?'EXPERIMENT':'BROWSER BASELINE'}</span><h2>{i?'Enhanced pipeline':'Original KittenTTS'}</h2></div><span className="mode-tag">{i?'Phrase streaming':'Sentence streaming'}</span></div><Wave pcm={result?.pcm}/><div className="audio-stats"><div><span>FIRST AUDIO</span><strong data-testid={mode+'-first'}>{result?Math.round(result.firstMs).toLocaleString():'—'} <small>ms</small></strong></div><div><span>GENERATION</span><strong>{result?(result.totalMs/1000).toFixed(2):'—'} <small>s</small></strong></div><div><span>REAL-TIME FACTOR</span><strong>{result?result.rtf.toFixed(3):'—'}</strong></div></div><div className="audio-footer"><button disabled={!finished||!result} className="play-button" onClick={()=>void play(mode,mode)} aria-label={playing===mode?'Pause '+names[mode]:'Listen to '+names[mode]}>{playing===mode?'Ⅱ':'▶'} <span>{playing===mode?'Pause':'Listen'}</span></button><span>{result?`${result.duration.toFixed(1)} s audio · ${result.trials.length} trial${result.trials.length>1?'s':''}`:'Waiting for your first comparison'}</span>{result&&finished&&<a className="download-link" href={result.url} download={'kitten-'+mode+'.wav'}>WAV ↓</a>}</div></section>;})}</div>
      <section className="understand"><div className="understand-icon" aria-hidden="true">↗</div><div><h3>{finished&&improvement!==null?`First audio ${Math.abs(improvement).toFixed(1)}% ${improvement>=0?'sooner':'later'} with the enhanced pipeline.`:'Less waiting. More feeling.'}</h3><p>{finished?'This result belongs to this text, voice and browser. Naturalness needs a listening judgment.':'The enhanced pipeline experiments with phrase boundaries, pronunciation and gentler endings. Speed is measured; naturalness is yours to judge.'}</p></div><a href="#listening">Let your ears decide <span>→</span></a></section>
      <section id="results" className="below-section"><div className="section-heading"><h2><span>02</span> Evidence over assumptions</h2>{finished?<button className="text-button" onClick={exportReport}>Export results ↓</button>:<span>Measured on this browser</span>}</div>{finished&&baseline&&enhanced?<div className="results-panel"><div className="results-caption"><strong>{context?.voice} · {context?.repeats} trial{context?.repeats===1?'':'s'} per pipeline</strong><span>{context?.repeats===1?'Single pair · exploratory result':'Median timings · randomized order'}</span></div><div className="table-scroll"><table><thead><tr><th>Measurement</th><th>Original</th><th>Enhanced</th></tr></thead><tbody>{[
        ['First audio ready',`${Math.round(baseline.firstMs)} ms`,`${Math.round(enhanced.firstMs)} ms`],
        ['Total generation',`${(baseline.totalMs/1000).toFixed(2)} s`,`${(enhanced.totalMs/1000).toFixed(2)} s`],
        ['Real-time factor',baseline.rtf.toFixed(3),enhanced.rtf.toFixed(3)],
        ['Audio duration',`${baseline.duration.toFixed(2)} s`,`${enhanced.duration.toFixed(2)} s`],
        ['Phrases per trial',baseline.trials[0].chunkCount,enhanced.trials[0].chunkCount],
        ['Estimated playback gaps',`${Math.round(median(baseline.trials.map(t=>t.queueGapMs)))} ms`,`${Math.round(median(enhanced.trials.map(t=>t.queueGapMs)))} ms`],
      ].map(row=><tr key={row[0]}>{row.map((cell,index)=>index===0?<th scope="row" key={index}>{cell}</th>:<td key={index}>{cell}</td>)}</tr>)}</tbody></table></div><p className="table-note">Lower latency and RTF are better. RTF &lt; 1 means generation is faster than the resulting audio plays. Different audio durations can influence RTF.</p></div>:<div className="empty-panel">Run a comparison to see latency, audio duration, and real-time performance side by side.</div>}
        <details className="methodology"><summary>What exactly are we comparing?</summary><div className="method-grid"><div><h3>One model, two pipelines</h3><p>Both use the same pinned Nano 0.8 weights, voice, speed, warmed session and single WebAssembly thread. Original uses a browser adaptation of KittenTTS’s sentence strategy and fixed tail trimming. Enhanced starts with a shorter phrase, preserves more written information, and trims only low-energy endings.</p><p>This is a browser experiment, not a retrained model or an exact reproduction of the Python benchmark.</p></div><div><h3>Honest measurements</h3><p>First audio measures time to the first generated PCM chunk, including text preparation. It excludes model loading, audio-device latency and WAV encoding. Playback gaps estimate whether later chunks would arrive in time; they do not measure speaker output.</p><p>Naturalness has no automatic score here. Listen blind to pronunciation, rhythm, pauses and word endings. Improvements are hypotheses until the results support them.</p></div></div>{info&&<p className="runtime-note">{info.provider} · {info.threads} thread · warmup complete · model load {(info.loadMs/1000).toFixed(1)} s {info.cached?'from cache':'including download'} · revision {info.revision.slice(0,8)}</p>}</details>
        {prepared&&<details className="methodology"><summary>Inspect the words and phrase boundaries</summary><div className="method-grid">{modes.map(mode=><div key={mode}><h3>{names[mode]} · {prepared[mode].chunks.length} phrases</h3><ol className="phrase-list">{prepared[mode].chunks.map((chunk,i)=><li key={i}>{chunk}</li>)}</ol></div>)}</div><p className="runtime-note">{context?'Prepared text from your latest run.':'Preview of your current text.'} Check that both versions preserve the intended meaning.</p></details>}
      </section>
      <section id="listening" className="below-section"><div className="section-heading"><h2><span>03</span> Let your ears decide</h2><span>A blind listening test</span></div>{finished&&baseline&&enhanced?<div className="listening-panel"><div><h3>Which sounds more like a person?</h3><p>The clip labels are shuffled. Listen to both clips in full, then judge the rhythm, pronunciation and endings.</p></div><div className="blind-clips">{(['A','B'] as const).map((key,i)=><button key={key} className={'blind-clip '+(playing===key?'is-playing':'')} onClick={()=>void play(key,mapping[i])}><span className="clip-letter">{key}</span><span>{playing===key?'Playing… click to pause':'Listen to clip '+key}<small>{heard.includes(key)?'Listened ✓':'Play the full clip'}</small></span><span aria-hidden="true">{playing===key?'Ⅱ':'▶'}</span></button>)}</div><div className="vote-row">{(['A','B','tie'] as const).map(choice=><button key={choice} className="vote-button" disabled={heard.length<2||!!vote} onClick={()=>castVote(choice)}>{choice==='tie'?'No clear difference':`Clip ${choice} feels more natural`}</button>)}</div>{vote?<p className="vote-result" role="status">{vote.preferred==='tie'?'You heard no clear difference.':`You preferred the ${names[vote.preferred].toLowerCase()}.`} Clip A was {names[mapping[0]].toLowerCase()}; clip B was {names[mapping[1]].toLowerCase()}. This is one listener’s preference for this pair, not a general quality score.</p>:<p className="inline-note">{heard.length<2?'Finish both clips to unlock your vote.':'Both clips heard. Your preference stays in this session and can be exported.'} For less bias, use this test before the labeled players above.</p>}</div>:<div className="empty-panel">Your first comparison unlocks two unlabeled clips. No quality scores are assumed.</div>}</section>
      <footer><span>kitten / voice lab</span><span>Your text stays on this device. Model files download from Hugging Face.</span><a href="https://github.com/KittenML/KittenTTS" target="_blank" rel="noreferrer">Powered by KittenTTS ↗</a></footer>
    </main>
  </div>;
}
