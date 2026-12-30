// Private local evidence. Never modifies a pack, publication or last-good file.
// node scripts/publication-health.mjs <shared-data> <private-output-dir> [last-good.json]
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, mkdirSync, writeFileSync, readdirSync} from 'node:fs';
import {resolve,basename,sep} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=f=>JSON.parse(readFileSync(f,'utf8'));
export function inventory(folder,previous=null){
  const rows={},files={},issues=[],inputs={};
  const inspect=(view,year,key,path,parse=false)=>{
    const id=view+' '+year, row=rows[id]??={expected:0,available:0,exceptions:[]};
    row.expected++;
    const file=resolve(folder,path);
    if(!file.startsWith(resolve(folder)+sep))throw Error('Invalid path');
    try {
      const bytes=readFileSync(file);
      if(!bytes.length)throw Error('Empty');
      const hash=sha(bytes);
      const json=parse?JSON.parse((path.endsWith('.gz')?gunzipSync(bytes):bytes).toString()):null;
      inputs[path]=hash;
      files[view+' '+key]={id,path,hash};
      row.available++;
      return json;
    }catch(e){const cause=path+' · '+(e.code||e.message.slice(0,72));row.exceptions.push(cause);issues.push(id+' · '+cause);return null;}
  };
  for(const f of ['local-captures','local-telemetry']){
    const index=inspect('Index',f,f,f+'/index.json',true);
    if(!index?.entries||!Object.keys(index.entries).length){issues.push('Empty index · '+f);continue;}
    for(const [key,v] of Object.entries(index.entries)){
      const url=new URL(key,'https://local.invalid'),view=f==='local-telemetry'?'Telemetry':url.pathname==='/api/session'?'Sessions':url.pathname==='/api/events'?'Calendar':'Cars';
      const year=f==='local-telemetry'?key.split(':')[0]:url.searchParams.get('year')||'Unknown';
      inspect(view,year,sha(key).slice(0,24),f+'/'+basename(String(v.file||v)));
    }
  }
  const tests=inspect('Index','testing','testing','testing/index.json',true);
  for(const [year,events] of Object.entries(tests||{})){
    if(!Array.isArray(events))continue;
    for(const e of events)for(const day of e.sessions){
      const pack=e.packs?.[day],label=e.name+' '+day;
      if(!pack){
        const row=rows['Testing '+year]??={expected:0,available:0,exceptions:[]};
        row.exceptions.push(label+(e.private?' · private':' · no recorded pack'));continue;
      }
      const source=name=>tests.files?.[name]?'local-telemetry/'+basename(tests.files[name]):'testing/'+basename(name)+'.json.gz';
      const info=inspect('Testing',year,pack,source(pack),true);
      for(const trace of Object.values(info?.traces||{}))inspect('Testing',year,trace,source(trace));
    }
  }
  for(const [view,dir] of [['Starts','starts'],['Ratings','driving-style']]){
    const path=resolve(folder,dir);
    const years=existsSync(path)?readdirSync(path).filter(f=>/^\d{4}\.json$/.test(f)):[];
    if(!years.length)issues.push('No input · '+view);
    for(const file of years){
      const year=file.slice(0,4), data=inspect(view,year,year,dir+'/'+file,true);
      if(!Object.keys(data?.[view==='Starts'?'races':'drivers']||{}).length)issues.push('Empty · '+view+' '+year);
    }
  }
  for(const [k,f] of Object.entries(previous?.files||{})){
    if(!files[k])issues.push(f.id+' · missing from rebuild · '+f.path);
    else if(f.path===files[k].path && f.hash!==files[k].hash && /[0-9a-f]{24}\.json\.gz$/.test(f.path))issues.push(f.id+' · changed immutable input · '+f.path);
  }
  for(const [name,bases] of [['Ratings',['Cars','Sessions']],['Starts',['Telemetry']]]){
    for(const id of Object.keys(rows).filter(x=>x.startsWith(name+' '))){
      const y=id.split(' ')[1], group=(map,list)=>Object.entries(map).filter(([,f])=>list.includes(f.id.split(' ')[0])&&f.id.endsWith(' '+y)).map(([k,f])=>k+f.hash).sort().join();
      if(previous&&group(previous.files,bases)!==group(files,bases)&&group(previous.files,[name])===group(files,[name])) issues.push(id+' · inputs changed, verify freshness');
    }
  }
  return {generated:new Date().toISOString(),lastGood:previous?.published||null,rows,files,inputs,issues};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [folder,out,previous]=process.argv.slice(2);
  if(!folder||!out)throw Error('Supply shared data and a private output folder');
  for(const dir of [folder,'public','dist','assets','next'])if((resolve(out)+sep).startsWith(resolve(dir)+sep))throw Error('Use a separate private output folder');
  mkdirSync(out,{recursive:true});
  const report=inventory(folder,previous?read(previous):null);
  const file=resolve(out,'candidate.json');
  if(previous&&file===resolve(previous))throw Error('Keep last good separate');
  writeFileSync(file,JSON.stringify(report));
  console.table(Object.fromEntries(Object.entries(report.rows).map(([k,r])=>[k,{available:r.available,expected:r.expected,notes:r.exceptions.length}])));
  console.log('Last good',report.lastGood||'not supplied','·',report.issues.length,'issues',report.issues.slice(0,6));
  if(report.issues.length)process.exitCode=1;
}
