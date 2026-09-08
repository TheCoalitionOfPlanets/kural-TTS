import test from 'node:test';
import assert from 'node:assert/strict';
import { LatestJobQueue } from '../lib/latest-job.ts';

function deferred(){let release;const promise=new Promise(resolve=>{release=resolve;});return {promise,release};}
test('rapid edits run only the active and latest jobs, and suppress obsolete output',async()=>{
  const gate=deferred(),started=[],published=[],errors=[];let concurrent=0,maxConcurrent=0;
  const queue=new LatestJobQueue(async(request,isCurrent)=>{
    concurrent++;maxConcurrent=Math.max(maxConcurrent,concurrent);started.push(request.job);
    if(request.job==='first')await gate.promise;
    if(isCurrent())published.push(request.job);
    concurrent--;
  },error=>errors.push(error));
  queue.submit({job:'first'});queue.submit({job:'middle'});queue.submit({job:'latest'});
  gate.release();await queue.whenIdle();
  assert.deepEqual(started,['first','latest']);assert.deepEqual(published,['latest']);
  assert.equal(maxConcurrent,1);assert.deepEqual(errors,[]);
});
test('turning auto-play off cancels queued speech and stale cancellation cannot stop a newer job',async()=>{
  const gate=deferred(),published=[];
  const queue=new LatestJobQueue(async(request,isCurrent)=>{if(request.job==='old')await gate.promise;if(isCurrent())published.push(request.job);},()=>{});
  queue.submit({job:'old'});queue.submit({job:'pending'});queue.cancel('pending');queue.cancel('old');
  gate.release();await queue.whenIdle();assert.deepEqual(published,[]);
  queue.submit({job:'new'});queue.cancel('old');await queue.whenIdle();assert.deepEqual(published,['new']);
});
test('obsolete inference errors are hidden, current errors are reported, and the queue recovers',async()=>{
  const gate=deferred(),errors=[],published=[];
  const queue=new LatestJobQueue(async(request,isCurrent)=>{
    if(request.job==='obsolete'){await gate.promise;throw new Error('stale failure');}
    if(request.job==='broken')throw new Error('current failure');
    if(isCurrent())published.push(request.job);
  },(error,request)=>errors.push([request.job,error.message]));
  queue.submit({job:'obsolete'});queue.submit({job:'latest'});gate.release();await queue.whenIdle();
  assert.deepEqual(errors,[]);assert.deepEqual(published,['latest']);
  queue.submit({job:'broken'});await queue.whenIdle();assert.deepEqual(errors,[['broken','current failure']]);
  queue.submit({job:'recovered'});await queue.whenIdle();assert.deepEqual(published,['latest','recovered']);
});
