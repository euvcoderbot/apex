// The lap chart draws what the car sent: every reading at its own place, and nothing where nothing came.
import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.MutationObserver ??= class { observe() {} disconnect() {} }; globalThis.ResizeObserver ??= class {}; globalThis.window ??= globalThis; globalThis.localStorage ??= {getItem: () => null, setItem() {}}; globalThis.matchMedia ??= () => ({matches: false, addEventListener() {}}); globalThis.document ??= {addEventListener() {}, querySelector: () => null, documentElement: {}};
const {linesOf, valueAt, reaches} = await import('../next/traces.js');
const row = (f, t, more) => ({AlignedFraction: f, ElapsedSeconds: t, Speed: 200, Throttle: 100, RawThrottle: 100, RPM: 11000, nGear: 7, Brake: 0, DRS: 0, ...more});
const s = {lines: linesOf([row(0, 0), row(.1, .2), row(.10037, .3, {Speed: 170, Brake: 100, nGear: 5}), row(.2, .5, {nGear: 4}), row(.3, .7, {Speed: null, Brake: null, nGear: null}), row(.4, .9), row(.6, 3), row(1, 3.2)])};
test('the slowest reading is on the line at its own place', () => { assert.equal(valueAt(s, 'speed', .10037), 170); assert.equal(Math.min(...s.lines.speed.map(q => q[1])), 170); });
test('a pedal or a gear changes at the reading that has it', () => {
  assert.equal(valueAt(s, 'brake', .10036), 0); assert.equal(valueAt(s, 'brake', .10037), 1); assert.equal(valueAt(s, 'brake', .1999), 1); assert.equal(valueAt(s, 'brake', .2), 0);
  assert.equal(valueAt(s, 'gear', .1999), 5); assert.equal(valueAt(s, 'gear', .2), 4); const on = s.lines.brake.find(q => q.v === 1); assert.deepEqual([on.before, on.from, on.last, on.to], [.1, .10037, .10037, .2]);
});
test('a missing reading is missing, never off or gear 0', () => { for (const k of ['brake', 'gear']) { assert.equal(valueAt(s, k, .35), null); assert.equal(valueAt(s, k, .5), null, 'over a second without a reading'); } });
test('where the brake comes on the speed bends between its readings, never beyond them', () => { const q = {lines: linesOf([row(.1, 0, {Speed: 300}), row(.2, .2, {Speed: 302}), row(.3, .4, {Speed: 240, Brake: 100}), row(.4, .6, {Speed: 180, Brake: 100})])}, v = valueAt(q, 'speed', .25); assert.ok(v > 271 && v < 302, String(v)); assert.equal(valueAt(q, 'speed', .3), 240); assert.ok(Math.abs(valueAt(q, 'speed', .35) - 210) < 1e-9); });
test('a line reaches a value between two readings', () => assert.ok(Math.abs(reaches(s, 'speed', 185, .10037, .2) - (.10037 + .09963 / 2)) < 1e-9));
test('a speed no car can have is left out, and hard braking is not', async () => {
  const {cleanSamples} = await import('../next/engine/align.js'), lap = v => cleanSamples({samples: v.map((Speed, i) => ({ElapsedSeconds: i * .25, Distance: i * 20, Speed, Throttle: 0, Brake: 0, RPM: 9000 + i, nGear: 7}))}, {}, 2026).map(p => p.Speed);
  assert.deepEqual(lap([311, 311, 252, 310, 309, 309]), [311, 311, null, 310, 309, 309]); assert.deepEqual(lap([330, 330, 280, 232, 190, 160, 140, 138, 150, 170]), [330, 330, 280, 232, 190, 160, 140, 138, 150, 170]);
});
