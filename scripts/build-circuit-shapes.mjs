#!/usr/bin/env node
// Every circuit's line, and its pole lap along it: assets/data/circuit-shapes/<year>.json (all of them, drawn small, and the figures put right)
// and circuit-shapes/<year>/<circuit>.json (one whole: a point every 8 m).
//
// A track profile (scripts/build-track-profiles.mjs) draws the circuit through one lap's own readings, 15 to 20 m apart and far more where the feed
// stopped. Here the line comes from every quick lap of that qualifying (lib/track-shape.mjs). Speed and pedals are the pole lap's; where its car sent
// nothing they are his next fastest lap's over the same metres, moved to meet his own readings, and marked. Where 150 m or more were missing the
// profile's own length, corners, straights, zones and shares were counted over held values: they are counted again.
//
// Usage: node scripts/build-circuit-shapes.mjs [year …] [--laps <folder of <year>/<Grand Prix>/Qualifying/<driver>/<lap>_tel.json>]
// Without --laps it reads the lap telemetry in assets/data (telemetry, local-telemetry). A circuit without enough laps keeps what it has.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import {fileURLToPath} from 'node:url';
import {trackShape, placeOn, shapeName} from '../lib/track-shape.mjs'; import {badReadings} from '../lib/bad-readings.mjs'; import {thin} from '../lib/track-slice.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), data = path.join(root, 'assets/data'), out = path.join(data, 'circuit-shapes'), args = process.argv.slice(2);
const from = args.includes('--laps') ? args[args.indexOf('--laps') + 1] : null, years = args.filter(a => /^20\d\d$/.test(a)).map(Number), finite = Number.isFinite, UNIT = 10, STEP = 8, HOLE = .6, round = (v, k = 0) => Math.round(v * 10 ** k) / 10 ** k, middle = v => [...v].sort((a, b) => a - b)[v.length >> 1];
const read = f => { try { return JSON.parse(f.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(f)) : fs.readFileSync(f, 'utf8').replace(/\bNaN\b/g, 'null')); } catch { return null; } };
const folders = d => { try { return fs.readdirSync(d); } catch { return []; } };

