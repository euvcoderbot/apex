import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import {trackShape, placeOn, withShape, onto, shapeName} from '../lib/track-shape.mjs';
// A circuit of 5 km that crosses itself, in tenths of a metre; each lap reads it at its own 90 places.
const at = f => { const a = f * 2 * Math.PI; return [9000 * Math.sin(a), 5000 * Math.sin(2 * a)]; }, lap = (k, n = 90) => Array.from({length: n}, (_, i) => at(((i + k) / n) % 1).map(Math.round));
test('many laps give the line one lap only samples, also where the circuit crosses itself', () => {
  const laps = Array.from({length: 30}, (_, k) => lap(k / 30)), line = trackShape(laps, laps[0]), off = placeOn(line, Array.from({length: 400}, (_, i) => at(i / 400))).map(p => p.off), one = placeOn(laps[0], Array.from({length: 400}, (_, i) => at(i / 400))).map(p => p.off);
  assert.ok(Math.max(...off) < 10, 'within a metre'); assert.ok(Math.max(...one) > 3 * Math.max(...off)); assert.equal(trackShape(laps.slice(0, 5), laps[0]), null, 'too few laps make no line');
  const moved = onto(line, laps[0].slice(1).map((p, i) => [(p[0] + laps[0][i][0]) / 2, (p[1] + laps[0][i][1]) / 2])); assert.ok(moved.every(p => Math.min(...line.map(q => Math.hypot(p[0] - q[0], p[1] - q[1]))) < 60));
});
test('every circuit file belongs to its profile, whole and with a speed and a pedal at every point', () => {
  let n = 0; for (let y = 2018; y <= 2026; y++) { const {tracks} = JSON.parse(fs.readFileSync(`assets/data/track-profiles/${y}.json`, 'utf8')); for (const [gp, p] of Object.entries(tracks)) {
    const q = withShape(p, JSON.parse(fs.readFileSync(`assets/data/circuit-shapes/${y}/${shapeName(gp)}.json`, 'utf8'))), o = q.map.outline; n++; assert.notEqual(q, p, `${y} ${gp}`); assert.ok(o.length > 350 && o.every(v => v.every(Number.isFinite)) && q.map.pedals.length === o.length && /^[fbpc]+$/.test(q.map.pedals), `${y} ${gp}`);
    const step = o.map((v, i) => Math.hypot(v[0] - o[(i + 1) % o.length][0], v[1] - o[(i + 1) % o.length][1])); assert.ok(Math.max(...step) < 130, `${y} ${gp} ${Math.max(...step)}`); if (q.length === p.length) assert.ok(Math.abs(q.top_speed - Math.max(...o.map(v => v[2]))) < 12, `${y} ${gp}`);
  } } assert.ok(n > 190); assert.equal(withShape({driver: 'A', lap_time: 80, map: {}}, {of: {driver: 'B', lap_time: 80}, speed: [1]}).map.outline, undefined, "another lap's file is left");
});
