// Driving style and the car-free ratings (lib/driving-style.mjs) on made-up drivers with known answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {carFree, lapStyle, roundStyle} from '../lib/driving-style.mjs';

test('drivers who never shared a car are placed by the teammates between them', () => {
  const skill = {a: .4, b: .1, c: -.1, d: -.4}, gaps = [];
  for (const [year, x, y] of [[2020, 'a', 'b'], [2021, 'b', 'c'], [2022, 'b', 'c'], [2023, 'b', 'c'], [2023, 'a', 'd']]) for (let i = 0; i < 20; i++) gaps.push({year, a: x, b: y, gap: skill[x] - skill[y] + (i % 5 - 2) * .02});
  const got = Object.fromEntries(carFree(gaps).filter(r => r.year === 2023).map(r => [r.driver, r.value])); assert.ok(got.a > got.b && got.b > got.c && got.c > got.d, JSON.stringify(got)); assert.ok(got.a - got.d > .6 && got.b - got.c > .15);
});
/** A straight into one corner at 500 m and out again: brakes at `brake`, lowest `low` km/h. */
const drive = ({brake, low = 100, full = 40}) => { const s = []; let d = 0, t = 0; while (d < 1000) { const v = d < 500 - brake ? 300 : d < 500 ? 300 - (300 - low) * (d - 500 + brake) / brake : Math.min(300, low + (d - 500) * .8), braking = d >= 500 - brake && d < 495; s.push({Speed: v, X: d * 10, Y: 0, Distance: d, ElapsedSeconds: t, Throttle: braking ? 0 : d < 500 - brake || d > 500 + full ? 100 : 40, Brake: braking ? 100 : 0}); d += 4; t += 4 / (v / 3.6); } return s; };
test('a later braker and a quicker corner read as such, and a hole in the feed is left out', () => {
  const corner = [{x: 5000, y: 0}], laps = new Map(Array.from({length: 10}, (_, i) => ['d' + i, [lapStyle(drive({brake: 100 + i, low: 100 + i}), corner)]])), got = roundStyle(laps);
  assert.ok(got.get('d9').brake - got.get('d0').brake > 6); assert.ok(got.get('d9').corner - got.get('d0').corner > 6); assert.ok(Math.abs(got.get('d4').brake) < 2);
  const holed = drive({brake: 100}).map(p => (p.Distance > 450 && p.Distance < 520 ? {...p, Throttle: 104, Brake: 104} : p)); assert.equal(lapStyle(holed, corner).corners[0], null);
});
