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
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {lean} from '../lib/lean-race.mjs';
import {enough, speedChoice} from '../lib/speed-choice.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2), at = args.indexOf('--data'), data = at < 0 ? path.join(root, 'assets/data') : path.resolve(args.splice(at, 2)[1]);
const stores = ['local-captures', 'prerendered'].map(name => { const dir = path.join(data, name); return {dir, index: JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'))}; });
const keyOf = at => { const url = new URL(at, 'http://local'), q = new URLSearchParams(url.search); q.sort(); return url.pathname + '?' + q; }, q = v => new URLSearchParams(v).toString();
/** {file, revision, data}: the published answer to a request, or null where there is none. A file listed but not in the folder stops the build. */
function answer(request) {
  for (const {dir, index} of stores) { const e = index.entries[keyOf(request)]; if (!e) continue; const file = typeof e === 'string' ? e : e.file; return {file, revision: e.backendRevision || index.backendRevision || index.revision, data: JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, file))))}; }
  return null;
}
const without = (o, keys) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !keys.includes(k)));
/** What no page reads of a result, and of the speeds: the measuring points behind each figure. */
const result = d => ({...without(d, ['regulatory_energy_envelope', 'tyre_history']), ...(d.teams ? {teams: d.teams.map(t => without(t, ['telemetry_candidates']))} : {})});
const speeds = d => ({...without(d, ['segments']), cars: Object.fromEntries(Object.entries(d.cars).map(([k, c]) => [k, without(c, ['corners', 'gates', 'brake_windows', 'exit_gates'])]))});
const out = path.join(root, 'assets/data/cars-season'), write = (name, value) => { const file = path.join(out, name + '.json.gz'); fs.mkdirSync(out, {recursive: true}); fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(value), {level: 9})); return `${name} ${(fs.statSync(file).size / 1024).toFixed(0)} KB`; };

// A season whose files are not all in the folder is left out, and its pages go on asking for them one by one.
for (const year of args.map(Number).filter(Boolean)) try {
  const listed = answer('/api/events?' + q({year}))?.data || JSON.parse(fs.readFileSync(path.join(root, 'assets/data/events', year + '.json'), 'utf8')), results = {}, bySubject = {team: {}, driver: {}};
  for (const e of listed.filter(e => !e.testing)) {
    const own = {}, keep = (k, request, trim) => { const a = answer(request); if (a) own[k] = {file: a.file, data: trim(a.data)}; return a; }, base = {year, gp: e.name}, full = keep('Q', '/api/performance?' + q({...base, session: 'Q'}), result);
    keep('R', '/api/performance?' + q({...base, session: 'R'}), d => result(lean(d))); keep('S', '/api/performance/sprint?' + q({...base, session: 'S', round: e.round}), d => d);
    keep('pits', '/api/performance/pits?' + q({...base, source: year >= 2027 ? 'openf1' : 'dhl-fallback-v2'}) + '&schema=3', d => d); if (Object.keys(own).length) results[e.round] = own;
    // The full, two-lap answer, or the lesser one marked as such where that is all there is. Made again, a round takes the full one once it is published.
    if (full?.data.teams) for (const subject of ['team', 'driver']) { const choice = speedChoice(full.data.teams, year, e.name, subject), two = choice.repeat && answer(choice.repeat), whole = two && enough(two.data), a = whole ? two : choice.single && answer(choice.single); if (Object.keys(a?.data.speed_domain?.cars || {}).length) bySubject[subject][e.round] = {q: full.file, revision: a.revision, ...(whole ? {} : {single: true}), domain: speeds(a.data.speed_domain), ...(choice.drivers ? {drivers: choice.drivers} : {})}; }
  }
  console.log(`${year}: ${Object.keys(results).length} rounds, speeds of ${Object.keys(bySubject.team).length} and ${Object.keys(bySubject.driver).length}; ` + [write(year, {year, rounds: results}), write(year + '-team', {year, rounds: bySubject.team}), write(year + '-driver', {year, rounds: bySubject.driver})].join(', '));
} catch (error) { if (error.code !== 'ENOENT') throw error; console.warn(`${year}: left out, ${path.basename(error.path)} is not in the folder`); }
