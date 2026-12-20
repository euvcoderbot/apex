const fs=require('fs'),z=require('zlib'),assert=require('assert'),d='assets/data/local-captures/',ix=require('../'+d+'index.json'),entries=Object.entries(ix.entries).filter(([k])=>k.startsWith('/api/performance')),read=f=>fs.readFileSync(d+f),races=entries.filter(([k])=>k.startsWith('/api/performance?')&&k.includes('session=R&')).map(([k,v])=>JSON.parse(z.gunzipSync(read(v.file))));

assert(races.length>0);
const code=fs.readFileSync('car-performance.js','utf8');
const model=Function(code.slice(code.indexOf('function tyreComparisonRows'),code.indexOf('function renderRace('))+';return tyreComparisonRows')();
for(const year of [2025,2026]){
 const teams={};
 for(const v of races.filter(v=>v.year===year)){
  assert.equal(v.analysis_revision,19);
  for(const t of v.teams){
   const team=teams[t.team]??={team:t.team,tyreAgeStints:[]};
   for(const s of t.tyre_age_stints){
    if(!s.comparison)continue;
    if(s.comparison.rate!=null)assert(s.comparison.rivals>=2&&s.comparison.count>=6);
    team.tyreAgeStints.push({...s,event:v.event});
   }
  }
 }
 for(const field of ['rate','raw','stable','clear']){
 const rows=model(Object.values(teams),'OVERALL',true,field);
 const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
 const med=a=>{a.sort((x,y)=>x-y);return mean([a[a.length>>1],a[(a.length-1)>>1]])};
 const tests={};
 for(const [i,a] of rows.entries())for(const b of rows.slice(i+1)){
 const gp=Object.keys(a.events).filter(g=>g in b.events);
 if(gp.length<6)continue;
 for(const g of gp){
 const pred=med(gp.filter(h=>h!==g).map(h=>a.events[h]))-med(gp.filter(h=>h!==g).map(h=>b.events[h]));
 (tests[g]??=[]).push(.5+.5*Math.sign(pred*(a.events[g]-b.events[g])));
 }}
 const pairs=rows.flatMap(r=>Object.values(Object.groupBy(r.team.tyreAgeStints.filter(s=>Number.isFinite(s.comparison[field])),s=>s.event+'|'+s.compound)).map(a=>Object.entries(Object.groupBy(a,s=>s.driver)).sort().map(([,b])=>med(b.map(s=>s.comparison[field])))).filter(a=>a.length===2));
 const cov=(a,b)=>mean(pairs.map(p=>p[a]*p[b]))-mean(pairs.map(p=>p[a]))*mean(pairs.map(p=>p[b]));
 console.log(year,field,'events',Object.keys(tests).length,'pairs',Object.values(tests).flat().length,'accuracy',mean(Object.values(tests).map(mean)).toFixed(4),'teammates',pairs.length,(cov(0,1)/Math.sqrt(cov(0,0)*cov(1,1))).toFixed(3));
 for(const r of rows)console.log(r.team.team,r.n,r.score?.toFixed(5)??'-',r.rank?.join('-')??'-',r.range?.map(x=>x.toFixed(4)).join('..')??'-')
 }
}
