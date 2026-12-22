// Starts compute on this PC on the deployed code. Before each start the checkout is fast-forwarded to the branch it tracks
// (lib/local-update.mjs: never with local edits or a diverged branch), then scripts/serve-local.mjs runs the service. When the
// service stops for an update (code 75, new code deployed while no page was using it) it is updated and started again.
// APEX_LOCAL_NO_UPDATE=1 runs the checkout as it is; APEX_LOCAL_SERVE=1 runs the service directly, without this supervisor.
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {updateCheckout} from '../lib/local-update.mjs';
import {ensurePackages} from '../lib/local-packages.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serve = path.join(root, 'scripts/serve-local.mjs'), RESTART_FOR_UPDATE = 75;

if (process.env.APEX_LOCAL_SERVE === '1') {
  await import('./serve-local.mjs');
} else {
  let child = null, stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
    try { process.on(signal, () => { stopping = true; child?.kill(signal === 'SIGBREAK' ? 'SIGTERM' : signal); }); } catch {}
  }
  for (;;) {
    if (process.env.APEX_LOCAL_NO_UPDATE !== '1') {
      const result = await updateCheckout(root).catch(error => ({updated: false, reason: error.message}));
      console.log(result.updated
        ? `Updated to the deployed code: ${result.from} → ${result.to} (${result.commits} new commit${result.commits === 1 ? '' : 's'} on ${result.upstream}).`
        : `Code: ${result.reason}.`);
    }
    const packages = await ensurePackages(root).catch(error => ({missing: [], reason: error.message}));
    if (packages.installed) console.log(`Installed missing Python packages: ${packages.missing.join(', ')}.`);
    else if (packages.reason) console.log(`Python packages: ${packages.missing.length ? 'missing ' + packages.missing.join(', ') + '; ' : ''}${packages.reason}.`);
    child = spawn(process.execPath, [serve], {cwd: root, stdio: 'inherit', windowsHide: true, env: {...process.env, APEX_LOCAL_SUPERVISED: '1'}});
    const code = await new Promise(resolve => { child.once('exit', (c, s) => resolve(c ?? (s ? 1 : 0))); child.once('error', () => resolve(1)); });
    child = null;
    if (code !== RESTART_FOR_UPDATE || stopping) { process.exitCode = code; break; }
    console.log('Restarting compute on the updated code…');
  }
}
