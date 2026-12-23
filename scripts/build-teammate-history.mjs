#!/usr/bin/env node
// Teammates' qualifying and race pace of 2010 to 2017, before the site's own data starts: assets/data/driving-style/before.json, read by build-driving-style.mjs.
// It is made once; those seasons do not change. Source: github.com/TracingInsights/RaceData (the Ergast tables, CC BY-NC-SA 4.0): every qualifying time and race lap.
//
// Why 2010: on pairings since 2018 that the method had not seen, between drivers who both raced before, qualifying went from .76 to .87 and race pace from .74 to .78.
// Starting in 2006 gave .84 and .74, in 1994 .72 and .66: a driver is not the same man ten or twenty years on. 2010 is also the end of refuelling. First-lap places
// (.30) and steadiness from lap to lap (.35) were tried as ratings on the same history and left out.
//
// qualifying: the gap in % over the parts where both set a time. race: the middle of the gaps lap by lap, over laps both drove clean: not the first three, no stop
// or the lap after, no safety car or traffic lap (2% over the driver's own last few, 8% over the field's).
// Usage: node scripts/build-teammate-history.mjs <folder of the RaceData clone>
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {pairings} from '../lib/driving-style.mjs';

const from = path.join(process.argv[2], 'data'), out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../assets/data/driving-style/before.json'), FIRST = 2010, LAST = 2017;
const cells = line => { const out = []; let cell = '', quoted = false; for (const c of line) { if (c === '"') quoted = !quoted; else if (c === ',' && !quoted) { out.push(cell); cell = ''; } else cell += c; } out.push(cell); return out; };
const table = name => { const [head, ...rows] = fs.readFileSync(path.join(from, name + '.csv'), 'utf8').trim().split(/\r?\n/).map(cells); return rows.map(r => Object.fromEntries(head.map((k, i) => [k, r[i]]))); };
const middle = v => { const s = [...v].sort((a, b) => a - b), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : NaN; }, clip = v => Math.max(-3, Math.min(3, v)), seconds = t => (/^[\d:.]+$/.test(t || '') ? t.split(':').reduce((a, b) => a * 60 + Number(b), 0) : NaN);
const group = (rows, key) => { const m = new Map(); for (const r of rows) { const k = key(r); (m.get(k) || m.set(k, []).get(k)).push(r); } return m; };

const races = new Map(table('races').filter(r => r.year >= FIRST && r.year <= LAST).map(r => [r.raceId, r])), name = new Map(table('drivers').map(d => [d.driverId, d.driverRef])), here = r => races.has(r.raceId), gaps = {quali: [], race: []};
for (const v of group(table('qualifying').filter(here), r => r.raceId + '|' + r.constructorId).values()) {
  if (v.length !== 2) continue; const [a, b] = v, g = ['q1', 'q2', 'q3'].map(k => (seconds(b[k]) / seconds(a[k]) - 1) * 100).filter(Number.isFinite); if (g.length) gaps.quali.push({year: Number(races.get(a.raceId).year), a: name.get(a.driverId), b: name.get(b.driverId), gap: clip(g.reduce((x, y) => x + y, 0) / g.length)});
}
const teams = group(table('results').filter(here), r => r.raceId), stops = new Set(table('pit_stops').filter(here).map(r => [r.raceId, r.driverId, r.lap].join()));
for (const [race, rows] of group(table('lap_times').filter(here), r => r.raceId)) {
  const last = Math.max(...rows.map(r => Number(r.lap))), drove = new Map(); for (const r of rows) (drove.get(r.driverId) || drove.set(r.driverId, Array(last + 1).fill(NaN)).get(r.driverId))[r.lap] = Number(r.milliseconds);
  const field = Array.from({length: last + 1}, (_, l) => middle([...drove.values()].map(v => v[l]).filter(Number.isFinite))), quick = field.filter(Number.isFinite).sort((a, b) => a - b)[Math.floor(field.length * .3)] * 1.05;
  const clean = new Map([...drove].map(([id, v]) => { const bad = v.map((t, l) => l < 4 || !(field[l] < quick) || !(t < field[l] * 1.08) || t > middle(v.slice(Math.max(1, l - 3), l + 4).filter(Number.isFinite)) * 1.02); v.forEach((t, l) => { if (t > field[l] * 1.12) for (const k of [l - 1, l + 1]) if (k > 0) bad[k] = true; if (stops.has([race, id, l].join())) bad[l] = bad[l + 1] = true; }); return [id, v.map((t, l) => (bad[l] ? NaN : t))]; }));
  for (const two of group(teams.get(race) || [], r => r.constructorId).values()) { if (two.length !== 2 || two.some(r => !clean.has(r.driverId))) continue; const [x, y] = two.map(r => clean.get(r.driverId)), g = x.map((t, l) => (y[l] / t - 1) * 100).filter(Number.isFinite); if (g.length >= 12) gaps.race.push({year: Number(races.get(race).year), a: name.get(two[0].driverId), b: name.get(two[1].driverId), gap: clip(middle(g))}); }
}
const kept = Object.fromEntries(Object.entries(gaps).map(([k, v]) => [k, pairings(v).map(p => [p.year, p.a, p.b, Number(p.gap.toFixed(4)), Number(p.margin.toFixed(4))])])); fs.writeFileSync(out, JSON.stringify({first: FIRST, last: LAST, ...kept}) + '\n');
console.log(Object.entries(kept).map(([k, v]) => `${k}: ${v.length} pairings from ${gaps[k].length} rounds`).join(', '), (fs.statSync(out).size / 1024).toFixed(0) + ' KB');
