import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, webcrypto} from 'node:crypto';
import {mkdtemp, mkdir, writeFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {gzipSync} from 'node:zlib';
import {dataRead, dataWrite, serveData, acceptPublish, signedMessage, DATA_FOLDERS} from '../lib/data-store.mjs';
import {copyPublishedAssets} from '../lib/published-assets.mjs';
import {PUBLISH_PUBLIC_KEY} from '../lib/publish-key.mjs';
import {expand, pack as inColumns} from '../lib/columns.mjs';
import {opened} from '../lib/served.mjs';
import {thin} from '../lib/track-slice.mjs';

const {subtle} = webcrypto;
const b64 = bytes => Buffer.from(bytes).toString('base64');
const enc = text => new TextEncoder().encode(text);
const hashName = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 24) + '.json.gz';
// A throwaway key pair: tests never touch the real publishing key.
const pair = await subtle.generateKey({name: 'Ed25519'}, true, ['sign', 'verify']);
const publicKey = b64(await subtle.exportKey('raw', pair.publicKey));
const NOW = Date.parse('2026-11-09T12:00:00Z');

async function signedPut(folder, file, body, {signedAt = new Date(NOW).toISOString(), key = pair.privateKey, signFile = file} = {}) {
  const hash = createHash('sha256').update(body).digest('hex');
  const signature = b64(await subtle.sign({name: 'Ed25519'}, key, enc(signedMessage(folder, signFile, hash, signedAt))));
  return new Request(`https://site.test/api/publish/${folder}/${file}`, {method: 'PUT', body, headers: {'X-Apex-Signed-At': signedAt, 'X-Apex-Signature': signature}});
}
function env({bundled = {}} = {}) {
  const store = new Map();
  return {
    store,
    ASSETS: {async fetch(request) { const p = new URL(request.url).pathname; return bundled[p] ? new Response(bundled[p]) : new Response('not found', {status: 404}); }},
    DATA_CACHE: {
      async get(key) { const v = store.get(key); return v ? {body: new Response(v.bytes).body, size: v.bytes.byteLength, httpEtag: `"${v.meta?.sha256}"`, customMetadata: v.meta} : null; },
      async head(key) { const v = store.get(key); return v ? {customMetadata: v.meta, httpEtag: `"${v.meta?.sha256}"`} : null; },
      async put(key, bytes, options) { store.set(key, {bytes: typeof bytes === 'string' ? enc(bytes) : new Uint8Array(bytes), meta: options.customMetadata}); },
    },
  };
}
const publish = (request, e, opts = {}) => acceptPublish(request, e, dataWrite(new URL(request.url).pathname), {now: NOW, publicKey, ...opts});

test('the real public key is configured, and only data paths are routed', () => {
  assert.equal(Buffer.from(PUBLISH_PUBLIC_KEY, 'base64').length, 32);
  assert.deepEqual(DATA_FOLDERS, ['local-captures', 'prerendered', 'sessions', 'local-telemetry', 'telemetry', 'season', 'events', 'track-profiles', 'starts']);
  assert.equal(dataWrite('/api/publish/starts/2026.json').mutable, true);
  assert.equal(dataRead('/apex/assets/data/track-profiles/2026.json').mutable, true);
  assert.equal(dataWrite('/api/publish/track-profiles/2026.json').key, 'data/track-profiles/2026.json');
  const pack = dataRead('/apex/assets/data/local-telemetry/0123456789abcdef01234567.json.gz');
  assert.equal(pack.key, 'data/local-telemetry/0123456789abcdef01234567.json.gz'); assert.equal(pack.hashed, true); assert.equal(pack.mutable, false);
  assert.equal(dataRead('/apex/assets/data/events/2026.json').mutable, true);
  assert.equal(dataRead('/apex/assets/data/season/index.json').mutable, true);
  for (const bad of ['/apex/assets/data/local-captures/../server.py', '/apex/assets/data/flags/gb.svg', '/apex/assets/data/season/notes.txt', '/apex/assets/drivers/albon.webp'])
    assert.equal(dataRead(bad), null, bad);
  assert.equal(dataWrite('/api/publish/prerendered/index.json').folder, 'prerendered');
  assert.equal(dataWrite('/api/publish/assets/x.json'), null);
});

