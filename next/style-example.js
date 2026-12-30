import {picker,table,esc,fixed} from './core.js';
import {readSession,rules} from './sessions.js';
import {matched} from './matching.js';
import {readLap,sessionStyle} from '../lib/driving-style.mjs';

export async function examples(box,{year,data},codes,traits,scores) {
  const events=(await data.events(year)).filter(e=>e.sessions.includes('Qualifying')).reverse();
  box.innerHTML=picker('example-round',[['','Choose qualifying'],...events.map(e=>[e.round,e.location])],'','Qualifying weekend')+'<div role="status"></div>';
  const out=box.lastElementChild;
  let token=0;
  box.addEventListener('choose',async e=>{
    const event=events.find(o=>o.round===Number(e.detail.value)), request=++token;
    if(!event){out.textContent='';return;}
    out.textContent='Reading qualifying laps…';
    try {
      const raw=await data.session(year,event,'Qualifying'), {drivers}=readSession({...raw,session:'Qualifying'});
      const pair=codes.map(c=>drivers.find(d=>d.code===c));
      const laps=pair.every(Boolean)&&matched(pair,'phase',rules.timed);
      if(request!==token)return;
      if(!laps){out.textContent='No common qualifying phase';return;}
      const inputs=new Map(),sources=new Map();
      const rows=await Promise.all(drivers.map(async d=>{
        const lap=pair.includes(d)?laps[pair.indexOf(d)]:d.fastest;
        if(!lap)return null;
        const trace=await data.telemetry({year,event,sessionName:'Qualifying',data:raw,driver:d,lap}).catch(()=>null);
        const read=readLap(trace?.samples);
        return read?[d.code,read,trace.source]:null;
      }));
      if(request!==token)return;
      for(const [code,q,source] of rows.filter(Boolean)){inputs.set(code,[q]);sources.set(code,source);}
      let result;
      sessionStyle(inputs,(got,corners,step)=>{
        const [a,b]=codes.map(c=>got.get(c));if(!a||!b)return;
        result=Object.entries(traits).map(([k,[label,,,unit,dp]])=>{
          const whole=['part','coast','braking'].includes(k);
          const local=whole?[[a.lap[0][k],b.lap[0][k],'Full lap']]:corners.map((c,i)=>[
            a.corners[i][0]?.[k], b.corners[i][0]?.[k],Math.round(c.low*step)+' m',c.speed
          ]).filter(([x,y,,speed])=>Number.isFinite(x)&&Number.isFinite(y)&&(!['brake','down'].includes(k)||speed<200))
            .sort(([x,y],[u,v])=>(x-y)-(u-v));
          const [x,y,where]=local[Math.floor(local.length/2)]||[];
          return [esc(label),where||'Unavailable',...[x,y].map(v=>Number.isFinite(v)?fixed(v,dp)+' '+unit:'—'),...scores(k)];
        });
      });
      const names=codes.map((c,i)=>c+' L'+laps[i].lap);
      out.innerHTML=result?'<p class="mu">'+esc([laps[0].phase,...new Set(codes.map(c=>sources.get(c)||'Source unspecified')),'Median pair difference by corner · distance from start'].join(' · '))+'</p>'+table(['Trait','Example',...names,...codes.map(c=>c+' season')].map((label,i)=>({label,w:i?112:176,cls:i?'c':'l'})),result):'Insufficient traces to locate shared corners';
    } catch {if(request===token)out.textContent='Qualifying evidence unavailable for this weekend';}
  });
}
