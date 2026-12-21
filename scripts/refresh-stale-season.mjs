// Bring a season's published captures up to the current code, then publish them.
//
//   node scripts/refresh-stale-season.mjs                  # current season: refresh what is stale, then publish
//   node scripts/refresh-stale-season.mjs --dry-run        # list what is stale; change nothing
//   node scripts/refresh-stale-season.mjs --year 2026 --gp "Singapore Grand Prix"   # one event
//   node scripts/refresh-stale-season.mjs --no-publish     # refresh only
//   node scripts/refresh-stale-season.mjs --refresh        # also redownload OpenF1 streams (source corrections)
//   node scripts/refresh-stale-season.mjs --publish-only   # skip recomputation and publish validated updates
//
// Only with --full-archive, results no current policy accepts (any season) are dropped from the capture index and listed: the
// browser already ignores them, and the release gate refuses to upload an index that still holds them.
//
// Two kinds of staleness, each fixed by the pipeline that already prepares a weekend:
// - Session summaries captured before the per-lap "minis" field existed (F1 mini-sector statuses, c181faaa): the lap
//   cards draw no strip for them. scripts/export-local-session.mjs re-exports the session from the local OpenF1 cache
//   (it calls the lap fetcher directly, so an older prepared session cache cannot hand back the old payload).
// - Backend results (car performance, pits, trace batches, sprint) whose revision the snapshot policy does not accept:
//   the browser retires them. precompute-local.mjs recomputes them; the local data cache is keyed by the backend
//   revision, so these are fresh computations.
// Repair metadata from retained inputs first. Backend refreshes never replace native session exports.
//
// Start a matching local server when needed.
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {gunzipSync} from 'node:zlib';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const BACKEND_ROUTE = /^\/api\/performance(\/trace-batch|\/pits|\/sprint)?$/;

// True when a session summary has laps and none of them carries the minis field (null counts as present: the
// source had no statuses for that lap).
export function lacksMinis(payload) {
  const laps = (payload?.drivers || []).flatMap(driver => driver?.laps || []);
  return laps.length > 0 && !laps.some(lap => lap && Object.hasOwn(lap, 'minis'));
}

// The release gate's family for a capture key (scripts/check-release.mjs).
export const captureFamily = key => /^\/api\/(events|session)\?/.test(key) ? 'sourceRevision'
  : /^\/api\/(qualifying|race)-corners\?/.test(key) ? 'measurementRevision' : 'backendRevision';
const raceResult = url => url.pathname === '/api/performance' && ['r', 'race'].includes((url.searchParams.get('session') || '').toLowerCase());

// Entries the browser and the release gate both refuse: a calculation revision the snapshot policy no longer accepts,
// or a race result without current retirement labels. They serve nothing, and one of them blocks every upload.
// Session and calendar captures are never dropped here (a refused one is reported by the gate instead).
export async function retiredEntries({index, payload, compatible}) {
  const top = Object.fromEntries(['sourceRevision', 'backendRevision', 'measurementRevision'].map(k => [k, index[k]]));
  const retired = [];
  for (const [key, raw] of Object.entries(index.entries || {})) {
    const family = captureFamily(key), entry = {...top, ...raw};
    if (family === 'sourceRevision') continue;
    if (!compatible(family, entry[family])) { retired.push(key); continue; }
    if (raceResult(new URL(key, 'http://local.invalid'))
      && !compatible('retirementRevision', (await payload(entry))?.retirement_annotation_revision)) retired.push(key);
  }
  return retired;
}

