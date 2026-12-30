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
test('no curve over a reading that is missing or was left out', () => { for (const gone of [0, 3]) { const rows = [300, 302, 240, 180].map((Speed, i) => row(.1 * (i + 1), i * .2, {Speed: i === gone ? null : Speed, Brake: i > 1 ? 100 : 0})), q = {lines: linesOf([row(.05, -.2, {Speed: 298}), ...rows, row(.5, .8, {Speed: 150, Brake: 100})])}; assert.ok(Math.abs(valueAt(q, 'speed', .25) - 271) < 1e-9, String(gone)); } });
// A lap in eighth gear and round one corner: the revs go with the speed. `edit` puts a fault in.
const made = edit => { const v = [...Array(14).fill(0).map((_, i) => 290 + i * 2), 318, 318, 280, 236, 194, 158, 130, 118, 112, 116, 130, 150, 168, 184, 198, 211, 223, 234, 244, 253, 261, 268, 274, 280], gear = s => (s > 270 ? 8 : s > 200 ? 6 : 3), rows = v.map((Speed, i) => ({ElapsedSeconds: i * .25, Speed, Throttle: i < 16 || i > 23 ? 100 : 0, Brake: i > 15 && i < 23 ? 100 : 0, RPM: Math.round(Speed * {8: 36, 6: 46, 3: 78}[gear(Speed)]), nGear: gear(Speed)})); edit?.(rows); let d = 0; rows.forEach((p, i) => { if (i) d += (p.Speed + rows[i - 1].Speed) / 7.2 * .25; p.Distance = d; }); return rows; };
const {badReadings, mendedDistance} = await import('../lib/bad-readings.mjs'), {cleanSamples} = await import('../next/engine/align.js');
test('hard braking and a steady top speed are kept', () => { assert.equal(badReadings(made()).size, 0); assert.equal(badReadings(made(r => { for (let i = 6; i < 12; i++) { r[i].Speed = 302; r[i].RPM = 10872; } })).size, 0); });
test('a single wrong speed goes, up or down, and its neighbours stay', () => { for (const [i, v] of [[8, 240], [27, 260], [19, 250]]) assert.deepEqual([...badReadings(made(r => { r[i].Speed = v; }))], [[i, 'spike']], `${i} ${v}`); });
test('a packet sent again goes, the reading it repeats and the one it recovers to stay', () => assert.deepEqual([...badReadings(made(r => { for (const i of [17, 18]) Object.assign(r[i], {...r[16], ElapsedSeconds: r[i].ElapsedSeconds}); }))], [[17, 'frozen'], [18, 'frozen']]));
test('distance counted over wrong speeds is put right, and only from there on', () => {
  const good = made(), wrong = made(r => { r[8].Speed = 200; }), bad = badReadings(wrong), fixed = mendedDistance(wrong, bad); assert.ok(good.at(-1).Distance - wrong.at(-1).Distance > 5); assert.ok(Math.abs(fixed.at(-1) - good.at(-1).Distance) < .5); assert.equal(fixed[7], good[7].Distance);
  const s = cleanSamples({samples: wrong}, {}, 2026); assert.equal(s[8].Speed, null); assert.ok(Math.abs(s.at(-1).Distance - good.at(-1).Distance) < .5); assert.equal(s.filter(p => p.Speed === null).length, 1);
});
