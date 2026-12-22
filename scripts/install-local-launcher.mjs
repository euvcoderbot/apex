// Per-user registration only: no administrator, scheduled task or execution-policy change. The service also starts when this
// user signs in to Windows, so every session is recorded; Task Manager's Startup apps page turns that off.
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepareCopy} from '../lib/local-packages.mjs';
import {LOCAL_STATUS,localReady} from '../lib/local-launcher.mjs';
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
reg(['add','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run','/v','ApexData','/t','REG_SZ','/d',`"${pythonw}" "${wrapper}" "--background"`,'/f']);
console.log('It starts with Windows from now on. To turn that off: Task Manager, Startup apps.');
console.log(`Installed for this Windows user (${root}). "Start compute on this PC" on the site now starts this copy's compute service.`);
// A service already running, from another copy or an older version, makes way for this one.
if(await localReady()){
  const origin=new URL(LOCAL_STATUS).origin;
  await fetch(origin+'/api/local-stop',{method:'POST',headers:{Origin:origin},signal:AbortSignal.timeout(5000)}).catch(()=>{});
  for(let i=0;i<40&&await localReady();i++)await new Promise(resolve=>setTimeout(resolve,500));
  await new Promise(resolve=>setTimeout(resolve,3000));
}
console.log('Starting. The first start can take a few minutes.');
execFileSync(pythonw,[wrapper,'--background'],{windowsHide:true,stdio:'ignore',timeout:660000});
console.log(await localReady()?'Live timing is running. You can close this window.':'It did not start. See .apex-cache/launcher/server.log.');
