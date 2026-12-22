import test from 'node:test';
import assert from 'node:assert/strict';
import {ensurePackages, prepareCopy, pythonsHere, NEEDED} from '../lib/local-packages.mjs';

const machine = ({missing, uv = true, pip = true}) => { const calls = []; let left = [...missing]; return {calls, run: async (file, args) => {
  if (args[0] === '-c') return {ok: true, out: left.join(','), err: ''};
  if (args[0] !== '--version') calls.push([file, ...args].join(' '));
  if (args[0] === '--version') return {ok: uv, out: '', err: ''};
  if (file === 'uv') { if (uv && args.includes('requirements-live.txt')) left = []; return {ok: uv, out: '', err: uv ? '' : 'uv not found'}; }
  if (args[1] === 'pip' && args[2] === '--version') return {ok: pip, out: '', err: ''};
  if (args[1] === 'ensurepip') { pip = true; return {ok: true, out: '', err: ''}; }
  if (pip) left = []; return {ok: pip, out: '', err: ''};
}}; };
test('nothing is installed when every package is there', async () => {
  const m = machine({missing: []}); assert.deepEqual(await ensurePackages('.', {python: 'py', run: m.run}), {missing: [], installed: false}); assert.deepEqual(m.calls, []);
});
test('a missing live timing package is installed with uv, or with pip where uv is absent', async () => {
  assert.ok(NEEDED.includes('signalrcore'));
  const a = machine({missing: ['signalrcore']}); assert.equal((await ensurePackages('.', {python: 'py', run: a.run})).installed, true); assert.deepEqual(a.calls, ['uv pip install --python py -r requirements.txt', 'uv pip install --no-config --python py -r requirements-live.txt']);
  const b = machine({missing: ['signalrcore'], uv: false, pip: false}); assert.equal((await ensurePackages('.', {python: 'py', run: b.run, exists: () => false})).installed, true); assert.ok(b.calls.some(c => /ensurepip/.test(c)));
});
test('a new copy gets its environment, packages and build tools, and a ready one is left alone', async () => {
  const m = machine({missing: ['fastf1']}), have = new Set(); await prepareCopy('/copy', {python: '/copy/py', run: async (...a) => m.run(...a), exists: f => have.has(f) || /npm-cli/.test(f), say() {}});
  assert.ok(m.calls.some(c => /^uv venv --python 3\.12 \.venv$/.test(c))); assert.ok(m.calls.some(c => / ci --no-audit/.test(c)));
  const ready = machine({missing: []}); await prepareCopy('/copy', {python: '/copy/py', run: ready.run, exists: () => true, say() {}}); assert.deepEqual(ready.calls, []);
});
test('a PC with neither uv nor py on its path uses the Python uv keeps', () => {
  const list = folder => (/uv.python$/.test(folder) ? ['cpython-3.11.9-windows-x86_64-none', 'cpython-3.12-windows-x86_64-none', 'cpython-3.14-windows-x86_64-none', '.lock'] : /Programs.Python$/.test(folder) ? ['Python311', 'Launcher'] : []);
  assert.deepEqual(pythonsHere({list, windows: true, env: {APPDATA: 'C:\\R', LOCALAPPDATA: 'C:\\L'}}).slice(0, 3).map(x => x[0]), ['C:\\R\\uv\\python\\cpython-3.12-windows-x86_64-none\\python.exe', 'C:\\R\\uv\\python\\cpython-3.11.9-windows-x86_64-none\\python.exe', 'C:\\L\\Programs\\Python\\Python311\\python.exe']);
});
