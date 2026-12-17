import {sameLap} from './timing-recovery.mjs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import {captureLock,atomicBytes} from '../lib/atomic-json.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const year=process.argv[2],root=process.cwd(),dir=path.join(root,'assets/data/local-captures');
if(!/^\d{4}$/.test(year)) throw Error('Expected season year');
await captureLock(root,async commit=>{
  const target=path.join(dir,'index.json'),index=JSON.parse(await readFile(target));
  let changed=0,matched=0,missing=0;
  for(const [key,e] of Object.entries(index.entries)){
    const u=new URL(key,'http://localhost');
    if(process.argv[3] && u.searchParams.get('gp')!==process.argv[3])continue;
    if(u.pathname!='/api/session'||u.searchParams.get('year')!==year)continue;
    const d=JSON.parse(gunzipSync(await readFile(path.join(dir,e.file))));
    const id=d.openf1_session_key;
    if(!Number.isSafeInteger(id)||!d.drivers.some(driver=>driver.laps.some(lap=>!Object.hasOwn(lap,'minis'))))continue;
    const file=sha('https://api.openf1.org/v1/laps?session_key='+id)+'.json.gz';
    const fresh=process.env.APEX_RECOVERY_INPUTS;
    const raw=fresh?gzipSync(await readFile(path.join(fresh,'laps'+id+'.json'))):await readFile(path.join(os.homedir(),'apex-data/openf1',file)).catch(err=>{if(err.code!=='ENOENT')throw err});
    if(!raw)continue;
    const rows=new Map(),starts=new Map();
    for(const r of JSON.parse(gunzipSync(raw))){
      if(r.session_key!==id)throw Error('Wrong session '+file);
      const k=r.driver_number+':'+r.lap_number;
      if(r.date_start){
        const start=r.driver_number+':'+Date.parse(r.date_start);
        starts.set(start,starts.has(start)?null:r);
      }
      rows.set(k,rows.has(k)?null:r);
    }
    let count=0;
    for(const driver of d.drivers)for(const lap of driver.laps){
      if(Object.hasOwn(lap,'minis'))continue;
      const number=Number(driver.number);
      const time=Date.parse(lap.date_start);
      const byLap=rows.get(number+':'+lap.lap);
      // Some archived lap numbers are shifted after a missing boundary.
      const r=starts.get(number+':'+time) || (byLap?.date_start && Number.isFinite(time) &&
        Math.abs(Date.parse(byLap.date_start)-time)>500 ? null : byLap);
      if(!sameLap(lap,r)){missing++;continue;}
      const parts=[1,2,3].map(i=>(r['segments_sector_'+i]||[]).map(v=>Number.isInteger(v)?v:null));
      lap.minis=parts.some(a=>a.length)?parts:null;
      count++;
    }
    if(!count)continue;
    const bytes=gzipSync(JSON.stringify(d),{level:9});
    e.file=sha(bytes).slice(0,24)+'.json.gz';
    await atomicBytes(path.join(dir,e.file),bytes);
    changed++;matched+=count;
  }
  if(changed)await commit(target,index);
  console.log({changed,matched,missing});
});
