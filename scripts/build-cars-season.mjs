#!/usr/bin/env node
// A season's results, pit stops and corner speeds for the Cars pages in three files, so they open with three requests where they made a hundred:
//   assets/data/cars-season/<year>.json.gz          every round's qualifying (Q), race (R), sprint (S) and pit stops (pits)
//   assets/data/cars-season/<year>-team.json.gz     speeds in corners and on straights, by team
//   assets/data/cars-season/<year>-driver.json.gz   the same by driver
//
// Each part names the published file it was made from. The page uses a part only while that is still the file published for the round, and asks for
// the published one otherwise: these files can be old, or lack a round, but never wrong. They ship with the site (not R2).
// Usage: node scripts/build-cars-season.mjs [--data <folder with local-captures and prerendered>] 2026 [2025 ...]
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {calendar} from '../lib/calendar.mjs';
import {inColumns} from '../lib/served.mjs';
import {enough, speedChoice} from '../lib/speed-choice.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2), at = args.indexOf('--data'), data = at < 0 ? path.join(root, 'assets/data') : path.resolve(args.splice(at, 2)[1]);
const stores = ['local-captures', 'prerendered'].map(name => { const dir = path.join(data, name); return {dir, index: JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'))}; });
// What was never published and is made from the public archive (scripts/build-past-performance.py): used where the folder has nothing.
const past = path.join(root, 'assets/data/past-sessions'); stores.push({dir: past, index: {entries: JSON.parse(fs.readFileSync(path.join(past, 'index.json'), 'utf8'))}});
const speeds = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(root, 'scripts/data/past-speeds.json.gz'))));
// Speeds made again without the wrong readings (scripts/mend-speeds.py), each in place of one published file and only while that is the file published.
const mended = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(root, 'scripts/data/mended-speeds.json.gz')))).entries;
// What the wrong readings did to the speeds of every other round (scripts/correct-speeds.py), added to the published figure; null where nothing is left to measure it by.
const corrections = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(root, 'scripts/data/speed-corrections.json.gz')))).entries;
let put = 0; function corrected(key, file, data) {
  const c = corrections[createHash('sha256').update(key).digest('hex').slice(0, 24)]; if (!c || c.file !== file || !data.speed_domain?.cars) return data; put++; const out = structuredClone(data);
  for (const [car, figures] of Object.entries(c.add)) for (const [name, by] of Object.entries(figures)) { const steps = name.split('.'), last = steps.pop(), at = steps.reduce((v, k) => v?.[k], out.speed_domain.cars[car]); if (Number.isFinite(at?.[last])) at[last] = by === null ? null : at[last] + by; }
  return out;
}
const keyOf = at => { const url = new URL(at, 'http://local'), q = new URLSearchParams(url.search); q.sort(); return url.pathname + '?' + q; }, q = v => new URLSearchParams(v).toString();
/** {file, revision, data}: the published answer to a request, or null where there is none. A file listed but not in the folder stops the build. */
function answer(request) {
  for (const {dir, index} of stores) { const e = index.entries[keyOf(request)]; if (!e) continue; const file = typeof e === 'string' ? e : e.file; const better = mended[keyOf(request)], data = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, file)))); return {file, revision: e.backendRevision || index.backendRevision || index.revision, data: better?.file === file ? {...data, speed_domain: better.speed_domain} : corrected(keyOf(request), file, data)}; }
  const made = speeds.entries[keyOf(request)]; return made ? {file: null, revision: speeds.backendRevision, data: corrected(keyOf(request), null, made)} : null;
}
/**
 * What the Cars pages read, and nothing else: a tenth of what is published. true keeps a field whole; a list or a record keeps the fields named inside it;
 * '*' stands for every name. A page that comes to need another field adds it here and the files are made again. APEX_CARS_WHOLE=1 keeps everything, to
 * compare the pages with (they must look the same).
 */
