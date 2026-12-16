/* Live timing view: needs compute on this PC. The page talks to the PC's live service (/api/live/*), which reads F1's
   live feed with the user's own F1 TV sign-in, or replays a cached session through the same pipeline. On the published
   site it starts once the person has connected their PC (local-compute.js); before that it does nothing. All
   data-derived text is set with textContent. */
(() => {
  if (!window.APEX_LOCAL_MODE && !window.APEX_COMPUTE_ORIGIN) {
    // Not connected yet: run this script again once the PC's compute answers.
    const src = document.currentScript?.src;
    if (src) addEventListener('apex-compute', () => { const again = document.createElement('script'); again.src = src; document.body.append(again); }, {once: true});
    return;
  }
  if (window.ApexLive) return;
  // The PC's compute service, or this page's own origin when the PC serves it.
  const base = String(window.APEX_COMPUTE_ORIGIN || '').replace(/\/$/, '');
  // The email and password form only appears on a page this PC serves; elsewhere sign-in happens on Formula 1's own page.
  const passwordSignin = !base;
  const assetVersion = document.currentScript?.src.match(/\?v=[^&#]+/)?.[0] || '';
  // Its stylesheet ships separately (the published page never loads it), with this script's version.
  {
    for (const sheet of ['live.css', 'live-linear.css']) {
      const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = sheet + assetVersion;
      document.head.append(link);
    }
  }
  const $ = (scope, name) => scope.querySelector(`[data-live="${name}"]`);
  const SPEEDS = [1, 2, 5, 10, 30, 60];
  // Compound letters with the site's one set of tyre colours (chart-kit.js), as Session analysis and Season draw them.
  const TYRES = Object.fromEntries(['SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE', 'WET'].map(c => [c, [c[0], globalThis.ApexChartKit.tyreColour(c)]]));
  const FLAGS = {'2': 'yellow', '4': 'sc', '5': 'red', '6': 'vsc', '7': 'vsc'};
  let page, button, stream, statusTimer, active = false;
  let streamOffline = false, startBusy = false, feedVersion = 0;
  let connectionError = '', authHelp = '', outlineRequest = null, statusError = '';
  let backfillRequest = null, archiveTimer = null;
  let replayChange = null, replayQueued = null, replayPreview = null, replayTarget = null;
  let state = null, source = null, outline = null, telemetry = {}, bounds = null;
  const chosen = [];
  let lapLists = {}, compareTraces = [], lapsFetchedAt = 0, compareKey = '', currentLaps = null;
  let compareRequest = null, compareRetryAt = 0, compareRetryTimer = null;
  // The laps being compared: [{driver, lap}] where lap is 'latest', 'fastest', 'last' or a lap number. The first is the reference.
  let picks = [];
  const MAX_PICKS = 4;
  let drawQueued = false;

  const api = (path, options = {}) => fetch(base + '/api/live/' + path, {cache: 'no-store', signal: AbortSignal.timeout(15000), ...options}).then(async r => {
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(body.detail || `Live service error ${r.status}`), {status: r.status});
    return body;
  });
  const post = (path, body) => api(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body || {})});
  const el = (tag, cls, text) => { const node = document.createElement(tag); if (cls) node.className = cls; if (text != null) node.textContent = text; return node; };
  const colour = driver => (driver.color && (window.apexTeamColour?.(driver.color) || driver.color)) || '#8e8e93';

  // ---------- page ----------
  function build() {
    page = document.createElement('section');
    page.id = 'liveTiming'; page.className = 'live-page'; page.hidden = true; page.tabIndex = -1;
    page.setAttribute('aria-label', 'Live timing');
    // Static authored markup only.
    page.innerHTML = `
      <header class="live-head">
        <div class="live-title"><h1 data-live="title">Live timing</h1><p data-live="subtitle">Connect to Formula 1 timing or choose a saved replay.</p></div>
        <div class="live-meta">
          <span class="live-badge" data-live="badge" role="status">Ready to connect</span>
          <span class="live-chip" data-live="lap" hidden></span>
          <span class="live-chip" data-live="clock" hidden></span>
        </div>
      </header>
      <div class="live-flag" data-live="flag" role="status" aria-live="polite" hidden></div>
      <section class="live-source" aria-label="Data source">
        <div class="live-source-row">
          <div class="live-source-group live-connect" role="group" aria-label="Live">
            <button type="button" class="live-button live-primary" data-live="connect" data-ui-primary>Connect</button>
            <button type="button" class="live-button" data-live="retry" hidden>Retry connection</button>
            <button type="button" class="live-button" data-live="account" aria-expanded="false" aria-controls="liveAccount">F1 TV account</button>
          </div>
          <div class="live-source-group live-source-actions">
            <button type="button" class="live-button" data-live="stop" hidden>Close replay</button>
            <button type="button" class="live-button" data-live="replaySettings" aria-expanded="false" aria-controls="liveReplaySettings">Replay</button>
          </div>
        </div>
        <div class="live-source-group live-account" id="liveAccount" hidden>
            <span class="live-auth" data-live="auth"></span>
            <button type="button" class="live-button" data-live="signin" aria-expanded="false" aria-controls="liveSignin">Sign in to F1 TV</button>
            <button type="button" class="live-button live-quiet" data-live="signout" hidden>Sign out</button>
          </div>
        <div id="liveReplaySettings" class="live-replay" role="group" aria-label="Replay settings" hidden>
          <div class="live-replay-fields">
            <div class="control-field">
              <label for="liveReplaySeason">Season</label>
              <div class="select-shell"><select id="liveReplaySeason" data-live="replaySeason" disabled></select></div>
            </div>
            <div class="control-field">
              <label for="liveReplayEvent">Grand Prix</label>
              <div class="select-shell"><select id="liveReplayEvent" data-live="replayEvent" disabled></select></div>
            </div>
            <div class="control-field">
              <label for="liveReplay">Session</label>
              <div class="select-shell"><select id="liveReplay" data-live="replay" disabled></select></div>
            </div>
          </div>
          <div class="live-replay-actions">
            <label class="live-from">Start at <input data-live="from" type="number" min="0" step="5" value="0" inputmode="numeric" aria-label="Start minutes into the session"> min</label>
            <select id="liveStartSpeed" data-live="startSpeed" aria-label="Starting replay speed"></select>
            <button type="button" class="live-button" data-live="play" data-ui-primary disabled>Play replay</button>
          </div>
          <small class="live-help" data-live="replayHelp" role="status" hidden></small>
        </div>
        <form id="liveSignin" class="live-signin" data-live="signinForm" hidden>
          <label>F1 TV email <input name="email" type="email" autocomplete="username" required></label>
          <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
          <button type="submit" class="live-button live-primary">Sign in</button>
          <button type="button" class="live-button" data-live="signinCancel">Cancel</button>
          <span class="live-signin-or">or</span>
          <button type="button" class="live-button" data-live="signinBrowser">Sign in with browser</button>
          <p class="live-signin-note">Email and password go only to the local app on this PC, which passes them to FastF1's sign-in with Formula 1; only the resulting token is kept. If Formula 1 rejects them, use Sign in with browser: you sign in on Formula 1's own page, and FastF1's Companion browser add-on (offered on that page the first time) hands the sign-in to this PC.</p>
          <p class="live-signin-note" data-live="browserWaiting" hidden>Waiting for the browser sign-in… finish it in the tab that opened. <a data-live="browserLink" target="_blank" rel="noopener">Open the sign-in page again</a></p>
          <p class="live-signin-error" data-live="signinError" role="alert" hidden></p>
        </form>
        <p class="live-help" data-live="help" role="status" hidden></p>
        <p class="live-help live-recording" data-live="recordingNote" role="status" hidden></p>
        <div class="live-seek" data-live="seek" hidden>
          <button type="button" class="live-button" data-live="pause">Pause</button>
          <button type="button" class="live-button" data-live="rewind" aria-label="Back 30 seconds">−30 s</button>
          <input class="live-progress" data-live="progress" type="range" min="0" max="0" step="any" value="0" aria-label="Replay position">
          <button type="button" class="live-button" data-live="forward" aria-label="Forward 30 seconds">+30 s</button>
          <span class="live-clock"><span data-live="transportStatus"></span><output data-live="elapsed" class="live-elapsed"></output></span>
          <select data-live="jumpLap" aria-label="Jump to a lap"></select>
          <select id="liveSpeed" data-live="speed" aria-label="Replay speed"></select>
        </div>
      </section>
      <div class="replay-events" data-live="events" hidden>
        <button type="button" class="live-button" data-live="priorEvent">Previous event</button>
        <div data-live="markers" class="replay-marks"></div>
        <button type="button" class="live-button" data-live="nextEvent">Next event</button>
        <select data-live="eventList" aria-label="Go to an event"></select>
      </div>
      <nav class="live-tower-mode live-workspace-nav" aria-label="Live workspace" data-ui-group="segments">
        <button type="button" data-live-workspace="timing" aria-pressed="true">Timing</button>
        <button type="button" data-live-workspace="laps" aria-pressed="false">Compare</button>
        <button type="button" data-live-workspace="strategy" data-live="sessionView" aria-pressed="false">Race</button>
      </nav>
      <div class="live-grid" data-workspace="timing">
        <div class="live-col live-col-main">
          <section class="dashboard-card live-tower" aria-label="Timing tower">
            <div class="live-card-head"><h2>Timing tower</h2><div class="live-tower-mode" data-ui-group="segments" role="group" aria-label="Sector times"><button type="button" data-live="towerLive" aria-pressed="true">Current sectors</button><button type="button" data-live="towerBest" aria-pressed="false">Best sectors</button></div></div>
            <div class="live-table-wrap" tabindex="0" role="region" aria-label="Timing columns"><table class="live-table">
              <thead><tr><th scope="col">P</th><th scope="col">Driver</th><th scope="col">Best lap</th><th scope="col">Gap</th><th scope="col" title="Gap to the car ahead">Interval</th><th scope="col">Last</th><th scope="col">S1</th><th scope="col">S2</th><th scope="col">S3</th><th scope="col">Tyre</th><th scope="col">Pit</th></tr></thead>
              <tbody data-live="tower"><tr><td colspan="11" class="live-empty">Waiting for timing data.</td></tr></tbody>
            </table></div>
          </section>
        <section class="dashboard-card live-engineer" data-live="engineer" aria-label="Race strategy">
          <div class="live-card-head"><h2 data-live="engineerTitle">Race strategy</h2></div>
          <p class="live-empty" data-live="strategyEmpty">Strategy becomes available once race timing arrives.</p>
          <div class="live-engineer-tiles" data-live="engineerTiles"></div>
          <div class="live-table-wrap" tabindex="0" role="region" aria-label="Strategy columns" hidden><table class="live-table live-engineer-table">
            <thead><tr><th scope="col" class="num">P</th><th scope="col">Driver</th><th scope="col">Tyre</th><th scope="col" class="num">Stops</th><th scope="col" class="num">Recent pace</th><th scope="col" class="num">Gap per lap</th><th scope="col" class="num">Rejoin</th></tr></thead>
            <tbody data-live="engineerRows"></tbody>
          </table></div>
          <div class="live-session-body" data-live="sessionBody" hidden></div>
          <div class="live-race-charts" data-live="raceCharts" hidden>
            <section class="live-gap-chart" aria-label="Gap to the leader by lap"><h3>Gap to the leader</h3><div data-live="gapChart"></div>
              <p class="live-gap-readout" data-live="gapReadout" aria-live="polite"></p></section>
            <section class="live-stints" aria-label="Tyre stints"><h3>Tyre stints</h3><div data-live="stints"></div></section>
          </div>
          <p class="live-note explanation-only">Pace: mean of the last three clean laps. Gap per lap: seconds against the leader over the same laps (negative is catching). Rejoin: where the car would return, from the pit loss measured at this race's stops (in-lap plus out-lap minus two clean laps).</p>
        </section>
        <section class="dashboard-card live-compare" aria-label="Compare completed laps">
          <div class="live-card-head">
            <div class="live-card-title"><h2>Lap comparison</h2><small data-live="lapsNote" role="status"></small></div>
            <div class="live-card-actions">
              <button type="button" class="live-button" data-live="followTop" aria-pressed="false" title="Always compare the two fastest laps of the session">Follow top two</button>
              <button type="button" class="live-button" data-live="sessionAnalysis" hidden>Open in Session analysis</button>
            </div>
          </div>
          <div class="live-lapchart" data-live="lapChart">
            <div class="live-chart-drivers" data-live="chartDrivers" role="group" aria-label="Fastest laps to compare"></div>
          </div>
          <div class="comparison-tray live-comparison-tray" aria-label="Loaded comparison laps">
            <div class="live-lap-chips loaded-laps" data-live="lapChips" role="list" aria-label="Laps being compared"></div>
          </div>
          <div class="live-sector-table" data-live="sectorTable"></div>
          <p class="live-note" data-live="traceStatus" role="status" hidden></p>
          <div class="live-new-best" data-live="newBest" role="status" hidden><span data-live="newBestText"></span><button type="button" class="live-button" data-live="newBestCompare">Compare</button><button type="button" class="live-new-best-close" data-live="newBestClose" aria-label="Dismiss">×</button></div>
          <div class="live-lap-picker" id="liveLapPicker" data-live="lapPicker" popover="auto" aria-label="Choose a lap">
            <div class="live-picker-head"><strong data-live="pickerTitle">Add a lap</strong><button type="button" class="live-picker-close" data-live="pickerClose" aria-label="Close">×</button></div>
            <div class="live-picker-drivers" data-live="pickerDrivers" role="group" aria-label="Driver"></div>
            <div class="live-picker-laps" data-live="pickerLaps" role="group" aria-label="Lap"></div>
          </div>
          <div class="live-charts" data-live="compareCharts" role="region" aria-label="Completed lap telemetry"></div>
        </section>
        </div>
        <div class="live-col live-col-side">
          <section class="dashboard-card live-map-card" aria-label="Track map">
            <div class="live-card-head"><h2>Track</h2><small data-live="mapnote">Waiting for car positions</small></div>
            <canvas data-live="map" hidden role="img" aria-label="Car positions on track"></canvas>
          </section>
          <section class="dashboard-card live-side" aria-label="Race control and weather">
            <div class="live-card-head" data-live="weatherHead" hidden><h2>Conditions</h2></div>
            <dl class="live-weather" data-live="weather"></dl>
            <div class="live-card-head"><h2>Race control</h2></div>
            <ol class="live-rc" data-live="rc"><li class="live-empty">No messages yet.</li></ol>
          </section>
        </div>
      </div>`;
    const anchor = document.getElementById('carPerformance');
    (anchor || document.querySelector('main#top')).after(page);
    const speed = $(page, 'speed');
    for (const select of [speed, $(page, 'startSpeed')]) {
      for (const value of SPEEDS) select.append(new Option(value + '×', value, value === 10, value === 10));
    }
    $(page, 'connect').addEventListener('click', () => start({mode: 'live'}));
    $(page, 'retry').addEventListener('click', () => { connectionError = ''; statusError = ''; connect(); void refreshStatus(); });
    $(page, 'account').addEventListener('click', event => {
      const account = page.querySelector('#liveAccount');
      account.hidden = !account.hidden;
      event.currentTarget.setAttribute('aria-expanded', String(!account.hidden));
      if (account.hidden) showSignin(false);
    });
    $(page, 'signin').addEventListener('click', () => showSignin($(page, 'signinForm').hidden));
    $(page, 'signinCancel').addEventListener('click', () => showSignin(false));
    $(page, 'signinBrowser').addEventListener('click', signInWithBrowser);
    $(page, 'signinForm').addEventListener('submit', submitSignin);
    $(page, 'signout').addEventListener('click', signOut);
    $(page, 'replaySettings').addEventListener('click', () => setReplaySettings(page.querySelector('#liveReplaySettings').hidden));
    // The event list: every event, readable, for keyboards and for markers too close together to pick on the strip.
    $(page, 'eventList').addEventListener('change', event => {
      const at = Number(event.target.value);
      if (Number.isFinite(at)) seekTo(at);
      event.target.value = 'none'; window.syncSelectUI?.(event.target);
    });
    $(page, 'replaySeason').addEventListener('change', event => {
      pickYear = event.target.value; pickEvent = ''; replayChoice = ''; renderReplayPicker(); syncSource();
    });
    $(page, 'replayEvent').addEventListener('change', event => {
      pickEvent = event.target.value; replayChoice = ''; renderReplayPicker(); syncSource();
    });
    $(page, 'replay').addEventListener('change', event => {
      replayChoice = event.target.value.startsWith('unavailable:') ? '' : event.target.value; renderReplayPicker(); syncSource();
    });
    $(page, 'play').addEventListener('click', () => {
      const path = replayChoice; if (!path) return;
      replayChoice = path;
      const playing = source?.kind === 'replay' && source.running;
      start({mode: 'replay', path, speed: playing ? Number(source.speed) || 10 : Number($(page, 'startSpeed').value), start: Math.max(0, Number($(page, 'from').value) || 0) * 60});
    });
    $(page, 'stop').addEventListener('click', async () => {
      if (startBusy || replayChange) return;
      startBusy = true;
      syncSource();
      try {
        const stopped = await post('stop');
        replayChoice = ''; pickYear = ''; pickEvent = '';   // back to the newest playable session
        state = null; outline = null; telemetry = {}; bounds = null; currentLaps = null;
        resetLapComparison();
        applyStatus(stopped);
        if (active) connect();
        render();
      }
      catch (error) { showError(error); }
      finally { startBusy = false; syncSource(); }
    });
    $(page, 'speed').value = '10';
    const cursor = () => replayQueued?.position ?? replayTarget?.start ?? source?.position ?? 0;
    const seekTo = seconds => controlReplay({position: seconds});
    $(page,'events').onclick=e=>{
      const target=e.target.closest('button[data-at]');
      if(target)seekTo(+target.dataset.at);
    };
    const progress = $(page, 'progress');
    // While the thumb is held the bar shows where it is, not the playing position underneath it.
    progress.addEventListener('pointerdown', () => { replayPreview = Number(progress.value); });
    progress.addEventListener('input', () => {
      replayPreview = Number(progress.value);
      syncSource();
    });
    progress.addEventListener('change', () => {
      const position = Number(progress.value);
      replayPreview = null;
      seekTo(position);
    });
    const release = () => setTimeout(() => { if (replayPreview != null) { replayPreview = null; syncSource(); } }, 60);
    progress.addEventListener('pointerup', release);
    progress.addEventListener('pointercancel', release);
    speed.addEventListener('change', () => controlReplay({speed: Number(speed.value)}));
    $(page, 'pause').addEventListener('click', () => controlReplay({paused: !(replayQueued?.paused ?? source?.paused)}));
    $(page, 'rewind').addEventListener('click', () => seekTo(cursor() - 30));
    $(page, 'forward').addEventListener('click', () => seekTo(cursor() + 30));
    $(page, 'progress').addEventListener('keydown', event => {
      const step = {ArrowRight: 60, ArrowLeft: -60, PageUp: 300, PageDown: -300}[event.key];
      if (step || event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        seekTo(event.key === 'Home' ? 0 : event.key === 'End' ? source?.duration : cursor() + step);
      }
    });
    $(page, 'jumpLap').addEventListener('change', event => { const at = Number(event.target.value); if (Number.isFinite(at)) seekTo(at); event.target.value = 'none'; window.syncSelectUI?.(event.target); });
    $(page, 'tower').addEventListener('click', event => {
      const row = event.target.closest('tr[data-number]'); if (!row) return;
      const best = event.target.closest('[data-compare-best]');
      if (best) { if (best.getAttribute('aria-disabled') !== 'true') compareBest(row.dataset.number); return; }
      toggleDriver(row.dataset.number);
    });
    $(page, 'tower').addEventListener('keydown', event => {
      if (event.target.closest('button')) return;
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const row = event.target.closest('tr[data-number]'); if (!row) return;
      event.preventDefault(); toggleDriver(row.dataset.number);
    });
    new ResizeObserver(() => queueDraw()).observe(page);
    $(page, 'sessionAnalysis').addEventListener('click', openSessionAnalysis);
    $(page, 'followTop').setAttribute('aria-pressed', String(followTop));
    $(page, 'followTop').addEventListener('click', () => setFollowTop(!followTop));
    $(page, 'newBestCompare').addEventListener('click', compareNewBest);
    $(page, 'newBestClose').addEventListener('click', () => { newBest = null; renderNewBest(); });
    // Sector columns: the current lap's sectors (with mini-sectors), or each driver's best sectors of the session.
    for (const [name, best] of [['towerLive', false], ['towerBest', true]]) $(page, name).addEventListener('click', () => {
      towerBest = best; $(page, 'towerLive').setAttribute('aria-pressed', String(!best)); $(page, 'towerBest').setAttribute('aria-pressed', String(best)); renderTower();
    });
    for (const button of page.querySelectorAll('[data-live-workspace]')) {
      button.addEventListener('click', () => showWorkspace(button.dataset.liveWorkspace));
    }
    $(page, 'pickerClose').addEventListener('click', closePicker);
    $(page, 'lapPicker').addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); closePicker(); }
    });
    $(page, 'lapChips').addEventListener('click', event => {
      const reference = event.target.closest('[data-reference]');
      if (reference) {
        const [pick] = picks.splice(Number(reference.dataset.reference), 1);
        if (pick) {
          picks.unshift(pick);
          renderChips(); loadCompare(); renderLapChart();
          $(page, 'lapChips').querySelector('[data-pick="0"]')?.focus({preventScroll: true});
        }
        return;
      }
      const remove = event.target.closest('[data-remove]');
      if (remove) { picks.splice(Number(remove.dataset.remove), 1); renderChips(); loadCompare(); renderLapChart(); return; }
      const chip = event.target.closest('[data-pick]');
      if (chip) openPicker(chip, chip.dataset.pick === 'add' ? null : Number(chip.dataset.pick));
    });
  }

  function showWorkspace(name) {
    page.querySelector('.live-grid').dataset.workspace = name;
    for (const option of page.querySelectorAll('[data-live-workspace]')) option.setAttribute('aria-pressed', String(option.dataset.liveWorkspace === name));
    render();
    if (name === 'laps') {
      autoPick();
      renderLapChart();
      void loadCompare();
    }
  }

  function buildButton() {
    button = document.createElement('button');
    button.type = 'button'; button.id = 'liveViewButton'; button.className = 'live-view-button';
    button.setAttribute('aria-pressed', 'false'); button.title = 'Live timing';
    button.innerHTML = '<span class="live-dot" aria-hidden="true"></span><span class="live-view-label">Live</span>';
    button.addEventListener('click', () => (active ? null : enter()));
    document.getElementById('liveSetupButton')?.remove();
  }

  // In the header's tab list the button is one more tab (aria-selected); in the Linear rail it is a toggle (aria-pressed).
  function mark(on) {
    if (button.closest('.performance-tabs')) {
      button.setAttribute('role', 'tab'); button.removeAttribute('aria-pressed'); button.setAttribute('aria-selected', String(on));
    } else {
      button.removeAttribute('role'); button.removeAttribute('aria-selected'); button.setAttribute('aria-pressed', String(on));
    }
  }

  // macOS look: a pill beside the view tabs. Linear look: a row in the rail's Analysis section.
  function place() {
    const rail = document.querySelector('#linearWorkspace .linear-navigation');
    if (rail) rail.append(button);
    // macOS look: the third segment of the view tabs (Session analysis · Car performance · Live), not a separate pill.
    else (document.querySelector('.site-header .performance-tabs') || document.querySelector('.site-header .header-actions'))?.append(button);
    mark(active);
  }

  // ---------- entering and leaving the view ----------
  function enter() {
    active = true;
    document.querySelectorAll('[data-analysis-view]').forEach(tab => tab.setAttribute('aria-selected', 'false'));
    document.body.classList.add('live-view');
    page.hidden = false; mark(true);
    const title = document.getElementById('windowTitle'), subtitle = document.getElementById('windowSubtitle');
    // The breadcrumb reads like the other views' ("Session analysis › Compare laps"): Live › Timing, or Live › Replay.
    if (title) title.textContent = source?.kind === 'replay' ? 'Replay' : 'Timing';
    if (subtitle) subtitle.textContent = 'Live';
    document.body.dataset.view = 'live';
    refreshStatus(); connect(); queueDraw();
    page.focus({preventScroll: true});
  }
  function leave() {
    if (!active) return;
    active = false;
    document.body.classList.remove('live-view');
    page.hidden = true; mark(false);
    disconnect();
    clearTimeout(archiveTimer);
    archiveTimer = null;
  }
  // Any of the existing view tabs takes the page back; their own handlers then show their view.
  document.addEventListener('click', event => { if (event.target.closest?.('[data-analysis-view], #seasonViewButton, [data-season-tab]')) leave(); }, true);

  // ---------- data ----------
  function connect() {
    disconnect();
    const connection = new EventSource(base + '/api/live/stream');
    stream = connection;
    connection.onerror = () => {
      if (stream !== connection) return;
      streamOffline = true;
      syncSource(); syncDot();
    };
    connection.onmessage = event => {
      if (stream !== connection) return;
      let payload; try { payload = JSON.parse(event.data); } catch { return; }
      if (!payload?.state || typeof payload.state !== 'object') return;
      // While the PC rebuilds a replay at a new position, keep showing the last timing and move only the position.
      if (payload.source?.kind === 'replay' && payload.source.seeking) {
        source = payload.source; streamOffline = false;
        syncSource(); syncDot(); return;
      }
      if (replayTarget && !replayChange) replayTarget = null;
      if (state?.session?.path && payload.state?.session?.path && state.session.path !== payload.state.session.path) {
        clearTimeout(archiveTimer); archiveTimer = null;
        $(page, 'lapsNote').textContent = '';
        resetLapComparison();
        outline = null; bounds = null; currentLaps = null; telemetry = {};
      }
      feedVersion++;
      streamOffline = false;
      statusError = '';
      state = payload.state; source = payload.source;
      if (payload.telemetry) telemetry = payload.telemetry;
      if (payload.current) currentLaps = payload.current;
      if (payload.outline) { outline = payload.outline; bounds = null; }
      render();
    };
  }
  function disconnect() { stream?.close(); stream = null; }
  // The track card's caption and whether its map shows, from the outline and the latest car positions.
  function syncMapNote() {
    const hasPositions = Object.values(state?.positions || {}).some(position => position?.x || position?.y);
    $(page, 'map').hidden = !hasPositions && !outline?.points?.length;
    $(page, 'mapnote').textContent = outline?.complete ? (state?.session?.circuit || 'Circuit') :
      hasPositions ? 'Building the track outline' : 'Waiting for car positions';
  }
  async function refreshOutline() {
    if (outlineRequest) return;
    const session = state?.session?.path;
    const pending = api('outline');
    outlineRequest = pending;
    try {
      const result = await pending;
      if (session !== state?.session?.path) return;
      outline = {...result, fetchedAt: Date.now()};
      bounds = null;
      syncMapNote();
      queueDraw();
    } catch { /* the next update retries */ }
    finally { if (outlineRequest === pending) outlineRequest = null; }
  }
  async function refreshStatus() {
    const version = feedVersion;
    try {
      const status = await api('status');
      statusError = '';
      applyStatus(version === feedVersion ? status : {...status, source});
    } catch (error) {
      if (version === feedVersion) { statusError = error.message; syncSource(); }
    }
  }
  // ---------- F1 TV sign-in ----------
  let signinBusy = false, accountAvailable = false;
  function signedIn(yes) {
    accountAvailable = yes;
    $(page, 'signin').hidden = yes; $(page, 'signout').hidden = !yes;
    if (yes) showSignin(false);
  }
  function showSignin(open) {
    const form = $(page, 'signinForm');
    form.hidden = !open; $(page, 'signin').setAttribute('aria-expanded', String(open));
    if (!passwordSignin) {
      // Only the browser sign-in: no password passes through a page this PC does not serve.
      for (const field of form.querySelectorAll('label, [type="submit"], .live-signin-or')) field.hidden = true;
      form.querySelector('.live-signin-note').textContent = 'Sign in on Formula 1\u2019s own page: FastF1\u2019s Companion browser add-on (offered there the first time) hands the sign-in to this PC. Only the resulting token is kept, on this PC.';
      if (open) $(page, 'signinBrowser').focus();
      if (!open) $(page, 'signinError').hidden = true;
      return;
    }
    if (open) form.elements.email.focus(); else { form.elements.password.value = ''; $(page, 'signinError').hidden = true; }
  }
  async function submitSignin(event) {
    event.preventDefault();
    if (signinBusy) return;
    const form = event.currentTarget, error = $(page, 'signinError'), submit = form.querySelector('[type="submit"]');
    signinBusy = true; submit.disabled = true; submit.textContent = 'Signing in…'; error.hidden = true;
    try {
      const reply = await post('signin', {email: form.elements.email.value, password: form.elements.password.value});
      form.elements.password.value = '';
      applyStatus({auth: reply.auth, source, replays: null});
    } catch (problem) {
      error.textContent = problem.message || String(problem); error.hidden = false;
    } finally {
      signinBusy = false; submit.disabled = false; submit.textContent = 'Sign in';
    }
  }
  let browserTimer = null;
  async function signInWithBrowser() {
    // Open the tab now, inside the click, so it is not blocked as a pop-up; it is pointed at the sign-in page once known.
    const tab = window.open('about:blank', '_blank');
    const error = $(page, 'signinError'); error.hidden = true;
    try {
      const reply = await post('signin-browser');
      if (tab) { try { tab.opener = null; } catch { /* cross-origin later */ } tab.location.href = reply.url; }
      $(page, 'browserLink').href = reply.url; $(page, 'browserWaiting').hidden = false;
      clearInterval(browserTimer);
      browserTimer = setInterval(async () => {
        let status; try { status = await api('status'); } catch { return; }
        const browser = status.browser_signin || {};
        if (status.auth?.available || !browser.waiting) {
          clearInterval(browserTimer); $(page, 'browserWaiting').hidden = true;
          if (!status.auth?.available && browser.error) { error.textContent = browser.error; error.hidden = false; }
          applyStatus({...status, replays: null});
        }
      }, 2000);
    } catch (problem) {
      tab?.close();
      error.textContent = problem.message || String(problem); error.hidden = false;
    }
  }
  async function signOut() {
    try { await post('signout'); refreshStatus(); } catch (error) { showError(error); }
  }

  // The replay picker: Season, Grand Prix, Session. Every completed session of the season is listed from the site's calendar;
  // sessions this PC cannot play (no saved timing, and the Formula 1 archive needs an F1 TV sign-in) are shown greyed out
  // with the reason, so a missing race is visible rather than absent. It opens on the newest playable session.
  let replayChoice = '', replayCatalogue = [], replayArchive = '', pickYear = '', pickEvent = '';
  const replayCalendars = {};
  const plain = value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  function loadReplayCalendar(year) {
    if (!year || year in replayCalendars) return;
    replayCalendars[year] = null;
    fetch(`assets/data/events/${Number(year)}.json`).then(r => r.ok ? r.json() : []).catch(() => [])
      .then(events => { replayCalendars[year] = Array.isArray(events) ? events : []; renderReplayPicker(); });
  }
  function seasonEvents(year) {
    const now = Date.now(), byName = new Map();
    for (const event of replayCalendars[year] || []) {
      const done = (event.sessions || []).filter(name => Date.parse(event.session_dates?.[name] || '') <= now);
      if (done.length) byName.set(plain(event.name), {name: event.name, date: event.date, sessions: done});
    }
    for (const entry of replayCatalogue.filter(item => String(item.year) === year)) {
      const key = plain(entry.event);
      if (!byName.has(key)) byName.set(key, {name: entry.event, date: entry.date, sessions: []});
      const event = byName.get(key);
      if (!event.sessions.some(name => plain(name) === plain(entry.session))) event.sessions.push(entry.session);
    }
    return [...byName.values()].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }
  const replayEntry = (year, event, session) => replayCatalogue.find(item => String(item.year) === year
    && plain(item.event) === plain(event) && plain(item.session) === plain(session));

  function renderReplayPicker() {
    const activePath = source?.kind === 'replay' && source.running ? source.path : '';
    const selected = replayCatalogue.find(entry => entry.path === replayChoice) ||
      replayCatalogue.find(entry => entry.path === activePath) || replayCatalogue[0];
    if (!pickYear) pickYear = selected ? String(selected.year) : String(new Date().getFullYear());
    if (!pickEvent && selected && String(selected.year) === pickYear) pickEvent = selected.event;
    loadReplayCalendar(pickYear);
    const years = [...new Set([...replayCatalogue.map(entry => String(entry.year)), pickYear])].sort().reverse();
    const events = seasonEvents(pickYear);
    if (!events.some(event => plain(event.name) === plain(pickEvent))) pickEvent = events[0]?.name || '';
    const event = events.find(item => plain(item.name) === plain(pickEvent));
    const sessions = (event?.sessions || []).map(name => ({name, entry: replayEntry(pickYear, event.name, name)}));
    if (!sessions.some(session => session.entry?.path === replayChoice)) replayChoice = sessions.find(session => session.entry)?.entry.path || '';
    const fill = (name, options, value, empty) => {
      const select = $(page, name), list = options.length ? options : [{value: '', label: empty, off: true}];
      const same = select.options.length === list.length && list.every((option, i) => select.options[i].value === option.value
        && select.options[i].text === option.label && select.options[i].disabled === !!option.off);
      select.disabled = !options.length;
      if (!same) {
        if (typeof customSelectValues !== 'undefined') customSelectValues.delete(select);
        select.replaceChildren(...list.map(option => { const node = new Option(option.label, option.value); node.disabled = !!option.off; return node; }));
      }
      if (select.value !== value) select.value = value;
      window.syncSelectUI?.(select);
    };
    fill('replaySeason', years.map(year => ({value: year, label: year})), pickYear, '—');
    fill('replayEvent', events.map(item => ({value: item.name, label: item.name})), event?.name || '', replayCalendars[pickYear] === null ? 'Loading…' : '—');
    fill('replay', sessions.map(({name, entry}) => ({value: entry?.path || `unavailable:${name}`,
      label: `${name}${entry?.recorded ? ' · Saved recording' : ''}${entry ? '' : ' · not available'}`, off: !entry})),
      replayChoice || (sessions[0] ? `unavailable:${sessions[0].name}` : ''), 'No sessions');
    const missing = sessions.filter(session => !session.entry).length;
    const help = $(page, 'replayHelp');
    const reason = !missing ? '' : replayArchive === 'sign-in-required'
      ? `${missing === sessions.length ? 'This event is' : 'Greyed-out sessions are'} not saved on this PC. Sign in to F1 TV to replay them from the Formula 1 archive.`
      : replayArchive === 'loading' ? 'Checking the Formula 1 archive for these sessions…'
      : `${missing === sessions.length ? 'This event is' : 'Greyed-out sessions are'} not saved on this PC, and the Formula 1 archive does not have them yet.`;
    help.hidden = !reason; help.textContent = reason;
  }

  function applyStatus(status) {
    if (!replayTarget) source = status.source;
    const auth = status.auth || {};
    const authText = $(page, 'auth');
    if (auth.available) {
      const until = auth.expires_at ? new Date(Number(auth.expires_at) * 1000) : null;
      const untilText = until && !Number.isNaN(until.getTime()) ? ` until ${until.toLocaleString([], {weekday: 'short', hour: '2-digit', minute: '2-digit'})}` : '';
      authText.textContent = `F1 TV · signed in${untilText}`;
      authText.title = `Signed in to F1 TV${auth.subscription ? ` (${auth.subscription})` : ''}${untilText}. The sign-in lasts a few days.`;
      // The F1 TV sign-in lasts a few days: when it ends within three, say so here, so it is renewed before a session
      // rather than found expired when the cars go out.
      const left = until ? until.getTime() - Date.now() : Infinity;
      authHelp = left < 3 * 86400000 ? 'F1 TV sign-in expires soon. Renew it from F1 TV account before the next session.' : '';
      signedIn(true);
    } else {
      authText.textContent = auth.reason || 'Not signed in.';
      authHelp = 'If Formula 1 requests sign-in, open F1 TV account. Saved replays work without signing in.';
      signedIn(false);
    }
    if (Array.isArray(status.replays)) {
      replayCatalogue = status.replays.filter(entry => entry.year && entry.event && entry.session && entry.path);
    }
    if (status.replay_archive) replayArchive = status.replay_archive;
    renderReplayPicker();
    syncRecording(status.recording);
    syncSource(); syncDot();
  }
  // Sessions are recorded by this PC's compute service from their start (live_timing.SessionWatch), so laps from before
  // anyone opened Live are there too. The note says what is being recorded, what is next, and whether the F1 TV sign-in
  // (which car telemetry needs) lasts until then.
  let recording = null;
  function syncRecording(next) {
    if (next !== undefined) recording = next;
    const note = $(page, 'recordingNote');
    const name = session => session && `${session.event} · ${session.session}`;
    const when = session => new Date(session.start * 1000).toLocaleString([], {weekday: 'short', hour: '2-digit', minute: '2-digit'});
    let text = '';
    if (recording?.current) {
      const live = source?.kind === 'live' && source.running;
      text = live ? `Recording ${name(recording.current)} from the start.`
        : !recording.signed_in ? `${name(recording.current)} is on, but car telemetry needs an F1 TV sign-in. Open F1 TV account.`
        : `${name(recording.current)} is on. Connect to record it.`;
    } else if (recording?.next && recording.expires_before_next) {
      text = `Your F1 TV sign-in ends before ${name(recording.next)} (${when(recording.next)}). Renew it so the session is recorded with telemetry.`;
    } else if (recording?.next && recording.enabled) {
      text = `Next: ${name(recording.next)}, ${when(recording.next)}. It records automatically while compute runs on this PC.`;
    }
    note.hidden = !text;
    if (note.textContent !== text) note.textContent = text;
    note.dataset.tone = recording?.expires_before_next || (recording?.current && !recording.signed_in) ? 'warning' : '';
    // A replay replaces the live connection, so starting one during a session stops recording it.
    const replayHelp = $(page, 'replayHelp');
    if (recording?.current && source?.kind === 'live' && source.running) {
      replayHelp.hidden = false;
      replayHelp.textContent = `Playing a replay stops recording ${name(recording.current)}.`;
    }
  }
  // Replay setup opens to choose a recording and folds away once one plays, so the player and the comparison come first.
  function setReplaySettings(open) {
    const settings = page.querySelector('#liveReplaySettings');
    settings.hidden = !open;
    $(page, 'replaySettings').setAttribute('aria-expanded', String(open));
    if (open) void refreshStatus();
  }
  async function start(body) {
    if (startBusy || replayChange) return;
    replayTarget = null; replayQueued = null;
    startBusy = true;
    connectionError = '';
    syncSource();
    try {
      const status = await post('start', body);
      resetLapComparison();
      state = null; outline = null; telemetry = {}; bounds = null; currentLaps = null;
      applyStatus({...status, replays: null});
      setReplaySettings(false);
      if (active) connect();
      render();
    } catch (error) { showError(error); }
    finally { startBusy = false; syncSource(); }
  }
  // Seek ({position}), speed or pause the replay playing on the PC. It keeps playing while it moves; requests made while
  // one is on its way are merged and sent next, so dragging or pressing +30 s repeatedly ends at the last position asked.
  async function controlReplay(change) {
    if (startBusy || source?.kind !== 'replay' || !source.running) return;
    const request = {...change};
    if ('position' in request) {
      if (!Number.isFinite(request.position) || !source.duration) return;
      request.position = Math.max(0, Math.min(request.position, source.duration));
      replayTarget = {start: request.position};
    }
    if ('speed' in request && !SPEEDS.includes(request.speed)) return;
    replayQueued = {...replayQueued, ...request};
    connectionError = '';
    syncSource();
    if (replayChange) return;
    replayChange = true;
    while (replayQueued) {
      const next = replayQueued; replayQueued = null;
      try {
        const status = await post('replay', next);
        if (status.source) source = status.source;
      } catch (error) {
        replayTarget = null;
        showError(error.status === 404 || error.status === 405
          ? new Error('Seeking needs the newer compute on this PC. Close it and run start-local.cmd from the latest checkout.') : error);
      }
    }
    replayChange = null;
    if (!source?.seeking) replayTarget = null;
    syncSource();
  }
  function showError(error) {
    connectionError = error.message || String(error);
    syncSource();
  }
  function toggleDriver(number) { toggleFastest(number); }

  // ---------- rendering ----------
  function syncDot() {
    const running = !!source?.running && !streamOffline && source.connected !== false;
    button.dataset.state = running ? source.kind : 'idle';
    button.title = running ? (source.kind === 'live' ? 'Live timing · connected' : 'Live timing · replaying') : 'Live timing';
  }
  function syncSource() {
    if (!page) return;
    const running = !!source?.running, badge = $(page, 'badge');
    const reconnecting = streamOffline || (running && source.kind === 'live' && source.connected === false);
    badge.dataset.kind = running && !reconnecting ? source.kind : 'idle';
    const replaying = running && source.kind === 'replay';
    const badgeText = startBusy ? 'Connecting…' : replaying && source.seeking && !source.duration ? 'Loading replay…'
      : replayTarget || (replaying && source.seeking) ? 'Positioning replay…' : reconnecting ? 'Reconnecting…'
      : replaying && source.ended ? 'Replay finished' : replaying && source.paused ? 'Replay paused'
      : running ? (source.kind === 'live' ? 'Live' : `Replay ${source.speed}×`) : source?.error ? 'Replay error' : 'Ready to connect';
    $(page, 'retry').hidden = !streamOffline && !connectionError;
    const help = $(page, 'help');
    const outdated = window.APEX_COMPUTE_OUTDATED
      ? 'Compute on this PC is a different version from this site. Close it and run start-local.cmd from the latest checkout.' : '';
    const message = connectionError || statusError || source?.error || outdated || (streamOffline
      ? 'Connection to this PC was interrupted. Showing the last received timing while it reconnects.'
      : source?.waiting || (!running ? authHelp : ''));
    help.hidden = !message;
    if (help.textContent !== message) help.textContent = message;
    if (badge.textContent !== badgeText) badge.textContent = badgeText;
    $(page, 'account').textContent = accountAvailable ? 'F1 TV · Signed in' : 'F1 TV account';
    $(page, 'stop').hidden = !running;
    if (active) { const crumb = document.getElementById('windowTitle'); if (crumb) crumb.textContent = source?.kind === 'replay' && running ? 'Replay' : 'Timing'; }
    $(page, 'stop').textContent = source?.kind === 'live' ? 'Disconnect' : 'Close replay';
    // While a replay plays: one speed (the player's), and setup is for changing the recording.
    const replayPlaying = running && source.kind === 'replay';
    const setupLabel = replayPlaying ? 'Change recording' : 'Replay';
    if ($(page, 'replaySettings').textContent !== setupLabel) $(page, 'replaySettings').textContent = setupLabel;
    $(page, 'startSpeed').hidden = replayPlaying;
    $(page, 'play').textContent = replayPlaying ? 'Play this recording' : 'Play replay';
    $(page, 'connect').textContent = running && source.kind === 'live' ? (source.connected === false ? 'Reconnecting…' : 'Connected') : 'Connect';
    $(page, 'connect').hidden = running && source.kind === 'live';
    $(page, 'connect').disabled = startBusy;
    $(page, 'play').disabled = startBusy || !replayChoice;
    $(page, 'stop').disabled = startBusy || !!replayChange;
    if (replaying) {
      const paused = replayQueued?.paused ?? source.paused;
      const pause = $(page, 'pause');
      const label = source.ended && !('paused' in (replayQueued || {})) ? 'Play again' : paused ? 'Play' : 'Pause';
      if (pause.textContent !== label) pause.textContent = label;
      pause.disabled = !source.duration;
      const speed = $(page, 'speed');
      const transport=$(page,'transportStatus');
      const status=source.error?'Replay error':source.ended?'Replay ended':paused?'Replay paused':running?'Replay playing':'Replay ready';
      if(transport.textContent!==status)transport.textContent=status;
      const playbackSpeed = replayQueued?.speed ?? source.speed;
      if (SPEEDS.includes(playbackSpeed) && Number(speed.value) !== playbackSpeed) {
        speed.value = String(playbackSpeed);
        window.syncSelectUI?.(speed);
      }
    }
    const progress = $(page, 'progress'), seek = $(page, 'seek');
    seek.hidden = !(source?.kind === 'replay' && source.duration);
    $(page,'events').hidden=true;
    if (!seek.hidden) {
      const position = Math.max(0, Math.min(source.duration, replayPreview ?? replayQueued?.position ?? replayTarget?.start ?? source.position ?? 0));
      const elapsed = Math.round(position);
      const marks=(source.markers||[]).filter(([, ,number])=>!number||chosen.includes(number));
      if(marks.length){
        const strip=$(page,'markers');
        $(page,'events').hidden=false;
        const key=JSON.stringify([source.duration,marks]);
        if(strip.dataset.key!==key){
          strip.dataset.key=key;
          strip.replaceChildren(...marks.map(([at,label,number])=>{
            const b=el('button','replay-mark');
            b.type='button'; b.tabIndex=-1; b.dataset.at=String(Math.max(0,at-5));
            b.style.left=(100*at/source.duration)+'%';
            b.title=Math.floor(at/60)+':'+String(Math.floor(at%60)).padStart(2,'0')+' · '+label+(number?' #'+number:'');
            b.setAttribute('aria-label',b.title);
            if(number)b.classList.add('is-pit');
            return b;
          }));
          const list=$(page,'eventList');
          const clock=at=>Math.floor(at/60)+':'+String(Math.floor(at%60)).padStart(2,'0');
          list.replaceChildren(new Option(`Events (${marks.length})`,'none',true,true),...marks.map(([at,label,number])=>
            new Option(`${clock(at)} · ${label}${number?` · ${driverFor(number)?.code||'#'+number}`:''}`,String(Math.max(0,at-5)))));
          window.syncSelectUI?.(list);
        }
        for(const [name,mark] of [['priorEvent',marks.findLast(([t])=>t<position-0.2)],['nextEvent',marks.find(([t])=>t>position+5.2)]]){
          const btn=$(page,name);
          btn.disabled=!mark;
          btn.dataset.at=String(mark?Math.max(0,mark[0]-5):0);
          btn.title=mark?mark[1]:'';
        }
      }
      progress.max = String(source.duration);
      progress.value = String(position);
      progress.style.setProperty('--played', `${(100 * position / source.duration).toFixed(2)}%`);
      $(page, 'rewind').disabled = position <= 0;
      $(page, 'forward').disabled = position >= source.duration;
      progress.setAttribute('aria-valuemax', String(Math.ceil(source.duration)));
      progress.setAttribute('aria-valuenow', String(elapsed));
      const clock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
      $(page, 'elapsed').textContent = `${clock(elapsed)} / ${clock(Math.round(source.duration))}`;
      progress.setAttribute('aria-valuetext', `${Math.floor(elapsed / 60)} min ${elapsed % 60} s elapsed`);
      const laps = source.laps || [], jump = $(page, 'jumpLap');
      const changed = jump.options.length !== laps.length + 1 || laps.some(([lap, at], i) =>
        jump.options[i + 1].value !== String(at) || jump.options[i + 1].text !== `Lap ${lap}`);
      if (changed) {
        jump.replaceChildren(new Option('Jump to lap', 'none'), ...laps.map(([lap, at]) => new Option(`Lap ${lap}`, String(at))));
        jump.value = 'none'; window.syncSelectUI?.(jump);
        jump.disabled = !laps.length;
      }
    }
  }
  function render() {
    if (!active || !state) {
      if (active) {
        $(page, 'title').textContent = 'Live timing';
        delete $(page, 'title').dataset.text;
        $(page, 'subtitle').textContent = 'Waiting for session timing.';
        for (const field of ['lap', 'clock', 'flag']) $(page, field).hidden = true;
        const row = el('tr'), cell = el('td', 'live-empty', 'Waiting for timing data.');
        cell.colSpan = 11;
        row.append(cell);
        $(page, 'tower').replaceChildren(row);
        renderChips(); renderSectorTable();
      }
      syncSource(); syncDot(); return;
    }
    const s = state.session || {};
    const title = $(page, 'title'), titleText = s.meeting ? `${s.meeting} · ${s.name || ''}` : 'Waiting for session data';
    if (title.dataset.text !== titleText) {
    title.dataset.text = titleText; title.textContent = titleText;
    const country = s.meeting && window.grandPrixCountryCode?.({name: s.meeting, country: s.country});
    if (/^[A-Z]{2}$/.test(country || '')) {
      const img = el('img', 'title-flag'); img.src = `assets/flags/${country.toLowerCase()}.svg`; img.alt = ''; img.width = 24; img.height = 18;
      title.prepend(img);
    }
    }
    $(page, 'subtitle').textContent = [s.circuit, s.status].filter(Boolean).join(' · ') || ((state.drivers || []).length ? 'Session timing' : 'Waiting for timing data.');
    const lap = $(page, 'lap');
    lap.hidden = !state.lap?.current;
    if (!lap.hidden) {
      lap.textContent = `Lap ${state.lap.current}${state.lap.total ? ' / ' + state.lap.total : ''}`;
      if (state.lap.total > 0) lap.style.setProperty('--lap-progress', Math.min(100, 100 * state.lap.current / state.lap.total) + '%');
      else lap.style.removeProperty('--lap-progress');
    }
    const clock = $(page, 'clock');
    clock.hidden = !state.clock?.remaining;
    if (!clock.hidden) clock.textContent = state.clock.remaining + ' left';
    const flag = $(page, 'flag'), code = state.track_status?.code;
    flag.hidden = !code || code === '1';
    if (!flag.hidden) { flag.dataset.flag = FLAGS[code] || 'yellow'; flag.textContent = state.track_status.label || 'Track status'; }
    if (state.outline === 'complete' && !outline?.complete) refreshOutline();
    else if (!outline && Object.keys(state.positions || {}).length) refreshOutline();
    syncMapNote();
    if (outline?.complete && !outline.sectors?.every(Boolean) && Date.now() - (outline.fetchedAt || 0) > 10000) refreshOutline();
    syncSource(); syncDot();
    const workspace = page.querySelector('.live-grid').dataset.workspace;
    if (workspace === 'timing') { renderTower(); renderWeather(); renderRaceControl(); }
    syncSessionView();
    if (workspace === 'strategy') renderEngineer();
    if (workspace === 'laps') { renderChips(); renderSectorTable(); }
    if (Date.now() - lapsFetchedAt > 4000) void refreshLaps();
    if (!archiveTimer && !backfillRequest && source?.kind === 'live' && source.running && s.path) scheduleArchive(0);
    queueDraw();
  }
  let towerBest = false;
  const MINI = {2051: 'overall', 2049: 'personal', 2048: 'slower', 2064: 'pit'};
  function timeCell(row, value, flags = {}) {
    const cell = el('td', 'live-time', value || '');
    if (flags.overall) cell.classList.add('is-overall'); else if (flags.personal) cell.classList.add('is-personal');
    row.append(cell);
  }
  // The current tyre (the main page's ringed compound badge, from a fixed list of names) and its age in laps.
  function tyreCell(d) {
    const tyre = el('td', 'live-tyre');
    if (!d.stint?.compound) return tyre;
    const label = `${String(d.stint.compound).toLowerCase()}, ${d.stint.new ? 'new' : 'used'}, ${d.stint.laps ?? 0} laps`;
    const badge = el('span', 'live-tyre-badge'); badge.title = label;
    if (typeof window.compoundBadgeMarkup === 'function' && /^(soft|medium|hard|intermediate|inter|wet)$/i.test(d.stint.compound)) badge.innerHTML = window.compoundBadgeMarkup(d.stint.compound);
    else { const [letter, hue] = TYRES[d.stint.compound] || ['?', '#8e8e93']; const b = el('b', null, letter); b.style.setProperty('--tyre', hue); badge.append(b); }
    const group = el('span', 'live-tyre-group'); group.append(badge, el('span', null, d.stint.laps ?? '')); tyre.append(group);
    return tyre;
  }
  // Stops so far, or what the car is doing now (sentence case, as everywhere on the site).
  function pitCell(d) {
    const pit = d.retired ? 'Retired' : d.stopped ? 'Stopped' : d.in_pit ? 'In pit' : d.pit_out ? 'Out lap' : d.pits ? String(d.pits) : '';
    const cell = el('td', 'live-pit', pit);
    if (d.in_pit || d.pit_out) cell.classList.add('is-active');
    return cell;
  }
  function renderTower() {
    if (!state) return;
    const body = $(page, 'tower'), rows = [];
    const cut = sessionKind() === 'qualifying' ? qualifyingCut().through : null;
    for (const d of state.drivers || []) {
      const row = el('tr'); row.dataset.number = d.number; row.tabIndex = 0;
      row.setAttribute('aria-selected', String(chosen.includes(d.number)));
      if (d.retired || d.stopped || d.knocked_out) row.classList.add('is-out');
      if (cut && d.position === cut + 1) row.classList.add('is-below-cut');
      row.append(el('td', 'live-pos', d.position ?? ''));
      const name = el('td', 'live-driver'), label = el('span', 'live-driver-label'), bar = el('i'); bar.style.background = colour(d);
      label.append(bar, el('strong', null, d.code), el('small', null, d.number));
      // Places gained or lost against the starting grid (races).
      if (state.session?.type === 'Race' && d.grid && d.position) {
        const moved = d.grid - d.position;
        if (moved) { const m = el('small', `live-moved ${moved > 0 ? 'is-up' : 'is-down'}`, `${moved > 0 ? '▲' : '▼'}${Math.abs(moved)}`); m.title = `Started P${d.grid}`; label.append(m); }
      }
      name.append(label); row.append(name);
      const bestCell = el('td', 'live-time');
      // The best time compares that lap, live or in a replay; in a replay it needs the lap recorded in the archive.
      const recordedBest = d.best && source?.kind !== 'live' ? resolve({driver: d.number, lap: 'fastest'}) : null;
      if (d.best && (source?.kind === 'live' || source?.kind === 'replay')) {
        const compare = el('button', 'live-best-time', d.best);
        compare.type = 'button'; compare.dataset.compareBest = '';
        const missing = source.kind === 'replay' && recordedBest?.lap == null;
        compare.setAttribute('aria-label', `${d.best}, compare ${d.code}'s best lap`);
        const full = picks.length >= MAX_PICKS && !picks.some(p => p.driver === d.number && p.lap === 'fastest');
        compare.setAttribute('aria-disabled', String(full || missing));
        compare.title = missing ? 'This lap is not in the recording yet, so it has no telemetry'
          : full ? 'Remove a lap from the comparison first' : `Compare ${d.code}'s best lap`;
        bestCell.append(compare);
      } else bestCell.textContent = d.best || '';
      row.append(bestCell);
      row.append(el('td', 'live-gap', d.position === 1 ? (state.session?.type === 'Race' ? 'Leader' : '') : d.gap || ''));
      row.append(el('td', 'live-gap', d.position === 1 ? '' : d.interval || ''));
      timeCell(row, d.last?.time, d.last);
      for (let i = 0; i < 3; i++) {
        if (towerBest) { timeCell(row, d.best_sectors?.[i] || '—'); continue; }
        const sector = d.sectors?.[i];
        const previousS3 = i === 2 && !sector?.time && sector?.previous_time;
        timeCell(row, previousS3 || sector?.time, previousS3 ? {} : sector);
        if(previousS3)row.lastChild.classList.add('previous-split');
        else if(!sector?.time){
          const started=sector?.segments?.some(status=>MINI[status] && MINI[status]!=='none');
          row.lastChild.textContent=started?'…':'—';
          row.lastChild.title=started?'Sector in progress':'No sector time';
          row.lastChild.classList.add('split-pending');
        }
        if (previousS3) {
          row.lastChild.title = 'Last completed sector 3';
          row.lastChild.firstChild?.remove();
          row.lastChild.append(el('span', 'visually-hidden', 'Last completed sector 3: '), document.createTextNode(previousS3));
        }
        const segments = sector?.segments || [];
        if (segments.length) {
          const bars = el('span', 'live-minis'); bars.setAttribute('aria-hidden', 'true');
          for (const status of segments) { const b = el('i'); b.dataset.s = MINI[status] || 'none'; bars.append(b); }
          row.lastChild.append(bars);
        }
      }
      row.append(tyreCell(d), pitCell(d));
      rows.push(row);
    }
    if (!rows.length) { const row = el('tr'); const cell = el('td', 'live-empty', 'Waiting for timing data.'); cell.colSpan = 11; row.append(cell); rows.push(row); }
    const focused = body.contains(document.activeElement) ? document.activeElement : null;
    const number = focused?.closest('tr')?.dataset.number;
    if(number || body.matches(':hover')){
      const order=new Map([...body.rows].map((row,i)=>[row.dataset.number,i]));
      rows.sort((a,b)=>(order.get(a.dataset.number)??Infinity)-(order.get(b.dataset.number)??Infinity));
    }
    body.replaceChildren(...rows);
    if (number) {
      const row = rows.find(row => row.dataset.number === number);
      const target = focused.matches('[data-compare-best]') ? row?.querySelector('[data-compare-best]') : row;
      (target || row)?.focus({preventScroll: true});
    }
  }
  function renderWeather() {
    const w = state.weather || {}, list = $(page, 'weather'), items = [];
    // The lap card's condition icons and wind format (session-laps.js): a compass point, not degrees.
    const add = (icon, label, value) => {
      if (value == null || value === '') return;
      const dt = el('dt'); dt.append(el('i', 'live-condition-icon', icon), label); dt.firstChild.setAttribute('aria-hidden', 'true');
      items.push(dt, el('dd', null, value));
    };
    const compass = deg => { if (deg == null || deg === '') return ''; const n = Number(deg); return Number.isFinite(n) ? ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((n % 360) + 360) % 360) / 45) % 8] : ''; };
    const measured = (value, unit) => value == null || value === '' ? null : `${value}${unit}`;
    const windDirection = compass(w.wind_direction);
    add('🌤️', 'Air', measured(w.air, ' °C')); add('🌡️', 'Track', measured(w.track, ' °C')); add('💧', 'Humidity', measured(w.humidity, '%'));
    add('💨', 'Wind', measured(w.wind_speed, ' m/s' + (windDirection ? ' ' + windDirection : '')));
    add('🌧️', 'Rain', w.rain == null ? null : (String(w.rain) === '1' || w.rain === true ? 'Yes' : 'No'));
    $(page, 'weatherHead').hidden = !items.length;
    list.hidden = !items.length;
    list.replaceChildren(...items);
  }
  function renderRaceControl() {
    const list = $(page, 'rc'), messages = state.race_control || [];
    if (!messages.length) { list.replaceChildren(el('li', 'live-empty', 'No messages yet.')); return; }
    list.replaceChildren(...messages.slice(0, 30).map(m => {
      const item = el('li'); if (m.flag) item.dataset.flag = String(m.flag).toLowerCase();
      const when = m.utc ? new Date(m.utc.endsWith('Z') ? m.utc : m.utc + 'Z') : null;
      item.append(el('time', null, [m.lap ? 'L' + m.lap : '', when && !Number.isNaN(when.getTime()) ? when.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : ''].filter(Boolean).join(' · ')), el('span', null, m.message));
      return item;
    }));
  }
  function driverFor(number) { return (state?.drivers || []).find(d => d.number === number) || {number, code: number}; }
  const lapSecondsOf = text => { const m = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(String(text || '').trim()); return m ? Number(m[1] || 0) * 60 + Number(m[2]) : Infinity; };

  // ---------- earlier laps from Formula 1's archive ----------
  function scheduleArchive(delay) {
    clearTimeout(archiveTimer);
    archiveTimer = setTimeout(() => {
      archiveTimer = null;
      void backfill();
    }, delay);
  }
  async function backfill() {
    const path = state?.session?.path;
    if (!active || source?.kind !== 'live' || !source.running || !path || backfillRequest) return;
    const current = () => active && source?.kind === 'live' && source.running && state?.session?.path === path;
    const note = $(page, 'lapsNote');
    backfillRequest = {path};
    let next = 90_000;
    try {
      let status = (await api('status')).backfill;
      if (!current()) return;
      const same = status?.path?.replace(/^\/+|\/+$/g, '') === path.replace(/^\/+|\/+$/g, '');
      if (!(same && (status.running || (status.finished_at && Date.now() - status.finished_at * 1000 < next)))) {
        status = await post('backfill');
      }
      if (!current()) return;
      if (status?.running) {
        if (note.textContent !== 'Syncing available session laps…') note.textContent = 'Syncing available session laps…';
        next = 5000;
      } else if (status?.error) {
        note.textContent = 'Earlier laps will appear when the timing archive is available.';
      } else {
        note.textContent = '';
        await refreshLaps();
      }
    } catch {
      if (current()) note.textContent = 'Lap history is temporarily unavailable. Retrying automatically.';
    } finally {
      backfillRequest = null;
      if (current()) scheduleArchive(next);
    }
  }

  function tableOf(label, heads, rows) {
    const wrap = el('div', 'live-table-wrap'); wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', label);
    const table = el('table', 'live-table live-engineer-table'), head = el('tr');
    for (const [text, num] of heads) { const th = el('th', num ? 'num' : null, text); th.scope = 'col'; head.append(th); }
    const thead = el('thead'); thead.append(head);
    const tbody = el('tbody'); tbody.append(...rows);
    table.append(thead, tbody); wrap.append(table);
    return wrap;
  }
  function driverCell(d) {
    const who = el('td', 'live-driver'), label = el('span', 'live-driver-label'), bar = el('i');
    bar.style.background = colour(d); label.append(bar, el('strong', null, d.code)); who.append(label);
    return who;
  }
  function renderQualifying(body) {
    const field = (state.drivers || []).filter(d => d.position).sort((a, b) => a.position - b.position);
    if (!field.length) { body.replaceChildren(el('p', 'live-empty', 'Waiting for qualifying timing.')); return; }
    const {part, through} = qualifyingCut();
    const best = d => lapSecondsOf(d.best);
    const line = through ? field[through - 1] : field[0];
    const lineTime = line && Number.isFinite(best(line)) ? best(line) : null;
    const tile = (label, value, note) => { const t = el('div', 'live-engineer-tile'); t.append(el('small', null, label), el('b', null, value), el('span', null, note || '')); return t; };
    const onTrack = field.filter(d => !d.knocked_out && projectedLap(d) != null);
    const improving = onTrack.filter(d => projectedLap(d) < (Number.isFinite(best(d)) ? best(d) : Infinity));
    const tiles = el('div', 'live-engineer-tiles');
    tiles.append(
      tile('Part', part, through ? `Top ${through} go through` : 'For pole'),
      tile(through ? `P${through} time` : 'Pole time', lineTime ? lapClock(lineTime) : '—', line ? line.code : ''),
      tile('On a lap now', String(onTrack.length), improving.length ? `${improving.map(d => d.code).join(', ')} improving` : 'none improving'));
    const rows = field.map((d, index) => {
      const tr = el('tr'); if (d.knocked_out) tr.classList.add('is-out');
      if (through && index === through) tr.classList.add('is-below-cut');
      const own = best(d), running = d.knocked_out ? null : projectedLap(d);
      // Only a lap that would improve on the driver's best changes anything.
      const projected = running != null && !(Number.isFinite(own) && running >= own) ? running : null;
      const gap = Number.isFinite(own) && lineTime != null ? own - lineTime : null;
      const ahead = projected != null && Number.isFinite(projected) ? 1 + field.filter(o => o !== d && Number.isFinite(best(o)) && best(o) < projected).length : null;
      const projectedCell = el('td', `num${projected != null ? ' is-gain' : ''}`,
        projected == null ? '' : `${lapClock(projected)} · P${ahead}`);
      tr.append(el('td', 'num', String(d.position)), driverCell(d), el('td', 'num', d.best || '—'),
        el('td', 'num', gap == null ? '—' : index === (through ? through - 1 : 0) ? '—' : formatGap(gap)), projectedCell,
        el('td', null, d.knocked_out ? 'Out' : d.in_pit ? 'In pit' : running != null ? 'On a lap' : ''));
      return tr;
    });
    const note = el('p', 'live-note', `Gap: to ${through ? `P${through}, the last car through` : 'pole'}. Projected: this lap's completed sectors plus the driver's best for the rest, and the place that would give.`);
    body.replaceChildren(tiles, tableOf('Qualifying', [['P', 1], ['Driver'], ['Best', 1], ['Gap', 1], ['Projected', 1], ['Now']], rows), note);
  }
  // Practice long runs: a stint's laps within 7% of its best (no pit, out or cool-down laps), five or more of them.
  function longRuns() {
    const runs = [];
    for (const d of state.drivers || []) {
      const stints = new Map();
      for (const lap of lapLists[d.number] || []) {
        if (!lap.seconds || lap.pit || !lap.tyre?.compound) continue;
        const key = lap.tyre.stint ?? lap.tyre.compound;
        if (!stints.has(key)) stints.set(key, []);
        stints.get(key).push(lap);
      }
      for (const laps of stints.values()) {
        const quickest = Math.min(...laps.map(l => l.seconds));
        const kept = laps.filter(l => l.seconds <= quickest * 1.07);
        if (kept.length < 5) continue;
        const sorted = kept.map(l => l.seconds).sort((a, b) => a - b);
        runs.push({d, compound: kept[0].tyre.compound, laps: kept.length, median: sorted[sorted.length >> 1], age: kept.at(-1).tyre.age});
      }
    }
    return runs.sort((a, b) => a.median - b.median);
  }
  function renderLongRuns(body) {
    const runs = longRuns();
    if (!runs.length) { body.replaceChildren(el('p', 'live-empty', 'Long runs appear when a driver completes five or more laps on one set of tyres.')); return; }
    const fastest = runs[0].median;
    const rows = runs.map(run => {
      const tr = el('tr');
      tr.append(driverCell(run.d), tyreCell({stint: {compound: run.compound, laps: run.age, new: true}}), el('td', 'num', String(run.laps)),
        el('td', 'num', lapClock(run.median)), el('td', 'num', run.median === fastest ? '—' : formatGap(run.median - fastest)));
      return tr;
    });
    const note = el('p', 'live-note', 'Each run: one set of tyres, laps within 7% of its quickest (no pit, out or cool-down laps), five or more. Median lap time; gap to the quickest run.');
    body.replaceChildren(tableOf('Long runs', [['Driver'], ['Tyre'], ['Laps', 1], ['Median', 1], ['Gap', 1]], rows), note);
  }

  // ---------- race charts: gaps lap by lap, and tyre stints ----------
  // Gaps are F1's own gap to the leader as each lap completed (recorded with the lap), so a lap missed before the
  // connection started leaves a hole instead of skewing every later lap. Lapped cars and gaps over a minute are off the
  // scale. The top ten in running order are drawn, the compared drivers stronger. One tab stop: arrows, Home and End
  // move a lap cursor whose values are read out exactly; Escape dismisses it.
  const SVG = 'http://www.w3.org/2000/svg';
  const svgEl = (name, attrs = {}) => { const node = document.createElementNS(SVG, name); for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v); return node; };
  let gapCursor = null;
  function gapSeries(drivers) {
    return drivers.slice(0, 10).map(d => ({d, points: (lapLists[d.number] || []).map(l => {
      const gap = l.position === 1 ? 0 : /^\+?\d+(\.\d+)?$/.test(String(l.gap || '').trim()) ? Number(String(l.gap).replace('+', '')) : null;
      return gap == null || gap > 60 ? null : {lap: l.lap, gap};
    }).filter(Boolean)})).filter(series => series.points.length);
  }
  function renderGapChart(drivers) {
    const box = $(page, 'gapChart'), series = gapSeries(drivers);
    const laps = series.flatMap(item => item.points.map(p => p.lap));
    if (laps.length < 2) { box.replaceChildren(el('p', 'live-empty', 'Gaps appear as laps complete.')); return; }
    const first = Math.min(...laps), last = Math.max(...laps), top = Math.max(1, ...series.flatMap(item => item.points.map(p => p.gap)));
    const ticks = globalThis.ApexChartKit.niceTicks(0, top, 4);
    const width = Math.max(320, box.clientWidth || 640), height = 220, left = 44, right = 88, upper = 10, lower = 24;
    const x = lap => left + (last === first ? 0 : (lap - first) / (last - first)) * (width - left - right);
    const y = gap => upper + gap / ticks.at(-1) * (height - upper - lower);
    const svg = svgEl('svg', {viewBox: `0 0 ${width} ${height}`, width, height, class: 'live-gap-svg', tabindex: '0', role: 'group',
      'aria-label': `Gap to the leader, laps ${first} to ${last}. Use the arrow keys to read each lap.`});
    for (const tick of ticks) {
      svg.append(svgEl('line', {x1: left, x2: width - right, y1: y(tick), y2: y(tick), class: 'live-gap-grid'}));
      const label = svgEl('text', {x: left - 6, y: y(tick) + 4, class: 'live-gap-axis', 'text-anchor': 'end'}); label.textContent = tick ? `+${tick}` : 'Leader'; svg.append(label);
    }
    const lapLabel = (lap, anchor) => { const t = svgEl('text', {x: x(lap), y: height - 6, class: 'live-gap-axis', 'text-anchor': anchor}); t.textContent = `Lap ${lap}`; return t; };
    svg.append(lapLabel(first, 'start'));
    if (last !== first) svg.append(lapLabel(last, 'end'));
    const compared = new Set(chosen);
    // End labels at least 12 px apart, top to bottom, so close cars stay readable.
    const tags = new Map(), placed = series.map(({d, points}) => ({d, y: y(points.at(-1).gap)})).sort((a, b) => a.y - b.y);
    placed.forEach((tag, i) => { tags.set(tag.d.number, i ? Math.max(tag.y, tags.get(placed[i - 1].d.number) + 12) : tag.y); });
    // Backward pass keeps close finishes clear of the lap axis.
    let ceiling = height - lower;
    for (const {d} of placed.reverse()) {
      const at = Math.min(ceiling, tags.get(d.number));
      tags.set(d.number, at);
      ceiling = at - 12;
    }
    // Teammates share a colour: the second car of a team (by running order) is dashed.
    const seen = new Set(), dashed = new Set();
    for (const {d} of series) { const c = colour(d); if (seen.has(c)) dashed.add(d.number); seen.add(c); }
    for (const {d, points} of [...series].sort((a, b) => compared.has(a.d.number) - compared.has(b.d.number))) {
      const strong = compared.has(d.number) || !compared.size;
      let path = '', previous = null;
      for (const p of points) { path += `${previous && p.lap === previous + 1 ? 'L' : 'M'}${x(p.lap).toFixed(1)} ${y(p.gap).toFixed(1)}`; previous = p.lap; }
      svg.append(svgEl('path', {d: path, class: `live-gap-line${strong ? ' is-strong' : ''}${dashed.has(d.number) ? ' is-second' : ''}`, stroke: colour(d)}));
      const end = points.at(-1), edge = width - right;
      svg.append(svgEl('circle', {cx: x(end.lap), cy: y(end.gap), r: 2.5, fill: colour(d)}));
      svg.append(svgEl('line', {x1: x(end.lap) + 3, y1: y(end.gap), x2: edge + 12, y2: tags.get(d.number),
        stroke: colour(d), 'stroke-dasharray': '2 2', opacity: .7}));
      const tag = svgEl('text', {x: edge + 15, y: tags.get(d.number) + 4, class: `live-gap-tag${strong ? ' is-strong' : ''}`, fill: colour(d)});
      tag.textContent = d.code; svg.append(tag);
      const value = svgEl('text', {x: width - 2, y: tags.get(d.number) + 4, class: 'live-gap-axis', 'text-anchor': 'end'});
      value.textContent = end.lap !== last ? 'L' + end.lap : end.gap ? '+' + end.gap.toFixed(1) : '0.0';
      svg.append(value);
    }
    const cursor = svgEl('line', {y1: upper, y2: height - lower, class: 'live-gap-cursor', visibility: 'hidden'});
    svg.append(cursor);
    const readout = $(page, 'gapReadout');
    const show = lap => {
      gapCursor = lap;
      if (lap == null) { cursor.setAttribute('visibility', 'hidden'); readout.textContent = ''; svg.removeAttribute('aria-describedby'); return; }
      cursor.setAttribute('x1', x(lap)); cursor.setAttribute('x2', x(lap)); cursor.setAttribute('visibility', 'visible');
      const values = series.map(({d, points}) => { const p = points.find(q => q.lap === lap); return p ? `${d.code} ${p.gap ? `+${p.gap.toFixed(1)} s` : 'leader'}` : null; }).filter(Boolean);
      readout.textContent = `Lap ${lap}: ${values.join(', ')}`;
      svg.setAttribute('aria-describedby', readout.id || (readout.id = 'liveGapReadout'));
    };
    svg.addEventListener('keydown', event => {
      if (event.key === 'Escape') { show(null); return; }
      if (!globalThis.ApexChartKit.NAV_KEYS.includes(event.key)) return;
      event.preventDefault();
      const step = ['ArrowRight', 'ArrowUp'].includes(event.key) ? 1 : ['ArrowLeft', 'ArrowDown'].includes(event.key) ? -1 : 0;
      show(event.key === 'Home' ? first : event.key === 'End' ? last : Math.max(first, Math.min(last, (gapCursor ?? (step > 0 ? first - 1 : last + 1)) + step)));
    });
    svg.addEventListener('pointermove', event => {
      const box = svg.getBoundingClientRect(), fraction = (event.clientX - box.left) / box.width * width;
      show(Math.max(first, Math.min(last, Math.round(first + (fraction - left) / (width - left - right) * (last - first)))));
    });
    svg.addEventListener('pointerleave', () => { if (document.activeElement !== svg) show(null); });
    svg.addEventListener('blur', () => show(null));
    // A replay tick can replace the focused chart between two arrow presses.
    const focused = box.contains(document.activeElement), lap = gapCursor;
    box.replaceChildren(svg);
    if (focused) svg.focus({preventScroll: true});
    if (lap != null) show(Math.max(first, Math.min(last, lap)));
  }
  // Each driver's tyre stints across the race so far, in the site's compound colours, with the stops between them.
  let selectedStint = '';
  function renderStints(drivers) {
    const box = $(page, 'stints');
    const last = Math.max(0, ...drivers.flatMap(d => (lapLists[d.number] || []).map(l => l.lap)));
    if (!last) { box.replaceChildren(el('p', 'live-empty', 'Stints appear as laps complete.')); return; }
    const typical = pitLoss();
    const choices = [];
    const rows = drivers.map(d => {
      const stints = [];
      for (const lap of lapLists[d.number] || []) {
        const compound = lap.tyre?.compound, key = lap.tyre?.stint ?? compound;
        if (!compound) continue;
        const current = stints.at(-1);
        if (current && current.key === key && current.to + 1 === lap.lap) current.to = lap.lap;
        else stints.push({key, compound, from: lap.lap, to: lap.lap});
      }
      if (!stints.length) return null;
      const row = el('div', 'live-stint-row'); row.classList.toggle('is-picked',chosen.includes(d.number));
      const name = el('span', 'live-stint-driver'); const bar = el('i'); bar.style.background = colour(d); name.append(bar, el('strong', null, d.code));
      const track = el('div', 'live-stint-track');
      for (const stint of stints) {
        const block = el('span', 'live-stint');
        block.style.left = `${(stint.from - 1) / last * 100}%`; block.style.width = `${(stint.to - stint.from + 1) / last * 100}%`;
        block.style.setProperty('--tyre', globalThis.ApexChartKit.tyreColour(stint.compound));
        block.title = `${stint.compound.toLowerCase()}, laps ${stint.from}–${stint.to}`;
        const key = d.number + '/' + stint.from;
        const loss = stints[0] !== stint && (lapLists[d.number] || []).some(l=>l.pit && Math.abs(l.lap-stint.from)<=1);
        if (loss && typical != null) {
          block.title += ' · typical stop loss ' + typical.toFixed(1) + ' s (field estimate)';
          block.classList.add('has-stop');
        }
        const text = d.code + ' · ' + block.title;
        choices.push({key, text:d.code+' · L'+stint.from+'–'+stint.to, detail:text, block});
        block.onclick = () => { selectedStint = key; update(); };
        track.append(block);
      }
      const words = stints.map(st => `${st.compound.toLowerCase()} laps ${st.from}–${st.to}`).join(', ');
      row.setAttribute('role', 'img'); row.setAttribute('aria-label', `${d.code}: ${words || 'no tyre data yet'}`);
      row.append(name, track);
      return row;
    });
    const picker = box.querySelector('select') || el('select');
    picker.setAttribute('aria-label','Inspect tyre stint');
    const note = el('span','live-note');
    const update = () => {
      const active = choices.find(c=>c.key===selectedStint);
      picker.value = active?.key || '';
      note.textContent = active?.detail || '';
      choices.forEach(c=>c.block.classList.toggle('is-inspected',active===c));
    };
    const options = [new Option('Inspect stint',''),...choices.map(c=>new Option(c.text,c.key))];
    if (options.length !== picker.length || options.some((o,i)=>o.text!==picker.options[i].text || o.value!==picker.options[i].value)) picker.replaceChildren(...options);
    picker.onchange = () => { selectedStint = picker.value; update(); };
    if (!picker.parentNode) box.prepend(picker);
    for (const child of [...box.children]) if (!child.contains(picker)) child.remove();
    box.append(note,...rows.filter(Boolean));
    update();
  }

  // ---------- race strategy (races): battles, pace trends and a pit call, from timing gaps and completed laps ----------
  // Pace: the mean of a driver's last three clean laps (no pit lap, within 107% of their best). Trend: that pace against the
  // leader's over the same laps, seconds per lap (negative = catching). Pit loss: measured from this race's stops so far,
  // the median of (in-lap + out-lap - two clean laps around them); until a stop is seen it is not shown. Rejoin: where a car
  // would come out if it pitted now, counting the cars whose gap to the leader is below its gap plus the pit loss.
  const lapClock = t => globalThis.ApexChartKit.lapClock(t);
  const gapSeconds = text => { const n = parseFloat(String(text || '').replace('+', '')); return /L/i.test(String(text || '')) ? null : (Number.isFinite(n) ? n : null); };
  function cleanLaps(number) {
    const laps = (lapLists[number] || []).filter(l => l.seconds && !l.pit);
    const best = Math.min(...laps.map(l => l.seconds));
    return laps.filter(l => l.seconds <= best * 1.07);
  }
  const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
  function pitLoss() {
    const losses = [];
    for (const laps of Object.values(lapLists)) {
      laps.forEach((l, i) => {
        const next = laps[i + 1];
        if (!l.pit || !next?.pit || !l.seconds || !next.seconds) return;
        const around = [laps[i - 1], laps[i + 2]].filter(x => x?.seconds && !x.pit).map(x => x.seconds);
        if (around.length) losses.push(l.seconds + next.seconds - 2 * mean(around));
      });
    }
    losses.sort((a, b) => a - b);
    return losses.length ? losses[Math.floor(losses.length / 2)] : null;
  }
  // The third view follows the session: race strategy, the qualifying cut, or practice long runs. The feed's session type
  // decides (a sprint is a race; sprint qualifying is qualifying), then the name.
  function sessionKind() {
    const type = String(state?.session?.type || ''), name = String(state?.session?.name || '');
    if (/^race$/i.test(type)) return 'race';
    if (/qualifying/i.test(type)) return 'qualifying';
    if (/practice/i.test(type)) return 'practice';
    return /qualifying|shootout/i.test(name) ? 'qualifying' : /practice/i.test(name) ? 'practice' : /race|sprint/i.test(name) ? 'race' : null;
  }
  const VIEWS = {race: ['Race', 'Race strategy'], qualifying: ['Qualifying', 'Qualifying'], practice: ['Long runs', 'Long runs']};
  function syncSessionView() {
    const [tab, title] = VIEWS[sessionKind()] || VIEWS.race;
    if ($(page, 'sessionView').textContent !== tab) $(page, 'sessionView').textContent = tab;
    if ($(page, 'engineerTitle').textContent !== title) $(page, 'engineerTitle').textContent = title;
  }
  // Qualifying: how many cars go through this part. Twenty-two cars drop six in Q1 and Q2 (twenty drop five); the part is
  // read from how many are still running, since the feed's snapshot has no part number.
  function qualifyingCut() {
    const field = (state?.drivers || []).filter(d => d.position);
    const out = field.length > 20 ? 6 : 5, running = field.filter(d => !d.knocked_out).length;
    if (running > field.length - out) return {part: 'Q1', through: field.length - out};
    if (running > 10) return {part: 'Q2', through: 10};
    return {part: 'Q3', through: null};
  }
  // A lap in progress, projected: this lap's completed sectors plus the driver's best for the rest.
  function projectedLap(d) {
    const done = (d.sectors || []).map(sector => lapSecondsOf(sector?.time));
    const bests = (d.best_sectors || []).map(lapSecondsOf);
    const completed = done.findIndex(value => !Number.isFinite(value));
    if (completed <= 0 || completed > 2 || d.in_pit) return null;
    const rest = bests.slice(completed);
    if (rest.length !== 3 - completed || !rest.every(Number.isFinite)) return null;
    return done.slice(0, completed).reduce((a, b) => a + b, 0) + rest.reduce((a, b) => a + b, 0);
  }
  function renderEngineer() {
    const card = $(page, 'engineer');
    if (!card) return;
    syncSessionView();
    const kind = sessionKind();
    const other = $(page, 'sessionBody');
    other.hidden = kind !== 'qualifying' && kind !== 'practice';
    $(page, 'raceCharts').hidden = kind !== 'race';
    $(page, 'engineerTiles').hidden = !other.hidden;
    if (!other.hidden) {
      for (const node of [card.querySelector(':scope > .live-table-wrap'), card.querySelector('.explanation-only'), $(page, 'strategyEmpty')]) node.hidden = true;
      if (kind === 'qualifying') renderQualifying(other); else renderLongRuns(other);
      return;
    }
    const race = kind === 'race';
    const empty = $(page, 'strategyEmpty');
    empty.textContent = race ? 'Waiting for race timing.' : 'Race strategy is available during races and sprints.';
    const drivers = (state.drivers || []).filter(d => d.position && !d.retired && !d.stopped).sort((a, b) => a.position - b.position);
    const leader = drivers[0];
    empty.hidden = !!leader && race;
    card.querySelector(':scope > .live-table-wrap').hidden = !empty.hidden;
    card.querySelector('.explanation-only').hidden = !empty.hidden;
    if (!leader || !race) {
      $(page, 'engineerTiles').replaceChildren();
      $(page, 'engineerRows').replaceChildren();
      $(page, 'raceCharts').hidden = true;
      return;
    }
    renderGapChart(drivers); renderStints(drivers);
    const recent = number => { const laps = cleanLaps(number).slice(-3); return laps.length === 3 ? {pace: mean(laps.map(l => l.seconds)), laps: laps.map(l => l.lap)} : null; };
    const leaderPace = recent(leader.number);
    const loss = pitLoss();
    const rows = drivers.map(d => {
      const mine = recent(d.number), gap = d.position === 1 ? 0 : gapSeconds(d.gap), interval = d.position === 1 ? null : gapSeconds(d.interval);
      let trend = null;
      if (mine && leaderPace && d !== leader) {
        const theirs = cleanLaps(leader.number).filter(l => mine.laps.includes(l.lap));
        if (theirs.length === 3) trend = mine.pace - mean(theirs.map(l => l.seconds));
      }
      const rejoin = loss != null && gap != null ? 1 + drivers.filter(o => o !== d && (o.position === 1 ? 0 : gapSeconds(o.gap)) != null && (o.position === 1 ? 0 : gapSeconds(o.gap)) < gap + loss).length : null;
      return {d, mine, gap, interval, trend, rejoin};
    });
    // Tiles.
    const battle = rows.filter(r => r.interval != null).sort((a, b) => a.interval - b.interval)[0];
    const mover = rows.filter(r => r.trend != null).sort((a, b) => a.trend - b.trend)[0];
    const tile = (label, value, note) => { const t = el('div', 'live-engineer-tile'); t.append(el('small', null, label), el('b', null, value), el('span', null, note || '')); return t; };
    $(page, 'engineerTiles').replaceChildren(
      battle ? tile('Closest battle', `P${battle.d.position} ${battle.d.code}`, `${battle.interval.toFixed(3)} s to the car ahead`) : tile('Closest battle', '—'),
      mover ? tile('Pace mover', `P${mover.d.position} ${mover.d.code}`, `${mover.trend > 0 ? '+' : '−'}${Math.abs(mover.trend).toFixed(2)} s a lap on the leader`) : tile('Pace mover', '—', 'after three clean laps'),
      tile('Pit loss', loss != null ? `${loss.toFixed(1)} s` : '—', loss != null ? 'measured from this race’s stops' : 'after the first stops'));
    // Table.
    const body = $(page, 'engineerRows');
    body.replaceChildren(...rows.map(({d, mine, trend, rejoin}) => {
      const tr = el('tr');
      const who = el('td', 'live-driver'); const label = el('span', 'live-driver-label'), bar = el('i'); bar.style.background = colour(d);
      label.append(bar, el('strong', null, d.code)); who.append(label);
      const trendCell = el('td', `num${trend == null ? '' : trend < -.05 ? ' is-gain' : trend > .05 ? ' is-loss' : ''}`, trend == null ? '—' : `${trend > 0 ? '+' : '−'}${Math.abs(trend).toFixed(2)}`);
      const rejoinCell = el('td', 'num', rejoin == null ? '—' : `P${rejoin}${rejoin > d.position ? ` (−${rejoin - d.position})` : ''}`);
      tr.append(el('td', 'num', String(d.position)), who, tyreCell(d), el('td', 'num', d.pits ? String(d.pits) : '0'),
        el('td', 'num', mine ? lapClock(mine.pace) : '—'), trendCell, rejoinCell);
      return tr;
    }));
  }

  // ---------- which drivers are compared: one selection for the whole page ----------
  // A driver's chip (Compare), their row in the timing tower and their best time all add or remove that driver's fastest
  // lap, which follows them as they improve. `chosen` (the highlighted rows and labelled cars on the map) is the drivers
  // in the comparison. Other laps come from the lap picker.
  function resetLapComparison() {
    clearTimeout(compareRetryTimer);
    lapLists = {}; compareTraces = []; compareKey = ''; compareRequest = null; compareRetryAt = 0; picks = [];
    lapsFetchedAt = 0; autoPicked = false; seenBest = null; newBest = null;
    syncChosen();
  }
  function syncChosen() {
    chosen.splice(0, chosen.length, ...new Set(picks.map(pick => pick.driver)));
  }
  const hasFastest = number => picks.some(pick => pick.driver === number && pick.lap === 'fastest');
  function toggleFastest(number) {
    setFollowTop(false);   // choosing a lap by hand stops following the top two
    const at = picks.findIndex(pick => pick.driver === number && pick.lap === 'fastest');
    if (at >= 0) picks.splice(at, 1);
    else if (picks.length < MAX_PICKS) picks.push({driver: number, lap: 'fastest'});
    else return false;
    renderChips(); loadCompare(); renderLapChart(); renderTower(); queueDraw();
    return true;
  }
  // The session's fastest laps so far, quickest first (a best time F1 reports counts before its lap is recorded here).
  function rankedFastest() {
    return pickerDrivers().map(d => ({d, seconds: resolve({driver: d.number, lap: 'fastest'})?.seconds}))
      .filter(entry => Number.isFinite(entry.seconds)).sort((a, b) => a.seconds - b.seconds);
  }
  // Follow top two: the comparison is always the session's two fastest laps, changing as they change. A new fastest lap by
  // someone not being compared is offered instead (one tap compares it).
  let followTop = (() => { try { return localStorage.getItem('apex-live-follow-top') === '1'; } catch { return false; } })();
  let seenBest = null, newBest = null;
  function setFollowTop(on) {
    if (followTop === on) return;
    followTop = on;
    try { localStorage.setItem('apex-live-follow-top', on ? '1' : '0'); } catch { /* storage blocked */ }
    $(page, 'followTop').setAttribute('aria-pressed', String(on));
    if (on) { newBest = null; watchFastest(); }
    renderNewBest();
  }
  function watchFastest() {
    const ranked = rankedFastest(), top = ranked[0];
    if (!top) return;
    const id = `${top.d.number}:${top.seconds}`;
    if (followTop && ranked.length >= 2) {
      const want = ranked.slice(0, 2).map(entry => entry.d.number);
      if (picks.length !== 2 || picks.some((pick, i) => pick.driver !== want[i] || pick.lap !== 'fastest')) {
        picks = want.map(driver => ({driver, lap: 'fastest'})); autoPicked = true;
        renderChips(); loadCompare(); renderLapChart(); renderTower();
      }
    } else if (seenBest && seenBest !== id && !hasFastest(top.d.number)) {
      newBest = {number: top.d.number, code: top.d.code, time: resolve({driver: top.d.number, lap: 'fastest'})?.time};
    }
    seenBest = id;
    renderNewBest();
  }
  function renderNewBest() {
    const box = $(page, 'newBest');
    if (newBest && hasFastest(newBest.number)) newBest = null;
    box.hidden = !newBest;
    if (!newBest) return;
    $(page, 'newBestText').textContent = `${newBest.code} set the fastest lap${newBest.time ? `: ${newBest.time}` : ''}`;
    $(page, 'newBestCompare').textContent = `Compare ${newBest.code}`;
  }
  function compareNewBest() {
    if (!newBest) return;
    setFollowTop(false);
    const pick = {driver: newBest.number, lap: 'fastest'};
    if (picks.length < MAX_PICKS) picks.push(pick); else picks[picks.length - 1] = pick;
    newBest = null;
    renderChips(); loadCompare(); renderLapChart(); renderTower(); renderNewBest(); queueDraw();
  }
  // Opening Compare with nothing chosen starts with the two fastest drivers so far.
  let autoPicked = false;
  // Compare starts empty and stays as chosen; only Follow top two picks laps by itself.
  function autoPick() {
    if (followTop) watchFastest();
  }
  // The driver chips, in running order; pressed while their fastest lap is compared.
  function renderLapChart() {
    const drivers = $(page, 'chartDrivers');
    if (!drivers) return;
    const all = pickerDrivers().slice().sort((a, b) => (a.position ?? 99) - (b.position ?? 99));
    const focused = drivers.contains(document.activeElement) ? document.activeElement.dataset.driver : null;
    const full = picks.length >= MAX_PICKS;
    const chips = all.map(d => {
      const b = el('button', 'live-chart-driver'); b.type = 'button'; b.style.setProperty('--c', colour(d));
      b.dataset.driver = d.number;
      const on = hasFastest(d.number);
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-disabled', String(!on && full));
      b.append(el('i'), el('small', null, d.position ? `P${d.position}` : ''), el('strong', null, d.code));
      b.title = on ? `Remove ${d.code}'s fastest lap` : full ? 'Remove a lap first. Up to four can be compared.' : `Compare ${d.code}'s fastest lap`;
      b.addEventListener('click', () => toggleFastest(d.number));
      return b;
    });
    drivers.replaceChildren(...chips);
    if (focused) chips.find(node => node.dataset.driver === focused)?.focus({preventScroll: true});
    if (!all.length) drivers.replaceChildren(el('p', 'live-empty', 'Drivers appear here as they complete laps.'));
  }

  // ---------- completed lap comparison: up to four laps, the first is the reference ----------
  async function refreshLaps() {
    lapsFetchedAt = Date.now();
    if (refreshLaps.busy) return;
    refreshLaps.busy = true;
    const session = state?.session?.path;
    try {
      const laps = await api('laps');
      if (session !== state?.session?.path) { lapsFetchedAt = 0; return; }
      lapLists = laps;
    } catch { return; } finally { refreshLaps.busy = false; }
    // Colours follow the session as it runs: a new session or personal best elsewhere recolours these laps at once.
    const workspace = page.querySelector('.live-grid').dataset.workspace;
    if (workspace === 'laps') { autoPick(); watchFastest(); renderChips(); renderSectorTable(); loadCompare(); renderLapChart(); }
    if ($(page, 'lapPicker').matches?.(':popover-open')) renderPicker();
    if (page.querySelector('.live-grid').dataset.workspace === 'strategy') renderEngineer();
  }
  const pickerDrivers = () => (state?.drivers || []).filter(d => lapLists[d.number]?.length || (source?.kind === 'live' && d.best));
  async function openSessionAnalysis() {
    const session = state?.session;
    const selected = picks.map((pick, i) => ({code: driverFor(pick.driver).code, lap: displayedLap(pick, i)?.lap})).filter(entry => entry.lap != null);
    if (!session?.year || !session.name || !selected.length || !window.ApexUrl) return;
    const button = $(page, 'sessionAnalysis');
    button.disabled = true;
    try {
      const r = await fetch(`assets/data/events/${Number(session.year)}.json`);
      if (!r.ok) throw new Error();
      const calendar = await r.json();
      const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const date = String(session.path || '').match(/\/(\d{4}-\d{2}-\d{2})_[^/]+\/$/)?.[1];
      const event = calendar.find(item => normalize(item.name) === normalize(session.meeting))
        || (date && calendar.find(item => String(item.session_dates?.[session.name] || '').startsWith(date)));
      if (!event?.round) throw new Error();
      location.href = window.ApexUrl.href('session', {year: session.year, round: event.round, session: session.name,
        laps: selected.map(({code, lap}) => `${code}.${lap}`).join(',')});
    } catch {
      $(page, 'lapsNote').textContent = 'Could not find this session in the Session analysis calendar.';
    } finally { button.disabled = false; }
  }
  function compareBest(driver) {
    setFollowTop(false);
    let index = picks.findIndex(p => p.driver === driver && p.lap === 'fastest');
    if (index < 0) {
      if (picks.length >= MAX_PICKS) return;
      index = picks.push({driver, lap: 'fastest'}) - 1;
    }
    showWorkspace('laps');
    renderChips(); loadCompare();
    $(page, 'lapChips').querySelector(`[data-pick="${index}"]`)?.focus();
  }
  // The lap a pick points at now ('latest' and 'fastest' move on as laps complete).
  function resolve(pick) {
    const laps = lapLists[pick.driver] || [];
    if (pick.lap === 'latest') return laps.filter(l => l.push).at(-1) || null;
    if (pick.lap === 'fastest') {
      const time = source?.kind === 'live' ? driverFor(pick.driver).best : null;
      const seconds = lapSecondsOf(time);
      if (Number.isFinite(seconds)) return laps.find(l => !l.pit && l.seconds === seconds) || {lap: null, time, seconds};
      return laps.find(l => l.fastest) || null;
    }
    if (pick.lap === 'last') return laps.at(-1) || null;
    return laps.find(l => l.lap === Number(pick.lap)) || null;
  }
  function displayedLap(pick, index) {
    const lap = resolve(pick), trace = compareTraces[index];
    return lap && lap.lap == null && trace?.driver === pick.driver && trace.seconds === lap.seconds ? trace : lap;
  }
  // Each lap its team colour; a second lap from the same team (or driver) takes a contrasting neutral.
  function pickColours() {
    const used = [], spare = [css('--ui-label') || '#fff', '#a1a1aa', '#f5a524'];
    return picks.map(p => {
      let c = colour(driverFor(p.driver));
      if (used.includes(c)) c = spare.find(x => !used.includes(x)) || c;
      used.push(c); return c;
    });
  }
  const MODE_NAMES = {latest: 'Latest push', fastest: 'Fastest', last: 'Last'};
  function formatGap(seconds) { return `${seconds > 0 ? '+' : seconds < 0 ? '−' : '±'}${Math.abs(seconds).toFixed(3)}`; }
  function renderChips() {
    syncChosen();
    const box = $(page, 'lapChips'), colours = pickColours(), ref = picks[0] && resolve(picks[0]);
    $(page, 'sessionAnalysis').hidden = !state?.session?.year || !picks.length || !picks.every((p, i) => displayedLap(p, i)?.lap != null);
    const focused = box.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = focused?.hasAttribute('data-reference') ? 'reference' : focused?.hasAttribute('data-remove') ? 'remove' : 'pick';
    const chips = picks.map((pick, i) => {
      const lap = displayedLap(pick, i), d = driverFor(pick.driver);
      // The main site's comparison pill (loaded-lap-pill): team dot, code, lap, time, "Ref" on the reference, ×. Which lap a
      // moving pick follows and the gap to the reference are in its title.
      const chip = el('div', `loaded-lap-pill${i ? '' : ' reference'}`); chip.setAttribute('role', 'listitem'); chip.style.setProperty('--team', colours[i]);
      const body = el('button', `loaded-lap-main${i ? '' : ' reference'}`); body.type = 'button'; body.dataset.pick = String(i);
      const label = lap?.lap != null ? `L${lap.lap}` : lap ? 'Time only' : '—';
      body.setAttribute('aria-label', `Change lap ${i + 1}: ${d.code} ${label} ${lap?.time || ''}`.trim());
      body.append(el('b', null, d.code), el('span', null, label), el('strong', null, lap?.time || 'no lap yet'));
      const gap = i && lap?.seconds && ref?.seconds ? `${formatGap(lap.seconds - ref.seconds)} s to the reference` : i ? '' : 'Reference lap';
      body.title = [typeof pick.lap === 'string' ? `${MODE_NAMES[pick.lap]} lap, follows new laps` : '', gap, 'Select to change'].filter(Boolean).join(' · ');
      const remove = el('button', 'remove', '×'); remove.type = 'button'; remove.dataset.remove = String(i);
      remove.setAttribute('aria-label', `Remove ${d.code} lap from the comparison`);
      chip.append(body);
      if (i) {
        const reference = el('button', 'live-make-reference', 'Set ref');
        reference.type = 'button'; reference.dataset.reference = String(i);
        reference.setAttribute('aria-label', `Set ${d.code} as reference`);
        chip.append(reference);
      }
      chip.append(remove);
      return chip;
    });
    if (picks.length < MAX_PICKS) {
      const add = el('button', 'live-lap-add', '+ Add driver or lap'); add.type = 'button'; add.dataset.pick = 'add';
      add.disabled = !pickerDrivers().length; chips.push(add);
    }
    if (!pickerDrivers().length) chips.unshift(el('p', 'live-empty', 'Laps appear here as drivers complete them.'));
    box.replaceChildren(...chips);
    if (focused) [...box.querySelectorAll(`[data-${focusKey}]`)].find(button => button.dataset[focusKey] === focused.dataset[focusKey])?.focus({preventScroll: true});
  }
  // The picker: drivers in running order, then the chosen driver's laps.
  let pickerTarget = null, pickerDriver = null, pickerAnchor = null;
  function closePicker() {
    $(page, 'lapPicker').hidePopover?.();
    const anchor = [...$(page, 'lapChips').querySelectorAll('[data-pick]')].find(button => button.dataset.pick === pickerAnchor);
    anchor?.focus({preventScroll: true});
  }
  function openPicker(anchor, index) {
    const drivers = pickerDrivers();
    pickerAnchor = anchor.dataset.pick;
    pickerTarget = index; pickerDriver = index == null ? (drivers.find(d => !picks.some(p => p.driver === d.number)) || drivers[0])?.number : picks[index].driver;
    const picker = $(page, 'lapPicker');
    $(page, 'pickerTitle').textContent = index == null ? 'Add a driver or lap' : `Change lap ${index + 1}`;
    renderPicker();
    picker.showPopover?.();
    const r = anchor.getBoundingClientRect(), w = Math.min(420, innerWidth - 24);
    picker.style.width = w + 'px';
    picker.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.left)) + 'px';
    const below = r.bottom + 6, height = picker.offsetHeight;
    picker.style.top = (below + height > innerHeight - 12 ? Math.max(12, r.top - height - 6) : below) + 'px';
    picker.querySelector('[aria-pressed="true"]')?.focus({preventScroll: true});
  }
  function renderPicker() {
    const drivers = pickerDrivers(), current = pickerTarget == null ? null : picks[pickerTarget];
    $(page, 'pickerDrivers').replaceChildren(...drivers.map(d => {
      const b = el('button', 'live-picker-driver'); b.type = 'button';
      b.setAttribute('aria-pressed', String(d.number === pickerDriver)); b.style.setProperty('--team', colour(d));
      b.append(el('i'), el('strong', null, d.code), el('small', null, d.position ? `P${d.position}` : ''));
      b.addEventListener('click', () => {
        pickerDriver = d.number;
        renderPicker();
        $(page, 'pickerDrivers').querySelector('[aria-pressed="true"]')?.focus({preventScroll: true});
      });
      return b;
    }));
    const laps = lapLists[pickerDriver] || [], fastest = resolve({driver: pickerDriver, lap: 'fastest'});
    const row = (value, title, lap, extra = '') => {
      const b = el('button', 'live-picker-lap'); b.type = 'button';
      const selected = current && current.driver === pickerDriver && String(current.lap) === String(value);
      b.setAttribute('aria-pressed', String(!!selected));
      b.append(el('span', null, title), el('b', null, lap?.time || '—'));
      if (extra) b.append(el('small', null, extra));
      if (lap && (value === 'fastest' || fastest?.lap === lap.lap)) b.classList.add('is-fastest');
      if (lap?.pit) b.classList.add('is-pit');
      b.disabled = !lap;
      b.addEventListener('click', () => choose(value));
      return b;
    };
    const latest = laps.filter(l => l.push).at(-1);
    const rows = [
      row('latest', latest ? `Latest push · L${latest.lap}` : 'Latest push lap', latest, 'follows new laps'),
      row('fastest', fastest?.lap != null ? `Fastest · L${fastest.lap}` : 'Fastest lap', fastest, fastest && fastest.lap == null ? 'time only' : 'follows new bests'),
      el('div', 'live-picker-rule'),
      ...laps.slice().reverse().map(l => row(l.lap, `Lap ${l.lap}`, l, l.pit ? 'pit lap' : l.push ? '' : 'not a push lap')),
    ];
    $(page, 'pickerLaps').replaceChildren(...rows);
  }
  function choose(value) {
    if (!$(page, 'lapPicker').matches?.(':popover-open') || (pickerTarget == null && picks.length >= MAX_PICKS)) return;
    setFollowTop(false);
    const pick = {driver: pickerDriver, lap: value};
    if (pickerTarget == null) picks.push(pick); else picks[pickerTarget] = pick;
    pickerAnchor = String(pickerTarget ?? picks.length - 1);
    renderChips(); closePicker(); loadCompare(); renderLapChart();
  }
  async function loadCompare() {
    const entries = picks.map(pick => ({pick, lap: resolve(pick)}));
    const key = entries.map(({pick, lap}) => `${pick.driver}:${pick.lap}:${lap?.lap}:${lap?.time || ''}:${lap?.distance ?? ''}`).join('|');
    const changed = key !== compareKey;
    if (changed) {
      clearTimeout(compareRetryTimer);
      const previous = new Map(compareKey.split('|').map((part, i) => [part, compareTraces[i]]));
      compareTraces = key.split('|').map(part => previous.get(part) || null);
      compareRequest = null; compareRetryAt = 0; compareKey = key;
    }
    renderSectorTable();
    if (compareRequest || (!changed && (!compareRetryAt || Date.now() < compareRetryAt))) return;
    const pending = entries.map(({lap}, i) => Boolean(lap && !compareTraces[i]));
    if (!pending.some(Boolean)) { traceStatus(); return; }
    const request = {};
    compareRequest = request;
    traceStatus();
    queueDraw();
    const traces = await Promise.all(entries.map(async ({pick, lap}, i) => {
      if (!pending[i]) return compareTraces[i] || null;
      const trace = await api(`lap?driver=${encodeURIComponent(pick.driver)}&lap=${lap.lap ?? 'fastest'}`, {signal: AbortSignal.timeout(15000)}).catch(() => null);
      if (trace?.x?.length > 1 && (lap.lap != null || trace.seconds === lap.seconds)) {
        if (compareRequest === request) {
          compareTraces[i] = trace; renderChips(); renderSectorTable(); traceStatus(); queueDraw();
        }
        return trace;
      }
      return null;
    }));
    if (compareRequest !== request) return;
    compareRequest = null;
    compareTraces = traces;
    compareRetryAt = pending.some((needed, i) => needed && !traces[i]) ? Date.now() + 15_000 : 0;
    clearTimeout(compareRetryTimer);
    if (compareRetryAt) compareRetryTimer = setTimeout(() => {
      if (active && page.querySelector('.live-grid').dataset.workspace === 'laps') void loadCompare();
    }, 15_000);
    traceStatus();
    renderChips(); renderSectorTable(); queueDraw();
  }
  function traceStatus() {
    const status = $(page, 'traceStatus');
    const missing = picks.filter((pick, i) => resolve(pick) && !compareTraces[i]).map(pick => driverFor(pick.driver).code);
    // Laps from before this PC started recording come from published session data, which appears a while after the lap.
    const published = picks.filter((pick, i) => compareTraces[i]?.origin === 'published').map(pick => driverFor(pick.driver).code);
    // Without an F1 TV sign-in Formula 1 sends timing but no car data, so live laps have times and no telemetry.
    const noCarData = source?.kind === 'live' && source.running && source.authenticated === false;
    const message = missing.length ? (compareRequest ? `Loading telemetry for ${missing.join(', ')}…` : noCarData
      ? `No car telemetry on this connection: Formula 1 sends it only with an F1 TV sign-in. Sign in from F1 TV account and Live reconnects with telemetry.`
      : `Waiting for telemetry for ${missing.join(', ')}. Apex retries automatically.`)
      : published.length ? `${published.join(', ')}: from published session data (driven before this PC started recording).` : '';
    if (status.textContent !== message) status.textContent = message;
    status.hidden = !message;
  }
  // Sector times of the compared laps in F1's colours for the session: purple the session's fastest, green the driver's
  // personal best, yellow neither. The bests come from every lap of the session the app holds (F1's own flags are only
  // true at the moment a lap finishes). The gap to the reference sits underneath in neutral grey.
  function sessionBests() {
    const overall = [Infinity, Infinity, Infinity, Infinity], personal = {};
    for (const [number, laps] of Object.entries(lapLists)) {
      const mine = personal[number] = [Infinity, Infinity, Infinity, Infinity];
      for (const lap of laps) {
        const values = [0, 1, 2].map(i => lap.sectors?.[i]?.seconds);
        values.forEach((v, k) => { if (v) { mine[k] = Math.min(mine[k], v); overall[k] = Math.min(overall[k], v); } });
      }
    }
    for (const d of pickerDrivers()) {
      const mine = personal[d.number] ??= [Infinity, Infinity, Infinity, Infinity];
      mine[3] = resolve({driver: d.number, lap: 'fastest'})?.seconds ?? Infinity;
      overall[3] = Math.min(overall[3], mine[3]);
    }
    return {overall, personal};
  }
  function renderSectorTable() {
    const box = $(page, 'sectorTable'), colours = pickColours();
    const rows = picks.map((pick, i) => {
      const lap = displayedLap(pick, i);
      return lap && {trace: {...lap, driver: pick.driver}, colour: colours[i], index: i};
    }).filter(Boolean);
    if (!rows.length) {
      box.replaceChildren();
      for (const attribute of ['tabindex', 'role', 'aria-label']) box.removeAttribute(attribute);
      return;
    }
    const value = (r, k) => (k < 3 ? r.trace.sectors?.[k]?.seconds : r.trace.seconds) ?? null;
    const text = (r, k) => (k < 3 ? r.trace.sectors?.[k]?.time : r.trace.time) || null;
    const bests = sessionBests(), close = (a, b) => Math.abs(a - b) < 0.0005;
    const grid = el('div', 'live-sectors'); grid.setAttribute('role', 'table'); grid.setAttribute('aria-label', 'Sector times of the compared laps');
    const head = el('div', 'live-sectors-row is-head'); head.setAttribute('role', 'row');
    ['Lap', 'Sector 1', 'Sector 2', 'Sector 3', 'Lap time'].forEach(label => { const c = el('span', null, label); c.setAttribute('role', 'columnheader'); head.append(c); });
    grid.append(head);
    rows.forEach(r => {
      const i = r.index, reference = rows[0].index === 0 ? rows[0] : null;
      const row = el('div', 'live-sectors-row'); row.setAttribute('role', 'row');
      const who = el('div', 'live-sectors-who'); who.setAttribute('role', 'rowheader'); who.style.setProperty('--team', r.colour);
      who.append(el('i'), el('strong', null, driverFor(r.trace.driver).code), el('small', null, r.trace.lap == null ? 'Time only' : `L${r.trace.lap}`));
      if (!i && rows.length > 1) {
        const badge = el('span', 'live-sector-ref', 'Ref');
        badge.setAttribute('aria-label', 'Reference lap');
        who.append(badge);
      }
      row.append(who);
      for (let k = 0; k < 4; k++) {
        const v = value(r, k), ref = reference ? value(reference, k) : null, cell = el('div', 'live-sectors-cell'); cell.setAttribute('role', 'cell');
        if (k === 3) cell.classList.add('is-lap');
        if (!i) cell.classList.add('is-ref');
        const gap = i && v != null && ref != null ? v - ref : null;
        cell.dataset.tone = v == null ? 'none' : close(v, bests.overall[k]) ? 'overall' : close(v, bests.personal[r.trace.driver]?.[k] ?? Infinity) ? 'personal' : 'slower';
        cell.title = {overall: 'Fastest of the session', personal: `${driverFor(r.trace.driver).code}'s personal best`, slower: `Neither the session's nor the driver's best`}[cell.dataset.tone] || '';
        cell.append(el('b', null, text(r, k) || '—'));
        if (gap != null) cell.append(el('small', gap > 0 ? 'is-slower' : gap < 0 ? 'is-faster' : null, formatGap(gap)));
        row.append(cell);
      }
      grid.append(row);
    });
    const legend = el('div', 'live-sectors-legend');
    [['var(--f1-purple)', 'Session best'], ['var(--f1-green)', 'Personal best'], ['var(--f1-yellow)', 'Neither'], [null, 'Gaps against the first lap: − faster, + slower']].forEach(([tone, label]) => {
      const item = el('span'); if (tone) { const bar = el('i'); bar.style.setProperty('--tone', tone); item.append(bar); } item.append(label); legend.append(item);
    });
    box.replaceChildren(grid, legend);
    box.tabIndex = 0;
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Compared lap splits');
  }

  const traceFrames = new WeakMap();
  function updateTelemetryFrame(container, mode, laps, emptyMessage) {
    let view = traceFrames.get(container);
    if (!view) {
      const message = el('p', 'live-empty');
      container.append(message);
      view = {message, frame: null, payload: null};
      traceFrames.set(container, view);
    }
    const ready = laps.some(lap => lap.trace?.x?.length > 1);
    view.message.hidden = !emptyMessage || (ready && mode !== 'current');
    if (view.message.textContent !== emptyMessage) view.message.textContent = emptyMessage;
    if (!ready) {
      if (view.frame) view.frame.hidden = true;
      view.payload = null;
      return;
    }
    if (!view.frame) {
      const frame = el('iframe', 'live-telemetry-frame');
      frame.setAttribute('height', '0');
      frame.title = mode === 'current' ? 'Current lap telemetry charts' : 'Completed lap telemetry charts';
      frame.src = 'telemetry-frame.html' + assetVersion;
      frame.addEventListener('load', () => {
        if (view.payload) frame.contentWindow?.ApexTelemetryFrame?.update(view.payload);
      });
      view.frame = frame;
      container.append(frame);
    }
    const session = state?.session || {};
    const theme = document.documentElement.dataset.surface === 'black' ? 'black' : document.documentElement.dataset.theme;
    const key = session.path || [session.year, session.meeting, session.name].join(':');
    const previous = view.payload;
    view.frame.hidden = false;
    const corners = guideCorners(circuitGuide());
    if (previous?.key === key && previous.theme === theme && previous.corners === corners && previous.laps.length === laps.length &&
        laps.every((lap, index) => ['code', 'lap', 'seconds', 'colour', 'trace'].every(field => lap[field] === previous.laps[index][field]))) return;
    view.payload = {mode, key, year: session.year, theme, event: session.meeting, title: [session.meeting, session.name].filter(Boolean).join(' · '), laps, corners,
      distance: mode === 'current' ? currentLaps?.length : null, sectors: currentLaps?.sector_marks};
    view.frame.contentWindow?.ApexTelemetryFrame?.update(view.payload);
  }

  // The circuit guide's corners for laps recorded here (they carry none of their own). Once the outline is learned each
  // corner is placed as a distance from the timing line along it, the same measure the PC gives those laps' distance
  // (outline in decimetres, origin at the line's projection), so corners need no position track on the lap. Before
  // that, the corners go as track positions. One array per guide and outline, so an unchanged pair does not redraw.
  const cornerRows = new WeakMap();
  function placeOnOutline(rows, shape) {
    const points = shape?.points, line = shape?.line;
    if (!shape?.complete || !Array.isArray(points) || points.length < 10 || !Array.isArray(line)) return null;
    const ring = [...points, points[0]], along = [0];
    for (let i = 1; i < ring.length; i++) along.push(along[i - 1] + Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]));
    const length = along.at(-1);
    if (!(length > 0)) return null;
    const project = (x, y) => {
      let best = {at: 0, gap: Infinity};
      for (let i = 0; i < ring.length - 1; i++) {
        const [x0, y0] = ring[i], [x1, y1] = ring[i + 1], dx = x1 - x0, dy = y1 - y0, span = dx * dx + dy * dy;
        const f = span ? Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / span)) : 0;
        const gap = Math.hypot(x0 + f * dx - x, y0 + f * dy - y);
        if (gap < best.gap) best = {at: along[i] + f * Math.sqrt(span), gap};
      }
      return best;
    };
    const origin = project(Number(line[0]), Number(line[1])).at;
    const placed = rows.flatMap(row => {
      const spot = project(row.x, row.y);
      // As a fraction of the lap: right for laps measured on this outline and for laps scaled from integrated speed.
      return spot.gap < 600 ? [{number: row.number, letter: row.letter, fraction: +((((spot.at - origin) % length + length) % length) / length).toFixed(5), source: 'outline'}] : [];
    });
    return placed.length >= rows.length * .8 ? placed : null;   // most corners on the outline, or it is not this circuit
  }
  function guideCorners(guide) {
    if (!guide?.corners?.length) return null;
    const shape = outline?.complete ? outline : null;
    const id = shape ? `${shape.points?.length}:${shape.points?.[0]}:${shape.line}` : '';
    const memo = cornerRows.get(guide);
    if (memo && memo.id === id) return memo.rows;
    const rows = guide.corners.filter(c => Number.isFinite(Number(c.trackPosition?.x)) && Number.isFinite(Number(c.trackPosition?.y)))
      .map(c => ({number: c.number, letter: c.letter || '', x: Number(c.trackPosition.x), y: Number(c.trackPosition.y)}));
    const result = placeOnOutline(rows, shape) || rows;
    cornerRows.set(guide, {id, rows: result});
    return result;
  }
  function drawCompare() {
    const colours = pickColours();
    const laps = picks.map((pick, index) => {
      const entry = displayedLap(pick, index);
      return {code: driverFor(pick.driver).code, lap: entry?.lap, seconds: entry?.seconds,
        sectors: entry?.sectors, colour: colours[index], trace: compareTraces[index]};
    });
    updateTelemetryFrame($(page, 'compareCharts'), 'completed', laps, picks.length ? '' : 'Choose drivers above to compare their fastest laps.');
  }

  // ---------- canvases ----------
  function queueDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => {
      drawQueued = false;
      if (!active) return;
      const workspace = page.querySelector('.live-grid').dataset.workspace;
      if (workspace === 'timing') drawMap();
      if (workspace === 'laps') drawCompare();
    });
  }
  function sized(canvas) {
    const ratio = Math.min(3, Math.max(2, devicePixelRatio || 1)), w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return null;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
    const ctx = canvas.getContext('2d'); ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, w, h);
    return {ctx, w, h};
  }
  const css = name => getComputedStyle(page).getPropertyValue(name).trim();
  // The road as the main site's circuit guide draws it: a 7 px line per timing sector (S1 pink, S2 yellow, S3 blue),
  // a start/finish mark, and numbered corner beads placed with the guide's own helper (session-map.js).
  const SECTOR_COLOURS = ['#ff4081', '#e6bc24', '#40a9ed'];
  const guides = new Map();
  function circuitGuide() {
    const key = state?.session?.circuit_key, year = state?.session?.year;
    if (!key || !year) return null;
    const id = `${key}/${year}`;
    if (!guides.has(id)) {
      guides.set(id, null);
      fetch(`${base}/api/circuit-guide?key=${encodeURIComponent(key)}&year=${encodeURIComponent(year)}`).then(r => (r.ok ? r.json() : null))
        .then(data => { guides.set(id, data); queueDraw(); }).catch(() => {});
    }
    return guides.get(id);
  }
  function drawRoad(ctx, road, {w, h, px, py}) {
    const light = document.documentElement.dataset.theme === 'light';
    const nearest = (x, y) => { let best = 0, dist = Infinity; road.forEach((p, i) => { const d = Math.hypot(p.x - px(x), p.y - py(y)); if (d < dist) { dist = d; best = i; } }); return best; };
    const closed = outline.complete, n = road.length;
    const path = (from, count) => { ctx.beginPath(); for (let k = 0; k <= count; k++) { const p = road[(from + k) % n]; k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); } };
    ctx.lineJoin = 'round'; ctx.lineWidth = 7;
    const marks = closed && outline.line && outline.sectors?.every(Boolean) ? [outline.line, ...outline.sectors].map(([x, y]) => nearest(x, y)) : null;
    if (marks) {
      // Runs go forward from the line: line -> sector 1 end -> sector 2 end -> line.
      marks.forEach((from, k) => {
        const to = marks[(k + 1) % 3], count = (to - from + n) % n || n;
        ctx.lineCap = 'butt'; path(from, count); ctx.strokeStyle = SECTOR_COLOURS[k]; ctx.stroke();
      });
      // Sector changes: a short break in the page colour, as on the guide.
      ctx.lineCap = 'butt';
      marks.slice(1).forEach(i => { const a = road[(i - 1 + n) % n], b = road[(i + 1) % n], c = road[i], l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        ctx.beginPath(); ctx.moveTo(c.x - (b.x - a.x) / l * 1.2, c.y - (b.y - a.y) / l * 1.2); ctx.lineTo(c.x + (b.x - a.x) / l * 1.2, c.y + (b.y - a.y) / l * 1.2);
        ctx.strokeStyle = getComputedStyle(page).getPropertyValue('--lin-card').trim() || (light ? '#fff' : '#191a1b'); ctx.lineWidth = 9; ctx.stroke(); ctx.lineWidth = 7; });
      // Start/finish: a chequered bar across the road.
      const i = marks[0], a = road[(i - 1 + n) % n], b = road[(i + 1) % n], c = road[i], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / l, ny = (b.x - a.x) / l;
      ctx.beginPath(); ctx.moveTo(c.x - nx * 8, c.y - ny * 8); ctx.lineTo(c.x + nx * 8, c.y + ny * 8);
      ctx.strokeStyle = light ? '#1d1d1f' : '#f2f2f4'; ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.stroke();
    } else {
      ctx.lineCap = 'round'; path(0, closed ? n : n - 1); ctx.strokeStyle = light ? '#9a9aa2' : '#d0d0d6'; ctx.globalAlpha = .55; ctx.stroke(); ctx.globalAlpha = 1;
    }
    // Corner numbers from the circuit guide's data, in the same coordinates as the live car positions.
    const guide = circuitGuide();
    if (closed && guide?.corners?.length && typeof window.placeRoadBeads === 'function') {
      const lengths = [0]; for (let i = 1; i < n; i++) lengths.push(lengths[i - 1] + Math.hypot(road[i].x - road[i - 1].x, road[i].y - road[i - 1].y));
      const total = lengths[n - 1] || 1, centre = road.reduce((acc, p) => ({x: acc.x + p.x / n, y: acc.y + p.y / n}), {x: 0, y: 0});
      const pointAt = fraction => { const target = Math.max(0, Math.min(1, fraction)) * total; let i = 1; while (i < n - 1 && lengths[i] < target) i++;
        const a = road[i - 1], b = road[i], t = (target - lengths[i - 1]) / ((lengths[i] - lengths[i - 1]) || 1); return {x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t}; };
      const items = guide.corners.filter(c => Number.isFinite(Number(c.trackPosition?.x))).map(c => {
        const index = nearest(Number(c.trackPosition.x), Number(c.trackPosition.y)), anchor = road[index];
        return {fraction: lengths[index] / total, label: `${c.number}${c.letter || ''}`, outward: {x: anchor.x - centre.x, y: anchor.y - centre.y}};
      });
      ctx.font = window.canvasFont?.(9, 600) || '600 10px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const beads = window.placeRoadBeads(ctx, items, {road, pointAt, width: w, height: h, roadHalf: 3.5});
      for (const {x, y, radius, point} of beads) {
        if (Math.hypot(point.x - x, point.y - y) <= radius + 3.5 + 14) continue;
        ctx.beginPath(); ctx.moveTo(point.x, point.y); ctx.lineTo(x, y); ctx.strokeStyle = light ? 'rgba(29,29,31,.6)' : 'rgba(229,229,234,.65)'; ctx.lineWidth = 1; ctx.stroke();
      }
      for (const {x, y, radius, label} of beads) {
        ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fillStyle = getComputedStyle(page).getPropertyValue('--lin-card').trim() || (light ? '#ffffff' : '#191a1b'); ctx.fill(); ctx.strokeStyle = light ? '#1d1d1f' : '#e5e5ea'; ctx.lineWidth = 1.1; ctx.stroke();
        ctx.fillStyle = light ? '#1d1d1f' : '#f2f2f4'; ctx.fillText(label, x, y + .5);
      }
      ctx.textAlign = 'left';
    }
  }
  function drawMap() {
    const canvas = $(page, 'map'), points = outline?.points || [], cars = Object.entries(state?.positions || {}).filter(([, p]) => p.x || p.y);
    if (!bounds || !outline?.complete) {
      const xs = [...points.map(p => p[0]), ...cars.map(([, p]) => p.x)], ys = [...points.map(p => p[1]), ...cars.map(([, p]) => p.y)];
      bounds = xs.length ? {x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys)} : null;
    }
    // The wind arrow takes the top-right corner, so the track starts below it.
    const pad = 22, top = Number.isFinite(Number(state?.weather?.wind_direction)) && Number.isFinite(Number(state?.weather?.wind_speed)) ? 64 : pad;
    if (bounds && canvas.clientWidth) {
      const shape = (bounds.y1 - bounds.y0) / Math.max(1, bounds.x1 - bounds.x0);
      const height = `${Math.round(Math.min(460, Math.max(200, (canvas.clientWidth - pad * 2) * shape + pad + top)))}px`;
      if (canvas.style.height !== height) canvas.style.height = height;
    }
    const frame = sized(canvas); if (!frame) return;
    const {ctx, w, h} = frame;
    if (!bounds) { ctx.fillStyle = css('--ui-tertiary') || '#888'; ctx.font = canvasFont(12); ctx.textAlign = 'center'; ctx.fillText('No car positions yet', w / 2, h / 2); return; }
    const scale = Math.min((w - pad * 2) / Math.max(1, bounds.x1 - bounds.x0), (h - pad - top) / Math.max(1, bounds.y1 - bounds.y0));
    const ox = (w - (bounds.x1 - bounds.x0) * scale) / 2, oy = pad + (h - pad - top - (bounds.y1 - bounds.y0) * scale) / 2;
    const px = x => ox + (x - bounds.x0) * scale, py = y => h - (oy + (y - bounds.y0) * scale);
    if (points.length > 2) drawRoad(ctx, points.map(([x, y]) => ({x: px(x), y: py(y)})), {w, h, px, py});
    const order = new Map((state?.drivers || []).map(d => [d.number, d]));
    // Leader drawn last, on top.
    cars.sort(([a], [b]) => (order.get(b)?.position ?? 99) - (order.get(a)?.position ?? 99));
    ctx.font = window.canvasFont?.(10, 600) || '600 11px system-ui'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const labels = [];
    // Cars on track sit on the drawn road (their line differs a little from the learned one); cars in the pit lane are
    // hollow, dimmed rings at their real position, beside the road.
    const road = outline?.complete ? points.map(([rx, ry]) => [px(rx), py(ry)]) : [];
    const onRoad = (x, y) => {
      let best = null, dist = Infinity;
      for (let i = 0; i < road.length; i++) {
        const [ax, ay] = road[i], [bx, by] = road[(i + 1) % road.length], dx = bx - ax, dy = by - ay;
        const f = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), cx = ax + f * dx, cy = ay + f * dy, gap = Math.hypot(cx - x, cy - y);
        if (gap < dist) { dist = gap; best = [cx, cy]; }
      }
      return dist <= 12 ? best : null;
    };
    for (const [number, p] of cars) {
      const d = order.get(number) || {code: number}, picked = chosen.includes(number);
      const pit = d.in_pit || d.pit_out && false || (p.status && p.status !== 'OnTrack');
      let x = px(p.x), y = py(p.y);
      if (!pit) { const snapped = onRoad(x, y); if (snapped) [x, y] = snapped; }
      ctx.beginPath(); ctx.arc(x, y, picked ? 6.5 : 5, 0, Math.PI * 2);
      if (pit) {
        ctx.globalAlpha = .7; ctx.lineWidth = 2; ctx.strokeStyle = colour(d); ctx.stroke();
      } else {
        ctx.fillStyle = colour(d); ctx.fill();
        ctx.lineWidth = picked ? 2 : 1.2; ctx.strokeStyle = picked ? (css('--ui-label') || '#fff') : '#000000aa'; ctx.stroke();
        // A battle: within a second of the car ahead on the road.
        const gapAhead = parseFloat(String(d.interval || '').replace('+', ''));
        if (d.position > 1 && Number.isFinite(gapAhead) && gapAhead < 1 && !/L/i.test(String(d.interval))) {
          ctx.beginPath(); ctx.arc(x, y, (picked ? 6.5 : 5) + 3.5, 0, Math.PI * 2); ctx.lineWidth = 1.5; ctx.strokeStyle = '#ffd60a'; ctx.globalAlpha = .9; ctx.stroke(); ctx.globalAlpha = 1;
        }
      }
      if (picked || (d.position && d.position <= 3)) {
        // Labels never sit on each other: nudge down (then up) until the box is free.
        const text = d.code || number, width = ctx.measureText(text).width + 4;
        let ly = y, tries = 0;
        const hits = yy => labels.some(b => x + 8 < b.x + b.w && x + 8 + width > b.x && yy - 6 < b.y + 12 && yy + 6 > b.y);
        while (hits(ly) && tries < 8) { tries++; ly = y + (tries % 2 ? 1 : -1) * Math.ceil(tries / 2) * 12; }
        labels.push({x: x + 8, y: ly - 6, w: width});
        if (Math.abs(ly - y) > 4) { ctx.beginPath(); ctx.moveTo(x + 5, y); ctx.lineTo(x + 8, ly); ctx.strokeStyle = css('--ui-tertiary') || '#888'; ctx.lineWidth = 1; ctx.stroke(); }
        ctx.fillStyle = css('--ui-label') || '#fff'; ctx.fillText(text, x + 9, ly);
      }
      ctx.globalAlpha = 1;
    }
    // Wind: an arrow in the corner pointing where the wind blows to, with its speed.
    const wind = state?.weather || {}, from = Number(wind.wind_direction), speedMs = Number(wind.wind_speed);
    if (Number.isFinite(from) && Number.isFinite(speedMs)) {
      const cx = w - 28, cy = 28, a = (from + 180 - 90) * Math.PI / 180, r = 11;
      ctx.save(); ctx.strokeStyle = css('--ui-tertiary') || '#888'; ctx.fillStyle = css('--ui-tertiary') || '#888'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(cx, cy, r + 5, 0, Math.PI * 2); ctx.globalAlpha = .35; ctx.stroke(); ctx.globalAlpha = 1;
      const tx = cx + Math.cos(a) * r, ty = cy + Math.sin(a) * r, bx = cx - Math.cos(a) * r, by = cy - Math.sin(a) * r;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx - Math.cos(a - .5) * 5, ty - Math.sin(a - .5) * 5); ctx.lineTo(tx - Math.cos(a + .5) * 5, ty - Math.sin(a + .5) * 5); ctx.closePath(); ctx.fill();
      ctx.font = window.canvasFont?.(10, 500) || '500 10px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(`${speedMs} m/s`, cx, cy + r + 9);
      ctx.restore();
    }
  }
  // ---------- start ----------
  function poll() {
    clearInterval(statusTimer);
    // The red dot stays current while another view is open; inside the view the stream keeps it current.
    statusTimer = setInterval(() => {
      if (document.hidden) return;
      if (active && !page.querySelector('#liveReplaySettings').hidden) void refreshStatus();
      else if (active) api('status?replays=0').then(status => syncRecording(status.recording)).catch(() => {});
      else api('status?replays=0').then(status => { source = status.source; syncDot(); }).catch(() => {});
    }, 15000);
  }
  const boot = () => {
    build(); buildButton(); place(); poll();
    api('status').then(applyStatus).catch(() => {});
  };
  // On the published site this runs after the PC connects, when the page has long finished loading.
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', boot); else boot();
  addEventListener('apex-skin', () => button && place());
  addEventListener('apex-navigation-ready', () => button && place());
  addEventListener('apex-theme', queueDraw);
  window.ApexLive = Object.freeze({enter, leave});
})();
