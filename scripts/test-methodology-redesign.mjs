import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {ageAdjustedRaceCornerScores,raceCornerGroups} from '../race-cornering.js';
const avg=a=>a.reduce((s,v)=>s+v,0)/a.length,median=a=>{a=[...a].sort((a,b)=>a-b);return (a[(a.length-1)>>1]+a[a.length>>1])/2;};
test('raw DRS codes preserve documented on/off/unknown semantics',()=>{
  const box={};vm.createContext(box);vm.runInContext(fs.readFileSync('analysis-core.js','utf8'),box);
  for(const code of [0,1,8])assert.equal(box.ApexAnalysis.observedDRS(code),0);
  for(const code of [10,12,14])assert.equal(box.ApexAnalysis.observedDRS(code),1);
  for(const code of [2,3,9,11,15])assert.equal(box.ApexAnalysis.observedDRS(code),null);
});
test('age-adjusted race corners recover a known contrast only when age is identifiable',()=>{
  const rows=[];
  for(let lap=5;lap<=18;lap++)for(let d=0;d<4;d++){
    const age=lap%((d+1)*3)+d+2,value=3+d*.05+age*.01;
    rows.push({team:'D'+d,driver:'D'+d,lap,compound:'MEDIUM',tyreAge:age,snapshot:lap+':M',cornerIds:['1'],cornerBands:[{corner:'1',band:'low'}],times:[value],values:{all:value,low:value}});
  }
  const fit=ageAdjustedRaceCornerScores(rows);assert.equal(fit.status,'estimated');
  for(let d=0;d<4;d++)assert.ok(Math.abs(fit.scores.get('D'+d)-d*.05)<1e-8);
  assert.ok(Math.abs(fit.ageEffects.MEDIUM-.01)<1e-8);
  const confounded=rows.map(r=>({...r,tyreAge:Number(r.team.slice(1))+r.lap}));
  assert.equal(ageAdjustedRaceCornerScores(confounded).scores.size,0);
});
test('full-race plan includes every eligible cohort without a coverage-target stop',()=>{
  const drivers=Array.from({length:15},(_,d)=>({code:'D'+d,team:'D'+d,laps:Array.from({length:60},(_,i)=>({lap:i+2,time:90+d/10,compound:'MEDIUM',track_status:'1',stint:1,tyre_life:i+2+Math.floor(d/3)*10+d%3,
    lap_start_seconds:(i+2)*100+d*6,lap_end_seconds:(i+2)*100+d*6+90+d/10}))}));
  const result=raceCornerGroups({drivers});assert.ok(result.length>96);assert.equal(result.length,result.plan.availableGroups);assert.equal(result.plan.allGroupsSelected,true);
  const capped=raceCornerGroups({drivers},{},12);assert.equal(capped.length,12);assert.equal(capped.plan.budgetReached,true);
  assert.ok(result.every(g=>Math.max(...g.rows.map(r=>r.tyre_life))-Math.min(...g.rows.map(r=>r.tyre_life))<=4));
});
