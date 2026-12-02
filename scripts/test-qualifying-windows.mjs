import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {driverPhaseSelections,driverPhaseWindows,representativeWindows} from '../qualifying-telemetry.js';

// The published speed batch is found by its exact request, so the window objects (values and key order) must not drift.
const phase=(driver,number,lap,time)=>({driver,number,lap,time,start:1000+lap*100,end:1000+lap*100+time,sectors:[30,30,time-60],phase:'Q3',compound:'SOFT',deficit:0});
const teams=[{team:'A',color:'#111111',phase_details:[phase('AAA','1',10,90.2),phase('AAA','1',12,90.1),phase('BBB','2',11,90.4)]},
  {team:'C',color:'#222222',phase_details:[phase('CCC','3',9,90.9)]}];

test('driver windows keep the published field order and pick each driver\'s fastest analysed lap',()=>{
  const picked=driverPhaseSelections(teams);
  assert.deepEqual(picked.map(p=>[p.driver,p.lap,p.teamName,p.color]),[['AAA',12,'A','#111111'],['BBB',11,'A','#111111'],['CCC',9,'C','#222222']]);
  const [first]=driverPhaseWindows(picked);
  assert.deepEqual(Object.keys(first),['driver','number','lap','time','start','end','sectors','phase','compound','team','team_name','driver_number',
    'qualifying_best_time','qualifying_best_driver','qualifying_best_lap']);
  assert.equal(JSON.stringify(first),JSON.stringify({driver:'AAA',number:'1',lap:12,time:90.1,start:2200,end:2290.1,sectors:[30,30,90.1-60],phase:'Q3',
    compound:'SOFT',team:'AAA',team_name:'AAA',driver_number:'1',qualifying_best_time:90.1,qualifying_best_driver:'AAA',qualifying_best_lap:12}));
});

test('a phase lap without timing boundaries falls back to the session rule; session windows have the same shape',()=>{
  assert.equal(driverPhaseSelections([{team:'A',phase_details:[{...phase('AAA','1',10,90),start:null}]}]),null);
  const row={driver:{code:'AAA',number:'1'},lap:10,time:90,lap_start_seconds:5,lap_end_seconds:95,s1:30,s2:30,s3:30,phase:'Q2',compound:'MEDIUM'};
  assert.equal(JSON.stringify(representativeWindows([row])[0]),JSON.stringify({driver:'AAA',number:'1',lap:10,time:90,start:5,end:95,sectors:[30,30,30],
    phase:'Q2',compound:'MEDIUM',team:'AAA',team_name:'AAA',driver_number:'1',qualifying_best_time:90,qualifying_best_driver:'AAA',qualifying_best_lap:10}));
});

test('the page and the precompute script build driver windows from the one shared rule',()=>{
  for(const file of ['car-performance.js','scripts/precompute-local.mjs']){
    const source=readFileSync(file,'utf8');
    assert.match(source,/driverPhaseSelections/);assert.match(source,/representativeWindows/);
    assert.doesNotMatch(source,/qualifying_best_time:p\.time/,`${file} must not hand-build driver windows`);
  }
  // Straight line and Braking are measured once per GP and subject (loadSpeedDomain), never also by loadQualifyingMetrics.
  const page=readFileSync('car-performance.js','utf8');
  const qualifying=page.slice(page.indexOf('async function loadQualifyingMetrics('),page.indexOf('let raceCornerRunning='));
  assert.doesNotMatch(qualifying,/trace-batch/);
});
