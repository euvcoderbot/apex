import test from 'node:test';
import assert from 'node:assert/strict';
import {ensurePackages, NEEDED} from '../lib/local-packages.mjs';

const machine = ({missing, uv = true, pip = true}) => { const calls = []; let left = [...missing]; return {calls, run: async (file, args) => {
  if (args[0] === '-c') return {ok: true, out: left.join(','), err: ''};
  calls.push([file, ...args].join(' '));
  if (file === 'uv') { if (uv) left = []; return {ok: uv, out: '', err: uv ? '' : 'uv not found'}; }
  if (args[1] === 'pip' && args[2] === '--version') return {ok: pip, out: '', err: ''};
  if (args[1] === 'ensurepip') { pip = true; return {ok: true, out: '', err: ''}; }
  if (pip) left = []; return {ok: pip, out: '', err: ''};
}}; };
test('nothing is installed when every package is there', async () => {
  const m = machine({missing: []}); assert.deepEqual(await ensurePackages('.', {python: 'py', run: m.run}), {missing: [], installed: false}); assert.deepEqual(m.calls, []);
});
test('a missing live timing package is installed with uv, or with pip where uv is absent', async () => {
  assert.ok(NEEDED.includes('signalrcore'));
  const a = machine({missing: ['signalrcore']}); assert.equal((await ensurePackages('.', {python: 'py', run: a.run})).installed, true); assert.match(a.calls[0], /^uv pip install --python py -r requirements\.txt$/);
  const b = machine({missing: ['signalrcore'], uv: false, pip: false}); assert.equal((await ensurePackages('.', {python: 'py', run: b.run})).installed, true); assert.ok(b.calls.some(c => /ensurepip/.test(c)));
});
