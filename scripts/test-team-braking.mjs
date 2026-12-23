import test from 'node:test';
import assert from 'node:assert/strict';
import {fastestTeamTelemetrySelections,repeatQualifyingTelemetrySelections,speedBatchPath} from '../qualifying-telemetry.js';
test('expanded snapshots use distinct lap keys and cap representatives per entrant',()=>{
  const entrant=(team,first)=>({team,telemetry_candidates:[0,1,2,3,4].map(i=>({
    driver: i===3?'BBB'+first:'AAA'+first, number:String(i===3?first+1:first), lap:i+1,
    start:i*100, end:i*100+90+i*.1, time:90+i*.1, rain:i===4, compound:'SOFT',
  }))});
  const teams=[entrant('One',10),entrant('Two',20),entrant('Three',30)];
  const team=repeatQualifyingTelemetrySelections(teams,'team');
  const driver=repeatQualifyingTelemetrySelections(teams,'driver');
  assert.equal(team.length,6);
  assert.equal(driver.length,9);
  assert.ok(team.every(row=>[1,4].includes(row.lap)));
  assert.ok(driver.every(row=>[1,2,4].includes(row.lap)));
  assert.equal(new Set(driver.map(row=>row.team)).size,driver.length);
  assert.notEqual(speedBatchPath(2026,'Bahrain Grand Prix',team),speedBatchPath(2026,'Bahrain Grand Prix',driver));
});