// What needs refreshing, per event: {gp, round, sessions:[names], backend:boolean}. `payload(entry)` returns the
// stored JSON of a capture entry; `compatible(family, stored)` is the snapshot policy for the current revisions.
export async function staleWork({index, year, gp = null, payload, compatible, rounds = {}, currentSource = null}) {
  const weekends = new Map(), performed = new Set();
  const events = new Map();
  const at = (name, round) => {
    if (!events.has(name)) events.set(name, {gp: name, round: round ?? rounds[name] ?? null, sessions: [], backend: false});
    const event = events.get(name);
    if (event.round == null && round != null) event.round = round;
    return event;
  };
  const top = Object.fromEntries(['sourceRevision', 'backendRevision', 'measurementRevision'].map(k => [k, index[k]]));
  for (const [key, raw] of Object.entries(index.entries || {})) {
    const entry = {...top, ...raw}, url = new URL(key, 'http://local.invalid'), q = url.searchParams;
    if (q.get('year') !== String(year) || !q.get('gp') || (gp && q.get('gp') !== gp)) continue;
    if (url.pathname === '/api/session') {
      if (['Qualifying', 'Race'].includes(q.get('session'))) weekends.set(q.get('gp'), q.get('round') ? Number(q.get('round')) : null);
      const value = await payload(entry);
      // The release gate also refuses a retained OpenF1 session without current race-control annotations.
      const unannotated = currentSource && value?.openf1_session_key && entry.sourceRevision !== currentSource
        && !compatible('sourceRevision', value.local_export?.annotation_revision);
      const stale = !compatible('sourceRevision', entry.sourceRevision) || lacksMinis(value) || unannotated;
      if (stale) at(q.get('gp'), q.get('round') ? Number(q.get('round')) : null).sessions.push(q.get('session'));
    } else if (BACKEND_ROUTE.test(url.pathname) && (!compatible('backendRevision', entry.backendRevision)
      || (raceResult(url) && !compatible('retirementRevision', (await payload(entry))?.retirement_annotation_revision)))) {
      at(q.get('gp'), q.get('round') ? Number(q.get('round')) : null).backend = true;
    } else if (url.pathname === '/api/performance' && (q.get('session') || '').toUpperCase() === 'Q') performed.add(q.get('gp'));
  }
  // A weekend with sessions but no usable qualifying result (never computed, or dropped as retired) needs car performance.
  for (const [name, round] of weekends) if (!performed.has(name)) at(name, round).backend = true;
  const order = ['Day 1', 'Day 2', 'Day 3', 'Day 4', 'Practice 1', 'Practice 2', 'Practice 3', 'Sprint Qualifying', 'Sprint', 'Qualifying', 'Race'];
  for (const event of events.values()) event.sessions.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return [...events.values()].sort((a, b) => (a.round ?? 99) - (b.round ?? 99));
}

