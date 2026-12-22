// The race pace model on a made-up race: known gaps come back, traffic does not hide a quick car, wet and dry stay apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import {racePaceOf, raceLaps} from '../next/race-pace.js';

const TRUE = {AAA: 0, BBB: .4, CCC: .9, DDD: 1.5, EEE: 2.2, FFF: 3};
/** Six cars, 50 laps, one stop each; `stuck` runs a second behind the car ahead and loses .5% a lap. */
function race({stuck = '', wetFrom = 99, wear = {}} = {}) {
  let seed = 7; const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - .5) * .3; };
  const drivers = Object.entries(TRUE).map(([code, gap], k) => {
    let clock = 1000 + k * 4; const laps = [], stop = 20 + k * 2;
    for (let lap = 1; lap <= 50; lap++) {
      const wet = lap >= wetFrom, first = lap <= stop, age = first ? lap : lap - stop, slow = code === stuck ? .5 : 0;
      const time = 90 * (1 + (gap + slow + age * (.03 + (wear[code] || 0)) - lap * .03 + (first ? 0 : .5) + noise() + (wet ? 12 : 0)) / 100);
      laps.push({lap, time, compound: wet ? 'INTERMEDIATE' : first ? 'MEDIUM' : 'HARD', tyre_life: age, stint: first ? 1 : 2, in_lap: lap === stop, out_lap: lap === stop + 1, lap_start_seconds: clock, lap_end_seconds: clock + time}); clock += time;
    }
    return {code, team: 'Team ' + code, laps};
  });
  if (stuck) { const ahead = drivers[drivers.findIndex(d => d.code === stuck) + 1], own = drivers.find(d => d.code === stuck); own.laps.forEach((l, i) => { l.lap_start_seconds = ahead.laps[i].lap_start_seconds + 1; l.lap_end_seconds = l.lap_start_seconds + l.time; }); }
  return {drivers};
}
test('known gaps come back within .15%', () => {
  const {drivers} = racePaceOf(race());
  for (const [code, gap] of Object.entries(TRUE)) assert.ok(Math.abs(drivers[code].pace - gap) < .15, `${code} ${drivers[code].pace}`);
});
test('a car in traffic all race still gets a figure', () => {
  const {drivers} = racePaceOf(race({stuck: 'BBB'}));
  assert.ok(drivers.BBB && drivers.BBB.clear < 5 && drivers.BBB.pace < 1, JSON.stringify(drivers.BBB));
});
test('laps on wet tyres do not disturb the dry figures', () => {
  const all = racePaceOf(race({wetFrom: 40})).drivers; for (const [code, gap] of Object.entries(TRUE)) assert.ok(Math.abs(all[code].pace - gap) < .2, code);
  assert.ok(raceLaps(race({wetFrom: 40}), 'wet').every(r => r.compound === 'INTERMEDIATE'));
});
test('pit laps, safety car laps and the lap after are left out', () => {
  const r = race(); for (const d of r.drivers) d.laps[29].neutralised = 'SC'; const laps = raceLaps(r);
  assert.ok(!laps.some(l => l.lap === 30 || l.lap === 31 || l.lap < 3)); assert.ok(!laps.some(l => l.driver === 'AAA' && (l.lap === 20 || l.lap === 21)));
});
test('heavier tyre wear shows in the stints', () => {
  const {stints} = racePaceOf(race({wear: {CCC: .05}})), of = team => stints.filter(s => s.team === team).reduce((a, s) => a + s.slope * s.weight, 0);
  assert.ok(of('Team CCC') > of('Team AAA') && of('Team CCC') > 0);
});
