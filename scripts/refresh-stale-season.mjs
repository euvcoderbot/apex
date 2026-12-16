// Bring a season's published captures up to the current code, then publish them.
//
//   node scripts/refresh-stale-season.mjs                  # current season: refresh what is stale, then publish
//   node scripts/refresh-stale-season.mjs --dry-run        # list what is stale; change nothing
//   node scripts/refresh-stale-season.mjs --year 2026 --gp "Singapore Grand Prix"   # one event
//   node scripts/refresh-stale-season.mjs --no-publish     # refresh only
//   node scripts/refresh-stale-season.mjs --refresh        # also redownload OpenF1 streams (source corrections)
//
// Two kinds of staleness, each fixed by the pipeline that already prepares a weekend:
// - Session summaries captured before the per-lap "minis" field existed (F1 mini-sector statuses, c181faaa): the lap
//   cards draw no strip for them. scripts/export-local-session.mjs re-exports the session from the local OpenF1 cache
//   (it calls the lap fetcher directly, so an older prepared session cache cannot hand back the old payload).
// - Backend results (car performance, pits, trace batches, sprint) whose revision the snapshot policy does not accept:
//   the browser retires them. precompute-local.mjs recomputes them; the local data cache is keyed by the backend
//   revision, so these are fresh computations.
// Order per event: precompute first, then the session exports, so the richer native session export is the newest
// capture of each session (precompute's generic summary never replaces it).
//
// Requires the local server (npm run local) at this checkout's revisions for the backend step.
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

// What needs refreshing, per event: {gp, round, sessions:[names], backend:boolean}. `payload(entry)` returns the
// stored JSON of a capture entry; `compatible(family, stored)` is the snapshot policy for the current revisions.
export async function staleWork({index, year, gp = null, payload, compatible, rounds = {}}) {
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
      const stale = !compatible('sourceRevision', entry.sourceRevision) || lacksMinis(await payload(entry));
      if (stale) at(q.get('gp'), q.get('round') ? Number(q.get('round')) : null).sessions.push(q.get('session'));
    } else if (BACKEND_ROUTE.test(url.pathname) && !compatible('backendRevision', entry.backendRevision)) {
      at(q.get('gp'), q.get('round') ? Number(q.get('round')) : null).backend = true;
    }
  }
  const order = ['Day 1', 'Day 2', 'Day 3', 'Day 4', 'Practice 1', 'Practice 2', 'Practice 3', 'Sprint Qualifying', 'Sprint', 'Qualifying', 'Race'];
  for (const event of events.values()) event.sessions.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return [...events.values()].sort((a, b) => (a.round ?? 99) - (b.round ?? 99));
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const {SOURCE_REVISION, BACKEND_REVISION, RACE_REVISION} = await import('../lib/cache-revision.mjs');
  const {snapshotCompatible} = await import('../lib/snapshot-policy.mjs');
  const args = process.argv.slice(2), value = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const year = Number(value('--year') || new Date().getUTCFullYear()), only = value('--gp');
  const dry = args.includes('--dry-run');
  const current = {sourceRevision: SOURCE_REVISION, backendRevision: BACKEND_REVISION, measurementRevision: RACE_REVISION};
  const folder = path.join(root, 'assets/data/local-captures');
  const read = async () => JSON.parse(await readFile(path.join(folder, 'index.json'), 'utf8'));
  const payload = async entry => JSON.parse(gunzipSync(await readFile(path.join(folder, entry.file))));
  const compatible = (family, stored) => snapshotCompatible(family, stored, current[family]);
  const calendar = await readFile(path.join(root, `assets/data/events/${year}.json`), 'utf8').then(JSON.parse).catch(() => []);
  const rounds = Object.fromEntries((Array.isArray(calendar) ? calendar : calendar.events || []).map(e => [e.name, e.round]));

  const work = await staleWork({index: await read(), year, gp: only, payload, compatible, rounds});
  if (!work.length) console.log(`Season ${year}: every captured session has mini-sector statuses and every backend result is current.`);
  for (const event of work)
    console.log(`${event.gp} (round ${event.round ?? '?'}): ${[event.backend && 'car performance', event.sessions.length && 'sessions ' + event.sessions.join(', ')].filter(Boolean).join('; ')}`);
  if (dry) return;

  const run = (script, more) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, script), ...more], {cwd: root, stdio: 'inherit', windowsHide: true});
    child.once('error', reject);
    child.once('exit', code => resolve(code === 0));
  });
  const failed = [];
  for (const event of work) {
    if (event.backend) {
      const ok = await run('scripts/precompute-local.mjs', ['--year', String(year), '--gp', event.gp, '--capture', '--practice',
        '--confirmed-local-qualifying', '--confirmed-local-race']);
      if (!ok) failed.push(`${event.gp}: car performance`);
    }
    if (event.round == null) { if (event.sessions.length) failed.push(`${event.gp}: no round in the ${year} calendar`); continue; }
    for (const session of event.sessions) {
      const ok = await run('scripts/export-local-session.mjs', ['--year', String(year), '--gp', event.gp, '--round', String(event.round),
        '--session', session, ...(args.includes('--refresh') ? ['--refresh'] : [])]);
      if (!ok) failed.push(`${event.gp}: ${session}`);
    }
  }

  // Report what is still stale (for example a session OpenF1 never gave statuses for), then publish what improved.
  const left = await staleWork({index: await read(), year, gp: only, payload, compatible, rounds});
  for (const event of left)
    console.warn(`Still stale: ${event.gp}: ${[event.backend && 'car performance', ...event.sessions].filter(Boolean).join(', ')}`);
  for (const item of failed) console.warn(`Failed: ${item}`);
  if (args.includes('--no-publish')) return;
  if (!work.length && !args.includes('--publish-anyway')) return;
  const published = await run('scripts/publish-data.mjs', []);
  if (!published) throw Error('Publishing failed; the refreshed captures remain on this PC.');
  console.log(`Published. Refreshed ${work.length - left.length} of ${work.length} events fully${left.length ? '; see "Still stale" above' : ''}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