test('one lap of a session is cut out, by its number or its time', async () => {
  const lap = (n, seconds) => ({lap: n, samples: [{ElapsedSeconds: 0}, {ElapsedSeconds: seconds}]}), pack = {sessionKey: 7, local_export: {}, laps: {3: lap(3, 95.1), 14: lap(14, 94.035)}}, body = gzipSync(JSON.stringify(pack)), name = hashName(body), e = env(); await e.DATA_CACHE.put('data/local-telemetry/' + name, body, {});
  const ask = async search => (await serveData(new Request(`https://site.test/apex/assets/data/local-telemetry/${name}${search}`), e, dataRead('/apex/assets/data/local-telemetry/' + name)));
  for (const search of ['?as=1&lap=14', '?as=1&time=94.035', '?as=1&lap=14']) { const got = opened(await (await ask(search)).json()); assert.deepEqual(Object.keys(got.laps), ['14']); assert.equal(got.sessionKey, 7); }
  assert.deepEqual(opened(await (await ask('?as=1&lap=99')).json()).laps, {}); assert.ok(![...e.store.keys()].some(k => k.endsWith('-99.json')), 'a lap that is not there is not kept'); assert.equal((await (await ask('')).arrayBuffer()).byteLength, body.length);
});

test('signed uploads are stored; unsigned, forged, stale or mismatched ones are refused', async () => {
  const e = env(), body = enc('{"laps":{}}'), name = hashName(body);
  assert.equal((await publish(await signedPut('local-telemetry', name, body), e)).status, 201);
  assert.equal((await publish(await signedPut('local-telemetry', name, body), e)).status, 204, 'already there');
  // Unsigned.
  assert.equal((await publish(new Request(`https://site.test/api/publish/local-telemetry/${name}`, {method: 'PUT', body}), env())).status, 401);
  // Signed by another key.
  const other = await subtle.generateKey({name: 'Ed25519'}, true, ['sign', 'verify']);
  assert.equal((await publish(await signedPut('local-telemetry', name, body, {key: other.privateKey}), env())).status, 403);
  // A signature for another path cannot be reused here.
  assert.equal((await publish(await signedPut('prerendered', 'index.json', body, {signFile: 'other.json'}), env())).status, 403);
  // Expired or from the future.
  assert.equal((await publish(await signedPut('local-telemetry', name, body, {signedAt: new Date(NOW - 25 * 3600e3).toISOString()}), env())).status, 401);
  assert.equal((await publish(await signedPut('local-telemetry', name, body, {signedAt: new Date(NOW + 3600e3).toISOString()}), env())).status, 401);
  // Correctly signed, but the bytes do not match a content-addressed name.
  assert.equal((await publish(await signedPut('local-telemetry', '0123456789abcdef01234567.json.gz', body), env())).status, 422);
  // Publishing not configured.
  assert.equal((await publish(await signedPut('local-telemetry', name, body), env(), {publicKey: ''})).status, 503);
  assert.equal((await acceptPublish(new Request('https://site.test/api/publish/season/index.json'), env(), dataWrite('/api/publish/season/index.json'), {now: NOW, publicKey})).status, 405);
});

test('an index can be replaced by a newer signed copy, never by an older one', async () => {
  const e = env(), v1 = enc('{"entries":{"a":"1"}}'), v2 = enc('{"entries":{"a":"2"}}');
  const at = offset => new Date(NOW + offset).toISOString();
  assert.equal((await publish(await signedPut('season', 'index.json', v1, {signedAt: at(-60e3)}), e)).status, 201);
  assert.equal((await publish(await signedPut('season', 'index.json', v2, {signedAt: at(0)}), e)).status, 201);
  assert.equal((await publish(await signedPut('season', 'index.json', v1, {signedAt: at(-30e3)}), e)).status, 409, 'replaying an older publish');
  assert.deepEqual(e.store.get('data/season/index.json').bytes, v2);
});

