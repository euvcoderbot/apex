// Per-user registration only: no administrator, scheduled task or execution-policy change. The service also starts when this
// user signs in to Windows, so every session is recorded; Task Manager's Startup apps page turns that off.
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
if(process.platform!=='win32')throw new Error('This installer supports Windows only.');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const launcher=path.join(root,'scripts/launch-local.mjs');
const wrapper=path.join(root,'scripts/launch-local.py'),legacyWrapper=path.join(root,'scripts/launch-local.ps1');
if(!existsSync(path.join(root,'.venv/Scripts/python.exe')))throw new Error('The local Python environment is missing.');
const pythonw=path.join(root,'.venv/Scripts/pythonw.exe');
if(!existsSync(pythonw))throw new Error('The windowless Python runtime is missing.');
const key='HKCU\\Software\\Classes\\apex-local',command=`"${pythonw}" "${wrapper}" "%1"`;
const reg=(args)=>execFileSync('reg.exe',args,{windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']});
let previous='';
try{previous=reg(['query',key+'\\shell\\open\\command','/ve']);}catch{}
// Replace a registration from this app (this or another copy) whose files are gone; never one that still points at something else.
const registered=[...previous.matchAll(/"([^"]+\.(?:py|ps1|mjs|exe))"/gi)].map(m=>m[1]);
const ours=[launcher,wrapper,legacyWrapper].some(file=>previous.includes(file));
const stale=registered.length>0&&registered.some(file=>/launch-local\.(py|ps1|mjs)$/i.test(file))&&!registered.every(file=>existsSync(file));
if(previous&&!ours&&!stale)throw new Error('apex-local is already registered to another app; it was not changed.');
reg(['add',key,'/ve','/d','URL:Apex local compute','/f']);
reg(['add',key,'/v','URL Protocol','/d','','/f']);
reg(['add',key+'\\shell\\open\\command','/ve','/d',command,'/f']);
reg(['add','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run','/v','ApexData','/t','REG_SZ','/d',`"${pythonw}" "${wrapper}" "--background"`,'/f']);
console.log('It starts with Windows from now on. To turn that off: Task Manager, Startup apps.');
console.log(`Installed for this Windows user (${root}). "Start compute on this PC" on the site now starts this copy's compute service.`);
