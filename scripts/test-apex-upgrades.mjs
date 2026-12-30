import test from 'node:test';
import assert from 'node:assert/strict';
import {matched} from '../next/matching.js';
import {liveService} from '../next/live/service.js';
import {inventory} from './publication-health.mjs';
import {mkdtempSync, mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('qualifying elimination, same compound and an unavailable match',()=>{
 const lap=(phase,time,compound='SOFT',tyre_life=2)=>({phase,time,compound,tyre_life});
 const pair=[{laps:[lap('Q2',80),lap('Q3',79)]},{laps:[lap('Q2',81,'MEDIUM'),lap('Q1',84),{...lap('Q3',78),deleted:true}]}];
 assert.deepEqual(matched(pair,'phase',()=>true).map(l=>l.time),[80,81]);
 assert.deepEqual(matched(pair,'tyres',()=>true).map(l=>l.time),[79,84]);
 assert.equal(matched(pair,'time',()=>true),null);
 pair[1].laps.shift();assert.equal(matched(pair,'phase',()=>true),null);
});
test('Live resumes through late S3, deletion, rollover, a fresh client and replay rewind',async t=>{
 let stream,laps={},calls=0;
 const storage=new Map();
 const previous={fetch:globalThis.fetch,EventSource:globalThis.EventSource,sessionStorage:globalThis.sessionStorage};
 t.after(()=>{for(const [k,v] of Object.entries(previous))Object.defineProperty(globalThis,k,{value:v,writable:true,configurable:true});});
 Object.defineProperty(globalThis,'sessionStorage',{value:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},configurable:true});
 globalThis.EventSource=class{constructor(){stream=this;}close(){}};
 globalThis.fetch=async url=>({ok:true,json:async()=>url.endsWith('/laps')?(calls++,laps):{}});
 let service=liveService('http://fixture');
 t.after(()=>service.close());
 const send=async(path,version,kind='live')=>{
   stream.onmessage({data:JSON.stringify({state:{session:{path},drivers:[{number:'1'}],version,data_time:version},source:{kind,running:true,paused:kind==='replay',position:version}})});
   await new Promise(r=>setImmediate(r));
 };
 await service.open();
 laps={1:[{lap:1}]};await send('A',1);
 const n=calls;await send('A',1);assert.equal(calls,n);
 stream.onerror();laps={1:[{lap:1},{lap:1,s3:31}]};await send('A',2);
 assert.deepEqual(service.s.laps[1],[{lap:1,s3:31}]);
 stream.onerror();laps={1:[{lap:1,deleted:true}]};await send('A',3);
 assert.deepEqual(service.s.laps[1],[]);
 service.close();service=liveService('http://fixture');await service.open();await send('A',3);
 assert.ok(service.s.restored);
 laps={};await send('B',1);assert.deepEqual(service.s.laps,{});
 await send('C',124,'replay');await send('C',40,'replay');assert.equal(service.position(),40);
 assert.equal(storage.size,2);
});
test('private health flags missing payload, changed immutable bytes, stale ratings and a dropped route',()=>{
 const root=mkdtempSync(join(tmpdir(),'apex-health-'));
 const put=(p,v)=>writeFileSync(join(root,p),JSON.stringify(v));
 try{
  for(const dir of ['local-captures','local-telemetry','testing','starts','driving-style'])mkdirSync(join(root,dir));
  const name='a'.repeat(24)+'.json.gz';
  put('local-captures/index.json',{entries:{'/api/session?year=2026':{file:name}}});put('local-captures/'+name,{a:1});
  put('local-telemetry/index.json',{entries:{'2026:A:Q:RUS':name}});put('local-telemetry/'+name,{});
  put('testing/index.json',{});put('starts/2026.json',{races:[1]});put('driving-style/2026.json',{drivers:{RUS:{}}});
  const last=inventory(root);assert.deepEqual(last.issues,[]);
  put('local-captures/'+name,{a:2});
  put('local-telemetry/index.json',{entries:{'2026:B:Q:RUS':'absent.json.gz'}});
  const issues=inventory(root,last).issues.join(' ');
  for(const key of ['immutable','Ratings 2026','absent','missing from rebuild'])assert.ok(issues.includes(key),issues);
 }finally{rmSync(root,{recursive:true,force:true});}
});
