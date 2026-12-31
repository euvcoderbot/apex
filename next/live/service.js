// The connection to the timing service on this PC: the stream, the replay's controls, laps and the F1 TV sign-in. It holds what
// the service last said and tells listeners; it draws nothing, so no part of the page can lose or overwrite another's state.
const LAPS_EVERY = 4000;

export function liveService(origin) {
  const listeners = new Set(), tell = what => listeners.forEach(f => f(what));
  const s = {timing: null, source: null, auth: {}, signin: {}, recording: null, keep: {}, replays: [], archive: '', laps: {}, outline: null, current: null, history: 'idle', at: 0, offline: false, known: false, session: ''};
  let stream = null, closed = false, chosen = '', sending = 0, queued = null, lapsAt = 0, lapsBusy = false, lapsLate = null, statusTimer = null, expect = 0, archiveTimer = 0, outlineAt = 0;

  let generation=0, last='', recovered=false, reconnect, watermark=0;
  function refresh() {
    generation++; lapsAt=0; archiveTimer=0; outlineAt=0; last='';
    clearTimeout(lapsLate); lapsLate=null;
  }
  const call = async (path, options = {}) => {
    const r = await fetch(`${origin}/api/live/${path}`, {cache: 'no-store', signal: AbortSignal.timeout(20000), ...options}), body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(typeof body.detail === 'string' ? body.detail : `Live service error ${r.status}`), {status: r.status}); return body;
  };
  const post = (path, body = {}) => call(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});

  function connect() {
    if (closed) return; clearTimeout(reconnect); stream?.close(); const mine = stream = new EventSource(`${origin}/api/live/stream${chosen ? '?drivers=' + chosen : ''}`);
    mine.onerror = () => { if(mine===stream && mine.readyState===2){clearTimeout(reconnect);reconnect=setTimeout(connect,3000);} if (mine === stream && !s.offline) { s.offline = true; tell('source'); } };
    mine.onmessage = event => {
      if (mine !== stream) return; let p; try { p = JSON.parse(event.data); } catch { return; } if (!p?.state) return;
      const resumed=s.offline, seeking = s.source?.seeking; s.offline = false; s.at = Date.now();
      // A control just pressed is shown at once; the stream may still carry the moment before it.
      if (!sending) s.source = p.source;
      const path = p.state.session?.path || '';
      if (path !== s.session && path) { refresh(); watermark=0; s.restored=false; s.session = path; s.laps = {}; s.outline = null; s.current = null; s.history = 'idle'; lapsAt = 0; s.timing = p.state; tell('session'); }
      // SSE delivers whole tower snapshots. A new connection always wins, even if
      // the compute service restarted its version counter or a replay jumped back.
      if(resumed){refresh();recovered=true;s.history='idle';}
      if(p.source?.kind==='live' && path && p.state.version!=null){
        const identity=[path,p.state.version,p.state.data_time,p.state.messages].join('|');
        if(last===identity && !p.current && !p.outline && !resumed){tell('source');return;}
        last=identity;
        const key='apex-live-cursor:'+path, t=Number(p.state.data_time);
        if(t>0 && t>=watermark+1){
          try {
            if(!watermark && sessionStorage.getItem(key))recovered=true;
            sessionStorage.setItem(key,JSON.stringify({t,version:p.state.version}));
          } catch { /* storage disabled */ }
          watermark=t;
        }
      }
      s.timing = p.state; if (p.current) s.current = p.current; if (p.outline) s.outline = p.outline;
      tell('timing'); void laps(resumed || Boolean(seeking && !p.source?.seeking));
      if (!s.outline?.points?.length && Date.now() - outlineAt > 5000) { outlineAt = Date.now(); call('outline').then(o => { if(path===s.session&&!closed)s.outline = o; }).catch(() => {}); }
    };
  }
  /** Completed laps: a few seconds apart, and at once after a jump. */
  async function laps(force) {
    if (!s.timing?.drivers?.length || closed) return; const wait = LAPS_EVERY - (Date.now() - lapsAt);
    if (lapsBusy || (wait > 0 && !force)) { if (!lapsLate) lapsLate = setTimeout(() => { lapsLate = null; void laps(); }, Math.max(200, wait)); return; }
    const token=generation; lapsBusy = true; lapsAt = Date.now(); const own = s.session;
    try { const l = await call('laps'); if (!closed&&token===generation&&own===s.session) {
        // Replace rather than union so deletions and corrected S3 values win.
        s.laps = Object.fromEntries(Object.entries(l).map(([d,rows])=>[d,[...new Map(rows.map((r,i)=>[r.lap??'unknown'+i,r])).values()].filter(r=>!r.deleted)]));
        if(recovered)s.restored=Date.now(); recovered=false; tell('laps'); } } catch { /* asked again with the next update */ } finally { lapsBusy = false; if(token!==generation)void laps(true); }
    if(token!==generation||closed)return;
    // Joining a live session part-way: the PC is asked for the laps already driven until it has them.
    if (s.source?.kind === 'live' && s.source.running && Date.now() - archiveTimer > 90000) { archiveTimer = Date.now(); void earlier(); }
  }
  /** Whether any car lacks a lap it has driven: the first ones after joining late, or some in between. */
  const lacking = () => Object.values(s.laps).some(rows => { const n = rows.map(r => r.lap).filter(Number.isFinite).sort((a, b) => a - b); return n.length && (n[0] > 2 || n.at(-1) - n[0] + 1 > n.length); });
  async function earlier() {
    if (!lacking()) { if (s.history !== 'done') { s.history = 'done'; tell('laps'); } return; }
    const token=generation, own = s.session; try { let b = (await call('status')).backfill; if(token!==generation||closed)return; if (!b?.running) b = await post('backfill');
      while (b?.running && token===generation && own === s.session && !closed) { s.history = 'loading'; tell('laps'); await new Promise(r => setTimeout(r, 5000)); b = (await call('status')).backfill; } if(token!==generation||closed)return; s.history = b?.error ? 'late' : 'done'; void laps(true);
    } catch { if(token===generation)s.history = 'late'; }
  }
  function read(v) { s.known = true; s.auth = v.auth || {}; if (v.recording) s.recording = v.recording; if (v.keep) s.keep = v.keep; s.signin = v.browser_signin || {}; if (Array.isArray(v.replays)) s.replays = v.replays.filter(r => r.year && r.event && r.session && r.path); if (v.replay_archive !== undefined) s.archive = v.replay_archive; if (!sending) s.source = v.source; }
  /** The status, and again soon while something is on its way: the archive's list, or a sign-in in another tab. */
  async function status() {
    clearTimeout(statusTimer); let failed = ''; try { read(await call('status')); } catch (error) { failed = error.message; s.known = true; }
    if (closed) return; s.failed = failed; tell('status');
    statusTimer = setTimeout(() => void status(), s.signin.waiting || (!s.auth.available && Date.now() < expect) || s.archive === 'loading' ? 2000 : failed || s.archive === 'unavailable' ? 15000 : 60000);
  }
  /** Pause, speed or position. What was pressed shows at once; presses made while one is being sent go together. */
  async function control(change) {
    if (!s.source) return; if('position' in change)refresh(); const now = position(); s.source = {...s.source, position: now, ...change, ...('position' in change ? {seeking: true, ended: false} : {})}; s.at = Date.now(); tell('source');
    queued = {...queued, ...change}; if (sending) return; sending++;
    try { while (queued) { const next = queued; queued = null; const v = await post('replay', next); if (!queued && v.source) { s.source = v.source; s.at = Date.now(); } } } catch (error) { s.failed = error.message; void status(); } finally { sending--; tell('source'); }
  }
  /** Where the replay is now: what the service last said, carried on at the replay's own speed. */
  function position() {
    const r = s.source; if (!r) return 0; const run = r.running && !r.paused && !r.seeking && !s.offline ? Math.min(3, (Date.now() - s.at) / 1000) * (r.speed || 1) : 0; return Math.min(r.duration ?? Infinity, (r.position || 0) + run);
  }
  return {
    s, on: f => (listeners.add(f), () => listeners.delete(f)), call, status, control, position,
    open() { connect(); return status(); },
    /** Cars whose current lap is wanted as it is driven. */
    follow(numbers) { const next = numbers.join(','); if (next !== chosen) { chosen = next; s.current = null; connect(); } },
    async start(body) { refresh(); recovered=false; s.timing = null; s.source = null; s.session = ''; s.laps = {}; s.failed = ''; read(await post('start', body)); connect(); tell('source'); },
    async stop() { refresh(); read(await post('stop')); s.timing = null; s.session = ''; tell('status'); },
    /** A sign-in is being done on the PC's own page: look for it often for ten minutes. */
    expectSignIn() { expect = Date.now() + 600000; void status(); },
    async signInPage() { const r = await post('signin-browser'); s.signin = {waiting: true, url: r.url}; tell('status'); void status(); return r.url; },
    async cancelSignIn() { s.signin = {}; tell('status'); await post('signin-browser', {cancel: true}).catch(() => {}); void status(); },
    async signOut() { const r = await post('signout'); s.auth = r.auth || {}; void status(); },
    close() { closed = true; clearTimeout(reconnect); stream?.close(); stream = null; clearTimeout(statusTimer); clearTimeout(lapsLate); listeners.clear(); },
  };
}
