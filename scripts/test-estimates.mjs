// The season figures (next/estimates.js) on made-up seasons with known answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {steady, acrossRounds, qualifyingPace, movement, degradation, lapsCompleted, placesOverUsual} from '../next/estimates.js';

const near = (a, b, by, word) => assert.ok(Math.abs(a - b) < by, `${word || ''} ${a} for ${b}`);
test('one odd value does not move a steady mean', () => near(steady([1, 1.1, .9, 1, 1.05, 30]), 1, .1));
test('a missed round does not move a car', () => {
  const pace = {A: 0, B: 1, C: 2, D: 3}, rounds = [0, 5, 10, 2].map((base, i) => new Map(Object.entries(pace).filter(([n]) => !(n === 'A' && i === 2)).map(([n, v]) => [n, v + base])));
  const got = acrossRounds(rounds); for (const n of 'BCD') near(got.get(n) - got.get('A'), pace[n], .01, n);
});
test('a car out in Q1 is not charged for the slower track', () => {
  const pace = {A: 0, B: .2, C: .4, D: .8, E: 1, F: 1.5}, laps = []; for (const [driver, p] of Object.entries(pace)) for (const [part, slow] of [['Q1', 1.2], ['Q2', .5], ['Q3', 0]]) if (part === 'Q1' || p < (part === 'Q2' ? 1.2 : .5)) laps.push({driver, part, time: 90 * Math.exp((p + slow) / 100)});
  const got = qualifyingPace(laps); for (const [d, p] of Object.entries(pace)) near(got.get(d), p, .02, d); assert.equal(qualifyingPace([]).size, 0);
});
test('a car that gains on the field moves by what it gained', () => {
  const rounds = Array.from({length: 11}, (_, i) => ({round: i + 1, at: new Map([['A', 1 - i * .1], ['B', .5], ['C', .8], ['D', 1.2], ['E', 2]].map(([n, v]) => [n, v + (i % 3)]))})), got = movement(rounds); near(got.get('A') - got.get('B'), -1, .02); assert.equal(movement(rounds.slice(0, 2)).size, 0);
});
test('degradation is weighed by how well each race knew it, and reads as seconds a lap', () => {
  const own = (driver, slope, margin = .01) => ({driver, team: driver, compound: 'HARD', slope, margin, laps: 40}), races = Array.from({length: 5}, (_, i) => ({wear: {field: {HARD: .05}, own: [own('A', .02), own('B', -.02), own('C', i === 4 ? 1 : 0, i === 4 ? 2 : .01)]}, compounds: {HARD: 'C2'}, teamOf: (_, t) => t}));
  const got = degradation(races); assert.deepEqual(got.map(r => r.name), ['B', 'C', 'A']); near(got[0].rate, .03, .003); near(got[2].rate, .07, .003); assert.equal(degradation(races, {grade: 'C5'}).length, 0);
});
test('a lapped car has completed the race, one that stopped has not', () => {
  const race = [{team: 'x', laps: 50, position_text: '1', status: 'Finished'}, {team: 'y', laps: 48, position_text: '9', status: 'Lapped'}, {team: 'y', laps: 25, position_text: 'R', status: 'Retired'}, {team: 'z', laps: 0, position_text: 'W', status: 'Did not start'}], of = t => lapsCompleted([{race}], x => x.team === t);
  assert.equal(of('x'), 100); assert.equal(of('y'), 75); assert.equal(of('z'), 0); assert.equal(of('q'), null);
});
test('places over the usual do not reward starting further back', () => {
  // Someone at the back who finishes where the back usually finishes, and someone who does better from the same slots.
  const at = (grid, position) => ({grid, position, usual: grid, out: 2, cars: 20}), back = placesOverUsual([at(18, 16), at(18, 16)]), front = placesOverUsual([at(2, 2), at(2, 2)]);
  assert.ok(Math.abs(back - front) < 1.5, `${back} and ${front}`); assert.ok(placesOverUsual([at(18, 12)]) - placesOverUsual([at(18, 16)]) === 4);
});
test('every published season has a degradation for every team: a car alone on its compound does not blank the rest', async () => {
  const {readdirSync, readFileSync} = await import('node:fs'), {unpackRound} = await import('../next/race-laps.js'), folder = new URL('../assets/data/race-pace/', import.meta.url);
  for (const name of readdirSync(folder).filter(n => /^\d{4}\.json$/.test(n))) for (const by of ['team', 'driver']) {
    const rounds = Object.values(JSON.parse(readFileSync(new URL(name, folder), 'utf8')).rounds).map(unpackRound), rows = degradation(rounds.map(r => ({wear: (r.dry || r.all)?.wear, compounds: r.compounds, teamOf: (driver, team) => team})), {by});
    assert.ok(rows.length > 5, name); for (const r of rows) assert.ok([r.rate, r.off, r.margin].every(Number.isFinite), `${name} ${r.name}`);
  }
});
