// The laps of pre-season tests leave the package only when online storage holds every one of them.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {testingToStorage} from './prepare-deploy.mjs';

const folder = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'testing-')); fs.writeFileSync(path.join(dir, 'index.json'), '{"2026":[1]}'); for (const n of ['a', 'b', 'c']) fs.writeFileSync(path.join(dir, n + '.json.gz'), n); return dir; };
test('all stored: only the index stays, and it names them', async () => {
  const dir = folder(), asked = []; await testingToStorage(dir, 'https://site', async url => { asked.push(url); return {ok: true}; });
  const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'))); assert.deepEqual(fs.readdirSync(dir), ['index.json']); assert.deepEqual(index[2026], [1]);
  assert.deepEqual(Object.keys(index.files).sort(), ['a', 'b', 'c']); assert.ok(asked.every(u => /^https:\/\/site\/apex\/assets\/data\/local-telemetry\/[a-f0-9]{24}\.json\.gz$/.test(u)));
});
test('one missing, or no answer: nothing changes', async () => {
  for (const answer of [async url => ({ok: !url.includes('/2e7d')}), async () => { throw Error('offline'); }]) { const dir = folder(); await testingToStorage(dir, 'https://site', answer); assert.equal(fs.readdirSync(dir).length, 4); assert.equal(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'), '{"2026":[1]}'); }
});
