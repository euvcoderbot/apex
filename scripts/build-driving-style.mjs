#!/usr/bin/env node
// Every driver's season in two parts, worked out once and shipped with the site (assets/data/driving-style/<year>.json), like race pace.
//
// ratings: qualifying, race pace and tyre care with the car taken out. Teammates share a car, so only their gaps are used: every pairing since 2018 is
//   read together, each driver-season being a career level plus that season's own difference (method in lib/driving-style.mjs). On pairings it had not
//   seen it was right to .15% in qualifying (.74 correlation), .16% in race pace (.72) and .51 in tyre care. Places gained and lap-to-lap
//   consistency were tried and left out: .05 and .13.
// style: how a driver takes a corner in qualifying, from the lap telemetry of his best laps. Only traits that hold against the teammate are kept: random
//   halves of 2026 agree at .55 (braking point) to .78 (coasting). Throttle corrections (.13) and lap-to-lap spread were left out.
//
// Usage: node scripts/build-driving-style.mjs [--data <folder with telemetry, season, track-profiles>] 2026 [2025 ...]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {carFree, lapStyle, roundStyle, TRAITS} from '../lib/driving-style.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2), flag = args.indexOf('--data'), own = path.join(root, 'assets/data'), data = flag < 0 ? own : path.resolve(args.splice(flag, 2)[1]), bases = [...new Set([data, own])];
const read = file => JSON.parse(file.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(file)) : fs.readFileSync(file, 'utf8')), attempt = file => { try { return read(file); } catch { return null; } };
const listed = new Map(), indexes = folder => { if (!listed.has(folder)) listed.set(folder, bases.flatMap(base => { const list = attempt(path.join(base, folder, 'index.json')); return list ? [{dir: path.join(base, folder), entries: list.entries || {}}] : []; })); return listed.get(folder); };
const found = (folder, key) => { for (const {dir, entries} of indexes(folder)) { const e = entries[key], got = e && attempt(path.join(dir, typeof e === 'string' ? e : e.file)); if (got) return got; } return null; };
/** A round's names in the published files: the calendar can call a race one thing and the timing feed another. */
const named = new Map(); for (const {entries} of ['local-captures', 'prerendered'].flatMap(indexes)) for (const key of Object.keys(entries)) if (key.startsWith('/api/session?')) { const q = new URLSearchParams(key.slice(13)), k = q.get('year') + ':' + q.get('round'); if (q.get('gp')) named.set(k, (named.get(k) || new Set()).add(q.get('gp'))); }
const years = args.map(Number).filter(Boolean), cut = (v, d) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);

const seasons = new Map(); for (let y = 2018; y <= Math.max(...years); y++) { const s = found('season', `/api/season?year=${y}`); if (s) seasons.set(y, s); }
const gaps = {quali: [], race: [], tyre: []}, clip = (v, m) => Math.max(-m, Math.min(m, v));
for (const [year, s] of seasons) {
  const byCode = Object.fromEntries(Object.entries(s.drivers).map(([id, d]) => [d.code, id])), pairs = (list, limit, into, round) => { const t = new Map(); for (const x of list) t.set(x.team, [...(t.get(x.team) || []), x]); for (const v of t.values()) if (v.length === 2) into.push({year, round, a: v[0].id, b: v[1].id, gap: clip(v[1].v - v[0].v, limit)}); };
  for (const r of s.rounds) {
    const teamOf = id => r.race?.find(x => x.driver === id)?.team || s.drivers[id]?.team, t = new Map(); for (const q of r.qualifying || []) t.set(teamOf(q.driver), [...(t.get(teamOf(q.driver)) || []), q]);
    for (const v of t.values()) if (v.length === 2) { const g = ['q1', 'q2', 'q3'].filter(k => v[0][k] > 0 && v[1][k] > 0).map(k => (v[1][k] / v[0][k] - 1) * 100); if (g.length) gaps.quali.push({year, round: r.round, a: v[0].driver, b: v[1].driver, gap: clip(g.reduce((x, y) => x + y, 0) / g.length, 3)}); }
  }
  const pace = attempt(path.join(own, 'race-pace', year + '.json'))?.rounds || {};
  for (const [round, r] of Object.entries(pace)) {
    const fit = r.dry || r.all; if (!fit) continue;
    pairs(Object.entries(fit.drivers).filter(([, d]) => d[2] < .4).map(([code, d]) => ({id: byCode[code] || code, team: d[0], v: d[1]})), 3, gaps.race, Number(round));
    const sets = new Map(); for (const [code, team, , slope, margin] of fit.wear?.own || []) { const k = sets.get(code) || {id: byCode[code] || code, team, top: 0, under: 0}, w = 1 / Math.max(margin, 1e-4) ** 2; k.top += slope * w; k.under += w; sets.set(code, k); }
    pairs([...sets.values()].map(k => ({...k, v: k.top / k.under * 10})), 1.5, gaps.tyre, Number(round));
  }
}
const rated = Object.fromEntries(Object.entries(gaps).map(([k, list]) => [k, carFree(list)]));

