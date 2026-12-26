#!/usr/bin/env node
// Race pace of every published race of a season, worked out once with the page's own model (next/race-pace.js) and kept in one small file,
// so Pace, Cars, Tyres and Head to head open without downloading and fitting twenty races in the browser.
//
// Each round names the laps file it was made from. The page uses a round only while that is still the file published for the race;
// a race run or published again since is worked out in the browser as before, so this file can be old but never wrong.
// `model` is the hash of next/race-pace.js: scripts/test-race-pace.mjs fails when the model changed and these files were not made again.
//
// Writes assets/data/race-pace/<year>.json, which ships with the site (not R2).
// Usage: node scripts/build-race-pace.mjs [--data <folder with local-captures and prerendered>] 2026 [2025 ...]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {racePaceOf} from '../next/race-pace.js';
import {modelHash, packRound} from '../lib/race-pace-file.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2), at = args.indexOf('--data'), data = at < 0 ? path.join(root, 'assets/data') : path.resolve(args.splice(at, 2)[1]);
const stores = ['local-captures', 'prerendered'].flatMap(name => [data, path.join(root, 'assets/data')].map(base => path.join(base, name))).flatMap(dir => { try { return [{dir, entries: JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')).entries || {}}]; } catch { return []; } });
// Races made from the public archive (scripts/build-past-sessions.mjs), under the names the published ones have.
try { const dir = path.join(root, 'assets/data/past-sessions'), rounds = y => JSON.parse(fs.readFileSync(path.join(root, 'assets/data/events', y + '.json'), 'utf8')); stores.push({dir, entries: Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'))).map(([key, file]) => { const [year, gp, session] = key.split(':'), round = rounds(year).find(e => e.name === gp)?.round; return ['/api/session?' + new URLSearchParams({gp, round, session, year}), file]; }))}); } catch { /* none made */ }

for (const year of args.map(Number).filter(Boolean)) {
  // Races whose laps are not at hand stay as they were made, as long as the model is the same.
  const rounds = {}, missing = [], out = path.join(root, 'assets/data/race-pace', year + '.json'); let before = {}; try { const had = JSON.parse(fs.readFileSync(out, 'utf8')); if (had.model === modelHash(root)) before = had.rounds; } catch { /* the first time */ }
  for (const {dir, entries} of stores) for (const [key, entry] of Object.entries(entries)) {
    if (!key.startsWith('/api/session?')) continue;
    const q = new URLSearchParams(key.slice(13)), round = Number(q.get('round')), file = typeof entry === 'string' ? entry : entry.file;
    if (Number(q.get('year')) !== year || q.get('session') !== 'Race' || !round || rounds[round]) continue;
    let session; try { session = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, file)))); } catch { missing.push(`${round} ${q.get('gp')}`); continue; }
    if (session.drivers?.length) rounds[round] = packRound(session, file, track => racePaceOf(session, track));
  }
  for (const [round, made] of Object.entries(before)) rounds[round] ??= made;
  if (!Object.keys(rounds).length) throw Error('No race laps found for ' + year);
  fs.mkdirSync(path.dirname(out), {recursive: true}); fs.writeFileSync(out, JSON.stringify({year, model: modelHash(root), rounds}) + '\n');
  console.log(`${year}: ${Object.keys(rounds).length} races, ${(fs.statSync(out).size / 1024).toFixed(0)} KB, ${(zlib.gzipSync(fs.readFileSync(out)).length / 1024).toFixed(0)} KB compressed${missing.length ? ', laps not here: ' + missing.join(', ') : ''}`);
}
