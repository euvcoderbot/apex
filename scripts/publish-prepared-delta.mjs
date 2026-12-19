import {preservesPitCoverage} from './timing-recovery.mjs';
import {qualifyingCoverageIssue} from './qualifying-publish-validation.mjs';
import assert from 'node:assert/strict';
import {createHash, webcrypto} from 'node:crypto';
import {readFile, readdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {signedMessage} from '../lib/data-store.mjs';
import {decodeSnapshot, validateIndex, validatePayload, validateSeasonIndex, validateSeasonPayload} from '../lib/release-validation.mjs';
import {SOURCE_REVISION, BACKEND_REVISION, RACE_REVISION, RETIREMENT_REVISION} from '../lib/cache-revision.mjs';

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = 'https://f1apexdata.eufrandota14.chatgpt.site';
const dryRun = !process.argv.includes('--publish');
import {snapshotCompatible} from '../lib/snapshot-policy.mjs';
const seasonArg = process.argv.indexOf('--refresh-year');
const year = seasonArg<0 ? null : process.argv[seasonArg+1];
if(seasonArg>=0)assert(/^\d{4}$/.test(year));
const allPerformance = process.argv.includes('--all-performance');
const stageObjects = allPerformance && process.argv.includes('--stage-objects');
if(allPerformance)assert(!year && !process.argv.includes('--scheduled'));
const fullLocalScope = allPerformance || Boolean(year) || process.argv.includes('--scheduled');
const qualifyingOnly = process.argv.includes('--abu-dhabi-qualifying-corners');
const performanceOnly = allPerformance || qualifyingOnly || process.argv.includes('--performance');
const skipped = [];
const folders = performanceOnly ? ['local-captures'] : ['local-telemetry', 'local-captures'];
const directoryFor = folder => path.join(directory, 'assets', 'data', folder);
const liveUrl = (folder, name) => site + '/apex/assets/data/' + folder + '/' + name;
const readLive = async (url) => {
  const response = await fetch(url, {cache:'no-store', signal:AbortSignal.timeout(30000)});
  assert(response.ok, url + ' returned ' + response.status);
  return response.text();
};
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const root = directory;
const loadLocal = async (folder, file) => JSON.parse(await readFile(path.join(directoryFor(folder), file),'utf8'));
const baseFile = (folder, file) => {
  const filename = 'assets/data/'+folder+'/'+file;
  try { return JSON.parse(execFileSync('git', ['show','HEAD:'+filename], {cwd:root,stdio:['ignore','pipe','ignore'],maxBuffer:32*1024*1024})); }
  catch (error) { if(error.status === 128) return null; throw error; }
};
const readOptionalLive = async (folder,file) => {
  const url=liveUrl(folder,file);
  const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(30000)});
  if(response.status===404) return null;
  assert(response.ok, url+' returned '+response.status);
  return response.text();
};
// Prestage immutable objects while the current site still reads the previous index.
if(!stageObjects){
const config = await readLive(site + '/apex/config.js');
assert(config.includes('APEX_SOURCE_VERSION = "' + SOURCE_REVISION + '"'), 'Publisher source revision differs from live');
assert(config.includes('APEX_BACKEND_VERSION = "' + BACKEND_REVISION + '"'), 'Publisher backend revision differs from live');

assert(config.includes('APEX_MEASUREMENT_VERSION = "' + RACE_REVISION + '"'), 'Publisher race measurement revision differs from live');
}
const changed = [];
const files = new Map();
const sessions = new Set();
for (const folder of folders) {
  const staged = JSON.parse(await readFile(path.join(directoryFor(folder), 'index.json'), 'utf8'));
  validateIndex(staged, folder);
  const url = liveUrl(folder, 'index.json');
  const before = await readLive(url);
  const next = JSON.parse(before);
  validateIndex(next, folder);
  let updates = 0;
  for (const [route, entry] of Object.entries(staged.entries)) {
    const telemetry = folder === 'local-telemetry';
    const parsed = telemetry ? null : new URL(route, 'https://apex.invalid');
    if (telemetry) {
      if(year && !route.startsWith(year+':'))continue;
      if(year && process.argv.includes('--gp') && route.split(':')[1]!==process.argv[process.argv.indexOf('--gp')+1])continue;
      if(year && next.entries[route]===entry)continue;
      if (!fullLocalScope && !route.startsWith('2026:Abu Dhabi Grand Prix:')) continue;
      if ((staged.entrySourceRevisions?.[route] || staged.sourceRevision) !== SOURCE_REVISION) continue;
    } else {
      const kind = parsed.pathname;
      if(allPerformance && !/^\/api\/performance(?:\/trace-batch|\/pits|\/sprint)?$/.test(kind))continue;
      if(year && process.argv.includes('--gp') && parsed.searchParams.get('gp')!==process.argv[process.argv.indexOf('--gp')+1])continue;
      if(year && parsed.searchParams.get('year')!==year) continue;
      if(year && kind==='/api/session' && entry.capturedAt===next.entries[route]?.capturedAt) {
        const previous=next.entries[route];
        if(!previous || previous.file===entry.file) continue;
        // Retained observations can receive metadata only. Compare against the
        // actual published object, not against a locally generated baseline.
        assert.equal(entry.capturedAt,previous.capturedAt,'Concurrent capture: '+route);
        assert.equal(entry.sourceRevision,previous.sourceRevision||next.sourceRevision);
        assert(snapshotCompatible('sourceRevision',entry.sourceRevision,SOURCE_REVISION));
        const readSession=async file=>{
          assert.match(file,/^[a-f0-9]{24}\.json\.gz$/);
          const bytes=await readFile(path.join(directoryFor(folder),file));
          assert.equal(createHash('sha256').update(bytes).digest('hex').slice(0,24)+'.json.gz',file);
          const value=decodeSnapshot(bytes);
          validatePayload(value,folder,route);
          return {bytes,value};
        };
        const {value:beforeSession}=await readSession(previous.file);
        const {value,bytes}=await readSession(entry.file);
        assert.equal(value.event,parsed.searchParams.get('gp'));
        assert.equal(value.session,parsed.searchParams.get('session')==='Q'?'Qualifying':parsed.searchParams.get('session'));
        assert(value.openf1_session_key && value.drivers.length);
        if(entry.sourceRevision!==SOURCE_REVISION)
          assert(snapshotCompatible('sourceRevision',value.local_export?.annotation_revision,SOURCE_REVISION),route);
        const observations = d => {
          const copy=structuredClone(d);
          for(const driver of copy.drivers) for(const lap of driver.laps) {
            delete lap.minis;
            delete lap.red_flag;
            delete lap.neutralised;
          }
          if(copy.local_export) {
            delete copy.local_export.annotation_revision;
            delete copy.local_export.annotation_method;
            if(!Object.keys(copy.local_export).length)delete copy.local_export;
          }
          return JSON.stringify(copy);
        };
        assert(observations(beforeSession)===observations(value),'Non-metadata change: '+route);
        next.entries[route]={...previous,file:entry.file,...(entry.annotationRevision?{annotationRevision:entry.annotationRevision}:{})};
        files.set(folder+'/'+entry.file,{folder,file:entry.file,bytes});
        sessions.add(value.session);
        updates++;
        continue;
      }
      if (qualifyingOnly && kind !== '/api/qualifying-corners') continue;
      const derived = /^\/api\/(?:performance(?:\/trace-batch|\/pits|\/sprint)?|qualifying-corners|race-corners)$/.test(kind);
      const session = kind === '/api/session' && !performanceOnly &&
        (staged.entries[route]?.sourceRevision === SOURCE_REVISION);
      if (!session && !(derived && (performanceOnly || fullLocalScope))) continue;
      // A recomputation can reproduce identical bytes under a newer backend.
      // Still validate the payload and publish its new capture provenance.
      if((year || allPerformance) && Date.parse(next.entries[route]?.capturedAt)>Date.parse(entry.capturedAt)) continue;
      if (derived && entry.measurementRevision !== RACE_REVISION) continue;
      if (!fullLocalScope && (parsed.searchParams.get('gp') !== 'Abu Dhabi Grand Prix' ||
          parsed.searchParams.get('year') !== '2026' || (parsed.searchParams.has('round') && parsed.searchParams.get('round') !== '23'))) continue;
      if (entry.sourceRevision !== SOURCE_REVISION || entry.backendRevision !== BACKEND_REVISION) continue;
      if (Date.parse(next.entries[route]?.capturedAt) > Date.parse(entry.capturedAt) &&
          next.entries[route]?.sourceRevision === SOURCE_REVISION &&
          (!derived || (next.entries[route]?.backendRevision === BACKEND_REVISION && next.entries[route]?.measurementRevision === RACE_REVISION))) continue;
    }
    const file = telemetry ? entry : entry.file;
    assert.match(file, /^[a-f0-9]{24}\.json\.gz$/);
    const bytes = await readFile(path.join(directoryFor(folder), file));
    const hash = createHash('sha256').update(bytes).digest('hex');
    assert.equal(file, hash.slice(0,24) + '.json.gz');
    const payload = decodeSnapshot(bytes);
    validatePayload(payload, folder, telemetry ? '' : route);
    if (telemetry) {
      assert(Object.keys(payload.laps).length, 'Empty telemetry pack: ' + route);
      if (next.entries[route] === file && (next.entrySourceRevisions?.[route] || next.sourceRevision) === SOURCE_REVISION) continue;
      (next.entrySourceRevisions ??= {})[route] = SOURCE_REVISION;
    } else {
      assert(Number.isFinite(Date.parse(entry.capturedAt)), 'Missing capture date');
      if (parsed.pathname === '/api/session') {
        if (!payload.local_export?.session_key) continue; // Do not replace native session exports with analysis summaries.
        assert.equal(payload.event, parsed.searchParams.get('gp'));
        assert.equal(payload.session, parsed.searchParams.get('session'));
        assert(payload.drivers.length > 0, 'Empty drivers list');
        sessions.add(payload.session);
      } else {
        const routeName=parsed.pathname;
        let reason;
        if (payload.error || payload.detail || payload.lap_data_complete===false || payload.position_complete===false) reason='incomplete payload';
        else if (routeName === '/api/qualifying-corners') reason=qualifyingCoverageIssue(payload);
        else if (routeName === '/api/race-corners') {
          if (parsed.searchParams.get('cached') === '1') {
            const completed = new Set((payload.snapshots||[]).filter(s=>s.snapshot?.complete).map(s=>JSON.stringify([s.lap,s.compound,s.cohort])));
            if (!payload.groups?.length || payload.groups.some(s=>!completed.has(JSON.stringify([s.lap,s.compound,s.cohort])))) reason='race group index is incomplete';
          } else if (payload.complete!==true) reason='incomplete race group';
        }
        else if (routeName === '/api/performance' && !payload.teams.length) reason='no measured teams';
        else if (routeName === '/api/performance' && parsed.searchParams.get('session') === 'R' &&
          payload.retirement_annotation_revision!==RETIREMENT_REVISION) reason='stale retirement classification';
        else if (routeName === '/api/performance/trace-batch' &&
          !Object.keys(payload.speed_domain?.cars||{}).length) reason='no speed measurements';
        else if (routeName === '/api/performance/pits' && payload.stationary_status!=='complete') {
          const previous=next.entries[route]?.file;
          // Exact unchanged objects preserve even lane-only historical timing without inventing service times.
          if(allPerformance && previous===file && payload.event===parsed.searchParams.get('gp') && String(payload.year)===parsed.searchParams.get('year')) {
            assert.equal(payload.timing_coverage.visits,payload.visits.length);
          } else if (!year || !previous || payload.event!==parsed.searchParams.get('gp') || String(payload.year)!==year) reason='incomplete stationary pit timing';
          else {
            assert.match(previous,/^[a-f0-9]{24}\.json\.gz$/);
            const prior=await readFile(path.join(directoryFor(folder),previous));
            assert.equal(createHash('sha256').update(prior).digest('hex').slice(0,24)+'.json.gz',previous);
            if(!preservesPitCoverage(decodeSnapshot(prior),payload)) reason='incomplete stationary pit timing';
          }
        }
        if (reason) { skipped.push({gp:parsed.searchParams.get("gp"),route:routeName,subject:parsed.searchParams.get('subject'),reason}); continue; }
      }
      if (next.entries[route]?.file === file && next.entries[route]?.sourceRevision === SOURCE_REVISION &&
          next.entries[route]?.backendRevision === BACKEND_REVISION && next.entries[route]?.measurementRevision === RACE_REVISION) continue;
    }
    const alreadyStored = !telemetry && next.entries[route]?.file === file;
    next.entries[route] = entry;
    if(!alreadyStored) files.set(folder + '/' + file, {folder, file, bytes});
    updates++;
  }
  if (updates) changed.push({folder, file:'index.json', before, bytes:Buffer.from(JSON.stringify(next)), updates});
}
if (!fullLocalScope && !performanceOnly) assert.deepEqual([...sessions].sort(), ['Practice 1','Practice 2','Practice 3','Qualifying','Race'].sort());
if (fullLocalScope && !year && !allPerformance) {
  // Season snapshots have per-route timestamps. Merge only newer routes.
  const folder='season', file='index.json';
  const staged=await loadLocal(folder,file);
  const before=await readOptionalLive(folder,file);
  const next=before ? JSON.parse(before) : {...staged,entries:{}};
  validateSeasonIndex(staged);
  validateSeasonIndex(next);
  const baseline=baseFile(folder,file);
  let updates=0;
  for (const [route,entry] of Object.entries(staged.entries)) {
    if (same(entry,baseline?.entries?.[route]) || Date.parse(entry.saved_at) <= Date.parse(next.entries[route]?.saved_at)) continue;
    const bytes=await readFile(path.join(directoryFor(folder),entry.file));
    assert.equal(entry.file,createHash('sha256').update(bytes).digest('hex').slice(0,24)+'.json.gz');
    validateSeasonPayload(decodeSnapshot(bytes),route);
    files.set(folder+'/'+entry.file,{folder,file:entry.file,bytes});
    next.entries[route]=entry;
    updates++;
  }
  if(updates) changed.push({folder,file,before,bytes:Buffer.from(JSON.stringify(next)),updates});

  for (const family of ['events','track-profiles','starts']) {
    for (const filename of (await readdir(directoryFor(family),{encoding:'utf8'}).catch(e=>{
      if(e.code==='ENOENT') return [];
      throw e;
    })).filter(name=>/^\d{4}\.json$/.test(name))) {
      const staged=await loadLocal(family,filename);
      const baseline=baseFile(family,filename);
      if(same(staged,baseline)) continue;
      const before=await readOptionalLive(family,filename);
      const previous=before ? JSON.parse(before) : null;
      let next;
      if(family==='events'){
        assert(Array.isArray(staged) && (!previous||Array.isArray(previous)));
        // Only seed a new year from a reviewed inventory. Never trust a partial first export.
        let calendar = previous;
        if (!calendar) {
          const year = Number(filename.slice(0,4));
          if (year < 2027) continue;
          const plan = await loadLocal('preseason',filename);
          assert.equal(plan.year, year);
          assert(plan.rounds.length > 0 && new Set(plan.rounds.map(r=>r.round)).size === plan.rounds.length);
          calendar = plan.rounds.map(r=>{
            const event = staged.find(e=>e.round===r.round && e.name===r.name);
            assert(event && event.sessions.includes('Race') && event.date === r.date, 'Calendar mismatch at round '+r.round);
            const clean = {...event};
            delete clean.session_statuses;
            return clean;
          });
        }
        next=calendar.map(event=>{
          const current=staged.find(item=>item.round===event.round && item.name===event.name);
          const old=baseline?.find(item=>item.round===event.round && item.name===event.name);
          const added=Object.fromEntries(Object.entries(current?.session_statuses||{}).filter(([name,status])=>
            status==='completed' && (current.sessions||[]).includes(name) && old?.session_statuses?.[name]!==status));
          return Object.keys(added).length ? {...event,session_statuses:{...event.session_statuses,...added}} : event;
        });
      } else if(family==='track-profiles'){
        assert.equal(staged.year,Number(filename.slice(0,4)));
        assert(staged.tracks && !Array.isArray(staged.tracks));
        if(previous?.generated && previous.generated>staged.generated) continue;
        const tracks={...previous?.tracks};
        for(const [gp,row] of Object.entries(staged.tracks)){
          if(same(row,baseline?.tracks?.[gp]) || same(row,tracks[gp])) continue;
          assert(Number.isFinite(row.lap_time) && row.lap_time>0 && Number.isFinite(row.length) && row.length>0 &&
            Array.isArray(row.corners?.list) && Array.isArray(row.map?.outline) && row.map.outline.length>0);
          if ((tracks[gp]?.map?.fia && !row.map.fia) || (tracks[gp]?.official && !row.official)) {
            skipped.push({route:'track-profiles',subject:gp,reason:'new profile lacks existing FIA geometry'});
            continue;
          }
          tracks[gp]=row;
        }
        if(same(tracks,previous?.tracks)) continue;
        next={...previous,...staged,tracks};
      } else {
        assert.equal(staged.method,'start-execution-v1');
        assert(Array.isArray(staged.races) && (!previous||Array.isArray(previous.races)));
        const key=row=>JSON.stringify([row.year,row.event,row.session||'Race']);
        const races=new Map((previous?.races||[]).map(row=>[key(row),row]));
        for(const row of staged.races){
          if((baseline?.races||[]).some(old=>key(old)===key(row)&&same(old,row))) continue;
          assert.equal(row.year,Number(filename.slice(0,4)));
          assert(typeof row.event==='string' && ['Race','Sprint'].includes(row.session||'Race'));
          assert(row.source?.provider==='OpenF1' && Number.isInteger(row.source.session_key) &&
            Array.isArray(row.standing) && row.standing.length>0 &&
            row.standing.every(driver=>typeof driver.driver==='string' && Number.isInteger(driver.grid) &&
              driver.grid>0 && driver.marks && typeof driver.marks==='object'), 'Invalid captured start report');
          if(!races.has(key(row))) races.set(key(row),row);
        }
        next={...(previous||staged),races:[...races.values()]};
      }
      if(!same(next,previous)) changed.push({folder:family,file:filename,before,bytes:Buffer.from(JSON.stringify(next)),updates:1});
    }
  }
}
console.log(JSON.stringify({dryRun, sessions:[...sessions], objects:files.size, skipped, indexes:changed.map(({folder,updates})=>({folder,updates}))}));
if (!dryRun && changed.length) {
  const {subtle} = webcrypto;
  const keyFile = process.env.APEX_PUBLISH_KEY || path.join(os.homedir(), 'apex-data', 'publish-key.json');
  const {privateKey} = JSON.parse(await readFile(keyFile,'utf8'));
  const key = await subtle.importKey('jwk',privateKey,{name:'Ed25519'},false,['sign']);
  async function upload({folder,file,bytes}) {
    const hash = createHash('sha256').update(bytes).digest('hex');
    const at = new Date().toISOString();
    const sig = await subtle.sign({name:'Ed25519'}, key, new TextEncoder().encode(signedMessage(folder,file,hash,at)));
    const response = await fetch(site+'/api/publish/'+folder+'/'+file, {method:'PUT',body:bytes,
      signal:AbortSignal.timeout(180000), headers:{'Content-Type':'application/octet-stream',
      'X-Apex-Signed-At':at,'X-Apex-Signature':Buffer.from(sig).toString('base64')}});
    assert(response.ok, folder+'/'+file+' upload returned '+response.status+': '+await response.text());
  }
  async function transfer(entry){
    for(let attempt=1;attempt<=4;attempt++){
      try{
        if(allPerformance&&!stageObjects){
          const r=await fetch(liveUrl(entry.folder,entry.file),{signal:AbortSignal.timeout(30000)});
          if(r.ok && createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex').slice(0,24)+'.json.gz'===entry.file)return;
        }
        return await upload(entry);
      }catch(error){
        if(!allPerformance||attempt===4)throw error;
        await new Promise(resolve=>setTimeout(resolve,1000*attempt));
      }
    }
  }
  if(allPerformance)assert.equal(skipped.length,0,'Incomplete performance release');
  const entries = [...files.values()];
  let cursor=0,done=0;
  await Promise.all(Array.from({length:allPerformance?18:6},async()=>{
    while(cursor<entries.length){
      await transfer(entries[cursor++]);
      if(++done%100===0)console.log('Verified or uploaded',done,'of',entries.length);
    }
  }));
  if(stageObjects){ console.log('Staged immutable objects only.');process.exit(0); }
  for (const entry of changed) {
    assert.equal(await readOptionalLive(entry.folder,entry.file),entry.before,'Live index changed during upload');
    await upload(entry);
  }
  console.log('Published validated data and merged indexes.');
}
