import fs from 'node:fs';
import path from 'node:path';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('../',import.meta.url)));
import {sliceIndex,SLICED} from '../lib/index-slice.mjs';
const lists=new Map();
const shared=''+(process.env.APEX_SHARED_DATA||path.join(process.env.USERPROFILE||process.env.HOME,'Documents/Codex/apex/assets/data'))+'/';
const root=process.argv[2]==='before'?(process.env.APEX_BASELINE||'../apex-release-073de79-1798526926180/release/public'):'public';
createServer((req,res)=>{
const s=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
if(!s.startsWith('/apex/')||s.includes('..')||s.includes('\\'))return res.writeHead(404).end();
let f=root+(path.extname(s)?s:'/apex/index.html');
if(s.startsWith('/apex/assets/data/')&&!fs.existsSync(f))f=shared+s.slice(18);
if(!fs.existsSync(f)||!fs.statSync(f).isFile())return res.writeHead(404).end();
res.setHeader('Content-Type',({'.css':'text/css','.js':'text/javascript','.html':'text/html','.json':'application/json','.webp':'image/webp','.svg':'image/svg+xml'})[path.extname(f)]||'application/octet-stream');
const params=new URL(req.url,'http://localhost').searchParams;
if(params.has('year')&&s.endsWith('/index.json')&&SLICED.includes(s.split('/').at(-2))){
 if(!lists.has(f))lists.set(f,JSON.parse(fs.readFileSync(f,'utf8')));
 return res.end(JSON.stringify(sliceIndex(lists.get(f),params.get('year'),params.get('part')||'',params.get('gp')||'')));
}
fs.createReadStream(f).pipe(res);
}).listen(54161,'127.0.0.1')
