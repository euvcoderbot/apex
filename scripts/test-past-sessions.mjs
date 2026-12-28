// Sessions made from the public archive (scripts/build-past-sessions.mjs): the rules they are made by, and the files that ship.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import {lapsOf, qualifyingOrder, weatherAt} from './build-past-sessions.mjs';

const dir = new URL('../assets/data/past-sessions/', import.meta.url), all = JSON.parse(fs.readFileSync(new URL('index.json', dir), 'utf8')), index = Object.fromEntries(Object.entries(all).filter(([k]) => !k.startsWith('/api/'))), open = name => JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(name, dir))));
test('an archived lap reads as a published one: pit laps, the parts of a shootout, tyres of the first lap', () => {
  const none = 'None', t = {lap: [1, 2, 3], time: [none, 90.1, none], sesT: [100, 190.1, 300], lST: [none, 100, 190.1], pout: [none, none, none], pin: [none, none, 299], s1: [none, 30, 31], s2: [30, 30, 30], s3: [30, 30.1, none], compound: [none, 'SOFT', 'SOFT'], stint: [none, 1, 1], life: [none, 4, 5], qs: ['SQ1', 'SQ1', 'SQ1'], del: [false, true, false], iacc: [false, true, false], status: [none, '12', '1']};
  const [a, b, c] = lapsOf(t, 'Sprint Shootout'); assert.equal(a.compound, 'SOFT'); assert.equal(a.tyre_life, 3); assert.equal(a.stint, 1); assert.equal(a.time, null); assert.equal(b.phase, 'Q1'); assert.equal(b.track_status, '12'); assert.ok(b.deleted && b.accurate && c.in_lap && !c.out_lap);
  // Somebody else's time beside a lap's own sectors, and a line of nothing behind a car that had stopped.
  const odd = lapsOf({lap: [43, 60], time: [83.529, 85.229], sesT: [4957.059, none], lST: [4872.301, none], s1: [28.045, none], s2: [28.481, none], s3: [28.232, none], compound: ['SOFT', none]}, 'Race'); assert.equal(odd.length, 1); assert.equal(odd[0].time, 84.758);
  const [out] = lapsOf({lap: [4], time: [none], sesT: [500], pout: [390]}, 'Practice 1'); assert.ok(out.out_lap && out.display_time_estimated); assert.equal(out.display_time, 110); assert.equal(out.lap_start_seconds, 390); assert.equal(out.phase, null);
  assert.equal(weatherAt({wT: [0, 60], wAT: [20, 21], wTT: [30, 31], wWS: [1, 2], wWD: [0, 9], wR: [false, true]}, 40).air_temperature, 21);
});
test('a shootout is ordered by the last part a driver set a time in; a deleted lap does not count', () => {
  const lap = (phase, time, deleted = false) => ({phase, time, deleted}), order = qualifyingOrder([{code: 'A', laps: [lap('Q1', 80), lap('Q2', 79)]}, {code: 'B', laps: [lap('Q1', 81), lap('Q2', 80), lap('Q3', 82)]}, {code: 'C', laps: [lap('Q1', 70, true), lap('Q1', 85)]}, {code: 'D', laps: []}]);
  assert.deepEqual(order, [['B', 1], ['A', 2], ['C', 3], ['D', null]]);
});
test('every file is there under the name of its content, with its drivers and turns', () => {
  const listed = Object.entries(index); assert.ok(listed.length >= 27); assert.deepEqual(fs.readdirSync(dir).filter(f => f !== 'index.json').sort(), Object.values(all).sort());
  for (const [key, name] of listed) { const s = open(name), [, gp, session] = key.split(':'); assert.equal(name.slice(0, 24), crypto.createHash('sha256').update(fs.readFileSync(new URL(name, dir))).digest('hex').slice(0, 24)); assert.equal(s.event, gp); assert.equal(s.session, session); assert.ok(s.drivers.length >= 17 && s.corners.length > 8 && s.date, key); assert.ok(s.drivers.every(d => d.code && d.name && !/undefined/.test(d.name + d.number + d.team_color + d.team)), key); }
});
test('race figures and pit visits of the same three weekends, ten teams each', () => {
  const figures = Object.entries(all).filter(([k]) => k.startsWith('/api/performance')); assert.equal(figures.length, 6);
  for (const [key, name] of figures) { const v = open(name); assert.equal(v.year, 2018); assert.ok(key.includes('/pits') ? v.visits.length >= 18 && v.visits.every(x => x.lane_duration > 5) : v.teams.length === 10 && v.teams.every(t => t.starts === 2), key); }
});
