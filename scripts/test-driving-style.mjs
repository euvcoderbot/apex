// Driving style and the car-free ratings (lib/driving-style.mjs) on made-up drivers with known answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {carFree, carFreeTrait, goesWith, HALVES, holesOf, overlap, pairings, pedalShares, similarityOf, partsGap, readLap, sessionStyle, traitPairs} from '../lib/driving-style.mjs';

test('drivers who never shared a car are placed by the teammates between them', () => {
  const skill = {a: .4, b: .1, c: -.1, d: -.4}, gaps = [];
  for (const [year, x, y] of [[2020, 'a', 'b'], [2021, 'b', 'c'], [2022, 'b', 'c'], [2023, 'b', 'c'], [2023, 'a', 'd']]) for (let i = 0; i < 20; i++) gaps.push({year, a: x, b: y, gap: skill[x] - skill[y] + (i % 5 - 2) * .02});
  const got = Object.fromEntries(carFree(pairings(gaps)).filter(r => r.year === 2023).map(r => [r.driver, r.value])); assert.ok(got.a > got.b && got.b > got.c && got.c > got.d, JSON.stringify(got)); assert.ok(got.a - got.d > .6 && got.b - got.c > .15);
});
/** A lap of a square with rounded corners: four straights of 900 m, four corners of 60 m radius slowed for from 300 to `low` km/h. */
const side = 900, arc = 60 * Math.PI / 2, around = 4 * (side + arc);
const spot = d => { const leg = Math.floor(d / (side + arc)) % 4, x = d % (side + arc), a = x > side ? (x - side) / 60 : 0, [px, py] = x <= side ? [x - side / 2, -side / 2 - 60] : [side / 2 + 60 * Math.sin(a), -side / 2 - 60 * Math.cos(a)], t = leg * Math.PI / 2; return [px * Math.cos(t) - py * Math.sin(t), px * Math.sin(t) + py * Math.cos(t)]; };
const drive = ({brake = 100, low = 100, full = 40, trail = 0} = {}) => { const s = []; let d = 0, t = 0; while (d < around) { const to = d % (side + arc) - side - arc / 2, off = trail - 10, v = to < -brake ? 300 : to < 0 ? 300 - (300 - low) * (to + brake) / brake : low, braking = to >= -brake && to < off, now = to >= 0 ? low : v, out = d > (side + arc) && d % (side + arc) < 300 ? Math.min(300, low + d % (side + arc) * .67) : now, [x, y] = spot(d), speed = to < -brake ? out : now; s.push({Speed: speed, X: x * 10, Y: y * 10, Distance: d, ElapsedSeconds: t, Throttle: braking || (to >= -brake && to < 0) ? 0 : to >= 0 && to < full ? 50 : 100, Brake: braking ? 100 : 0, nGear: Math.max(2, Math.round(speed / 40)), RPM: 11000 + s.length % 7}); d += 5; t += 5 / (speed / 3.6); } return s; };
test('every lap is read on one line: a later braker, a quicker corner and an earlier full throttle come out as such', () => {
  const laps = new Map(Array.from({length: 11}, (_, i) => ['d' + i, [readLap(drive({brake: 100 + 4 * i, low: 100 + i, full: 20 + 2 * i}))]])), got = sessionStyle(laps); assert.equal(got.corners.length, 4); assert.ok(Math.abs(got.length - around) < 40, String(got.length));
  const between = k => got.drivers.get('d8')[k] - got.drivers.get('d2')[k]; assert.ok(between('brake') > 15 && between('brake') < 33, String(between('brake'))); assert.ok(between('corner') > 4 && between('corner') < 8, String(between('corner'))); assert.ok(between('full') > 6, String(between('full'))); assert.ok(Math.abs(got.drivers.get('d5').brake) < 3);
  // Every corner of the square is a slow one, so the slow half is the whole and the fast half is empty.
  assert.ok(Math.abs(got.drivers.get('d8')['brake.s'] - got.drivers.get('d8').brake) < .01); assert.ok(!Number.isFinite(got.drivers.get('d8')['brake.f']));
});
test('pedal figures count only what the car sent: both pedals at once, and the shares of a lap', () => {
  // A reading every .25 s and 15 m: [throttle, brake].
  const sent = list => list.map(([throttle, brake], i) => ({s: i * 15, t: i * .25, throttle, brake})), both = list => overlap(sent(list), 0, 1000), near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} for ${b}`);
  // Brake on beside throttle open, never in one reading: no time of both. In two readings together: both of theirs.
  near(both([[100, 0], [0, 1], [0, 1], [100, 0], [100, 0]]), 0); near(both([[100, 0], [20, 1], [20, 1], [0, 1], [100, 0]]), .5); assert.ok(Number.isNaN(both([[0, 1], [0, 1]])));
  // Of every ten readings two on the brake, one on neither pedal; coming off the brake and on again is not braking.
  const lap = Array.from({length: 202}, (_, i) => [[0, 1], [0, 0], [0, 1]][i % 10] || [100, 0]), shares = pedalShares(sent(lap)); near(shares.braking, 20); near(shares.coast, 10); assert.ok(Number.isNaN(pedalShares(sent(lap.slice(0, 50))).coast));
});
test('a dab of throttle is not the first throttle', () => {
  const lap = dab => readLap(drive({brake: 160, trail: 10}).map(p => { const to = p.Distance % (side + arc) - side - arc / 2; return to > -40 && to < 40 ? {...p, Throttle: dab && to > 10 && to < 20 ? 40 : 0} : p; })), of = dab => sessionStyle(new Map(Array.from({length: 11}, (_, i) => ['d' + i, [i ? readLap(drive({brake: 160, trail: 10 + i, full: 20 + 2 * i})) : lap(dab)]]))).drivers.get('d0').throttle;
  assert.ok(of(false) > 10, String(of(false))); assert.ok(Math.abs(of(true) - of(false)) < 1e-9, `${of(true)} for ${of(false)}`);
});
test('a lap that runs backwards or is cut short is not read, and a corner with a hole in the feed is left out', () => {
  const good = drive(); assert.equal(readLap(good.slice(0, 300)), null); assert.equal(readLap(good.map((p, i) => (i === 400 ? {...p, Distance: 0} : p))), null);
  const holed = good.map(p => ({...p, Throttle: 104, Brake: 104})), laps = new Map(Array.from({length: 11}, (_, i) => ['d' + i, [readLap(i ? drive({brake: 100 + i}) : holed)]])), got = sessionStyle(laps); assert.equal(got.drivers.get('d0').brake, undefined); assert.ok(Number.isFinite(got.drivers.get('d1').brake));
});
test('a trait follows a driver through his teammates, in its own unit', () => {
  const own = {a: 6, b: 2, c: -2, d: -6}, gaps = []; for (const [year, x, y] of [[2020, 'a', 'b'], [2021, 'b', 'c'], [2022, 'b', 'c'], [2023, 'b', 'c'], [2023, 'a', 'd']]) for (let i = 0; i < 20; i++) gaps.push({year, a: x, b: y, gap: own[x] - own[y] + (i % 5 - 2) * .3});
  const got = Object.fromEntries(carFreeTrait(traitPairs(gaps)).filter(r => r.year === 2023).map(r => [r.driver, r.value])); assert.ok(got.a > got.b && got.b > got.c && got.c > got.d, JSON.stringify(got)); assert.ok(Math.abs(got.a - got.d - 12) < 2.5, JSON.stringify(got));
});
test('one part of qualifying gone wrong does not decide the gap, and the last part shared counts a little more', () => {
  assert.ok(partsGap([.1, .2, .15]) > .1 && partsGap([.1, .2, .15]) < .2); assert.ok(partsGap([-.56, -.69, .04]) > -.56); assert.ok(Math.abs(partsGap([.12, .17, -3])) < .7); assert.ok(partsGap([0, 0, .4]) > partsGap([0, .4, 0])); assert.equal(partsGap([.3]), .3); assert.ok(Number.isNaN(partsGap([])));
});
test('similarity: 100 is no gap at all, 50 the gap between a usual two, and what counts more sets two further apart', () => {
  const people = {a: {x: 0, y: 0}, same: {x: 0, y: 0}, b: {x: .1, y: 0}, c: {x: 1, y: 1}, d: {x: 3, y: 3}, e: {x: -3, y: -3}, f: {x: 1, y: NaN}}, like = similarityOf(people, ['x', 'y']);
  assert.equal(like('a', 'same'), 100); assert.ok(like('a', 'b') < 100 && like('a', 'b') > like('a', 'c')); assert.equal(like('d', 'e'), 0); assert.equal(like('a', 'c'), like('c', 'a')); assert.ok(Number.isNaN(like('a', 'f'))); assert.ok(Number.isNaN(like('a', 'nobody')));
  const three = similarityOf({a: {x: 0}, b: {x: 1}, c: {x: 3}}, ['x']); assert.equal(three('a', 'b'), 75); assert.equal(three('b', 'c'), 50);
  const heavy = similarityOf({a: {x: 0, y: 0}, b: {x: 1, y: 0}, c: {x: 0, y: 1}, d: {x: 4, y: 4}}, ['x', 'y'], {x: 3}); assert.ok(heavy('a', 'c') > heavy('a', 'b'));
});
test('what a trait goes with in pace: found where it is there, unsure where it is not', () => {
  const list = Array.from({length: 60}, (_, i) => ({x: Math.sin(i * 7), y: .1 * Math.sin(i * 7) + .02 * Math.cos(i * 13)})), [slope, error] = goesWith(list); assert.ok(Math.abs(slope - .1) < .01 && error < .01);
  const [none, off] = goesWith(list.map((p, i) => ({x: p.x, y: Math.cos(i * 11)}))); assert.ok(Math.abs(none) < 2 * off); assert.equal(goesWith(list.slice(0, 10)), null);
});

test('a first season and a strong team count beside the gaps, and a driver is judged by his settled level', () => {
  // Two pairings alike in everything but what is known: b is new, c drives for a strong team.
  const list = [{year: 2020, a: 'a', b: 'b', gap: .2, margin: .1}, {year: 2020, a: 'c', b: 'd', gap: .2, margin: .1}, ...[1, 2, 3, 4, 5, 6].map(i => ({year: 2020, a: 'old' + i, b: 'new' + i, gap: .3, margin: .1}))];
  const known = (id, year) => [Number(id === 'c'), Number(/^new|^b$/.test(id) && year === 2020)], plain = new Map(carFree(list).map(x => [x.driver, x])), told = new Map(carFree(list, {known}).map(x => [x.driver, x]));
  assert.ok(told.get('b').career > plain.get('b').career + .05); assert.ok(told.get('b').value < told.get('b').career);
  const lift = told.get('b').level - told.get('b').value; for (const x of told.values()) assert.ok(Math.abs(x.level - x.value - lift) < 1e-9);
  assert.ok(told.get('a').career < plain.get('a').career); assert.ok(told.get('new1').sure > 0 && told.get('new1').margin > 0);
});
test('a hole in the feed takes the frozen readings beside it along, whichever pedal says so', () => {
  const p = (Speed, RPM, Throttle, Brake = 0) => ({Speed, RPM, Throttle, Brake});
  assert.deepEqual(holesOf([p(200, 11000, 100), p(191, 10900, 100), p(191, 10900, 100), p(191, 10900, 100, 104), p(225, 11100, 100)]), [false, true, true, true, false]);
  assert.deepEqual(holesOf([p(161, 11006, 0, 100), p(168, 10500, 104, 104), p(168, 10500, 82), p(170, 10600, 90)]), [false, true, true, false]);
});
test('a reading missing from the feed is not counted as more of the pedal before it', () => {
  const at = [0, .25, .5, .75, 2.75, 3, 3.25], sent = at.map((t, i) => ({s: i * 15, t, throttle: 10, brake: i === 3 ? 1 : 0})); assert.ok(Math.abs(overlap(sent, 0, 1000) - .375) < 1e-9);
});
test('a reading that repeats the last speed and revs is known as no new one', () => {
  const lap = same => readLap(drive().map((p, j) => ({...p, Speed: Math.round(p.Speed), RPM: 9000 + (same ? j >> 1 : j), Throttle: 0}))), share = l => l.stood.filter(Boolean).length / l.stood.length; assert.equal(share(lap(false)), 0); assert.ok(share(lap(true)) > .5);
});
test('the two halves of a corner are technique alone', () => assert.ok(!Object.values(HALVES).flat().includes('corner')));
test('pairings with a driver in common are not counted as separate cases', () => {
  const list = Array.from({length: 60}, (_, i) => ({x: Math.sin(i * 7) + 1.5, y: .1 * (Math.sin(i * 7) + 1.5) + (i % 2 ? .05 : -.05), a: 'd' + (i % 2), b: 'x' + i})), apart = goesWith(list.map(p => ({...p, a: null})))[1]; assert.ok(goesWith(list)[1] > 2 * apart);
});
test('the ratings shipped are of the race pace shipped', async () => {
  const {spawnSync} = await import('node:child_process'), r = spawnSync(process.execPath, [(await import('node:url')).fileURLToPath(new URL('build-driving-style.mjs', import.meta.url)), '--check'], {encoding: 'utf8'}); assert.equal(r.status, 0, r.stdout + r.stderr);
});
