// Per-user registration only: no administrator or execution-policy change. One task of this user's own starts the service on days
// with a session, so every session is recorded.
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepareCopy} from '../lib/local-packages.mjs';
import {LOCAL_STATUS,localReady} from '../lib/local-launcher.mjs';
import {sessions,sessionToday} from '../lib/session-days.mjs';
if(process.platform!=='win32')throw new Error('This installer supports Windows only.');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const launcher=path.join(root,'scripts/launch-local.mjs');
const wrapper=path.join(root,'scripts/launch-local.py'),legacyWrapper=path.join(root,'scripts/launch-local.ps1');
await prepareCopy(root);
const pythonw=path.join(root,'.venv/Scripts/pythonw.exe');
if(!existsSync(pythonw))throw new Error('The windowless Python runtime is missing.');
const key='HKCU\\Software\\Classes\\apex-local',command=`"${pythonw}" "${wrapper}" "%1"`;
const reg=(args)=>execFileSync('reg.exe',args,{windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']});
let previous='';
try{previous=reg(['query',key+'\\shell\\open\\command','/ve']);}catch{}
// Take over a registration made by this or another copy of this app; never one that belongs to something else.
const registered=[...previous.matchAll(/"([^"]+\.(?:py|ps1|mjs|exe))"/gi)].map(m=>m[1]);
const ours=[launcher,wrapper,legacyWrapper].some(file=>previous.includes(file))||registered.some(file=>/[\\/]scripts[\\/]launch-local\.(py|ps1|mjs)$/i.test(file));
if(previous&&!ours)throw new Error('apex-local is already registered to another app; it was not changed.');
reg(['add',key,'/ve','/d','URL:Apex local compute','/f']);
reg(['add',key,'/v','URL Protocol','/d','','/f']);
reg(['add',key+'\\shell\\open\\command','/ve','/d',command,'/f']);
// Windows asks at sign-in and every quarter of an hour whether there is a session today; the service starts only then.
const ask=`"${pythonw}" "${wrapper}" "--session-day"`;
reg(['add','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run','/v','ApexData','/t','REG_SZ','/d',ask,'/f']);
execFileSync('schtasks.exe',['/Create','/F','/TN','Apex Data session days','/SC','MINUTE','/MO','15','/TR',ask],{windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']});
console.log('It starts by itself on days with a session, and closes when the day is over. To turn that off: Task Scheduler, "Apex Data session days".');
console.log(`Installed for this Windows user (${root}). "Start compute on this PC" on the site now starts this copy's compute service.`);
// A service already running, from another copy or an older version, makes way for this one.
if(await localReady()){
  const origin=new URL(LOCAL_STATUS).origin;
  await fetch(origin+'/api/local-stop',{method:'POST',headers:{Origin:origin},signal:AbortSignal.timeout(5000)}).catch(()=>{});
  for(let i=0;i<40&&await localReady();i++)await new Promise(resolve=>setTimeout(resolve,500));
  await new Promise(resolve=>setTimeout(resolve,3000));
}
const today=sessionToday(await sessions(root));
if(today){
  console.log(`${today.event}, ${today.name} is today. Starting; the first start can take a few minutes.`);
  execFileSync(pythonw,[wrapper,'--session-day'],{windowsHide:true,stdio:'ignore',timeout:660000});
  console.log(await localReady()?'Live timing is running. You can close this window.':'It did not start. See .apex-cache/launcher/server.log.');
}else console.log('No session today, so it stays closed. For a replay, press Start live timing on the Live page. You can close this window.');