test('changing files come from R2 first; content-addressed files from the package, then R2', async () => {
  const index = '/apex/assets/data/prerendered/index.json', packPath = '/apex/assets/data/telemetry/0123456789abcdef01234567.json.gz';
  const e = env({bundled: {[index]: 'bundled index', [packPath]: 'bundled pack'}});
  e.store.set('data/prerendered/index.json', {bytes: enc('published index'), meta: {sha256: 'abc'}});
  const served = await serveData(new Request('https://site.test' + index), e, dataRead(index));
  assert.equal(await served.text(), 'published index');
  assert.equal(served.headers.get('Cache-Control'), 'public, max-age=60, stale-while-revalidate=600');
  assert.equal((await serveData(new Request('https://site.test' + index, {headers: {'If-None-Match': '"abc"'}}), e, dataRead(index))).status, 304);
  assert.equal(await (await serveData(new Request('https://site.test' + packPath), e, dataRead(packPath))).text(), 'bundled pack');
  const remote = env(); remote.store.set('data/telemetry/0123456789abcdef01234567.json.gz', {bytes: enc('r2 pack'), meta: {sha256: 'def'}});
  const pack = await serveData(new Request('https://site.test' + packPath), remote, dataRead(packPath));
  assert.equal(await pack.text(), 'r2 pack'); assert.match(pack.headers.get('Cache-Control'), /immutable/);
  assert.equal((await serveData(new Request('https://site.test' + packPath), env(), dataRead(packPath))).status, 404);
  // Nothing published and nothing bundled: the package's own answer.
  assert.equal(await (await serveData(new Request('https://site.test' + index), env({bundled: {[index]: 'bundled index'}}), dataRead(index))).text(), 'bundled index');
});

