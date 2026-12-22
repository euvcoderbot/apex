// The Python packages the compute service needs, put right before it starts: a package missing from .venv (live timing's
// signalrcore, say) is installed from requirements.txt. Nothing is touched when everything is there.
import {execFile} from 'node:child_process';
import path from 'node:path';

export const NEEDED = ['fastapi', 'uvicorn', 'fastf1', 'signalrcore', 'websockets', 'pdfplumber', 'scipy'];
const LOOK = `import importlib.util as u, sys; print(','.join(n for n in sys.argv[1:] if u.find_spec(n) is None))`;
const execute = (file, args, cwd) => new Promise(resolve => execFile(file, args, {cwd, windowsHide: true, encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 26},
  (error, stdout, stderr) => resolve({ok: !error, out: String(stdout || '').trim(), err: String(stderr || error?.message || '').trim()})));

export const pythonIn = root => process.env.APEX_PYTHON || path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');

/** {missing, installed, reason}: what was not there, and whether it is now. */
export async function ensurePackages(root, {python = pythonIn(root), run = execute} = {}) {
  const look = async () => { const r = await run(python, ['-c', LOOK, ...NEEDED], root); return r.ok ? r.out.split(',').filter(Boolean) : null; };
  const missing = await look();
  if (!missing) return {missing: [], installed: false, reason: 'Python did not answer'};
  if (!missing.length) return {missing, installed: false};
  // uv makes environments without pip, so uv is tried first; without it Python's own pip is added.
  let done = await run('uv', ['pip', 'install', '--python', python, '-r', 'requirements.txt'], root);
  if (!done.ok) {
    if (!(await run(python, ['-m', 'pip', '--version'], root)).ok) await run(python, ['-m', 'ensurepip'], root);
    done = await run(python, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', 'requirements.txt'], root);
  }
  const left = await look();
  return left && !left.length ? {missing, installed: true} : {missing: left || missing, installed: false, reason: done.err.split('\n').at(-1) || 'the install did not finish'};
}
