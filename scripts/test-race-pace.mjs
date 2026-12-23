// The race pace model on a made-up race: known gaps come back, traffic does not hide a quick car, wet and dry stay apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {racePaceOf, raceLaps, raceTimes} from '../next/race-pace.js';
import {unpackRound} from '../next/race-laps.js';
import {modelHash, packRound} from '../lib/race-pace-file.mjs';

const TRUE = {AAA: 0, BBB: .4, CCC: .9, DDD: 1.5, EEE: 2.2, FFF: 3};
/** Six cars, 50 laps, one stop each; `stuck` runs a second behind the car ahead and loses .5% a lap. */
function race({stuck = '', wetFrom = 99, wear = {}, used = 0} = {}) {
  let seed = 7; const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - .5) * .3; };
  const drivers = Object.entries(TRUE).map(([code, gap], k) => {
    let clock = 1000 + k * 4; const laps = [], stop = 20 + k * 2;
    for (let lap = 1; lap <= 50; lap++) {
      const wet = lap >= wetFrom, first = lap <= stop, age = first ? lap + (k % 2 ? used : 0) : lap - stop, slow = code === stuck ? .5 : 0;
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
test('a car hard on its tyres shows it, by about as much as it loses', () => {
  const {wear} = racePaceOf(race({wear: {CCC: .05}, used: 8})), of = driver => wear.own.filter(q => q.driver === driver).reduce((a, q) => a + q.slope, 0) / 2;
  // .05% of a 90 s lap is .045 s for every lap on the set; the field, one car in six of it CCC, is measured against its own mean.
  assert.ok(Math.abs(of('CCC') - of('AAA') - .045) < .012, String(of('CCC') - of('AAA'))); assert.ok(wear.field.MEDIUM > .015 && wear.field.MEDIUM < .06, String(wear.field.MEDIUM));
});
test('one car\'s tyre wear does not pass for pace', () => {
  // BBB wears its tyres much faster than the rest. At the race's average tyre age it is as far back as its wear puts it, and the others stay where they are.
  const {drivers} = racePaceOf(race({wear: {BBB: .04}})); for (const code of ['CCC', 'DDD', 'EEE']) assert.ok(Math.abs(drivers[code].pace - drivers.AAA.pace - TRUE[code]) < .15, code);
  assert.ok(drivers.BBB.pace > .6 && drivers.BBB.pace < 1.2, String(drivers.BBB.pace));
});
test('race time counts every stop, and leaves out safety car laps and cars that stopped early', () => {
  const plain = race(), extra = race(), of = r => raceTimes(r); const lap = extra.drivers[0].laps; lap[30].time += 22; for (let i = 30; i < 50; i++) lap[i].stint = 3;
  assert.equal(of(plain).AAA.time, 0); assert.equal(of(plain).AAA.stops, 1); assert.equal(of(extra).AAA.stops, 2); assert.ok(of(extra).AAA.time > 0 || of(extra).BBB.time < of(plain).BBB.time - .3);
  const slow = race(); for (const d of slow.drivers) { d.laps[34].neutralised = 'SC'; d.laps[34].time += 40; } slow.drivers[0].laps[34].time += 60; assert.ok(Math.abs(of(slow).CCC.time - of(plain).CCC.time) < .1);
  // A red flag: the restart shows as a long lap for some cars and a lap later for others. It is nobody's lost time.
  const red = race(); red.drivers.forEach((d, i) => { d.laps[9].red_flag = true; d.laps[9].time += 1500 - i * 20; d.laps[10].time += i < 3 ? 60 : 0; d.laps[11].time += i < 3 ? 0 : 60; }); assert.ok(Math.abs(of(red).CCC.time - of(plain).CCC.time) < .1, String(of(red).CCC.time));
  const out = race(); out.drivers[2].laps.length = 30; assert.equal(of(out).CCC.time, null);
});
test('a prepared round reads back as the pages use it', () => {
  for (const session of [race(), race({wetFrom: 40})]) {
    const view = track => racePaceOf(session, track), round = unpackRound(JSON.parse(JSON.stringify(packRound({...session, compounds: ['C1', 'C2', 'C3']}, 'x.json.gz', view))));
    assert.deepEqual(round.compounds, {HARD: 'C1', MEDIUM: 'C2', SOFT: 'C3'}); assert.equal(round.wetLaps, session.drivers.some(d => d.laps.some(l => /INTER|WET/.test(l.compound))));
    for (const track of ['all', 'dry', 'wet']) { const own = view(track), got = round[track]; assert.equal(Boolean(got), Boolean(own), track); if (own) for (const [code, d] of Object.entries(own.drivers)) { assert.equal(got.drivers[code].pace.toFixed(3), d.pace.toFixed(3)); assert.equal(got.drivers[code].laps, d.laps); assert.equal(got.drivers[code].stops, d.stops); assert.equal(got.drivers[code].time?.toFixed(3), d.time?.toFixed(3)); assert.equal(got.drivers[code].team, d.team); } if (own) assert.equal(got.wear?.own.length, own.wear?.own.length); }
  }
});
test('the prepared files were made with the model as it is now', () => {
  const root = fileURLToPath(new URL('..', import.meta.url)), folder = new URL('../assets/data/race-pace/', import.meta.url), files = readdirSync(folder);
  assert.ok(files.length); for (const file of files) assert.equal(JSON.parse(readFileSync(new URL(file, folder), 'utf8')).model, modelHash(root), `${file}: run node scripts/build-race-pace.mjs`);
});
