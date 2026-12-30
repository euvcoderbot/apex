// A new season's calendar for the builders: the published one, else what the season's own results or its plan say.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {calendar} from '../lib/calendar.mjs';

import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('../assets/data', import.meta.url));
test('the published calendar goes first, without its tests', () => assert.deepEqual(calendar(2027, [{round: 1, name: 'A'}, {round: 0, name: 'T', testing: true}], root), [{round: 1, name: 'A'}]));
test('before it is published, the plan that ships with the site has every round', () => { const list = calendar(2027, null, root); assert.ok(list.length >= 20); assert.equal(list[0].round, 1); assert.ok(list[0].sessions.includes('Race')); });
test('nowhere: no rounds, no error', () => assert.deepEqual(calendar(2040, null, fs.mkdtempSync(path.join(os.tmpdir(), 'cal-'))), []));
