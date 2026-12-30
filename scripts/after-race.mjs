#!/usr/bin/env node
// Everything the site works out ahead for a season, made again in one go after a race is published, and checked.
//   node scripts/after-race.mjs [year] [--pull] [--check] [--offline]
// Run it in the checkout with the shared data (AGENTS.md, "Data"). --pull first brings the folder up to date with the Site; --check only looks.
// Each step reads the published data and writes the files that ship with the site. A step that fails, or would leave a file with fewer rounds than it had,
// puts its files back as they were and the rest goes on. It publishes, commits and deletes nothing. Ends with 1 when a step failed or two pages would disagree.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mateRead} from '../next/form.js';
import {expand} from '../lib/columns.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), data = path.join(root, 'assets/data'), args = process.argv.slice(2), has = name => args.includes(name);
const year = Number(args.find(a => /^\d{4}$/.test(a))) || new Date().getFullYear() - (new Date().getMonth() < 2 ? 1 : 0), at = (...p) => path.join(data, ...p);
const read = file => { try { return JSON.parse(file.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(file)) : fs.readFileSync(file, 'utf8')); } catch { return null; } };
const run = (title, file, more) => { console.log(`\n${title}`); return spawnSync(process.execPath, [path.join(root, 'scripts', file), ...more], {cwd: root, stdio: 'inherit'}).status === 0; };
/** The Cars files are written in columns. */
const cars = () => { const f = read(at('cars-season', year + '.json.gz')); return (f?.cols ? expand(f.data) : f)?.rounds; };
const count = v => Object.keys(v || {}).length;

/** What is made: the script, its files, and how many rounds a file holds, so that none is lost. */
const STEPS = [
  ['Race pace', 'build-race-pace.mjs', [`race-pace/${year}.json`], () => count(read(at('race-pace', year + '.json'))?.rounds)],
  ['Season pace, practice and sprint qualifying', 'build-season-pace.mjs', [`season-pace/${year}.json`], () => { const f = read(at('season-pace', year + '.json')); return count(f?.race) + count(f?.practice) + count(f?.sprintQualifying); }],
  ['Cars', 'build-cars-season.mjs', ['', '-team', '-driver'].map(x => `cars-season/${year}${x}.json.gz`), () => count(cars())],
  ['Driving style and ratings', 'build-driving-style.mjs', [`driving-style/${year}.json`, `driving-style/corners-${year}.json`, 'driving-style/career.json', 'driving-style/corners-career.json', 'driving-style/mates.json', 'driving-style/sprint.json'], () => (read(at('driving-style', year + '.json'))?.rounds || 0) + new Set((read(at('driving-style/sprint.json'))?.[year] || []).map(x => x[0])).size],
  ...(has('--offline') ? [] : [['Circuits', 'build-track-profiles.mjs', [`track-profiles/${year}.json`], () => count(read(at('track-profiles', year + '.json'))?.tracks)]]),
  ['Circuit lines', 'build-circuit-shapes.mjs', [`circuit-shapes/${year}.json`], () => count(read(at('circuit-shapes', year + '.json'))?.tracks)],
];

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const failed = [], changed = [];
  if (has('--pull') && !run('Published data', 'pull-data.mjs', ['--year', String(year)])) failed.push('Published data');
  const season = () => { const e = read(at('season/index.json'))?.entries?.[`/api/season?year=${year}`]; return e && read(at('season', e.file || e)); }, s = season();
  if (!s) { console.error(`\nNo results for ${year} here yet. With --pull they are fetched from the Site.`); process.exit(1); }
  if (!s.rounds.some(r => r.race?.length)) { console.log(`\n${year} has no race yet: there is nothing to make.`); process.exit(failed.length ? 1 : 0); }
  if (!has('--check')) for (const [title, script, files, rounds] of STEPS) {
    const kept = files.map(f => [at(f), fs.existsSync(at(f)) ? fs.readFileSync(at(f)) : null]), before = rounds(), ok = run(title, script, [String(year)]), after = rounds();
    if (!ok || after < before) { for (const [f, bytes] of kept) if (bytes) fs.writeFileSync(f, bytes); else fs.rmSync(f, {force: true}); failed.push(ok ? `${title} (had ${before} rounds, would have ${after}; put back)` : title); continue; }
    for (const [f, bytes] of kept) if (fs.existsSync(f) && !(bytes && bytes.equals(fs.readFileSync(f)))) changed.push(path.relative(root, f));
  }
  // ---------- does every race that was run stand in every file
  const done = s.rounds.filter(r => r.race?.length), pace = read(at('race-pace', year + '.json'))?.rounds || {}, summary = read(at('season-pace', year + '.json')), held = cars() || {}, style = read(at('driving-style', year + '.json')), sprints = read(at('driving-style/sprint.json'))?.[year] || [], tracks = read(at('track-profiles', year + '.json'))?.tracks || {}, starts = [read(at('start-execution.json')), read(at('start-lap1.json'))].flatMap(f => f?.races || []).filter(x => x.year === year);
  const same = (a, b) => a === b || [a, b].sort().join() === 'Brazilian Grand Prix,São Paulo Grand Prix', columns = [
    ['Race pace', r => pace[r.round]], ['Pace file', r => summary?.race?.[r.round]], ['Cars, qualifying', r => held[r.round]?.Q], ['Cars, race', r => held[r.round]?.R], ['Pit stops', r => held[r.round]?.pits],
    ['Sprint quali', r => (r.sprint?.length ? sprints.some(x => x[0] === r.round) : null)], ['Circuit', r => Object.keys(tracks).some(n => same(n, r.name))], ['Start', r => starts.some(x => same(x.event, r.name))]];
  const gaps = columns.map(([name, test]) => [name, done.filter(r => test(r) !== null && !test(r))]).filter(([, list]) => list.length);
  console.log(`\n${year}: ${done.length} of ${s.rounds.length} rounds run, driving style from ${style?.rounds || 0}.`);
  for (const [name, list] of gaps) console.log(`  ${name}: not made for ${list.length === done.length ? 'any round' : list.map(r => r.name.replace(' Grand Prix', '')).join(', ')}`);
  if (!gaps.length) console.log('  Every round stands in every file.');
  // ---------- do the pages agree: the qualifying gap under Drivers is the one the ratings read
  const paired = new Map((read(at('driving-style/mates.json'))?.quali || []).filter(p => p[0] === year).map(p => [p[1] + '|' + p[2], p[3]])), apart = [];
  for (const t of s.teammates || []) {
    const own = mateRead(done.filter(r => t.weekends.some(w => w.round === r.round)), sprints, t.a, t.b), [a, b, way] = t.a < t.b ? [t.a, t.b, 1] : [t.b, t.a, -1], rated = paired.get(a + '|' + b);
    if (own && Number.isFinite(rated) && Math.abs(own.gap * way - rated) > .02) apart.push(`${a} and ${b}: ${(own.gap * way).toFixed(3)}% under Drivers, ${rated.toFixed(3)}% in the ratings`);
  }
  if (apart.length) { console.log('  Pages that disagree on a qualifying gap:'); for (const x of apart) console.log('    ' + x); }
  if (changed.length) console.log(`\nMade again, to commit:\n${changed.map(f => '  ' + f).join('\n')}`);
  if (failed.length || apart.length) { console.error(`\nNot finished${failed.length ? ': ' + failed.join('; ') : ''}.`); process.exit(1); }
  console.log('\nReady.');
}
