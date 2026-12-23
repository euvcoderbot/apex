// Bring this checkout's data folder up to date with what the Site has published. Reads only; needs no key.
//
//   npm run data:pull                       # every season
//   npm run data:pull -- --year 2026        # one season
//   npm run data:pull -- --dry-run
//
// Everything published goes to one place, the Site, and comes back to one place, assets/data of the owner's shared checkout
// (AGENTS.md, "Data"). Files are added, checked against their name, and only then named by an index. What this folder alone has, or has
// newer, is kept. Nothing is deleted, uploaded or changed on the Site.
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir, readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {atomicBytes, atomicJson} from '../lib/atomic-json.mjs';
import {DATA_FOLDERS, YEAR_DATA_FOLDERS} from '../lib/data-store.mjs';
import {behind, mergeIndex, yearBehind} from '../lib/shared-data.mjs';

const args = process.argv.slice(2), value = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null), dryRun = args.includes('--dry-run'), year = value('--year');
const root = path.resolve(value('--to') || path.join(path.dirname(fileURLToPath(import.meta.url)), '..')), site = (value('--site') || 'https://f1apexdata.eufrandota14.chatgpt.site').replace(/\/$/, '');
if (!/^https:\/\/|^http:\/\/127\.0\.0\.1(:\d+)?$/.test(site)) throw new Error('--site must be an https origin (or http://127.0.0.1 for a local test)');
if (year && !/^\d{4}$/.test(year)) throw new Error('--year takes a year, such as 2026');

async function get(folder, file) {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${site}/apex/assets/data/${folder}/${file}`, {cache: 'no-store', signal: AbortSignal.timeout(120000)}).catch(error => ({ok: false, status: 0, error}));
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    if (r.status === 404) return null;
    if (attempt === 3) throw new Error(`${folder}/${file}: ${r.status || r.error?.message}`);
    await new Promise(resolve => setTimeout(resolve, 1500 * attempt));
  }
}
const parse = bytes => { try { return JSON.parse(bytes.toString('utf8')); } catch { return null; } };
const ofYear = key => !year || new RegExp(`(^|[=&])(year=)?${year}([:&]|$)`).test(key);
const report = {};
for (const folder of DATA_FOLDERS) {
  const dir = path.join(root, 'assets/data', folder), own = async file => (existsSync(path.join(dir, file)) ? parse(await readFile(path.join(dir, file))) : null), told = report[folder] = {updated: 0, downloaded: 0, failed: 0};
  if (YEAR_DATA_FOLDERS.includes(folder)) {
    for (let y = Number(year || 2014); y <= Number(year || new Date().getFullYear() + 1); y++) {
      const bytes = await get(folder, `${y}.json`), live = bytes && parse(bytes); if (!live || !yearBehind(live, await own(`${y}.json`))) continue;
      told.updated++; if (!dryRun) { await mkdir(dir, {recursive: true}); await atomicBytes(path.join(dir, `${y}.json`), bytes); }
    }
    continue;
  }
  const bytes = await get(folder, 'index.json'), live = bytes && parse(bytes); if (!live?.entries) continue;
  const local = await own('index.json'), wanted = {...live, entries: Object.fromEntries(Object.entries(live.entries).filter(([key]) => ofYear(key)))}, keys = behind(wanted, local), take = new Set(keys), name = entry => (typeof entry === 'string' ? entry : entry?.file);
  // Also a file this folder's index names but no longer holds.
  const queue = [...new Set(Object.entries(wanted.entries).filter(([key, entry]) => take.has(key) || JSON.stringify(entry) === JSON.stringify(local?.entries?.[key])).map(([, entry]) => name(entry)).filter(file => /^[a-f0-9]{20,64}\.json(\.gz)?$/.test(file || '') && !existsSync(path.join(dir, file))))], broken = new Set();
  told.updated = keys.length; if (dryRun) { told.downloaded = queue.length; continue; }
  await mkdir(dir, {recursive: true}); let next = 0;
  await Promise.all(Array.from({length: 8}, async () => { while (next < queue.length) {
    const file = queue[next++], body = await get(folder, file).catch(() => null), sound = body && (!/^[a-f0-9]{24}\.json\.gz$/.test(file) || createHash('sha256').update(body).digest('hex').startsWith(file.slice(0, 24)));
    if (sound) { await atomicBytes(path.join(dir, file), body); told.downloaded++; } else { broken.add(file); told.failed++; }
  } }));
  // An index never names a file that did not arrive.
  for (const key of keys) if (broken.has(name(wanted.entries[key]))) { delete wanted.entries[key]; told.updated--; }
  if (told.updated) await atomicJson(path.join(dir, 'index.json'), mergeIndex(wanted, local));
}
// Race pace is made from the laps files. One made from a file since replaced is ignored by the pages, so say which rounds to make again.
const stale = [], laps = parse(await readFile(path.join(root, 'assets/data/local-captures/index.json')).catch(() => Buffer.from('')))?.entries || {};
for (const [key, entry] of Object.entries(laps)) {
  if (!key.startsWith('/api/session?')) continue; const q = new URLSearchParams(key.slice(13)); if (q.get('session') !== 'Race' || !ofYear(key)) continue;
  const pace = path.join(root, 'assets/data/race-pace', q.get('year') + '.json'); if (!existsSync(pace)) continue;
  if (parse(await readFile(pace))?.rounds?.[q.get('round')]?.file !== (typeof entry === 'string' ? entry : entry.file)) stale.push(`${q.get('year')} R${q.get('round')}`);
}
const calendar = path.join(root, 'assets/data/season/index.json');
console.log(JSON.stringify({site, folder: path.join(root, 'assets/data'), dryRun, year: year || 'all', ...report, racePaceToRemake: stale, season: existsSync(calendar) ? parse(await readFile(calendar))?.entries?.[`/api/season?year=${year || new Date().getFullYear()}`]?.saved_at : null}, null, 1));
if (Object.values(report).some(r => r.failed)) process.exitCode = 1;
