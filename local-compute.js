/* Compute on this PC, from the published site. The site always shows what is already published or saved; anything not
   calculated yet is calculated by the compute service on the person's own PC (start-local.cmd or the installed
   launcher), which the page reaches at 127.0.0.1 once the person has chosen "Use this PC" in Compute settings.

   - Nothing on the PC is contacted until the person has chosen it (a public page reaching this PC needs the browser's
     local network permission, so other visitors are never asked).
   - After that, each visit checks the service quickly before the first data request (window.apexComputeReady), so
     requests go to the PC from the start. While a page uses it, a lease keeps the service from stopping.
   - The PC's address is the only setting: window.APEX_COMPUTE_ORIGIN is set while the service answers; session-state.js
     sends data requests there, live.js starts once it is set ('apex-compute' event). */
(() => {
  // The service's address; tests and a second service on another port can override it before this script runs.
  const COMPUTE = String(window.APEX_LOCAL_COMPUTE_ORIGIN || 'http://127.0.0.1:54123').replace(/\/$/, ''), KEY = 'apex-compute';
  const choice = value => { try { if (value) localStorage.setItem(KEY, value); return localStorage.getItem(KEY); } catch { return null; } };
  const panel = document.getElementById('computeSettings'), trigger = document.querySelector('[popovertarget="computeSettings"]');
  const $ = name => panel?.querySelector(`[data-compute-${name}]`);
  let watching = null, lease = null;

  function show(state, text) {
    if (!panel) return;
    panel.dataset.state = state;
    trigger?.setAttribute('data-compute', state);
    if (trigger) trigger.title = state === 'local' ? 'Compute: this PC' : 'Compute settings';
    $('status').textContent = text;
    $('use').hidden = state === 'local' || state === 'checking' || state === 'starting';
    $('start').hidden = state !== 'offline';
    $('off').hidden = !['local', 'offline', 'starting'].includes(state);
  }
  async function reachable(timeout = 1500) {
    try {
      const r = await fetch(COMPUTE + '/api/local-status', {signal: AbortSignal.timeout(timeout), credentials: 'omit'});
      const data = await r.json();
      return r.ok && data.mode === 'local' ? data : false;
    } catch { return false; }
  }
  // Which of the service's data revisions differ from this site's (snapshot policy: an accepted older one is not a
  // difference). A service started from an older checkout calculates differently and its live replay and timing code
  // lags the site, so it must be restarted from the deployed code; until then the site says so (Live shows it too).
  function outdated(status) {
    const site = {sourceRevision: window.APEX_SOURCE_VERSION, backendRevision: window.APEX_BACKEND_VERSION,
      measurementRevision: window.APEX_MEASUREMENT_VERSION};
    return Object.entries(site).filter(([key, expected]) => expected && status?.[key] && status[key] !== expected
      && !window.APEX_SNAPSHOT_COMPATIBILITY?.[key]?.includes(status[key])).map(([key]) => key);
  }
  function hold() {
    // A lease keeps an auto-stopping service running while this page is open; the stream ends it when the page closes.
    if (lease || typeof EventSource !== 'function') return;
    const id = crypto.randomUUID();
    fetch(COMPUTE + '/api/local-tab', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id, action: 'open'}), credentials: 'omit'})
      .then(() => { lease = new EventSource(COMPUTE + '/api/local-tab-stream?id=' + encodeURIComponent(id)); }).catch(() => {});
  }
  function connected(status) {
    window.APEX_COMPUTE_ORIGIN = COMPUTE;
    window.APEX_COMPUTE_OUTDATED = outdated(status).length > 0;
    show('local', window.APEX_COMPUTE_OUTDATED
      ? 'Compute on this PC is a different version from this site. Close it and run start-local.cmd from the latest checkout, so its calculations and Live match.'
      : 'Using this PC. Published data is shown first; anything not published yet is calculated on this PC and kept in its cache.');
    if (window.APEX_COMPUTE_OUTDATED) trigger?.setAttribute('data-compute', 'outdated');
    hold();
    window.dispatchEvent(new CustomEvent('apex-compute', {detail: COMPUTE}));
  }
  async function connect({quiet = false} = {}) {
    if (watching) return false;
    if (!quiet) show('checking', 'Looking for compute on this PC…');
    const status = await reachable();
    if (status) { connected(status); return true; }
    show('offline', 'Could not reach compute on this PC. Start it with the launcher or start-local.cmd. If compute is already running, allow local network access in the browser and retry.');
    return false;
  }

  if (!panel) { window.apexComputeReady = Promise.resolve(false); return; }
  show('off', 'Showing published data. To calculate sessions that are not published yet, run compute on your PC.');
  // The first data request waits for this check (at most 1.5 s), so it goes to the PC from the start.
  window.apexComputeReady = choice() === 'local' ? connect({quiet: true}) : Promise.resolve(false);

  $('use').addEventListener('click', () => { choice('local'); void connect(); });
  $('off').addEventListener('click', () => {
    choice('off');
    // Requests already made went to the PC; reloading starts again from published data only.
    location.reload();
  });
  $('start').addEventListener('click', () => {
    // The link opens the installed launcher (the browser asks first); then wait for the service to answer.
    const deadline = Date.now() + 120000;
    show('starting', 'Starting compute on this PC… approve the browser prompt if one appears.');
    const check = async () => {
      const status = await reachable();
      if (status) { watching = null; connected(status); return; }
      if (Date.now() < deadline) { watching = setTimeout(check, 1500); return; }
      watching = null;
      show('offline', 'Compute did not answer. If the launcher did not open, run start-local.cmd. If compute is running, check local network permission and choose Use this PC again.');
    };
    watching = setTimeout(check, 1500);
  });
})();
