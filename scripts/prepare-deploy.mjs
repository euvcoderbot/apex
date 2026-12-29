// Everything between a clean checkout and a dist that can be deployed, in one command:
//   npm ci && node scripts/prepare-deploy.mjs --data <the shared data folder>
// It prepares the Cars files of earlier seasons (reading the shared folder, writing only to this checkout), builds with the data
// kept in R2 and checks that the build asks for the data that is published. It publishes nothing and stops on the first failure.
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const PUBLISHED = {source: '2889b56fddfde3310811', backend: '50cb7da0dc94d3f01642', measurement: '4767ffc5bcf9cfe119a5'};
export const SEASONS = ['2018', '2019', '2020', '2021', '2022', '2023', '2024', '2025'];
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** How many files under a folder hold each data version. */
export function versionsIn(folder, versions = PUBLISHED) {
  const found = Object.fromEntries(Object.keys(versions).map(k => [k, 0]));
  for (const e of readdirSync(folder, {recursive: true, withFileTypes: true})) {
    if (!e.isFile() || !/\.(m?js|html|json)$/.test(e.name)) continue;
    const text = readFileSync(path.join(e.parentPath, e.name), 'utf8');
    for (const [k, v] of Object.entries(versions)) if (text.includes(v)) found[k]++;
  }
  return found;
}

/**
 * Leaves the laps of pre-season tests out of a built site where its online storage holds every one of them (scripts/publish-testing.mjs), and names the stored
 * files in the small index the pages read first (testFile in next/data.js). One missing, or no answer, and all stay in the package. Returns what it did in words.
 */
export async function testingToStorage(folder, origin, ask = fetch) {
  const packs = existsSync(folder) ? readdirSync(folder).filter(n => n.endsWith('.json.gz')) : []; if (!packs.length) return 'no packs in the build';
  const files = Object.fromEntries(packs.map(n => [n.slice(0, -8), createHash('sha256').update(readFileSync(path.join(folder, n))).digest('hex').slice(0, 24) + '.json.gz'])), waiting = [...packs]; let lacking = 0;
  await Promise.all(Array.from({length: 12}, async () => {
    while (waiting.length && !lacking) { const r = await ask(`${origin}/apex/assets/data/local-telemetry/${files[waiting.pop().slice(0, -8)]}`, {method: 'HEAD', signal: AbortSignal.timeout(20000)}).catch(() => null); if (!r?.ok) lacking++; }
  }));
  if (lacking) return `${packs.length} packs stay in the package: online storage does not hold them all`;
  const at = path.join(folder, 'index.json'); writeFileSync(at, JSON.stringify({...JSON.parse(readFileSync(at, 'utf8')), files})); for (const n of packs) rmSync(path.join(folder, n));
  return `${packs.length} packs left out: online storage holds them`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--data'), data = at > 0 ? process.argv[at + 1] : '', stop = why => { console.error(`\nNot ready to deploy: ${why}`); process.exit(1); };
  if (!data || !existsSync(data)) stop('give the shared data folder with --data.');
  const step = (title, file, args, env = {}) => {
    console.log(`\n${title}`); const r = spawnSync(file, args, {cwd: root, stdio: 'inherit', env: {...process.env, ...env}, shell: process.platform === 'win32' && file === 'npm'});
    if (r.status !== 0) stop(`"${title}" failed${r.error ? ': ' + r.error.message : ''}.`);
  };
  step('Ratings against the race pace they are made from', process.execPath, ['scripts/build-driving-style.mjs', '--check']);
  step('Cars, 2018 to 2025', process.execPath, ['scripts/build-cars-season.mjs', '--data', path.resolve(data), ...SEASONS]);
  step('Build', 'npm', ['run', 'build'], {APEX_DATA: 'r2', APEX_FIRST_VIEWS: '1'});
  const found = versionsIn(path.join(root, 'dist')), missing = Object.keys(found).filter(k => !found[k]);
  if (missing.length) stop(`the build asks for ${missing.join(' and ')} data that is not published.`);
  const site = readFileSync(path.join(root, 'dist/client/apex/index.html'), 'utf8').match(/rel="canonical" href="([^"]+)"/)?.[1]; if (!site) stop('the build does not say which address it is for.');
  console.log('\nTesting laps: ' + await testingToStorage(path.join(root, 'dist/client/apex/assets/data/testing'), new URL(site).origin));
  console.log(`\nReady for ${site}: package dist exactly as it is.`);
}