/** The laps of each qualifying: {name: () => [{driver, rows}]}. */
function sessions(year) {
  const found = {};
  if (from) { for (const gp of folders(path.join(from, String(year)))) { const d = path.join(from, String(year), gp, 'Qualifying'); found[gp] = () => folders(d).flatMap(driver => folders(path.join(d, driver)).filter(f => /^\d+_tel\.json$/.test(f)).flatMap(f => { const q = read(path.join(d, driver, f))?.tel; return q?.time ? [{driver, rows: q.time.map((t, i) => ({ElapsedSeconds: t, Speed: q.speed[i], RPM: q.rpm[i], Throttle: q.throttle[i], nGear: q.gear[i], Brake: Number(q.brake[i]) ? 100 : 0, X: q.x[i], Y: q.y[i]}))}] : []; })); } return found; }
  const files = {}; for (const folder of ['telemetry', 'local-telemetry']) for (const [key, e] of Object.entries(read(path.join(data, folder, 'index.json'))?.entries || {})) { const [y, gp, s] = key.split(':'), f = e?.file || e; if (Number(y) === year && s === 'Qualifying' && typeof f === 'string') (files[gp] ||= new Map()).set(key, path.join(data, folder, f)); }
  for (const [gp, own] of Object.entries(files)) found[gp] = () => [...new Set(own.values())].flatMap(f => Object.values(read(f)?.laps || {}).filter(l => l.samples?.length > 100).map(l => ({driver: l.driver, rows: l.samples})));
  return found;
}
/** The places the car sent. Rows worked out between them are not whole numbers. */
const sent = rows => { const known = rows.filter(p => finite(p.X) && finite(p.Y) && (p.X || p.Y)), whole = known.filter(p => Number.isInteger(p.X) && Number.isInteger(p.Y)); return (whole.length > 100 ? whole : known).map(p => [p.X, p.Y]).filter((p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]); };
const code = p => (p.Brake > 0 && p.Throttle < 30 ? 'b' : p.Throttle >= 98 ? 'f' : p.Throttle > 0 ? 'p' : 'c');
/** A lap at every point of the line: speed, pedals, gear and the time it got there; nothing where its car sent nothing for .6 s. */
function along(shape, rows) {
  const n = shape.length, known = rows.filter(p => finite(p.X) && finite(p.Y) && (p.X || p.Y) && finite(p.ElapsedSeconds)), spots = placeOn(shape, known.map(p => [p.X, p.Y])).map((e, i) => [e.at, known[i].ElapsedSeconds]);
  // The line begins where the lap does: just before it is the end of the lap, and the other way round.
  for (const [i, s] of spots.entries()) { if (i < spots.length / 4 && s[0] > .75) s[0] -= 1; if (i > spots.length * .75 && s[0] < .25) s[0] += 1; } const time = []; let top = -Infinity; for (const [at, t] of spots) if (at > top + 1e-6) { time.push([at, t]); top = at; }
  const bad = badReadings(rows), car = rows.filter((p, i) => !bad.has(i) && [p.Speed, p.Throttle, p.RPM].every(Number.isInteger) && p.Throttle >= 0 && p.Throttle <= 100 && !(p.Brake > 100)); if (car.length < 60 || time.length < 60) return null;
  let k = 0, c = 0; return Array.from({length: n}, (_, i) => {
    const at = i / n; while (k < time.length - 2 && time[k + 1][0] < at) k++; const [a, b] = [time[k], time[k + 1]], t = a[1] + (b[1] - a[1]) * (at - a[0]) / (b[0] - a[0]);
    while (c < car.length - 2 && car[c + 1].ElapsedSeconds < t) c++; const [p, q] = [car[c], car[c + 1]], f = Math.max(0, Math.min(1, (t - p.ElapsedSeconds) / (q.ElapsedSeconds - p.ElapsedSeconds))), near = f < .5 ? p : q;
    if (q.ElapsedSeconds - p.ElapsedSeconds > HOLE || Math.min(Math.abs(t - p.ElapsedSeconds), Math.abs(t - q.ElapsedSeconds)) > HOLE) return {t, v: null, c: '?', g: null}; return {t, v: p.Speed + (q.Speed - p.Speed) * f, c: code(near), g: near.nGear};
  });
}
/** The profile's figures counted again over a lap with nothing missing. */
function again(p, shape, lap, length, end) {
  const n = lap.length, step = length / n, nearest = q => { let best = [Infinity, 0]; for (let i = 0; i < n; i++) { const d = (shape[i][0] - q[0]) ** 2 + (shape[i][1] - q[1]) ** 2; if (d < best[0]) best = [d, i]; } return best[1]; };
  const took = i => (lap[i].v > 0 ? step / (lap[i].v / 3.6) : 0), all = lap.reduce((s, _, i) => s + took(i), 0), share = k => round(lap.reduce((s, q, i) => s + (q.c === k ? took(i) : 0), 0) / all, 3), runs = k => { const r = []; lap.forEach((q, i) => { if (q.c !== k) return; if (r.length && r.at(-1)[1] === i - 1) r.at(-1)[1] = i; else r.push([i, i]); }); return r; };
  // A circuit that crosses itself: each marked corner by its order along the lap.
  let last = -1; const marks = (p.map.corners || []).map(c => { let best = [Infinity, 0]; for (let i = Math.max(0, last); i < n; i++) { const d = Math.hypot(shape[i][0] - c.x, shape[i][1] - c.y); if (d < best[0] - 1) best = [d, i]; } last = best[1]; return {...c, at: best[1] * step}; });
  const list = marks.map((m, k) => { const lo = Math.max(m.at - 150, ((marks[k - 1]?.at ?? -Infinity) + m.at) / 2), hi = Math.min(m.at + 150, (m.at + (marks[k + 1]?.at ?? Infinity)) / 2); let low = -1; for (let i = Math.max(0, Math.ceil(lo / step)); i <= Math.min(n - 1, hi / step); i++) if (low < 0 || lap[i].v < lap[low].v) low = i; const v = round(lap[low].v); return {number: `${m.number}${m.letter || ''}`, distance: round(low * step), speed: v, gear: lap[low].g, type: v < 120 ? 'slow' : v <= 200 ? 'medium' : 'fast'}; }), many = t => list.filter(c => c.type === t).length;
  const whenAt = t => { const i = lap.findIndex(q => q.t >= t); return i < 0 ? length : i * step; }, zone = z => { const o = {...z}; if (finite(z.i)) o.at = round(nearest(p.map.outline[z.i]) * step); for (const k of ['normal', 'low']) if (z[k] && finite(z[k].i)) o[k] = {...z[k], at: round(nearest(p.map.outline[z[k].i]) * step)}; const start = o.at ?? o.normal?.at; if (finite(z.to) && finite(start)) { let i = Math.floor(start / step), m = 0; while (m < n && lap[(i + 1) % n].c !== 'f' && m * step < 300) { i++; m++; } while (m < n && lap[(i + 1) % n].c === 'f') { i++; m++; } Object.assign(o, {to: round((i % n) * step), length: round(m * step), top_speed: round(Math.max(...Array.from({length: m + 1}, (_, j) => lap[(i - j + n) % n].v))), ends: 'lift'}); } return o; };
  let s = 0; const sectors = p.sectors?.map((x, i, a) => { const begin = whenAt(s); s += x.time; const stop = i === a.length - 1 ? length : whenAt(s); return {from: round(begin), to: round(stop), time: x.time, average_speed: round((stop - begin) / x.time * 3.6, 1)}; });
  return {length: round(length), average_speed: round(length / end * 3.6, 1), top_speed: round(Math.max(...lap.map(q => q.v))), minimum_speed: round(Math.min(...lap.map(q => q.v))), full_throttle: share('f'), braking: share('b'), braking_zones: runs('b').length, gear_changes: lap.reduce((k, q, i) => k + (i && q.g !== lap[i - 1].g ? 1 : 0), 0),
    corners: {slow: many('slow'), medium: many('medium'), fast: many('fast'), total: list.length, approximate: Boolean(p.corners?.approximate), list}, ...(sectors ? {sectors} : {}), straights: runs('f').map(([a, b]) => ({from: round(a * step), to: round(b * step), length: round((b - a) * step), entry_speed: round(lap[a].v), top_speed: round(Math.max(...lap.slice(a, b + 1).map(q => q.v)))})).filter(x => x.length >= 250),
    ...(p.official ? {official: {...p.official, zones: (p.official.zones || []).map(zone)}} : {})};
}

