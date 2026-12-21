// Compute on this PC follows the deployed branch: fast-forward only, never over local edits or a diverged branch.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {updateCheckout, upstreamAhead} from '../lib/local-update.mjs';

const git = (cwd, ...args) => execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'apex-update-'));
  const origin = path.join(dir, 'origin.git'), dev = path.join(dir, 'dev'), pc = path.join(dir, 'pc');
  git(dir, 'init', '--bare', '-b', 'deploy', origin);
  git(dir, 'clone', '-q', origin, dev);
  for (const repo of [dev]) { git(repo, 'config', 'user.email', 't@t'); git(repo, 'config', 'user.name', 't'); }
  mkdirSync(path.join(dev, 'lib'));
  writeFileSync(path.join(dev, 'server.py'), 'v1\n'); writeFileSync(path.join(dev, 'lib/cache-revision.mjs'), 'a\n');
  git(dev, 'checkout', '-q', '-b', 'deploy'); git(dev, 'add', '.'); git(dev, 'commit', '-qm', 'one'); git(dev, 'push', '-q', '-u', 'origin', 'deploy');
  git(dir, 'clone', '-q', '-b', 'deploy', origin, pc); git(pc, 'config', 'user.email', 't@t'); git(pc, 'config', 'user.name', 't');
  const deploy = text => { writeFileSync(path.join(dev, 'server.py'), text); git(dev, 'commit', '-qam', text.trim()); git(dev, 'push', '-q'); };
  return {dir, pc, deploy};
}

test('a checkout behind its deploy branch is fast-forwarded', async () => {
  const {dir, pc, deploy} = setup();
  try {
    assert.equal((await updateCheckout(pc)).updated, false);
    deploy('v2\n'); deploy('v3\n');
    assert.equal((await upstreamAhead(pc)).ahead, 2);
    const result = await updateCheckout(pc);
    assert.equal(result.updated, true); assert.equal(result.commits, 2);
    assert.equal(readFileSync(path.join(pc, 'server.py'), 'utf8').replaceAll('\r\n', '\n'), 'v3\n');
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('the regenerated cache revision does not block an update; a real local edit does', async () => {
  const {dir, pc, deploy} = setup();
  try {
    deploy('v2\n');
    writeFileSync(path.join(pc, 'lib/cache-revision.mjs'), 'regenerated\n');
    assert.equal((await updateCheckout(pc)).updated, true);
    deploy('v3\n');
    writeFileSync(path.join(pc, 'server.py'), 'my edit\n');
    const blocked = await updateCheckout(pc);
    assert.equal(blocked.updated, false); assert.match(blocked.reason, /local changes in server\.py/);
    assert.equal(readFileSync(path.join(pc, 'server.py'), 'utf8'), 'my edit\n', 'local edits are never touched');
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('a branch with its own commits that has diverged is left alone', async () => {
  const {dir, pc, deploy} = setup();
  try {
    deploy('v2\n');
    writeFileSync(path.join(pc, 'notes.txt'), 'x\n'); git(pc, 'add', 'notes.txt'); git(pc, 'commit', '-qm', 'local');
    const result = await updateCheckout(pc);
    assert.equal(result.updated, false); assert.match(result.reason, /diverged/);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('the launcher runs the service through the update supervisor', () => {
  const start = readFileSync('scripts/start-local.mjs', 'utf8'), serve = readFileSync('scripts/serve-local.mjs', 'utf8');
  assert.match(start, /updateCheckout\(root\)/); assert.match(start, /RESTART_FOR_UPDATE = 75/);
  assert.match(serve, /tabs\.state\(\)\.activeTabs>0/, 'restarts only while no page uses compute');
  assert.match(serve, /close\(RESTART_FOR_UPDATE\)/);
});
