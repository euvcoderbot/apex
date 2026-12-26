// Compute on this PC: Nothing on the PC is contacted until the
// person has switched it on or opened Live, because the browser may ask for local network permission.
const ORIGIN = String(window.APEX_LOCAL_COMPUTE_ORIGIN || 'http://127.0.0.1:54123').replace(/\/$/, ''), KEY = 'apex-compute';
const saved = value => { try { if (value) localStorage.setItem(KEY, value); return localStorage.getItem(KEY); } catch { return null; } };
export const compute = {state: 'off'};
let lease = null, waiting = null;
const change = state => { compute.state = state; window.dispatchEvent(new CustomEvent('apex-compute-state', {detail: state})); };
async function status() {
  try {
    const r = await fetch(ORIGIN + '/api/local-status', {signal: AbortSignal.timeout(1500), credentials: 'omit'}), data = await r.json();
    return r.ok && data.mode === 'local' ? data : null;
  } catch { return null; }
}
function connected(data) {
  window.APEX_COMPUTE_ORIGIN = ORIGIN;
  const expected = {sourceRevision: window.APEX_SOURCE_VERSION, backendRevision: window.APEX_BACKEND_VERSION, measurementRevision: window.APEX_MEASUREMENT_VERSION};
  const old = Object.entries(expected).some(([k, v]) => v && data[k] && data[k] !== v && !window.APEX_SNAPSHOT_COMPATIBILITY?.[k]?.includes(data[k]));
  if (!lease && typeof EventSource === 'function') {
    const id = crypto.randomUUID();
    fetch(ORIGIN + '/api/local-tab', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id, action: 'open'}), credentials: 'omit'})
      .then(() => { lease = new EventSource(ORIGIN + '/api/local-tab-stream?id=' + encodeURIComponent(id)); }).catch(() => {});
  }
  change(old ? 'outdated' : 'local');
}
export async function useThisPC() {
  saved('local'); change('checking');
  const data = await status();
  if (data) connected(data); else change('offline');
  return Boolean(data);
}
/** Whether this browser has anything to do with a PC that runs the service: it was switched on or off here before, or the site itself is open on that PC.
 *  A visitor's own computer is never contacted: there is nothing on it to find, and the browser would ask him for access to his network. */
export const knownPC = () => Boolean(window.APEX_LOCAL_MODE || window.APEX_COMPUTE_ORIGIN || saved() || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname));
/** Live looks for the service unasked where there may be one. Its address, or null. */
export async function findPC() {
  if (window.APEX_COMPUTE_ORIGIN) return window.APEX_COMPUTE_ORIGIN; const data = await status(); if (!data) return null;
  if (saved() === 'off') return ORIGIN; saved('local'); connected(data); return ORIGIN;
}
export function stopUsingPC() { saved('off'); location.reload(); }
/** Called after the launcher link opens: waits up to two minutes for the service to answer. */
export function waitForLauncher() {
  const until = Date.now() + 120000; change('starting'); clearTimeout(waiting);
  const look = async () => { const data = await status(); if (data) { saved('local'); connected(data); } else if (Date.now() < until) waiting = setTimeout(look, 1500); else change('offline'); };
  waiting = setTimeout(look, 1500);
}
window.apexComputeReady = saved() === 'local' ? useThisPC() : Promise.resolve(false);
