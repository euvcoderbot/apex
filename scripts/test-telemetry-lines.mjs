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
const {fillGaps, putIn, likeLaps, silences} = await import('../lib/fill-gaps.mjs'), track = rows => { for (const p of rows) { p.X = p.Distance * 10; p.Y = 0; } return rows; };
test('a missing stretch takes the shape of his other laps, meets his own readings and stays an estimate', () => {
  const whole = track(made()), other = track(made(r => { for (const p of r) p.Speed += 3; })), gone = track(made()).map((p, i) => (i > 14 && i < 22 ? {...p, Speed: null} : p)); for (const p of [...whole, ...other]) p.AlignedFraction = null;
  const long = v => [...Array(30).fill(0).map((_, i) => ({...v[0], ElapsedSeconds: v[0].ElapsedSeconds - 7.5 + i * .25, X: v[0].X - (30 - i) * 200})), ...v], g = fillGaps(long(gone), [long(other)]); assert.equal(g.length, 1);
  const [{from, to, points}] = g; assert.equal(points[0][1], long(gone)[from].Speed); assert.ok(Math.abs(points.at(-1)[1] - long(gone)[to].Speed) < 1e-9);
  const truth = t => { const i = whole.findIndex(p => p.ElapsedSeconds >= t), [a, b] = [whole[Math.max(0, i - 1)], whole[i]]; return a.Speed + (b.Speed - a.Speed) * (t - a.ElapsedSeconds) / (b.ElapsedSeconds - a.ElapsedSeconds || 1); }, first = points[0], last = points.at(-1), off = f => Math.sqrt(points.reduce((n, [t, v]) => n + (f(t, v) - truth(t)) ** 2, 0) / points.length); assert.ok(off((_, v) => v) < off(t => first[1] + (last[1] - first[1]) * (t - first[0]) / (last[0] - first[0])) / 2);
  assert.deepEqual(fillGaps(long(gone), []), []); const s = putIn(long(gone).map(p => ({...p})), g); assert.ok(s.every((p, i) => !i || !(p.Distance < s[i - 1].Distance))); assert.equal(silences(s).length, 1, 'still missing as a reading');
});
test('the laps asked for are the four nearest in time, his own left out', () => assert.deepEqual(likeLaps([{lap: 1, time: 120}, {lap: 2, time: 90.4}, {lap: 3, time: 90}, {lap: 4, time: 91}, {lap: 5, time: null}, {lap: 6, time: 92}, {lap: 7, time: 90.1}, {lap: 8, time: 93}], 3, 90), [7, 2, 4, 6]));
test('throttle and revs are filled the same way, and never over 100 or under 0', () => {
  const rows = track(made()), lead = v => [...Array(30).fill(0).map((_, i) => ({...v[0], ElapsedSeconds: v[0].ElapsedSeconds - 7.5 + i * .25, X: v[0].X - (30 - i) * 200})), ...v], gone = lead(rows).map((p, i) => (i > 44 && i < 55 ? {...p, Throttle: null, RPM: null} : p)), other = lead(rows);
  const [t] = fillGaps(gone, [other], 'Throttle'), [r] = fillGaps(gone, [other], 'RPM'); assert.ok(t && r); assert.equal(fillGaps(gone, [other]).length, 0, 'the speed is all there');
  assert.ok(t.points.every(([, v]) => v >= 0 && v <= 100)); assert.ok(t.points.some(([, v]) => v < 5), 'he lifts, as on the other lap'); assert.equal(r.points[0][1], gone[r.from].RPM);
});
test('a place that stood still in the dropout does not pull the end of the estimate back', () => {
  const lead = v => [...Array(30).fill(0).map((_, i) => ({...v[0], ElapsedSeconds: v[0].ElapsedSeconds - 7.5 + i * .25, X: v[0].X - (30 - i) * 200})), ...v], own = lead(track(made())), gone = own.map((p, i) => (i > 44 && i < 55 ? {...p, Speed: null} : p)), stale = gone.map((p, i) => (i === 55 ? {...p, X: gone[52].X} : p));
  const [a] = fillGaps(gone, [own]), [b] = fillGaps(stale, [own]); assert.ok(a.points.every(([, v], i) => Math.abs(v - b.points[i][1]) < 8));
});
test('a stretch whose first reading has no place still takes his other laps, and a feed that never came back is filled to the line', () => {
  const lap = n => Array.from({length: 160}, (_, i) => ({ElapsedSeconds: i * .25, Speed: 200 + 80 * Math.sin(i / 8) + n, RPM: 9000, Throttle: 100, nGear: 6, X: i * 600, Y: 0, Distance: i * 14})), cut = (a, b) => lap(0).map((p, i) => (i > a && i < b ? {...p, Speed: null} : p));
  const s = cut(60, 72); s[60] = {...s[60], X: null, Y: null}; const [g] = fillGaps(s, [lap(4)]); assert.ok(g.points.every(([t, v]) => Math.abs(v - (200 + 80 * Math.sin(t * 4 / 8))) < 4));
  for (const [a, b] of [[40, 100], [90, 999]]) { const [h] = fillGaps(cut(a, b), [lap(4)]); assert.equal(Boolean(h.open), b > 200); assert.ok(h.points.every(([t, v]) => Math.abs(v - (200 + 80 * Math.sin(t * 4 / 8))) < 7)); assert.ok(putIn(cut(a, b), [h]).at(-1).Distance > 0); }
});
test('one packet sent five times up to the line goes, whatever its gear says, and so does a repeat before a step no car makes', () => {
  const end = badReadings(made(r => { const n = r.length, f = r[n - 7]; for (let i = n - 6; i < n - 1; i++) Object.assign(r[i], {...f, ElapsedSeconds: r[i].ElapsedSeconds, nGear: 7}); })), n = made().length; assert.deepEqual([...end.keys()].sort((a, b) => a - b), [n - 6, n - 5, n - 4, n - 3, n - 2]);
  assert.deepEqual([...badReadings(made(r => { r[26].Speed = r[25].Speed; r[26].RPM += 200; r[27].Speed += 4; })).keys()], [26]);
});