test('an R2 build ships no published data at all', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'apex-data-'));
  try {
    for (const folder of ['local-captures', 'events', 'flags']) {
      await mkdir(path.join(root, 'assets/data', folder), {recursive: true});
      await writeFile(path.join(root, 'assets/data', folder, 'index.json'), '{"entries":{}}');
    }
    await copyPublishedAssets(path.join(root, 'assets'), path.join(root, 'out'), {remoteFolders: DATA_FOLDERS});
    assert.deepEqual(await readdir(path.join(root, 'out/data')), ['flags']);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('a season asks for its own part of a large index, cut once per publish, and a held copy is not sent again', async () => {
  const e = env(), at = offset => new Date(NOW + offset).toISOString(), url = 'https://site.test/apex/assets/data/local-captures/index.json', file = c => c.repeat(24) + '.json.gz';
  const make = q => enc(JSON.stringify({schema: 's', sourceRevision: 'S', backendRevision: 'B', entries: {
    '/api/session?gp=A&round=1&session=Race&year=2026': {file: file(q), sourceRevision: 'S', backendRevision: 'old', capturedAt: 'x'}, '/api/session?gp=A&round=1&session=Race&year=2025': {file: file('c')},
    '/api/race-corners?gp=A&year=2026': {file: file('d')}, '/api/performance/trace-batch?gp=A&year=2026': {file: file('e')}, '/api/performance?gp=A&session=Q&year=2026': {file: file('f')}}}));
  const ask = (query, headers = {}) => serveData(new Request(url + query, {headers}), e, dataRead(new URL(url).pathname));
  await publish(await signedPut('local-captures', 'index.json', make('a'), {signedAt: at(-60e3)}), e);
  const first = await ask('?year=2026'), got = await first.json(), tag = first.headers.get('ETag');
  assert.deepEqual(got, {schema: 's', sourceRevision: 'S', backendRevision: 'B', entries: {'/api/session?gp=A&round=1&session=Race&year=2026': {file: file('a'), backendRevision: 'old'}, '/api/performance?gp=A&session=Q&year=2026': {file: file('f')}}});
  assert.ok(e.store.has('derived/local-captures2/2026.json')); assert.deepEqual(await (await ask('?year=2026')).json(), got);
  assert.deepEqual(Object.keys((await (await ask('?year=2026&part=speeds')).json()).entries), ['/api/performance/trace-batch?gp=A&year=2026']); assert.equal(Object.keys((await (await ask('?year=2026&part=other')).json()).entries).length, 5);
  // Compressed on the way, the tag comes back weak.
  assert.equal((await ask('?year=2026', {'If-None-Match': 'W/' + tag})).status, 304); assert.equal((await ask('', {'If-None-Match': 'W/' + (await ask('')).headers.get('ETag')})).status, 304);
  // A publish: the kept part is not used, and a new one is cut.
  await publish(await signedPut('local-captures', 'index.json', make('b')), e); const next = await ask('?year=2026', {'If-None-Match': tag});
  assert.equal(next.status, 200); assert.equal((await next.json()).entries['/api/session?gp=A&round=1&session=Race&year=2026'].file, file('b'));
  // Anything else gets the whole index, and derived files cannot be asked for or published.
  assert.equal(Object.keys((await (await ask('?year=x')).json()).entries).length, 5); assert.equal(dataRead('/apex/assets/data/derived/2026.json'), null); assert.equal(dataWrite('/api/publish/derived/2026.json'), null);
});

test('race results are served without the diagnostics no page reads, and whole when they cannot be cut', async () => {
  const e = env(), gz = value => gzipSync(JSON.stringify(value)), doc = {year: 2026, teams: [{team: 'A', pace: 0, race_drivers: [1], tyre_age_stints: [1, 2, 3], pace_views: {}}]}, body = gz(doc), name = hashName(body);
  await publish(await signedPut('local-captures', name, body), e); const url = `https://site.test/apex/assets/data/local-captures/${name}`, ask = q => serveData(new Request(url + q), e, dataRead(new URL(url).pathname));
  const read = {year: 2026, teams: [{team: 'A', pace: 0, race_drivers: [1]}]}, cut = await ask('?as=1'); assert.match(cut.headers.get('Cache-Control'), /immutable/); assert.deepEqual(opened(await cut.json()), read);
  assert.deepEqual(opened(await (await ask('?as=1')).json()), read); assert.ok([...e.store.keys()].some(k => k.startsWith('derived/as1/local-captures/')));
  assert.deepEqual(Buffer.from(await (await ask('')).arrayBuffer()), body); assert.deepEqual(Buffer.from(await (await ask('?as=9')).arrayBuffer()), body);
  const odd = enc('not gzip'), oddName = hashName(odd); await publish(await signedPut('local-captures', oddName, odd), e);
  assert.equal(await (await serveData(new Request(`https://site.test/apex/assets/data/local-captures/${oddName}?as=1`), e, dataRead(`/apex/assets/data/local-captures/${oddName}`))).text(), 'not gzip');
});

test('columns give back exactly what went in', () => {
  const laps = Array.from({length: 5}, (_, i) => ({lap: i + 1, time: i === 2 ? null : 90 + i, compound: 'SOFT', ...(i === 3 ? {deleted: true} : {}), air: {t: 20 + i, rain: false}, minis: i % 2 ? [[1, 2], []] : []}));
  const values = [{laps, name: 'A'}, {a: [], b: [{x: 1}, {x: 2}], c: [1, null, 'x'], d: null, e: {f: {}}}, [laps, laps], {same: [{v: 1}, {v: 1}, {v: 1}]}, {gone: [{}, {}, {}]}, {lists: [{v: [1]}, {v: [1]}, {v: [1]}]}];
  for (const v of values) assert.deepEqual(expand(JSON.parse(JSON.stringify(inColumns(v)))), JSON.parse(JSON.stringify(v)));
  assert.ok(JSON.stringify(inColumns({laps})).length < JSON.stringify({laps}).length);
});

test('a season is answered in one request, and by the index where it is not there', async () => {
  const e = env(), season = {year: 2026, rounds: [{round: 1, race: [{driver: 'a', time_ms: 5, gap: '+1'}]}], driver_stats: {a: {wins: 1, by_round: [1]}}}, body = gzipSync(JSON.stringify(season)), name = hashName(body), index = enc(JSON.stringify({entries: {'/api/season?year=2026': {file: name}}}));
  await publish(await signedPut('season', name, body), e); await publish(await signedPut('season', 'index.json', index), e); const path = '/apex/assets/data/season/index.json', ask = (q, headers = {}) => serveData(new Request('https://site.test' + path + q, {headers}), e, dataRead(path));
  const got = await ask('?year=2026&as=1'); assert.deepEqual(opened(await got.json()), {year: 2026, rounds: [{round: 1, race: [{driver: 'a', gap: '+1'}]}], driver_stats: {a: {wins: 1}}});
  assert.equal((await ask('?year=2026&as=1', {'If-None-Match': 'W/' + got.headers.get('ETag')})).status, 304); for (const q of ['?year=2027&as=1', '?year=2026&as=9', '']) assert.ok((await (await ask(q)).json()).entries, q);
});

test('track profiles come as a list or one circuit, published or shipped, and a weekend can ask for its own lap telemetry', async () => {
  const outline = Array.from({length: 100}, (_, i) => [i * 10, 0, 300]).concat([[1000, 500, 90], [0, 500, 80]]), file = JSON.stringify({year: 2026, method: 'm', tracks: {'A GP': {length: 5000, circuit: 'A', corners: {total: 3, list: [1, 2, 3]}, straights: [1], map: {outline, pedals: 'ff', fia: [1]}}}}), path = '/apex/assets/data/track-profiles/2026.json';
  const e = env({bundled: {[path]: file}}), ask = q => serveData(new Request('https://site.test' + path + q), e, dataRead(path)), list = (await (await ask('?part=list')).json()).tracks['A GP'];
  assert.deepEqual(list.corners, {total: 3}); assert.equal(list.straights, undefined); assert.deepEqual(list.map.outline, [[0, 0], [990, 0], [1000, 500], [0, 500]]); assert.deepEqual(thin(outline), list.map.outline);
  const one = (await (await ask('?gp=A%20GP')).json()).tracks['A GP']; assert.equal(one.map.outline.length, 102); assert.equal(one.map.fia, undefined); assert.equal(one.corners.list.length, 3);
  assert.deepEqual((await (await ask('?gp=B')).json()).tracks, {}); assert.ok(![...e.store.keys()].some(k => k.endsWith('-B.json'))); assert.equal(await (await ask('')).text(), file);
  await publish(await signedPut('track-profiles', '2026.json', enc(file.replace('5000', '5001'))), e); assert.equal((await (await ask('?part=list')).json()).tracks['A GP'].length, 5001, 'a published file is read before the one that ships');
  const laps = '/apex/assets/data/local-telemetry/index.json'; await publish(await signedPut('local-telemetry', 'index.json', enc(JSON.stringify({entries: {'2026:A GP:Race:VER': 'x', '2026:B GP:Race:VER': 'y', '2025:A GP:Race:VER': 'z'}}))), e);
  const own = await (await serveData(new Request(`https://site.test${laps}?year=2026&gp=A%20GP`), e, dataRead(laps))).json(); assert.deepEqual(own, {years: [2026, 2025], entries: {'2026:A GP:Race:VER': 'x'}});
});

test('public edge reads share one bucket lookup, respect year, revalidation and expiry', async () => {
  const e = env(), saved = new Map(), jobs = [], ctx = {waitUntil: p => jobs.push(p)};
  const cache = {async match(k) { return saved.get(k.url)?.clone(); }, async put(k, response) { saved.set(k.url, response); }};
  const url = 'https://site.test/apex/assets/data/events/2026.json', key = dataRead(new URL(url).pathname);
  e.store.set(key.key, {bytes: enc('[]'), meta: {sha256: 'first'}});
  const get = (headers = {}, edge = cache) => serveData(new Request(url, {headers}), e, key, ctx, edge);
  assert.equal(await (await get()).text(), '[]');
  await Promise.all(jobs);
  assert.equal(saved.size, 1);
  e.store.set(key.key, {bytes: enc('[1]'), meta: {sha256: 'second'}});
  const hit = await get();
  assert.equal(hit.headers.get('Cache-Control'), 'public, max-age=30');
  assert.equal(await hit.text(), '[]');
  for (const headers of [{'Cache-Control':'no-cache'}, {'If-None-Match':'"first"'}, {Authorization:'test'}]) {
    assert.equal(await (await get(headers)).text(), '[1]');
  }
  const other = url.replace('2026', '2025');
  assert.equal((await serveData(new Request(other), e, dataRead(new URL(other).pathname), ctx, cache)).status, 404);
  assert.equal(saved.size, 1);
  saved.clear();
  assert.equal(await (await get()).text(), '[1]');
  const broken = async () => { throw Error('cache offline'); };
  assert.equal(await (await get({}, {match: broken, put: broken})).text(), '[1]');
  await Promise.all(jobs);
});
