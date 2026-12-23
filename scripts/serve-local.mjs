// The compute service itself (started by scripts/start-local.mjs, which keeps it on the deployed code).
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {stopOwnedBackend} from '../lib/local-process.mjs';
import {upstreamAhead} from '../lib/local-update.mjs';
import {closer,sessions} from '../lib/session-days.mjs';
import {changeOver} from '../lib/windows-start.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
process.chdir(root);
const python=process.env.APEX_PYTHON||path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
if(!existsSync(python))throw new Error('Python environment missing. Install requirements into .venv first.');
const uiPort=Number(process.env.APEX_LOCAL_PORT||54123),apiPort=Number(process.env.APEX_LOCAL_API_PORT||8000);
if(![uiPort,apiPort].every(p=>Number.isInteger(p)&&p>=1024&&p<=65535)||uiPort===apiPort)throw new Error('Choose two different unprivileged ports.');
await new Promise((resolve,reject)=>{const child=spawn(process.execPath,['scripts/sync-static.mjs'],{cwd:root,stdio:'inherit',windowsHide:true});child.once('error',reject);child.once('exit',code=>code?reject(new Error('Static bundle sync failed')):resolve());});
// Load revision-bearing modules only after sync generated the current keys.
const {createLocalDashboard,pruneDiskStore,HOSTED_ORIGIN}=await import('../lib/local-server.mjs');
const backend=spawn(python,['-m','uvicorn',process.env.APEX_LOCAL_APP||'local_api:app','--host','127.0.0.1','--port',String(apiPort)],{cwd:root,stdio:'inherit',windowsHide:true,env:{...process.env,APEX_LOCAL_COMPUTE:'1'}});
let closed=false;
const sourceOrigin=`http://127.0.0.1:${apiPort}`;
void pruneDiskStore(path.join(root,'.apex-cache/dashboard-local-v2')).then(({removed,freed})=>{
  if(removed)console.log(`Cache: removed ${removed} entries from earlier revisions (${(freed/1048576).toFixed(0)} MB).`);
});
const {server,tabs}=createLocalDashboard({cacheRoot:path.join(root,'.apex-cache/dashboard-local-v2'),sourceOrigin,onStop:()=>void close(),
  ...(process.env.APEX_LOCAL_KEEP_ALIVE==='0'?{onIdle:()=>{console.log('Last local dashboard tab closed; stopping local compute.');void close();}}:{})});
async function close(code=0){if(closed)return;closed=true;tabs.dispose();server.close();server.closeAllConnections();await stopOwnedBackend(backend);process.exitCode=code;}
backend.once('error',error=>{console.error(error.message);close(1);});
backend.once('exit',code=>{if(!closed){console.error('Local parser stopped.');close(code||1);}});
process.on('SIGINT',()=>close());process.on('SIGTERM',()=>close());
// Under the start-local supervisor: every 15 minutes, while no page holds a lease, look for newly deployed code. When the
// upstream branch has moved, stop with code 75 and the supervisor fast-forwards the checkout and starts compute again, so
// this PC never stays on calculations older than the site's (the yellow dot in Compute settings).
export const RESTART_FOR_UPDATE=75;
if(process.env.APEX_LOCAL_SUPERVISED==='1'&&process.env.APEX_LOCAL_NO_UPDATE!=='1'){
  const every=Number(process.env.APEX_LOCAL_UPDATE_MS||900000);
  const timer=setInterval(async()=>{
    if(closed||tabs.state().activeTabs>0)return;
    const {ahead,reason}=await upstreamAhead(root);
    if(ahead>0&&!closed&&tabs.state().activeTabs===0){console.log(`New deployed code (${ahead} commit${ahead===1?'':'s'}); restarting compute to update.`);clearInterval(timer);close(RESTART_FOR_UPDATE);}
    else if(reason&&!/already/.test(reason))console.log(`Update check: ${reason}.`);
  },every);
  timer.unref();
}
// Started by the launcher: closes by itself once nothing needs it (lib/session-days.mjs).
let sessionDays=process.env.APEX_LOCAL_SESSION_DAYS==='1';
if(process.platform==='win32')try{if(changeOver(root)){sessionDays=true;console.log('From now on it starts by itself only on days with a session.');}}catch(error){console.error(`Could not change over to session days: ${error.message.split('\n')[0]}`);}
if(sessionDays){
  const end=closer({idle:Number(process.env.APEX_LOCAL_IDLE_AFTER||1800000)}),every=Number(process.env.APEX_LOCAL_IDLE_MS||300000);
  const timer=setInterval(async()=>{
    if(closed)return;
    if(tabs.state().activeTabs>0){end.used();return;}
    if(end.due(await sessions(root).catch(()=>[]))&&!closed&&tabs.state().activeTabs===0){console.log('No session today and no page open: closing.');clearInterval(timer);close();}
  },every);
  timer.unref();
}
server.once('error',error=>{console.error(error.message);close(1);});
// Do not print a usable URL until the local parser actually responds.
const deadline=Date.now()+120000;
while(!closed){try{const r=await fetch(sourceOrigin+'/openapi.json',{signal:AbortSignal.timeout(1500)});if(r.ok)break;}catch{}
  if(Date.now()>deadline){close(1);throw new Error('Local parser did not start within 2 minutes.');}
  await new Promise(resolve=>setTimeout(resolve,250));
}
if(!closed)server.listen(uiPort,'127.0.0.1',()=>{
  console.log(`Compute service: http://127.0.0.1:${uiPort} (this PC; cache .apex-cache/dashboard-local-v2 + Python source caches).`);
  console.log(`Open ${(process.env.APEX_HOSTED_ORIGIN||HOSTED_ORIGIN).replace(/\/$/,'')}/apex/ and choose "Use this PC" in Compute settings: new sessions are calculated here.`);
  console.log(process.env.APEX_LOCAL_KEEP_ALIVE!=='0'?'Ready on demand until stopped or this PC shuts down. Closing tabs does not stop compute.':'Closing the last local dashboard tab stops both services after a 5-second reload grace. Cached data remains on disk.');
});
