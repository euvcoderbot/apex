// Windows starting the timing service on session days: at sign-in and every quarter of an hour it asks (scripts/launch-local.mjs
// --session-day). Entries of this user only; nothing here needs an administrator.
import {execFileSync} from 'node:child_process';
import path from 'node:path';

const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', TASK = 'Apex Data session days';
const execute = (file, args) => execFileSync(file, args, {windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
const asks = root => `"${path.win32.join(root, '.venv/Scripts/pythonw.exe')}" "${path.win32.join(root, 'scripts/launch-local.py')}" "--session-day"`;

export function startOnSessionDays(root, run = execute) {
  run('schtasks.exe', ['/Create', '/F', '/TN', TASK, '/SC', 'MINUTE', '/MO', '15', '/TR', asks(root)]);
  run('reg.exe', ['add', RUN, '/v', 'ApexData', '/t', 'REG_SZ', '/d', asks(root), '/f']);
}
/** An installation from before session days started with Windows every time. It is changed over once, by the copy it belongs to. */
export function changeOver(root, run = execute) {
  let entry = ''; try { entry = run('reg.exe', ['query', RUN, '/v', 'ApexData']); } catch { return false; }
  if (!entry.includes('--background') || !entry.toLowerCase().includes(path.win32.join(root, 'scripts/launch-local.py').toLowerCase())) return false;
  startOnSessionDays(root, run); return true;
}
