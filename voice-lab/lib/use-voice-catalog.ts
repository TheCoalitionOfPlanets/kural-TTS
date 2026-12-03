'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import type {VoiceCatalog,VoiceDefinition} from './voice-catalog';

export function useVoiceCatalog(busy:boolean) {
  const [catalog,setCatalog]=useState<VoiceCatalog>({version:1,defaultVoice:null,voices:[],issues:[]});
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [catalogError,setCatalogError]=useState('');
  const pending=useRef<AbortController|null>(null);
  const availability=useRef(new Map<string,{available:boolean;until:number}>());
  const refresh=useCallback(async()=>{
    // An import or removal never interrupts a spoken answer.
    if(busy||pending.current)return;
    const controller=new AbortController();pending.current=controller;
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]);
    try{
      const response=await fetch('/voices.json',{cache:'no-store',signal});
      if(!response.ok)throw new Error('The voice list could not load. Please retry.');
      const next=await response.json() as VoiceCatalog;
      if(next.version!==1||!Array.isArray(next.voices)||!Array.isArray(next.issues))throw new Error('The voice list is invalid.');
      const available=await Promise.all(next.voices.map(async(voice:VoiceDefinition)=>{
        if(voice.engine!=='qwen')return true;
        const previous=availability.current.get(voice.id);
        if(previous&&previous.until>Date.now())return previous.available;
        try{
          const config=await fetch('/api/clone?voice='+encodeURIComponent(voice.speaker!),{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(3000)])});
          const enabled=config.ok&&((await config.json()) as {browserClone?:boolean}).browserClone===true;
          availability.current.set(voice.id,{available:enabled,until:Date.now()+60000});
          return enabled;
        }catch{
          if(!signal.aborted)availability.current.set(voice.id,{available:false,until:Date.now()+10000});
          return false;
        }
      }));
      signal.throwIfAborted();
      next.voices=next.voices.filter((_,index)=>available[index]);
      setCatalog(previous=>{
        if(JSON.stringify(previous)===JSON.stringify(next))return previous;
        // Keep the selected engine warm when an unrelated package is added.
        return {...next,voices:next.voices.map(voice=>{
          const old=previous.voices.find(item=>item.id===voice.id);
          return old&&JSON.stringify(old)===JSON.stringify(voice)?old:voice;
        })};
      });
      setCatalogError(next.voices.length?'':'No voices are available. Add a compatible voice package.');
    }catch(error){if(!controller.signal.aborted)setCatalogError(error instanceof Error?error.message:'The voice list could not load.');}
    finally{if(pending.current===controller)pending.current=null;}
  },[busy]);
  useEffect(()=>{
    const initial=setTimeout(()=>{void refresh();},0);
    const timer=setInterval(()=>{if(!document.hidden)void refresh();},5000);
    const focus=()=>{void refresh();};window.addEventListener('focus',focus);
    return()=>{clearTimeout(initial);clearInterval(timer);window.removeEventListener('focus',focus);pending.current?.abort();pending.current=null;};
  },[refresh]);
  const selectedVoice=catalog.voices.find(voice=>voice.id===selectedId)
    ??catalog.voices.find(voice=>voice.id===catalog.defaultVoice)??catalog.voices[0];
  return {voices:catalog.voices,issues:catalog.issues,selectedVoice,selectVoice:setSelectedId,refresh,catalogError};
}