for (const year of years) {
  const s = seasons.get(year); if (!s) throw Error('No season file for ' + year);
  const drivers = {}; for (const [k, r] of Object.entries(rated)) for (const x of r) if (x.year === year) (drivers[x.driver] ||= {ratings: {}, style: {}}).ratings[k] = [cut(x.value, 4), cut(x.margin, 4)];
  const profiles = bases.map(b => attempt(path.join(b, 'track-profiles', year + '.json'))).find(Boolean)?.tracks || {}, rounds = [];
  for (const r of s.rounds.filter(x => x.qualifying?.length)) {
    const names = [...new Set([...(named.get(year + ':' + r.round) || []), r.name])]; let corners = names.map(n => profiles[n]?.map?.corners).find(c => c?.length) || null; if (!corners?.length) corners = sessionCorners(year, r); if (!corners?.length) continue;
    const laps = new Map(); for (const [id, d] of Object.entries(s.drivers)) {
      const pack = names.reduce((had, n) => had || found('local-telemetry', `${year}:${n}:Qualifying:${d.code}`) || found('telemetry', `${year}:${n}:Qualifying:${d.code}`), null); if (!pack) continue;
      const read = Object.values(pack.laps || {}).map(l => lapStyle(l.samples, corners)).filter(Boolean).sort((a, b) => a.time - b.time), best = read.filter(l => l.time <= read[0].time * 1.015).slice(0, 5); if (best.length) laps.set(id, best);
    }
    if (laps.size < 10) continue; const got = roundStyle(laps); rounds.push(r.round);
    for (const [id, v] of got) { const d = (drivers[id] ||= {ratings: {}, style: {}}); d.style[r.round] = [...TRAITS, 'slow', 'medium', 'fast'].map(k => cut(v[k], 3)); }
  }
  for (const [id, d] of Object.entries(drivers)) { d.code = s.drivers[id]?.code; if (!Object.keys(d.style).length) delete d.style; }
  const out = path.join(own, 'driving-style', year + '.json'); fs.mkdirSync(path.dirname(out), {recursive: true}); fs.writeFileSync(out, JSON.stringify({year, traits: [...TRAITS, 'slow', 'medium', 'fast'], rounds, drivers}) + '\n');
  console.log(`${year}: ${Object.keys(drivers).length} drivers, style from ${rounds.length} rounds, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
}
/** A round without a track profile: the qualifying file's own corner positions. */
function sessionCorners(year, r) {
  for (const {dir, entries} of ['local-captures', 'prerendered'].flatMap(indexes)) for (const [key, e] of Object.entries(entries)) { if (!key.startsWith('/api/session?')) continue; const q = new URLSearchParams(key.slice(13)); if (Number(q.get('year')) !== year || Number(q.get('round')) !== r.round || q.get('session') !== 'Qualifying') continue; const got = attempt(path.join(dir, typeof e === 'string' ? e : e.file))?.corners?.filter(c => Number.isFinite(c.x) && Number.isFinite(c.y)); if (got?.length) return got; }
  return null;
}
