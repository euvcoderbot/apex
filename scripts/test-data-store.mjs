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
  for (const search of ['?lap=14', '?time=94.035', '?lap=14']) { const got = await (await ask(search)).json(); assert.deepEqual(Object.keys(got.laps), ['14']); assert.equal(got.sessionKey, 7); }
  assert.deepEqual((await (await ask('?lap=99')).json()).laps, {}); assert.ok(![...e.store.keys()].some(k => k.endsWith('-99.json')), 'a lap that is not there is not kept'); assert.equal((await (await ask('')).arrayBuffer()).byteLength, body.length);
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
  assert.equal(served.headers.get('Cache-Control'), 'public, max-age=0, must-revalidate');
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
  assert.ok(e.store.has('derived/local-captures/2026.json')); assert.deepEqual(await (await ask('?year=2026')).json(), got);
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
  const cut = await ask('?lean=1'); assert.match(cut.headers.get('Cache-Control'), /immutable/); assert.deepEqual(await cut.json(), {year: 2026, teams: [{team: 'A', pace: 0, race_drivers: [1]}]});
  assert.deepEqual(await (await ask('?lean=1')).json(), {year: 2026, teams: [{team: 'A', pace: 0, race_drivers: [1]}]}); assert.ok([...e.store.keys()].some(k => k.startsWith('derived/lean1/local-captures/')));
  assert.deepEqual(Buffer.from(await (await ask('')).arrayBuffer()), body); assert.deepEqual(Buffer.from(await (await ask('?lean=9')).arrayBuffer()), body);
  const odd = enc('not gzip'), oddName = hashName(odd); await publish(await signedPut('local-captures', oddName, odd), e);
  assert.equal(await (await serveData(new Request(`https://site.test/apex/assets/data/local-captures/${oddName}?lean=1`), e, dataRead(`/apex/assets/data/local-captures/${oddName}`))).text(), 'not gzip');
});