const LAPS = {driver: true, number: true, phase: true, time: true}, CORNER = {index: true, provisional: true, time_vs_median_s: true, phases_s: {exit: true}};
const KEEP = {
  Q: {year: true, teams: {team: true, color: true, drivers: true, lap: {compound: true, rain: true}, phase_details: LAPS}},
  R: {year: true, teams: {team: true, color: true, drivers: true, pace: true, points: true, points_known: true, starts: true, finishes: true, retirements: {driver: true, category: true, cause: true, is_mechanical: true, verified: true, source: true}, race_drivers: {driver: true, pace: true}, race_speed_drivers: {driver: true, race_speed_trap_max: true, race_speed_trap_median: true}, race_speed_trap_max: true, race_speed_trap_median: true}},
  S: {drivers: {code: true, result: {points: true}}},
  pits: {year: true, source: true, entrants: {driver: true, driver_number: true, team: true}, visits: {driver: true, driver_number: true, team: true, lap: true, lane_duration: true, stop_duration: true, visit_type: true}},
  domain: {cars: {'*': {field_lap_time_s: true, braking: {distance_vs_median_pct: true, gap_pct: true}, cornering: {low: CORNER, medium: CORNER, high: CORNER}, energy: {fade_kmh: true}, straight_mid: {gap_to_median_s: true}, straight_top: {gap_to_median_s: true}, track_straights: {index: true, provisional: true, time_vs_median_s: true}}}},
};
/** A millionth of a second, a percent or a km/h: far finer than any of it is measured or shown. */
const short = v => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1e6) / 1e6 : v);
const only = (v, spec) => (v === null || typeof v !== 'object' ? short(v) : spec === true ? v : Array.isArray(v) ? v.map(x => only(x, spec)) : Object.fromEntries(Object.entries(v).flatMap(([k, x]) => { const own = spec[k] ?? spec['*']; return own ? [[k, only(x, own)]] : []; })));
const slim = kind => d => (process.env.APEX_CARS_WHOLE ? d : only(d, KEEP[kind]));
const out = path.join(root, 'assets/data/cars-season'), write = (name, value) => { const file = path.join(out, name + '.json.gz'); fs.mkdirSync(out, {recursive: true}); fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(inColumns(value)), {level: 9})); return `${name} ${(fs.statSync(file).size / 1024).toFixed(0)} KB`; };

// A season whose files are not all in the folder is left out, and its pages go on asking for them one by one.
for (const year of args.map(Number).filter(Boolean)) try {
  put = 0; const listed = calendar(year, answer('/api/events?' + q({year}))?.data, data, path.join(root, 'assets/data')), results = {}, bySubject = {team: {}, driver: {}};
  for (const e of listed) {
    const own = {}, keep = (k, request, trim) => { const a = answer(request); if (a) own[k] = {file: a.file, data: trim(a.data)}; return a; }, base = {year, gp: e.name}, full = keep('Q', '/api/performance?' + q({...base, session: 'Q'}), slim('Q'));
    keep('R', '/api/performance?' + q({...base, session: 'R'}), slim('R')); keep('S', '/api/performance/sprint?' + q({...base, session: 'S', round: e.round}), slim('S'));
    keep('pits', '/api/performance/pits?' + q({...base, source: year >= 2027 ? 'openf1' : 'dhl-fallback-v2'}) + '&schema=3', slim('pits')); if (Object.keys(own).length) results[e.round] = own;
    // The full, two-lap answer, or the lesser one marked as such where that is all there is. Made again, a round takes the full one once it is published.
    if (full?.data.teams) for (const subject of ['team', 'driver']) { const choice = speedChoice(full.data.teams, year, e.name, subject), two = choice.repeat && answer(choice.repeat), whole = two && enough(two.data), a = whole ? two : choice.single && answer(choice.single); if (Object.keys(a?.data.speed_domain?.cars || {}).length) bySubject[subject][e.round] = {q: full.file, revision: a.revision, ...(whole ? {} : {single: true}), domain: slim('domain')(a.data.speed_domain), ...(choice.drivers ? {drivers: choice.drivers} : {})}; }
  }
  console.log(`${year}: ${Object.keys(results).length} rounds, speeds of ${Object.keys(bySubject.team).length} and ${Object.keys(bySubject.driver).length}, ${put} answers without wrong readings; ` + [write(year, {year, rounds: results}), write(year + '-team', {year, rounds: bySubject.team}), write(year + '-driver', {year, rounds: bySubject.driver})].join(', '));
} catch (error) { if (error.code !== 'ENOENT') throw error; console.warn(`${year}: left out, ${path.basename(error.path)} is not in the folder`); }
