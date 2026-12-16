// Requires the loopback runner. No hosted API fallback is permitted.
import {fastestTeamTelemetrySelections,repeatQualifyingTelemetrySelections,speedBatchPath,driverPhaseSelections,driverPhaseWindows,representativeWindows} from '../qualifying-telemetry.js';
import {qualifyingRepresentatives} from '../corner-geometry.js';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {SOURCE_REVISION,BACKEND_REVISION,RACE_REVISION,RETIREMENT_REVISION} from '../lib/cache-revision.mjs';
import {isRacePerformanceRoute} from '../lib/retirement-revision.mjs';
import {mergeLocalCaptures} from '../lib/local-captures.mjs';
import {confirmedQualifying, confirmedSession} from '../lib/confirmed-qualifying.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2),arg=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
const year=Number(arg('--year',String(new Date().getUTCFullYear()))),gp=arg('--gp','Singapore Grand Prix');
const capturing=args.includes('--capture'),revisions={sourceRevision:SOURCE_REVISION,backendRevision:BACKEND_REVISION,measurementRevision:RACE_REVISION};
const incomplete=[];
function reportIncomplete(message){incomplete.push(message);console.warn(message);}
const origin=`http://127.0.0.1:${Number(process.env.APEX_LOCAL_PORT||54123)}`;
async function request(route,body){
  if(args.includes('--fresh')){
    if(body?.path)body={...body,refresh:true};
    else if(route.startsWith('/api/qualifying-corners?')||route.startsWith('/api/race-corners?'))route+=(route.includes('?')?'&':'?')+'refresh=1';
  }
  const r=await fetch(origin+route,{...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(180000)});const data=await r.json();if(!r.ok)throw new Error(data.detail||'Local calculation failed');return {data,cache:r.headers.get('X-Data-Cache')};}
const status=await request('/api/local-status').then(r=>r.data).catch(()=>null);
if(status?.mode!=='local')throw new Error('Start start-local.cmd (or npm run local) before precomputing. Nothing is computed elsewhere.');
if(capturing&&Object.entries(revisions).some(([k,v])=>status[k]!==v))throw new Error('Local server revisions do not match the checkout. Restart local compute before capturing.');
async function capture(route,data){
  if(!capturing)return;
  if(args.includes('--backend-only') && /^\/api\/(events|session)\?/.test(route))return;
  if(!data||data.detail||data.error||data.lap_data_complete===false||data.position_complete===false)throw new Error('Refusing to publish an invalid capture: '+route.split('?')[0]);
  if(isRacePerformanceRoute(route))
    data={...data,retirement_annotation_revision:RETIREMENT_REVISION};
  await mergeLocalCaptures(root,revisions,[{route,data}]);
}
const start=Date.now();
const calendar=(await request('/api/data',{path:'/api/events?'+new URLSearchParams({year})})).data;
const allEvents=Array.isArray(calendar)?calendar:calendar.events||[];
// --season warms every event whose race has run; otherwise just --gp.
const targets=args.includes('--season')
  ?allEvents.filter(e=>e.date&&new Date(e.date+'T23:59:59Z').getTime()<Date.now())
  :allEvents.filter(e=>e.name===gp);
