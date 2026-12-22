// The Python packages the compute service needs, put right before it starts: a package missing from .venv (live timing's
// signalrcore, say) is installed from requirements.txt. Nothing is touched when everything is there.
import {execFile} from 'node:child_process';
import {existsSync, readdirSync} from 'node:fs';
import {homedir} from 'node:os';
import path from 'node:path';

export const NEEDED = ['fastapi', 'uvicorn', 'fastf1', 'signalrcore', 'websockets', 'pdfplumber', 'scipy'];
const LOOK = `import importlib.util as u, sys; print(','.join(n for n in sys.argv[1:] if u.find_spec(n) is None))`;
const execute = (file, args, cwd) => new Promise(resolve => execFile(file, args, {cwd, windowsHide: true, encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 26},
  (error, stdout, stderr) => resolve({ok: !error, out: String(stdout || '').trim(), err: String(stderr || error?.message || '').trim()})));

export const pythonIn = root => process.env.APEX_PYTHON || path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');

/** uv, wherever its installer put it: a program started from Explorer may not have it on its path. */
async function findUv(run, root, exists = existsSync) {
  if ((await run('uv', ['--version'], root)).ok) return 'uv';
  const windows = process.platform === 'win32', name = windows ? 'uv.exe' : 'uv', local = process.env.LOCALAPPDATA || path.join(homedir(), 'AppData/Local');
  return [...['.local/bin', '.cargo/bin'].map(folder => path.join(homedir(), folder)), ...(windows ? [path.join(local, 'Microsoft/WinGet/Links'), path.join(local, 'Programs/uv')] : [])].map(folder => path.join(folder, name)).find(file => exists(file)) || 'uv';
}
/** Pythons already on this PC that can make the environment: those uv keeps, then the ones from python.org, then the path's. */
export function pythonsHere({list = folder => { try { return readdirSync(folder); } catch { return []; } }, windows = process.platform === 'win32', env = process.env} = {}) {
  if (!windows) return [['python3.12', []], ['python3', []]];
  const kept = path.win32.join(env.APPDATA || '', 'uv/python'), installed = path.win32.join(env.LOCALAPPDATA || '', 'Programs/Python'), fits = name => /(3\.1[12]\b|^Python31[12]$)/.test(name), newest = names => names.filter(fits).sort().reverse();
  return [...newest(list(kept)).map(name => [path.win32.join(kept, name, 'python.exe'), []]), ...newest(list(installed)).map(name => [path.win32.join(installed, name, 'python.exe'), []]), ['py', ['-3.12']], ['py', ['-3.11']], ['python', []]];
}
/** A new copy of the repository is made ready to run: its Python environment and the site's build tools. */
export async function prepareCopy(root, {run = execute, exists = existsSync, say = console.log, python = pythonIn(root)} = {}) {
  const must = (result, what) => { if (!result.ok) throw new Error(`${what} did not work: ${result.err.split('\n').at(-1)}`); };
  if (!exists(python)) {
    say('Making the Python environment.'); const made = await run(await findUv(run, root, exists), ['venv', '--python', '3.12', '.venv'], root);
    let last = made; for (const [file, args] of made.ok ? [] : pythonsHere()) { last = await run(file, [...args, '-m', 'venv', '.venv'], root); if (last.ok) break; }
    must(last, 'Making the Python environment');
  }
  say('Checking the Python packages. The first time takes a few minutes.'); const packages = await ensurePackages(root, {python, run, exists});
  if (packages.reason) throw new Error(`Python packages: ${packages.reason}`);
  if (!exists(path.join(root, 'node_modules', 'esbuild'))) {
    say('Installing the site’s build tools.'); const npm = ['../lib/node_modules/npm/bin/npm-cli.js', 'node_modules/npm/bin/npm-cli.js'].map(file => path.join(path.dirname(process.execPath), file)).find(file => exists(file));
    if (!npm) throw new Error('npm was not found beside Node.js.'); must(await run(process.execPath, [npm, 'ci', '--no-audit', '--no-fund'], root), 'Installing the build tools');
  }
  return packages;
}

/** {missing, installed, reason}: what was not there, and whether it is now. */
export async function ensurePackages(root, {python = pythonIn(root), run = execute, exists = existsSync} = {}) {
  const look = async () => { const r = await run(python, ['-c', LOOK, ...NEEDED], root); return r.ok ? r.out.split(',').filter(Boolean) : null; };
  const missing = await look();
  if (!missing) return {missing: [], installed: false, reason: 'Python did not answer'};
  if (!missing.length) return {missing, installed: false};
  // uv makes environments without pip, so uv is tried first; without it Python's own pip is added.
  const uv = await findUv(run, root, exists), files = ['requirements.txt', 'requirements-live.txt'];
  // The live client's packages are left out of the API's own environment (pyproject.toml), so they are asked for apart from it.
  let done = await run(uv, ['pip', 'install', '--python', python, '-r', files[0]], root);
  if (done.ok) done = await run(uv, ['pip', 'install', '--no-config', '--python', python, '-r', files[1]], root);
  else {
    if (!(await run(python, ['-m', 'pip', '--version'], root)).ok) await run(python, ['-m', 'ensurepip'], root);
    done = await run(python, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', files[0], '-r', files[1]], root);
  }
  const left = await look();
  return left && !left.length ? {missing, installed: true} : {missing: left || missing, installed: false, reason: done.err.split('\n').at(-1) || 'the install did not finish'};
}