for (const year of years.length ? years : [new Date().getFullYear()]) {
  const profiles = read(path.join(data, 'track-profiles', year + '.json'))?.tracks || {}, kept = read(path.join(out, year + '.json'))?.tracks || {}, made = [], from0 = sessions(year);
  for (const gp of Object.keys(from0).sort()) {
    const p = profiles[gp], laps = from0[gp]().map(l => ({...l, time: l.rows.at(-1).ElapsedSeconds, places: sent(l.rows)})).filter(l => l.places.length > 120 && Math.hypot(l.places[0][0] - l.places.at(-1)[0], l.places[0][1] - l.places.at(-1)[1]) < 200 * UNIT), quickest = Math.min(...laps.map(l => l.time)); if (!laps.length) continue;
    // The lap the profile is of; without one, the quickest there is.
    const pole = (p ? laps.filter(l => l.driver === p.driver && Math.abs(l.time - p.lap_time) < .35).sort((a, b) => Math.abs(a.time - p.lap_time) - Math.abs(b.time - p.lap_time)) : laps.filter(l => l.time === quickest))[0] || null, quick = laps.filter(l => l.time < (pole?.time || quickest) * 1.07), first = pole || quick.sort((a, b) => a.time - b.time)[0];
    const shape = trackShape(quick.map(l => l.places), first.places, {step: STEP, unit: UNIT}); if (!shape) { console.log(year, gp, 'too few laps:', quick.length); continue; }
    const lap = pole && along(shape, pole.rows); if (!lap) { console.log(year, gp, 'no lap of', p?.driver, p?.lap_time); made.push({gp, p, shape}); continue; }
    const holes = []; lap.forEach((q, i) => { if (q.v !== null) return; if (holes.at(-1)?.[1] === i - 1) holes.at(-1)[1] = i; else holes.push([i, i]); });
    const others = holes.length ? quick.filter(l => l !== pole).sort((a, b) => (b.driver === pole.driver) - (a.driver === pole.driver) || a.time - b.time).slice(0, 12) : [], tried = new Map(), filled = [], missing = [];
    // The next fastest lap that has it all; where none does, as much as one has, and the rest from the one after.
    while (holes.length) {
      const [a, b] = holes.pop(); let best = null; for (const l of others) {
        if (!tried.has(l)) tried.set(l, along(shape, l.rows)); const q = tried.get(l); if (!q) continue; let run = null; for (let i = a; i <= b; i++) if (q[i].v !== null) { if (run?.[1] === i - 1) run[1] = i; else run = [i, i]; if (!best || run[1] - run[0] > best.to - best.from) best = {q, from: run[0], to: run[1], driver: l.driver}; }
        if (best && best.to - best.from === b - a) break;
      }
      // The last metres of a lap, where the timing stops before the line in every file: what was read beside them.
      if (!best) { const near = [lap[a - 1], lap[b + 1], lap[0]].find(q => q?.v != null); if (b - a < 8 && near) { for (let i = a; i <= b; i++) lap[i] = {...lap[i], v: near.v, c: near.c, g: near.g}; filled.push([a, b, 'held']); } else missing.push([a, b]); continue; }
      const {q} = best, off = i => (lap[i]?.v != null && q[i]?.v != null ? lap[i].v - q[i].v : null); let {from: x, to: y} = best;
      // The last value before the feed stopped can itself be held: one 20 km/h off his other lap goes with the stretch.
      if (x === a) for (let k = 0; k < 15 && Math.abs(off(x - 1) ?? 0) > 20; k++) x--; if (y === b) for (let k = 0; k < 15 && Math.abs(off(y + 1) ?? 0) > 20; k++) y++; const u = off(x - 1), w = off(y + 1), lo = u ?? 0, hi = w ?? 0; for (let i = x; i <= y; i++) lap[i] = {t: lap[i].t, v: q[i].v + lo + (hi - lo) * (i - x + 1) / (y - x + 2), c: q[i].c, g: q[i].g}; filled.push([x, y, best.driver]); if (x > a) holes.push([a, x - 1]); if (y < b) holes.push([y + 1, b]);
    }
    filled.sort((a, b) => a[0] - b[0]);
    made.push({gp, p, shape, lap, filled, missing, time: pole.time, driver: pole.driver});
  }
  const metres = x => { let d = 0; x.shape.forEach((q, i) => { const r = x.shape[(i + 1) % x.shape.length]; d += Math.hypot(r[0] - q[0], r[1] - q[1]); }); return d / UNIT; }, wide = x => { let most = 0, run = null; for (const [a, b] of [...(x.filled || []), ...(x.missing || [])].sort((p, q) => p[0] - q[0])) { run = run && a === run[1] + 1 ? [run[0], b] : [a, b]; most = Math.max(most, (run[1] - run[0] + 1) * STEP); } return most; }, sound = made.filter(x => x.p && x.lap && wide(x) < 130), ratio = sound.length > 4 ? middle(sound.map(x => x.p.length / metres(x))) : .992, tracks = {...kept};
  fs.mkdirSync(path.join(out, String(year)), {recursive: true});
  for (const x of made) {
    const length = metres(x) * ratio, fixes = x.p && x.lap && !x.missing.length && wide(x) >= 150 ? again(x.p, x.shape, x.lap, length, x.p.lap_time) : null, line = x.shape.map(q => q.map(v => Math.round(v))), of = x.p ? {driver: x.p.driver, lap_time: x.p.lap_time} : x.lap ? {driver: x.driver, lap_time: round(x.time, 3)} : null;
    // Each point after the first as the step from the one before: half the size.
    const steps = line.map((q, i) => (i ? [q[0] - line[i - 1][0], q[1] - line[i - 1][1]] : q)).flat(), one = {of, steps, ...(x.lap ? {speed: x.lap.map(q => (q.v === null ? null : Math.round(q.v))), pedals: x.lap.map(q => q.c).join('')} : {}), ...(x.filled?.length ? {filled: x.filled.map(([a, b]) => [a, b])} : {}), ...(fixes ? {fixes} : {})};
    fs.writeFileSync(path.join(out, String(year), shapeName(x.gp) + '.json'), JSON.stringify(one));
    tracks[x.gp] = {of, outline: thin(line), ...(fixes ? {fixes: Object.fromEntries(['length', 'average_speed', 'top_speed', 'minimum_speed', 'full_throttle', 'braking', 'braking_zones', 'gear_changes'].map(k => [k, fixes[k]]).concat([['corners', {...fixes.corners, list: undefined}]]))} : {})};
    const f = x.lap && ['f', 'b'].map(k => round(x.lap.reduce((s, q) => s + (q.c === k ? 1 / q.v : 0), 0) / x.lap.reduce((s, q) => s + 1 / q.v, 0), 3));
    console.log(year, x.gp.padEnd(26), x.shape.length, 'points', x.p ? `length ${x.p.length} / ${round(length)}` : 'no profile', f ? `full ${x.p?.full_throttle} / ${f[0]}, brake ${x.p?.braking} / ${f[1]}` : '', x.filled?.length ? 'filled ' + x.filled.map(([a, b, d]) => `${(b - a + 1) * STEP} m ${d}`).join(', ') : '', x.missing?.length ? 'MISSING ' + JSON.stringify(x.missing) : '', fixes ? 'counted again' : '');
  }
  fs.writeFileSync(path.join(out, year + '.json'), JSON.stringify({year, tracks}) + '\n');
}
