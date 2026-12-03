import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {calculationRevisionBytes, pythonLogic, withoutHttpOnlyHandlers} from '../lib/calculation-revision.mjs';

const hash = (file, text) => createHash('sha256').update(calculationRevisionBytes(file, Buffer.from(text))).digest('hex');

test('comments, blank lines and line endings never change a calculation identity; code and strings do', () => {
  const base = 'def f(x):\n    return x * 1.01  # within 1%\n';
  assert.equal(hash('performance.py', base), hash('performance.py', '# Pace window\n\ndef f(x):\n\n    return x * 1.01\r\n'));
  assert.notEqual(hash('performance.py', base), hash('performance.py', base.replace('1.01', '1.02')));
  // A # inside a string is data, and blank lines inside a triple-quoted string are kept.
  assert.equal(pythonLogic("s = 'a # b'  # note\n"), "s = 'a # b'\n");
  assert.equal(pythonLogic('t = """one\n\n# two"""\n'), 't = """one\n\n# two"""\n');
  assert.equal(pythonLogic("u = f\"{x!r}\" + r'\\'#'\n"), "u = f\"{x!r}\" + r'\\'#'\n");
});

test('server.py HTTP-only handlers are left out; data endpoints are not', () => {
  const server = '@app.get("/api/health")\ndef health():\n    return {"ok": True}\n\n@app.get("/api/session")\ndef session_data():\n    return load()\n';
  assert.equal(withoutHttpOnlyHandlers(server), '@app.get("/api/session")\ndef session_data():\n    return load()\n');
  assert.equal(hash('server.py', server), hash('server.py', server.replace('{"ok": True}', '{"status": "ok"}')));
  assert.notEqual(hash('server.py', server), hash('server.py', server.replace('return load()', 'return load(fresh=True)')));
  assert.notEqual(hash('session_loader.py', server), hash('session_loader.py', server.replace('{"ok": True}', '{"status": "ok"}')),
    'only server.py has HTTP-only handlers');
});

test('the build hashes calculation files by their logic, and every real server.py handler named still exists', () => {
  const build = readFileSync('scripts/sync-static.mjs', 'utf8');
  assert.match(build, /calculationFiles\)revision\.update\(file\)\.update\(calculationRevisionBytes/);
  const server = readFileSync('server.py', 'utf8');
  for (const name of ['health', 'prevent_stale_local_assets', 'unexpected_error', 'frontend_index']) assert.match(server, new RegExp(`def ${name}\\(`));
});
