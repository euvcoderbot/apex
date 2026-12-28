// Puts the laps of pre-season tests (assets/data/testing, 151 MB) in the site's online storage, under a name made from what is in the file, and reads each
// back. What is there already is left as it is. After this, scripts/prepare-deploy.mjs leaves them out of the package. Needs the publishing key.
// Usage: node scripts/publish-testing.mjs [separate Site checkout, whose testing/index.json then names the stored files]
import {readFile, writeFile, readdir, mkdir} from 'node:fs/promises';
import {createHash, createPrivateKey, sign} from 'node:crypto';
import {homedir} from 'node:os';
import path from 'node:path';
import {signedMessage} from '../lib/data-store.mjs';
const target=process.argv[2];
if (target && path.resolve(target)===process.cwd()) throw Error('The Site checkout is a separate folder.');
const root='assets/data/testing', folder='local-telemetry';
const origin='https://app.apexdata.chatgpt.site';
const index=JSON.parse(await readFile(root+'/index.json','utf8'));
const files=(await readdir(root)).filter(name=>name.endsWith('.json.gz'));
const digest=data=>createHash('sha256').update(data).digest('hex');
const key=createPrivateKey({key:JSON.parse(await readFile(path.join(homedir(),'apex-data/publish-key.json'),'utf8')).privateKey,format:'jwk'});
const map={};
let done=0;
async function worker(){
  while(files.length){
    const name=files.pop(), data=await readFile(root+'/'+name), hash=digest(data);
    const file=hash.slice(0,24)+'.json.gz';
    const url=origin+'/apex/assets/data/'+folder+'/'+file;
    for(let attempt=0;attempt<4;attempt++){
      try{
        const options={signal:AbortSignal.timeout(60000)};
        const head=await fetch(url,{method:'HEAD',...options});
        if(head.status===404){
          const at=new Date().toISOString();
          const sig=sign(null,Buffer.from(signedMessage(folder,file,hash,at)),key).toString('base64');
          const res=await fetch(origin+'/api/publish/'+folder+'/'+file,{method:'PUT',body:data,...options,
            headers:{'Content-Type':'application/octet-stream','X-Apex-Signed-At':at,'X-Apex-Signature':sig}});
          if(!res.ok)throw Error('PUT '+res.status);
        }else if(!head.ok)throw Error('HEAD '+head.status);
        const read=await fetch(url+'?verify='+hash.slice(0,12),options);
        if(!read.ok||digest(Buffer.from(await read.arrayBuffer()))!==hash)throw Error('Verification failed '+name+' '+read.status);
        map[name.slice(0,-8)]=file;
        if(++done%25===0)console.log(done);
        break;
      }catch(err){
        if(attempt===3)throw err;
        await new Promise(r=>setTimeout(r,1500*(attempt+1)));
      }
    }
  }
}
await workerFirst();
async function workerFirst(){
  const rest=files.splice(1);
  await worker();
  console.log('First pack verified');
  files.push(...rest);
  await Promise.all(Array.from({length:6},worker));
}
if (target) { const dest=path.join(target,root); await mkdir(dest,{recursive:true}); await writeFile(path.join(dest,'index.json'),JSON.stringify({...index,files:map})); }
console.log('Verified',done);
