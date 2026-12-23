#!/usr/bin/env node
// Teammates' qualifying and race pace of 2007 to 2017, before the site's own data starts: assets/data/driving-style/before.json, read by build-driving-style.mjs.
// It is made once; those seasons do not change. Source: github.com/TracingInsights/RaceData (the Ergast tables, CC BY-NC-SA 4.0): every qualifying time and race lap.
//
// Why 2007: on pairings since 2018 that the method had not seen, qualifying went from .66 to .69, and from .76 to .84 between drivers who both raced before; race pace stays
// where it was over all (.58, .57). Starting in 2010 gave .67 and .87, in 1994 .64 and .72: a driver is not the same man twenty years on. 2007 brings in Hamilton and Alonso.
// First-lap places (.30) and steadiness from lap to lap (.35) were tried as ratings on the same history and left out.
//
// qualifying: the gaps in % in Q1, Q2 and Q3, where both set a time, joined by partsGap (lib/driving-style.mjs). race: the middle of the gaps lap by lap, over laps both drove clean: not the first three, no stop
// or the lap after, no safety car or slow lap (2% over the driver's own last few, 8% over the field's), and none begun within a second of the car ahead.
// Two teammates on tyres of different age are put level first: halves of a season then agree at .53 instead of .46, and unseen pairings of 2007 to 2017 go from .35 to .45.
// Tried and left out: laps led by over 3 or 6 s, where a driver may be saving the car (.43), and starting before 2007 (on pairings since 2018: from 2003 .68, from 1996 .65, from 2007 .69).
// Usage: node scripts/build-teammate-history.mjs <folder of the RaceData clone>
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {pairings, partsGap} from '../lib/driving-style.mjs';

const from = path.join(process.argv[2], 'data'), out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../assets/data/driving-style/before.json'), FIRST = 2007, LAST = 2017;
const cells = line => { const out = []; let cell = '', quoted = false; for (const c of line) { if (c === '"') quoted = !quoted; else if (c === ',' && !quoted) { out.push(cell); cell = ''; } else cell += c; } out.push(cell); return out; };
const table = name => { const [head, ...rows] = fs.readFileSync(path.join(from, name + '.csv'), 'utf8').trim().split(/\r?\n/).map(cells); return rows.map(r => Object.fromEntries(head.map((k, i) => [k, r[i]]))); };
const middle = v => { const s = [...v].sort((a, b) => a - b), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : NaN; }, clip = v => Math.max(-3, Math.min(3, v)), seconds = t => (/^[\d:.]+$/.test(t || '') ? t.split(':').reduce((a, b) => a * 60 + Number(b), 0) : NaN);
const group = (rows, key) => { const m = new Map(); for (const r of rows) { const k = key(r); (m.get(k) || m.set(k, []).get(k)).push(r); } return m; };