if(!targets.length)throw new Error('Grand Prix not found in this season');
if(capturing){
  // Preserve independently confirmed qualifying sessions in the captured
  // calendar, not just the one currently being recalculated.
  if(args.includes('--confirmed-local-qualifying'))for(const event of allEvents){
    if(event.session_statuses?.Qualifying!=='completed' && await confirmedQualifying(root,year,event)){
      event.session_statuses={...event.session_statuses,Qualifying:'completed'};
      console.log(`Qualifying completion confirmed by local source capture: ${event.name}.`);
    }
  }
  // --confirmed-local-race: the same evidence for the Race (rebuilding past rounds the source calendar no longer reports).
  if(args.includes('--confirmed-local-race'))for(const event of targets){
    if(event.session_statuses?.Race!=='completed' && await confirmedSession(root,year,event,'Race')){
      event.session_statuses={...event.session_statuses,Race:'completed'};
      console.log(`Race completion confirmed by local source capture: ${event.name}.`);
    }
  }
  // --finished-season: a season that has ended (a year before this one, every event date passed) is complete as a whole;
  // its calendar no longer reports per-session statuses. Each capture still has to pass capture()'s completeness checks.
  if(args.includes('--finished-season')){
    const ended=year<new Date().getUTCFullYear()&&allEvents.length>0&&allEvents.every(e=>e.date&&Date.parse(e.date+'T23:59:59Z')<Date.now());
    if(!ended)throw new Error('--finished-season is only for a season that has ended.');
    for(const event of targets)event.session_statuses={...Object.fromEntries((event.sessions||[]).map(n=>[n,'completed'])),...event.session_statuses};
    console.log(`Season ${year} has ended: its ${targets.length} events' sessions count as completed.`);
  }
  const savedCalendar = args.includes('--backend-only')
    ? JSON.parse(await readFile(path.join(root,'assets/data/events',year+'.json'),'utf8')) : [];
  const retained = Array.isArray(savedCalendar) ? savedCalendar : savedCalendar.events || [];
  for(const event of targets){
    const saved = retained.find(e=>e.name===event.name && e.round===event.round);
    for(const name of ['Qualifying','Race']) {
      const ended = Date.parse(saved?.session_end_dates?.[name]);
      if(saved?.session_statuses?.[name]==='completed' && ended<Date.now() &&
         saved.session_dates?.[name] && Date.parse(saved.session_dates[name])===Date.parse(event.session_dates?.[name]))
        event.session_statuses={...event.session_statuses,[name]:'completed'};
    }
    const status=event.session_statuses||{};
    if(status.Qualifying!=='completed'||(!args.includes('--qualifying-only')&&status.Race!=='completed'))
      throw new Error('Only sessions confirmed complete by the source calendar can be captured.');
  }
  await capture('/api/events?'+new URLSearchParams({year}),calendar);
}
let batch={};
for(const event of targets){
const gp=event.name;
try{
const round=event.round||'';
const get=async route=>{const result=await request('/api/data',{path:route});console.log(JSON.stringify({route:route.split('?')[0],cache:result.cache}));await capture(route,result.data);return result.data;};
const qualifyingRoute='/api/performance?'+new URLSearchParams({year,gp,session:'Q'});
let q;
try {
  q=await get(qualifyingRoute);
} catch(error) {
  if(!args.includes('--backend-only') || !error.message.includes('Performance data is incomplete')) throw error;
  const {execFileSync}=await import('node:child_process');
  execFileSync(process.env.APEX_PYTHON||'python',[path.join(root,'scripts/recover-qualifying-feeds.py'),year,gp],
    {cwd:root,stdio:'inherit',windowsHide:true});
  q=await get(qualifyingRoute);
}
// Qualifying can be prepared and published before the race exists.
// Pass --qualifying-only for a weekend where the race has not run yet.
if(!args.includes('--qualifying-only'))await get('/api/performance?'+new URLSearchParams({year,gp,session:'R'}));
const session=async()=>get('/api/session?'+new URLSearchParams({year,gp,round,session:'Q'}));
// Use the browser's exact representative-selection function and property order.
const windows=fastestTeamTelemetrySelections(q.teams);
batch=await get('/api/performance/trace-batch?'+new URLSearchParams({year,gp,windows:JSON.stringify(windows),measures:'speed'}));
// The page's own driver rule and window builder (qualifying-telemetry.js), so the cached batch is the one it requests.
const picked=driverPhaseSelections(q.teams);
const driverWindows=picked?driverPhaseWindows(picked):representativeWindows(qualifyingRepresentatives({...await session(),year,event:gp},'driver',q.teams));
await get('/api/performance/trace-batch?'+new URLSearchParams({year,gp,windows:JSON.stringify(driverWindows),measures:'speed'}));
for(const subject of ['team','driver']){
  const expanded=repeatQualifyingTelemetrySelections(q.teams,subject);
  if(expanded.length){
    const route=speedBatchPath(year,gp,expanded);
    try{
      const result=await request('/api/data',{path:route});
      const supported=Object.values(result.data.speed_domain?.cars||{}).filter(car=>car.lap_evidence?.laps>=2).length;
      if(supported>=3)await capture(route,result.data);
      console.log(JSON.stringify({subject,repeatTelemetry:result.cache,requested:expanded.length,repeatedEntrants:supported}));
    }catch(error){
      console.warn(`Expanded ${subject} telemetry unavailable for ${gp}: ${error.message}. The single-lap capture remains available.`);
    }
  }
  const query=new URLSearchParams({year,gp,round,subject});
  const cornerResult=await request('/api/qualifying-corners?'+query);
  if(Object.keys(cornerResult.data.traces||{}).length)await capture('/api/qualifying-corners?'+query,cornerResult.data);
  const incomplete=Object.entries(cornerResult.data.traces||{}).filter(([,t])=>t.corner_missing?.length).map(([driver,t])=>({driver,corners:t.corner_missing}));
  console.log(JSON.stringify({subject,corners:cornerResult.cache,complete:cornerResult.data.complete,requested:cornerResult.data.requested,received:cornerResult.data.received,incomplete}));
  if(!cornerResult.data.complete)reportIncomplete(`Qualifying ${subject} corners are partial; missing measurements remain unavailable: ${cornerResult.data.error||JSON.stringify(incomplete)}`);
  if(args.includes('--race')){
    const planRoute='/api/race-corners?'+new URLSearchParams({...Object.fromEntries(query),cached:'1'});
    const plan=(await request(planRoute)).data;
    await capture(planRoute,plan);
    const cached=new Set((plan.snapshots||[]).filter(s=>s.snapshot.complete).map(s=>s.lap+':'+s.compound+':'+s.cohort));
    let completed=cached.size,hits=cached.size;
    for(const group of (plan.groups||[]).filter(g=>!cached.has(g.lap+':'+g.compound+':'+g.cohort))){const route='/api/race-corners?'+new URLSearchParams({...Object.fromEntries(query),lap:group.lap,compound:group.compound,cohort:group.cohort});const r=await request(route);if(r.cache==='HIT')hits++;if(r.data.complete){completed++;await capture(route,r.data);}if(r.data.sourcePaused)throw new Error('Source rate limited. Completed work remains cached; retry later.');}
    await capture(planRoute,(await request(planRoute)).data);
    if(completed!==(plan.groups||[]).length)reportIncomplete(`Only ${completed}/${plan.groups?.length||0} race groups completed. Missing groups remain explicitly unsupported.`);
    console.log(JSON.stringify({subject,raceGroups:plan.groups?.length||0,completed,cacheHits:hits}));
  }
}
// The page's own parameters (car-performance.js loadPitData), so the exported file is the one it asks for.
if(!args.includes('--qualifying-only'))try{const pits=await get('/api/performance/pits?'+new URLSearchParams({year,gp,source:year>=2027?'openf1':'dhl-fallback-v2',schema:3}));if(pits.stationary_status!=='complete')reportIncomplete('Pit stationary timing remains partial.');}catch(e){reportIncomplete('Pit data: '+e.message);}
// Session analysis summaries, with the page's own session names (session-state.js
// currentQuery; the cache key ignores its data_schema field).
// --practice adds the practice sessions (Head-to-head's practice pace reads them).
if(!args.includes('--backend-only')) for(const name of [...(args.includes('--practice')?['Practice 1','Practice 2','Practice 3']:[]),'Qualifying','Sprint Qualifying','Sprint','Race']){
  if(args.includes('--qualifying-only') && name==='Race')continue;
  // Preserve the independently confirmed, richer native session capture. The
  // generic API summary does not carry its completion provenance or coverage.
  if(name==='Qualifying' && args.includes('--confirmed-local-qualifying') && await confirmedQualifying(root,year,event))continue;
  if(name==='Race' && args.includes('--confirmed-local-race') && await confirmedSession(root,year,event,'Race'))continue;
  const date=event.session_dates?.[name];
  if(!date||Date.parse(date)>Date.now())continue;
  try{await get('/api/session?'+new URLSearchParams({year,gp,round,session:name}));}catch(e){reportIncomplete(`Session ${name}: `+e.message);}
}
// The page's own parameters (car-performance.js), so the exported file is the one it asks for.
if(event.session_dates?.Sprint)try{await get('/api/performance/sprint?'+new URLSearchParams({year,gp,session:'S',round}));}catch(e){reportIncomplete('Sprint classification: '+e.message);}
}catch(error){console.warn(JSON.stringify({gp,skipped:error.message}));if(targets.length===1)throw error;}
}
if(args.includes('--export-seed')){
  const filename=path.join(root,'lib/verified-cache-seed.json'),old=JSON.parse(await readFile(filename,'utf8'));
  // Do not replace an older published seed with a partial set built under a
  // different methodology. Its historical results need a separate rebuild.
  if(Object.keys(old.entries||{}).length && (old.sourceRevision!==SOURCE_REVISION || old.backendRevision!==BACKEND_REVISION || old.raceRevision!==RACE_REVISION))
    throw new Error('Existing seed revisions differ; no seed was replaced. Rebuild and validate its historical results before publication.');
  const entries={};
  for(const [key,value] of Object.entries(old.entries||{}))if(value.expires>Date.now()&&((key.startsWith('source:')&&old.sourceRevision===SOURCE_REVISION)||(key.startsWith('data:')&&old.backendRevision===BACKEND_REVISION)||(key.startsWith('race:')&&old.raceRevision===RACE_REVISION)))entries[key]=value;
  const prefixes={source:SOURCE_REVISION,data:BACKEND_REVISION,race:RACE_REVISION};
  const directory=path.join(root,'.apex-cache/dashboard-local-v2');
  for(const file of await readdir(directory)){
    if(!file.endsWith('.json'))continue;
    const v=JSON.parse(await readFile(path.join(directory,file),'utf8')),m=/^(source|data|race):([^:]+):(.*)$/.exec(v.key||'');
    if(!m||m[2]!==prefixes[m[1]]||v.expires<=Date.now())continue;
    // Ship compact results only. Raw full race streams and native lap arrays stay local.
    if(m[1]==='source'&&!m[3].startsWith('/api/session?')&&!m[3].startsWith('/api/events?'))continue;
    if(m[1]==='data'&&m[3].startsWith('/api/performance/race-laps?'))continue;
    entries[m[1]+':'+m[3]]={data:v.data,expires:v.expires};
  }
  await writeFile(filename,JSON.stringify({sourceRevision:SOURCE_REVISION,backendRevision:BACKEND_REVISION,raceRevision:RACE_REVISION,entries}));
  console.log(JSON.stringify({exportedEntries:Object.keys(entries).length,note:'Publish a normal Site release to share these compact cached results.'}));
}
console.log(JSON.stringify({done:incomplete.length===0,partial:incomplete.length>0,events:targets.length,year,seconds:Math.round((Date.now()-start)/1000),method:batch.methodology_version,cars:Object.keys(batch.speed_domain?.cars||{}).length}));
if(args.includes('--require-complete')&&incomplete.length){console.error(JSON.stringify({complete:false,incomplete}));process.exitCode=2;}