// The car-performance step needs the local compute server. Use a running one (it must match this checkout), or start
// one for this run and stop it afterwards.
async function localServer(root, current) {
  const port = Number(process.env.APEX_LOCAL_PORT || 54123), origin = `http://127.0.0.1:${port}`;
  const status = () => fetch(origin + '/api/local-status', {signal: AbortSignal.timeout(3000)}).then(r => r.json()).catch(() => null);
  const matches = s => s?.mode === 'local' && ['sourceRevision', 'backendRevision', 'measurementRevision'].every(k => s[k] === current[k]);
  let found = await status();
  if (found) {
    if (!matches(found)) throw Error(`The local server on port ${port} runs other code. Stop it (close its window), then run this again.`);
    console.log('Using the running local server.');
    return {stop: async () => {}};
  }
  console.log('Starting the local server for this run...');
  const child = spawn(process.execPath, [path.join(root, 'scripts/start-local.mjs')], {cwd: root, stdio: 'inherit', windowsHide: true, env: {...process.env, APEX_LOCAL_SERVE: '1'}});   // this run's own checkout, unchanged
  const deadline = Date.now() + 180000;
  while (!matches(found = await status())) {
    if (child.exitCode !== null || Date.now() > deadline) throw Error('The local server did not start; run npm run local to see why.');
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  return {stop: async () => {
    await fetch(origin + '/api/local-stop', {method: 'POST', headers: {Origin: origin}, signal: AbortSignal.timeout(5000)}).catch(() => null);
    await new Promise(resolve => { if (child.exitCode !== null) return resolve(); const t = setTimeout(() => { child.kill(); resolve(); }, 15000); child.once('exit', () => { clearTimeout(t); resolve(); }); });
  }};
}

export function prepareRefreshIndex(index, current) {
  const fields = ['sourceRevision','backendRevision','measurementRevision'];
  const defaults = Object.fromEntries(fields.map(k => [k, current[k]]));
  const entries = Object.fromEntries(Object.entries(index.entries).map(([key, entry]) => {
    const pinned = Object.fromEntries(fields.map(k => [k, entry[k] ?? index[k]]));
    if (!pinned[captureFamily(key)]) throw Error('Missing original revision: ' + key);
    return [key, {...entry, ...pinned}];
  }));
  return {...index, ...defaults, entries};
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const {SOURCE_REVISION, BACKEND_REVISION, RACE_REVISION, RETIREMENT_REVISION} = await import('../lib/cache-revision.mjs');
  const {captureLock} = await import('../lib/atomic-json.mjs');
  const {snapshotCompatible} = await import('../lib/snapshot-policy.mjs');
  const args = process.argv.slice(2), value = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const year = Number(value('--year') || new Date().getUTCFullYear()), only = value('--gp');
  if (args.includes('--performance-only') && !args.includes('--no-publish')) throw Error('Use --no-publish for a performance-only pass');
  const dry = args.includes('--dry-run');
  const current = {sourceRevision: SOURCE_REVISION, backendRevision: BACKEND_REVISION, measurementRevision: RACE_REVISION,
    retirementRevision: RETIREMENT_REVISION};
  const folder = path.join(root, 'assets/data/local-captures');
  const read = async () => JSON.parse(await readFile(path.join(folder, 'index.json'), 'utf8'));
  const payload = async entry => JSON.parse(gunzipSync(await readFile(path.join(folder, entry.file))));
  const compatible = (family, stored) => snapshotCompatible(family, stored, current[family]);
  const calendar = await readFile(path.join(root, `assets/data/events/${year}.json`), 'utf8').then(JSON.parse).catch(() => []);
  const rounds = Object.fromEntries((Array.isArray(calendar) ? calendar : calendar.events || []).map(e => [e.name, e.round]));

  let work = await staleWork({index: await read(), year, gp: only, payload, compatible, rounds, currentSource: SOURCE_REVISION});
  if (!work.length) console.log(`Season ${year}: no local session or performance refresh pending.`);
  for (const event of work)
    console.log(`${event.gp} (round ${event.round ?? '?'}): ${[event.backend && 'car performance', event.sessions.length && 'sessions ' + event.sessions.join(', ')].filter(Boolean).join('; ')}`);
  if (dry) return;

  // The writers check index defaults before accepting a new capture. Freeze each
  // existing entry's provenance before changing defaults for future writes.
  if (!args.includes('--publish-only') && work.length) {
    await captureLock(root, async commit => {
      const index = await read();
      const updated = prepareRefreshIndex(index, current);
      await commit(path.join(folder, 'index.json'), updated);
    });
  }
  const venv = path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const env = {...process.env, APEX_PYTHON: process.env.APEX_PYTHON || venv};
  const run = (script, more) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, script), ...more], {cwd: root, stdio: 'inherit', windowsHide: true, env});
    child.once('error', reject);
    child.once('exit', code => resolve(code === 0));
  });
  const scope = ['--year',String(year),...(only ? ['--gp',only] : [])];
  const failed = [], refreshing = !args.includes('--publish-only');
  if (work.length && refreshing && !args.includes('--refresh') && !args.includes('--performance-only')) {
    if (!await run('scripts/refresh-retained-minis.mjs',[String(year),...(only?[only]:[])])) throw Error('Mini-sector migration failed');
    if (!await run('scripts/refresh-prepared-annotations.mjs',[root,...scope,'--fetch-missing-controls','--needed-only'])) throw Error('Annotation migration failed');
    work = await staleWork({index: await read(), year, gp: only, payload, compatible, rounds, currentSource: SOURCE_REVISION});
  }
  const server = refreshing && work.some(event => event.backend) ? await localServer(root, current) : {stop: async () => {}};
  try {
    for (const event of refreshing ? work : []) {
      if (event.backend) {
        const ok = await run('scripts/precompute-local.mjs', ['--year', String(year), '--gp', event.gp, '--capture', '--backend-only',
          '--confirmed-local-qualifying', '--confirmed-local-race']);
        if (!ok) failed.push(`${event.gp}: car performance`);
      }
      if (event.round == null) { if (event.sessions.length) failed.push(`${event.gp}: no round in the ${year} calendar`); continue; }
      if (args.includes('--performance-only')) continue;
      for (const session of event.sessions) {
        const ok = await run('scripts/export-local-session.mjs', ['--year', String(year), '--gp', event.gp, '--round', String(event.round),
          '--session', session, ...(args.includes('--refresh') ? ['--refresh'] : [])]);
        if (!ok) failed.push(`${event.gp}: ${session}`);
      }
    }
  } finally { await server.stop(); }
  const left = await staleWork({index: await read(), year, gp: only, payload, compatible, rounds, currentSource: SOURCE_REVISION});
  for (const event of left)
    console.warn(`Still stale: ${event.gp}: ${[event.backend && 'car performance', ...event.sessions].filter(Boolean).join(', ')}`);
  for (const item of failed) console.warn(`Failed: ${item}`);
  if (args.includes('--no-publish')) return;
  if (failed.length) throw Error('Refresh jobs failed. Prepared captures retained for retry.');

  // Merge validated changes into the latest live index, leaving other seasons untouched.
  if (!args.includes('--full-archive')) {
    if (!refreshing && !await run('scripts/refresh-prepared-annotations.mjs',[root,...scope,'--fetch-missing-controls','--needed-only'])) throw Error('Annotation migration failed');
    if (!await run('scripts/publish-prepared-delta.mjs',['--refresh-year',String(year),...(only?['--gp',only]:[]),'--publish'])) throw Error('Season publication failed');
    console.log('Season publication complete. Local events still awaiting refresh: '+left.length+'. See publisher report for skipped measurements.');
    return;
  }
  // Sessions kept at an older (accepted) revision need current race-control annotations to pass the release gate;
  // the existing offline migration adds them without touching times or samples.
  if (!await run('scripts/refresh-prepared-annotations.mjs', [root, '--fetch-missing-controls', '--needed-only'])) console.warn('Failed: race-control annotations');

  // Drop the dead entries (any season) so the release gate can pass; list them per event, since those events show no
  // car performance until recomputed (node scripts/refresh-stale-season.mjs --year <season>).
  const dropped = await captureLock(root, async commitJson => {
    const index = await read(), keys = await retiredEntries({index, payload, compatible});
    if (!keys.length) return keys;
    const top = Object.fromEntries(['sourceRevision', 'backendRevision', 'measurementRevision'].map(k => [k, index[k]]));
    index.entries = Object.fromEntries(Object.entries(index.entries).filter(([key]) => !keys.includes(key)).map(([key, e]) => [key, {...top, ...e}]));
    index.generated = new Date().toISOString();
    await commitJson(path.join(folder, 'index.json'), index);
    return keys;
  });
  const byEvent = {};
  for (const key of dropped) { const q = new URL(key, 'http://local.invalid').searchParams; const name = `${q.get('year')} ${q.get('gp')}`; byEvent[name] = (byEvent[name] || 0) + 1; }
  for (const [name, count] of Object.entries(byEvent).sort()) console.warn(`Dropped ${count} retired result${count > 1 ? 's' : ''} (not usable by the site): ${name}`);

  const published = await run('scripts/publish-data.mjs', []);
  if (!published) throw Error('Publishing failed; the refreshed captures remain on this PC.');
  console.log(`Published. Refreshed ${work.length - left.length} of ${work.length} events fully${left.length ? '; see "Still stale" above' : ''}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