const races = new Map(table('races').filter(r => r.year >= FIRST && r.year <= LAST).map(r => [r.raceId, r])), name = new Map(table('drivers').map(d => [d.driverId, d.driverRef])), here = r => races.has(r.raceId), gaps = {quali: [], race: []};
for (const v of group(table('qualifying').filter(here), r => r.raceId + '|' + r.constructorId).values()) {
  if (v.length !== 2) continue; const [a, b] = v, g = ['q1', 'q2', 'q3'].map(k => (seconds(b[k]) / seconds(a[k]) - 1) * 100).filter(Number.isFinite); if (g.length) gaps.quali.push({year: Number(races.get(a.raceId).year), a: name.get(a.driverId), b: name.get(b.driverId), gap: clip(partsGap(g))});
}
/** Laps since a driver's last stop. Races without a list of stops (before 2011): a stop is a lap a tenth slower than those around it that the field did not share. */
const listed = new Set(table('pit_stops').filter(here).map(r => r.raceId)), tyreAge = (id, v, field, race) => { const usual = middle(field.filter(Number.isFinite)); let age = 0, last = false; return v.map((t, l) => { const own = age, near = middle(v.slice(Math.max(1, l - 3), l + 4).filter(Number.isFinite)), pit = listed.has(race) ? stops.has([race, id, l].join()) : !last && t > near * 1.1 && field[l] < usual * 1.1; last = pit; if (l) age = pit ? 0 : age + 1; return own; }); };
/** What a lap more since the stop costs in this race, % of a lap, with every lap's and every driver's own level taken out: tyres wearing, and with refuelling the fuel burning off (below 0). */
const mean = v => v.reduce((a, b) => a + b, 0) / v.length, perLap = (clean, ages) => {
  const cells = [...clean].flatMap(([id, v]) => v.map((t, l) => (Number.isFinite(t) ? {id, l, y: Math.log(t) * 100, z: ages.get(id)[l]} : null)).filter(Boolean)); if (cells.length < 100) return 0;
  const byLap = [...group(cells, c => c.l).values()], byDriver = [...group(cells, c => c.id).values()]; for (let turn = 0; turn < 12; turn++) for (const sets of [byLap, byDriver]) for (const set of sets) { const y = mean(set.map(c => c.y)), z = mean(set.map(c => c.z)); for (const c of set) { c.y -= y; c.z -= z; } }
  let k = 0; for (let turn = 0; turn < 10; turn++) { const wide = 1.5 * middle(cells.map(c => Math.abs(c.y - k * c.z))) + 1e-9; let top = 0, under = 1e-9; for (const c of cells) { const w = 1 / Math.max(1, Math.abs(c.y - k * c.z) / wide); top += w * c.y * c.z; under += w * c.z * c.z; } k = top / under; } return Math.max(-.15, Math.min(.15, k));
};
const teams = group(table('results').filter(here), r => r.raceId), stops = new Set(table('pit_stops').filter(here).map(r => [r.raceId, r.driverId, r.lap].join()));
for (const [race, rows] of group(table('lap_times').filter(here), r => r.raceId)) {
  const last = Math.max(...rows.map(r => Number(r.lap))), drove = new Map(); for (const r of rows) (drove.get(r.driverId) || drove.set(r.driverId, Array(last + 1).fill(NaN)).get(r.driverId))[r.lap] = Number(r.milliseconds);
  // Laps that began within a second of the car ahead say more of that car: without them unseen pairings go from .53 to .57.
  const total = new Map([...drove].map(([id, v]) => { let t = 0; return [id, v.map((x, l) => (l ? (t += x) : 0))]; })), held = (id, l) => { const at = total.get(id)[l - 1]; return [...total].some(([o, v]) => o !== id && v[l - 1] <= at && at - v[l - 1] <= 1000); };
  const field = Array.from({length: last + 1}, (_, l) => middle([...drove.values()].map(v => v[l]).filter(Number.isFinite))), quick = field.filter(Number.isFinite).sort((a, b) => a - b)[Math.floor(field.length * .3)] * 1.05;
  const clean = new Map([...drove].map(([id, v]) => { const bad = v.map((t, l) => l < 4 || !(field[l] < quick) || !(t < field[l] * 1.08) || t > middle(v.slice(Math.max(1, l - 3), l + 4).filter(Number.isFinite)) * 1.02); v.forEach((t, l) => { if (t > field[l] * 1.12) for (const k of [l - 1, l + 1]) if (k > 0) bad[k] = true; if (stops.has([race, id, l].join())) bad[l] = bad[l + 1] = true; }); return [id, v.map((t, l) => (bad[l] || (l > 1 && held(id, l)) ? NaN : t))]; }));
  const ages = new Map([...drove].map(([id, v]) => [id, tyreAge(id, v, field, race)])), slope = perLap(clean, ages);
  for (const two of group(teams.get(race) || [], r => r.constructorId).values()) { if (two.length !== 2 || two.some(r => !clean.has(r.driverId))) continue; const [x, y] = two.map(r => clean.get(r.driverId)), [m, n] = two.map(r => ages.get(r.driverId)), g = x.map((t, l) => (y[l] / t - 1) * 100 - slope * (n[l] - m[l])).filter(Number.isFinite); if (g.length >= 10) gaps.race.push({year: Number(races.get(race).year), a: name.get(two[0].driverId), b: name.get(two[1].driverId), gap: clip(middle(g))}); }
}
const kept = Object.fromEntries(Object.entries(gaps).map(([k, v]) => [k, pairings(v).map(p => [p.year, p.a, p.b, Number(p.gap.toFixed(4)), Number(p.margin.toFixed(4))])])); const used = new Set(Object.values(kept).flat().flatMap(p => [p[1], p[2]])), codes = Object.fromEntries(table('drivers').filter(d => used.has(d.driverRef)).map(d => [d.driverRef, /^[A-Z]{3}$/.test(d.code) ? d.code : d.surname.slice(0, 3).toUpperCase()])); fs.writeFileSync(out, JSON.stringify({first: FIRST, last: LAST, codes, ...kept}) + '\n');
console.log(Object.entries(kept).map(([k, v]) => `${k}: ${v.length} pairings from ${gaps[k].length} rounds`).join(', '), (fs.statSync(out).size / 1024).toFixed(0) + ' KB');
