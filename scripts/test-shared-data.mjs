import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {mkdtemp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {behind, mergeIndex, yearBehind} from '../lib/shared-data.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
test('the newer copy of each entry wins, and what only one side has is kept', () => {
  const live = {generated: '2026-12-10', entries: {a: {file: 'new', saved_at: '2026-12-09'}, b: {file: 'b1', saved_at: '2026-11-01'}, c: {file: 'c'}}}, local = {generated: '2026-11-15', entries: {a: {file: 'old', saved_at: '2026-11-11'}, b: {file: 'b2', saved_at: '2026-12-01'}, d: {file: 'd'}}};
  assert.deepEqual(behind(live, local), ['a', 'c']); assert.deepEqual(Object.fromEntries(Object.entries(mergeIndex(live, local).entries).map(([k, v]) => [k, v.file])), {a: 'new', b: 'b2', c: 'c', d: 'd'});
  assert.deepEqual(behind(mergeIndex(live, local), mergeIndex(live, local)), []); assert.equal(yearBehind([1, 2], [1]), true); assert.equal(yearBehind([1], [1, 2]), false); assert.equal(yearBehind({generated: '2026-11-24'}, {generated: '2026-11-24', x: 1}), false);
});
test('a pull adds what is missing and checks it, and an old folder cannot be published', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'apex-pull-')), body = Buffer.from('newer season'), file = createHash('sha256').update(body).digest('hex').slice(0, 24) + '.json.gz', key = '/api/season?year=2026', puts = [];
  const site = {'season/index.json': JSON.stringify({generated: '2026-12-10', entries: {[key]: {file, saved_at: '2026-12-09T00:00:00Z'}, '/api/season?year=2025': {file: 'a'.repeat(24) + '.json.gz', saved_at: '2026-12-09T00:00:00Z'}}}), [`season/${file}`]: body, [`season/${'a'.repeat(24)}.json.gz`]: 'damaged'};
  const server = createServer((q, r) => { if (q.method === 'PUT') { puts.push(q.url); r.writeHead(201).end(); return; } const x = site[q.url.replace('/apex/assets/data/', '')]; r.writeHead(x ? 200 : 404).end(x); }); await new Promise(done => server.listen(0, '127.0.0.1', done));
  const at = `http://127.0.0.1:${server.address().port}`, run = (...args) => new Promise(done => { let out = ''; const p = spawn(process.execPath, args, {cwd: root, env: {...process.env, APEX_PUBLISH_KEY: path.join(dir, 'key.json')}}); p.stdout.on('data', x => { out += x; }); p.stderr.on('data', x => { out += x; }); p.on('close', code => done({code, out})); });
  try {
    await mkdir(path.join(dir, 'assets/data/season'), {recursive: true}); await writeFile(path.join(dir, 'assets/data/season/index.json'), JSON.stringify({generated: '2026-11-15', entries: {[key]: {file: 'b'.repeat(24) + '.json.gz', saved_at: '2026-11-11T00:00:00Z'}}}));
    const pulled = await run('scripts/pull-data.mjs', '--to', dir, '--site', at, '--year', '2026'); assert.equal(pulled.code, 0, pulled.out);
    const index = JSON.parse(await readFile(path.join(dir, 'assets/data/season/index.json'), 'utf8')); assert.equal(index.entries[key].file, file); assert.equal(Object.keys(index.entries).length, 1); assert.deepEqual(await readFile(path.join(dir, 'assets/data/season', file)), body);
    // Every season: the damaged file is not taken, the index does not name it, and the command says it failed.
    assert.equal((await run('scripts/pull-data.mjs', '--to', dir, '--site', at)).code, 1); assert.equal(JSON.parse(await readFile(path.join(dir, 'assets/data/season/index.json'), 'utf8')).entries['/api/season?year=2025'], undefined);
    await run('scripts/publish-data.mjs', '--init-key'); site['season/index.json'] = JSON.stringify({generated: '2027-01-01', entries: {[key]: {file, saved_at: '2027-01-01T00:00:00Z'}}});
    const refused = await run('scripts/publish-data.mjs', '--site', at, '--skip-check'); assert.notEqual(refused.code, 0); assert.match(refused.out, /newer data than this folder/); assert.deepEqual(puts, []);
  } finally { server.close(); await rm(dir, {recursive: true, force: true}); }
});
