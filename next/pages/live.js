// Live: the session running now, or a recorded one replayed, from the timing service on this PC.
import {$, card, esc, segmented, table, cell, heatColumn, driverCell, pill, photo, flag, tyre, icon, stats, clock, fixed, signed, finite, dataHex, drawn, date, emoji, trackFlag, nothing, range, sum, lights, split, delta, flagFile, photoOf, place} from '../core.js';
import {plot, lines, fitter, path, text, rect} from '../charts.js';
import {alignLaps, cleanSamples} from '../engine/align.js';
import {colourOf, setLaps} from '../lap-colours.js';
import {traceChart} from '../traces.js';
import {SHORT, ordered} from '../sessions.js';

const SPEEDS = [1, 2, 5, 10, 30, 60], MINI = {2051: 'purple', 2049: 'green', 2048: 'yellow', 2064: 'a'}, COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], MAX = 4;
const seconds = value => { const m = String(value || '').match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/); return m ? Number(m[1] || 0) * 60 + Number(m[2]) : null; };
const gapOf = value => { const n = parseFloat(String(value || '').replace('+', '')); return /L/i.test(String(value || '')) || !finite(n) ? null : n; };
const median = v => { const s = v.filter(finite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; }, mean = v => sum(v) / v.length;
const saved = (key, value) => { try { if (value !== undefined) localStorage.setItem(key, value); return localStorage.getItem(key); } catch { return null; } };

export async function render({data}) {
  await window.apexComputeReady;
  const origin = window.APEX_COMPUTE_ORIGIN || (window.APEX_LOCAL_MODE ? '' : null);
  if (origin === null) return {title: 'Live', heading: 'Live', html: `<section class="card">${nothing('Live runs on this PC', 'It reads F1 timing with your own F1 TV sign-in.', '<button class="btn main" data-do="compute">Use this PC</button>')}</section>`};
  const call = async (path, options = {}) => { const r = await fetch(`${origin}/api/live/${path}`, {cache: 'no-store', signal: AbortSignal.timeout(15000), ...options}), body = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(body.detail || `Live service error ${r.status}`), {status: r.status}); return body; };
  const post = (path, body = {}) => call(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});

  let root = null, stream = null, state = null, source = null, auth = null, replays = [], laps = {}, outline = null, current = null, at = 0, offline = false, problem = '', drawnAt = 0, timer = null, lapsAt = 0, lapsBusy = false, history = 'idle', archiveTimer = null, statusTimer = null, session = '', closed = false;
  let mode = 'fastest', follow = saved('apex-live-follow-top') !== '0', picks = [], traces = new Map(), shownKey = '', newBest = null, seen = '', chosenYear = 0, archive = '', calendar = new Map(), toStart = false, choosing = false, archivePoll = null;
  const driver = number => state?.drivers?.find(d => d.number === number) || {number, code: number, name: number}, hex = d => dataHex(d.color);
  const field = () => [...(state?.drivers || [])].sort((a, b) => (a.position ?? 99) - (b.position ?? 99));
  const clean = number => { const l = (laps[number] || []).filter(x => x.seconds && !x.pit), low = Math.min(...l.map(x => x.seconds)); return l.filter(x => x.seconds <= low * 1.07); };
  const kind = () => { const t = `${state?.session?.type || ''} ${state?.session?.name || ''}`; return /quali|shootout/i.test(t) ? 'qualifying' : /practice/i.test(t) ? 'practice' : /race|sprint/i.test(t) ? 'race' : ''; };

  // ---------- connection
  function connect() {
    stream?.close(); const mine = stream = new EventSource(`${origin}/api/live/stream${mode === 'now' && picks.length ? `?drivers=${picks.map(p => encodeURIComponent(p.driver)).join()}` : ''}`);
    mine.onerror = () => { if (mine === stream) { offline = true; draw(); } };
    mine.onmessage = event => {
      if (mine !== stream) return; let p; try { p = JSON.parse(event.data); } catch { return; }
      if (!p?.state) return; offline = false; at = Date.now();
      // A replay that could not be opened says why, on the page it was chosen from.
      if (p.source?.kind === 'replay' && !p.source.running && p.source.error) { source = p.source; if (problem !== p.source.error || !choosing) { problem = p.source.error; state = null; void setup(true); } return; }
      if (choosing) { source = p.source; if (p.source?.running) state = p.state; return; }
      // Recordings begin well before the session does: the first play goes to its start.
      if (toStart && p.source?.kind === 'replay' && p.source.duration) { toStart = false; const from = begins(p.source); if (from > 20) { source = p.source; void replay({position: from - 5}); return; } }
      if (p.source?.kind === 'replay' && p.source.seeking) { source = p.source; draw(); return; }
      if (session !== (p.state.session?.path || '')) { session = p.state.session?.path || ''; laps = {}; traces.clear(); picks = []; shownKey = ''; outline = null; current = null; seen = ''; newBest = null; lapsAt = 0; history = 'idle'; if (root && !$('#tower', root)) shell(); }
      state = p.state; source = p.source; if (p.current) current = p.current; if (p.outline) outline = p.outline;
      draw(); void fetchLaps(); if (!outline?.points?.length) void fetchOutline();
    };
  }
  async function status() { try { const s = await call('status'); auth = s.auth || {}; if (Array.isArray(s.replays)) replays = s.replays.filter(r => r.year && r.event && r.session && r.path); archive = s.replay_archive || ''; if (!state) source = s.source; if (!source?.error) problem = ''; } catch (error) { problem = error.message; } if (closed) return; if (!source?.running || choosing) await setup(choosing); else draw(); again(); }
  /** The PC reads F1's archive in the background, so the list is asked for again until it is whole. */
  function again() { clearTimeout(archivePoll); if (!closed && (choosing || !source?.running) && /loading|unavailable/.test(archive)) archivePoll = setTimeout(() => void status(), archive === 'loading' ? 2000 : 30000); }
  const begins = s => (s.markers || []).find(m => m[1] === 'Session started')?.[0] ?? s.laps?.[0]?.[1] ?? 0;
  let outlineBusy = false; async function fetchOutline() { if (outlineBusy) return; outlineBusy = true; try { outline = await call('outline'); } catch { /* the next update asks again */ } finally { setTimeout(() => { outlineBusy = false; }, 5000); } }
  async function fetchLaps(force) {
    if (lapsBusy || (!force && Date.now() - lapsAt < 4000)) return; lapsBusy = true; const own = session;
    try { const l = await call('laps'); if (own === session) { laps = l; choose(); draw(); } } catch { /* the next update asks again */ } finally { lapsBusy = false; lapsAt = Date.now(); }
    // Joining part-way through: ask the PC for every lap already driven, and keep asking until it has them.
    if (source?.kind === 'live' && source.running && !archiveTimer) { archiveTimer = setTimeout(() => { archiveTimer = null; }, 90000); void backfill(); }
  }
  async function backfill() { const own = session; try { let s = (await call('status')).backfill; if (!s?.running) s = await post('backfill'); while (s?.running && own === session && !closed) { history = 'loading'; draw(); await new Promise(r => setTimeout(r, 5000)); s = (await call('status')).backfill; } history = s?.error ? 'late' : 'done'; void fetchLaps(true); } catch { history = 'late'; } }

  // ---------- which laps are compared
  function lapFor(pick) {
    const own = laps[pick.driver] || []; if (pick.lap === 'last') return own.filter(l => l.seconds && !l.pit).at(-1) || null;
    if (pick.lap !== 'fastest') return own.find(l => l.lap === Number(pick.lap)) || null;
    const time = seconds(driver(pick.driver).best); if (source?.kind === 'live' && finite(time)) return own.find(l => !l.pit && l.seconds === time) || {lap: null, seconds: time};
    return own.filter(l => l.seconds && !l.pit).reduce((a, b) => (!a || b.seconds < a.seconds ? b : a), null);
  }
  const ranked = () => field().map(d => ({number: d.number, s: lapFor({driver: d.number, lap: 'fastest'})?.seconds})).filter(x => finite(x.s)).sort((a, b) => a.s - b.s);
  function choose() {
    const top = ranked(); if (!top.length) return; const id = top[0].number + ':' + top[0].s;
    if (follow || !picks.length) picks = top.slice(0, 2).map(x => ({driver: x.number, lap: 'fastest'}));
    else if (seen && seen !== id && !picks.some(p => p.driver === top[0].number)) newBest = top[0].number;
    seen = id;
  }
  const active = () => (mode === 'last' ? picks.map(p => ({...p, lap: 'last'})) : picks);
  async function fetchTraces() {
    const wanted = active().map(p => ({p, l: lapFor(p)})).filter(x => x.l);
    await Promise.all(wanted.map(async ({p, l}) => { const key = `${p.driver}:${l.lap ?? 'fastest'}:${l.seconds}`, held = traces.get(key); if (held?.x || (held && Date.now() - held.at < 12000)) return; traces.set(key, {at: Date.now()}); const t = await call(`lap?driver=${encodeURIComponent(p.driver)}&lap=${l.lap ?? 'fastest'}`).catch(() => null); if (t?.x?.length > 1 && (l.lap !== null || t.seconds === l.seconds)) traces.set(key, t); }));
    if (!closed) compare();
  }
  function samples(t, l, year) {
    const s = cleanSamples({samples: t.x.map((x, i) => ({Distance: x, ElapsedSeconds: t.t[i], Speed: t.speed?.[i], Throttle: t.throttle?.[i], Brake: t.brake?.[i], nGear: t.gear?.[i], RPM: t.rpm?.[i], X: t.px?.[i], Y: t.py?.[i]}))}, {time: l.seconds}, year); return s;
  }
  function compare() {
    const box = $('#compare', root); if (!box) return; const year = Number(state?.session?.year) || new Date().getFullYear(), list = active();
    const now = mode === 'now' ? list.map(p => ({p, l: {seconds: null, lap: current?.laps?.[p.driver]?.lap}, t: current?.laps?.[p.driver]})) : list.map(p => { const l = lapFor(p); return {p, l, t: l && traces.get(`${p.driver}:${l.lap ?? 'fastest'}:${l.seconds}`)}; });
    const ready = now.filter(x => x.t?.x?.length > 12), key = mode + '|' + now.map(x => `${x.p.driver}:${x.l?.lap}:${x.l?.seconds}:${x.t?.x?.length || 0}`).join('|'); if (key === shownKey) return; shownKey = key;
    const first = now[0]?.l;
    setLaps([...ready, ...now.filter(o => !ready.includes(o))].map(x => ({key: x.p.driver, colour: hex(driver(x.p.driver))})));
    $('#heads', root).innerHTML = now.map((x, i) => { const d = driver(x.p.driver); return `<button class="live-head" data-drop="${esc(x.p.driver)}" title="Remove ${esc(d.code)}">${photo({name: d.name === d.code ? '' : d.name, id: ids.get(d.code), number: d.number, colour: hex(d)}, 44)}<span><span class="who">${pill(d.number, hex(d))}<b>${esc(d.code)}</b></span><strong style="border-color:${colourOf([...ready, ...now.filter(o => !ready.includes(o))].indexOf(x))}">${x.l?.seconds ? clock(x.l.seconds) : x.l?.lap ? 'Lap ' + x.l.lap : ''}</strong></span></button>`; }).join('') + (now.length > 1 && finite(now[1].l?.seconds) && finite(first?.seconds) ? `<span class="live-gap"><small>Gap</small><strong>${delta(now[1].l.seconds - first.seconds)}</strong></span>` : '');
    const why = now.some(x => x.l && !x.t?.x) ? (source?.kind === 'live' && source.authenticated === false ? 'Car data needs an F1 TV sign-in' : 'Waiting for telemetry') : 'Choose drivers in the timing table';
    if (!ready.length) { box.innerHTML = nothing(why); return; }
    const grid = alignLaps(ready.map(x => { const s = samples(x.t, x.l, year), marks = (x.t.corners || []).map(c => ({...c, number: String(c.number), fraction: finite(c.fraction) ? c.fraction : c.distance / x.t.x.at(-1)})); return {key: x.p.driver + mode, code: driver(x.p.driver).code, lap: x.l?.lap, time: x.l?.seconds ?? undefined, real: {time: x.l?.seconds, s1: x.l?.sectors?.[0]?.seconds, s2: x.l?.sectors?.[1]?.seconds, s3: x.l?.sectors?.[2]?.seconds}, samples: s, cornerMarkers: marks}; }));
    const N = 720, series = grid.laps.map((l, k) => { const read = f => range(N + 1).map(i => grid.value(l.samples, i / N, f)); return {...l, speed: read('Speed'), throttle: read('Throttle'), brake: read('Brake'), gear: read('nGear'), rpm: read('RPM'), drs: range(N + 1).map(() => null), gap: range(N + 1).map(i => (k && mode !== 'now' ? grid.gap(l.samples, i / N) : 0))}; });
    const corners = grid.markers.length ? grid.place(grid.markers).map(c => ({...c, label: `${c.number}${c.letter || ''}`})) : [], host = document.createElement('div'); box.replaceChildren(host);
    // What the saved picture's lap cards say.
    const event = state?.session || {}, part = (l, i) => l?.sectors?.[i]?.seconds, quickest = (list, i) => Math.min(...list.map(l => part(l, i)).filter(finite)), every = Object.values(laps).flat();
    const facts = (s, j) => {
      const {p, l} = ready[j], d = driver(p.driver), against = j ? ready[0].l : null, versus = (a, b) => (finite(a) && finite(b) ? a - b : null);
      return {code: d.code, name: d.name && d.name !== d.code ? d.name.split(' ').slice(1).join(' ') || d.name : photoOf('', ids.get(d.code))?.name || d.code, photoName: d.name === d.code ? '' : d.name, photoId: ids.get(d.code), number: d.number, colour: hex(d), tyre: tyre(l?.compound, null, 18), time: l?.seconds ? clock(l.seconds) : '', gap: versus(l?.seconds, against?.seconds), weather: [],
        meta: [finite(l?.tyre?.age) ? `${l.tyre.age} lap${l.tyre.age === 1 ? '' : 's'} old` : '', finite(l?.lap) ? `lap ${l.lap}` : ''].filter(Boolean),
        sectors: [0, 1, 2].map(i => { const v = part(l, i); return {time: v, gap: versus(v, part(against, i)), minis: [], tone: !finite(v) ? '' : v <= quickest(every, i) ? 'purple' : v <= quickest(laps[p.driver] || [], i) ? 'green' : 'yellow'}; })};
    };
    traceChart(host, series, {grid, corners, small: true, memory: 'live', heading: [event.circuit || event.meeting, event.name].filter(Boolean).join(' ') || 'Live', flag: flagFile({name: event.meeting, location: event.circuit}), note: event.year ? String(event.year) : '', facts, skip: mode === 'now' ? ['gap'] : [], label: 'Fastest laps compared'});
  }

  // ---------- drawing
  const ids = new Map();
  void data.season(new Date().getFullYear()).then(s => Object.values(s.drivers).forEach(d => ids.set(d.code, d.id))).catch(() => {});
  function tower() {
    const rows = field(), k = kind(), race = k === 'race', times = rows.map(d => seconds(d.best)), low = Math.min(...times.filter(finite)), minis = s => (s?.segments?.length ? `<span class="minis-row">${s.segments.map(x => `<i${MINI[x] ? ` style="background:var(--${MINI[x]})"` : ''}></i>`).join('')}</span>` : '');
    const time = x => (x?.time ? `<span class="${x.overall ? 'sb' : x.personal ? 'pb' : ''}">${esc(x.time)}</span>` : ''), sector = s => (s ? `<span class="${s.overall ? 'sb' : s.personal ? 'pb' : s.time ? 'yb' : 'mu'}">${esc(s.time || s.previous_time || '')}</span>${minis(s)}` : '');
    return table([{label: '', w: 24, cls: 'c'}, {label: 'Driver', w: 92, cls: 'l'}, {label: race ? 'Gap' : 'Gap to first', w: 66}, ...(race ? [{label: 'Interval', w: 58, cls: 'mu'}] : []), {label: 'Last', w: 72}, {label: 'Best', w: 76, cls: 'b'}, ...[1, 2, 3].map(n => ({label: 'Sector ' + n, w: 74})), {label: 'Tyre', w: 48}, {label: race ? 'Stops' : 'Laps', w: 40, cls: 'mu'}, {label: 'Top', w: 38}], rows.map((d, i) => {
      const out = d.retired || d.stopped, change = race && d.grid && d.position ? d.grid - d.position : 0;
      return [d.position ?? '', `${driverCell(d.number, hex(d), d.code)}${change ? `<small class="${change > 0 ? 'up' : 'down'}" style="margin-left:5px">${change > 0 ? '↑' : '↓'}${Math.abs(change)}</small>` : ''}`, out ? '<span class="mu">Out</span>' : d.in_pit ? '<span style="color:var(--yellow-text)">In pit</span>' : d.knocked_out ? '<span class="mu">Out</span>' : race ? (d.position === 1 ? 'Leader' : esc(String(d.gap || '').toLowerCase())) : finite(times[i]) && times[i] > low ? signed(times[i] - low) : '', ...(race ? [esc(String(d.interval || '').toLowerCase())] : []), time(d.last), d.best && finite(times[i]) && times[i] === low ? `<span class="sb">${esc(d.best)}</span>` : esc(d.best || ''), ...[0, 1, 2].map(j => sector(d.sectors?.[j])), tyre(d.stint?.compound, d.stint?.laps), race ? d.pits || '' : d.laps ?? '', esc(d.top_speed || '')];
    }), {row: 31, selected: rows.map((d, i) => (picks.some(p => p.driver === d.number) ? i : -1)).filter(i => i >= 0), attrs: rows.map(d => `data-pick-driver="${esc(d.number)}" tabindex="0" style="cursor:pointer" aria-label="Compare ${esc(d.code)}"`)});
  }
  function strategy() {
    const k = kind(), rows = field(); if (k === 'qualifying') return cut(rows); const racing = rows.filter(d => d.position && !d.retired && !d.stopped), recent = n => { const l = clean(n).slice(-3); return l.length === 3 ? {pace: mean(l.map(x => x.seconds)), at: l.map(x => x.lap)} : null; }, lead = racing[0] && recent(racing[0].number), loss = pitLoss(), sectorsOf = rows.map(d => (d.best_sectors || []).map(seconds));
    const made = racing.map(d => { const m = recent(d.number), gap = d.position === 1 ? 0 : gapOf(d.gap), theirs = m && lead && d !== racing[0] ? clean(racing[0].number).filter(l => m.at.includes(l.lap)) : [], back = loss !== null && gap !== null ? 1 + racing.filter(o => o !== d && (o.position === 1 ? 0 : gapOf(o.gap)) !== null && (o.position === 1 ? 0 : gapOf(o.gap)) < gap + loss).length : null; return {d, pace: m?.pace ?? null, trend: theirs.length === 3 ? m.pace - mean(theirs.map(l => l.seconds)) : null, back, s: sectorsOf[rows.indexOf(d)]}; });
    const pace = heatColumn(made, r => r.pace, v => clock(v)), s = [0, 1, 2].map(i => heatColumn(made, r => r.s[i], v => fixed(v), {best: 'p'}));
    return table([{label: '', w: 22, cls: 'mu'}, {label: 'Driver', w: 78, cls: 'l'}, {label: 'Tyre', w: 48}, ...(k === 'race' ? [{label: 'Pace', w: 70, cls: 'c'}, {label: 'Per lap', w: 52, cls: 'c'}, {label: 'Rejoin', w: 62}] : [{label: 'Pace', w: 70, cls: 'c'}]), ...[1, 2, 3].map(n => ({label: 'Best S' + n, w: 58, cls: 'c'}))], made.map((r, i) => [r.d.position, driverCell(r.d.number, hex(r.d), r.d.code), tyre(r.d.stint?.compound, r.d.stint?.laps), pace[i], ...(k === 'race' ? [finite(r.trend) ? cell(signed(r.trend, 2), r.trend < -.05 ? 'g' : r.trend > .05 ? 'r' : 'n') : '', r.back ? `P${r.back}${r.back > r.d.position ? ` <span class="mu">−${r.back - r.d.position}</span>` : ''}` : ''] : []), ...s.map(x => x[i])]), {row: 24});
  }
  /** Qualifying: who is through, by how much, and what a lap in progress would give. */
  function cut(rows) {
    const list = rows.filter(d => d.position), running = list.filter(d => !d.knocked_out).length, drop = list.length > 20 ? 6 : 5, through = running > list.length - drop ? list.length - drop : running > 10 ? 10 : 0, line = seconds((through ? list[through - 1] : list[0])?.best);
    const projected = d => { const done = (d.sectors || []).map(s => seconds(s.time)), n = done.findIndex(x => !finite(x)); if (n < 1 || d.in_pit || d.knocked_out) return null; const rest = (d.best_sectors || []).slice(n).map(seconds); return rest.every(finite) ? sum(done.slice(0, n)) + sum(rest) : null; };
    return table([{label: '', w: 22, cls: 'mu'}, {label: 'Driver', w: 84, cls: 'l'}, {label: 'Best', w: 76, cls: 'b'}, {label: through ? `To P${through}` : 'To pole', w: 64}, {label: 'On this lap', w: 120, cls: 'c'}], list.map(d => { const own = seconds(d.best), p = projected(d), better = finite(p) && !(finite(own) && p >= own); return [d.position, driverCell(d.number, hex(d), d.code), esc(d.best || ''), finite(own) && finite(line) ? `<span class="${through && d.position > through ? 'down' : ''}">${signed(own - line)}</span>` : '', d.knocked_out ? '<span class="mu">Out</span>' : d.in_pit ? '<span class="mu">In pit</span>' : better ? cell(`${clock(p)}, P${1 + list.filter(o => o !== d && finite(seconds(o.best)) && seconds(o.best) < p).length}`, 'g') : '']; }), {row: 24, selected: through ? [through - 1] : []});
  }
  const pitLoss = () => median(Object.values(laps).flatMap(l => l.map((x, i) => { const n = l[i + 1]; if (!x.pit || !n?.pit || !x.seconds || !n.seconds) return null; const near = [l[i - 1], l[i + 2]].filter(y => y?.seconds && !y.pit).map(y => y.seconds); return near.length ? x.seconds + n.seconds - 2 * mean(near) : null; })));
  function trackMap(w = 380, h = 220) {
    const points = outline?.points || []; if (points.length < 10) return nothing('Learning the track');
    const fit = fitter(points, w, h, 22), p = points.map(fit), cars = field().map(d => ({d, at: state.positions?.[d.number]})).filter(c => c.at && (c.at.x || c.at.y)).reverse(), tagged = new Set([...picks.map(x => x.driver), ...field().slice(0, 3).map(d => d.number)]);
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Cars on track">${path(outline.complete ? p.concat([p[0]]) : p, 'var(--track)', 10)}${cars.map(({d, at: c}) => { const [x, y] = fit([c.x, c.y]); return tagged.has(d.number) ? pillAt(x, y, d) : `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="${drawn(hex(d))}" stroke="var(--card)" stroke-width="1.5"/>`; }).join('')}</svg>`;
  }
  const pillAt = (x, y, d) => { const m = pill('', hex(d)).match(/background:([^;]+);color:([^"]+)/); return rect(x - 15.5, y - 8.5, 31, 17, m[1], 5) + text(x, y + 3.8, d.code, {anchor: 'middle', weight: 700, fill: m[2]}); };
  const FLAG = {1: ['green', 'Clear'], 2: ['yellow', 'Yellow'], 4: ['SC', 'Safety car'], 5: ['red', 'Red flag'], 6: ['VSC', 'Virtual safety car'], 7: ['VSC', 'Ending']};
  const control = () => `<ol class="control">${(state.race_control || []).slice(0, 40).map(m => { const f = String(m.flag || '').toLowerCase(), mark = /double yellow|yellow/.test(f) ? 'yellow' : /clear|green/.test(f) ? 'green' : /red/.test(f) ? 'red' : /blue/.test(f) ? 'blue' : /chequered/.test(f) ? 'chequered' : /VIRTUAL SAFETY CAR|VSC/.test(m.message) ? 'VSC' : /SAFETY CAR/.test(m.message) ? 'SC' : ''; return `<li><span class="mu">${m.lap ? 'Lap ' + m.lap : esc(String(m.utc || '').slice(11, 16))}</span><span>${mark ? trackFlag(mark) : ''}</span><span>${esc(sentence(m.message))}</span></li>`; }).join('') || '<li><span></span><span></span><span class="mu">No messages</span></li>'}</ol>`;
  const sentence = m => String(m || '').toLowerCase().replace(/^./, c => c.toUpperCase()).replace(/\b(drs|fia|sc|vsc|q[123]|pu)\b/gi, x => x.toUpperCase()).replace(/\(([a-z]{3})\)/g, (_, x) => `(${x.toUpperCase()})`);
  function bar() {
    const s = source || {}, info = state?.session || {}, race = kind() === 'race', left = String(state?.clock?.remaining || '').replace(/^00:/, ''), lap = race && state?.lap?.current ? `<b>Lap ${state.lap.current}</b> <span class="mu">of ${state.lap.total}</span>` : `<b>${esc(info.name || '')}</b>`;
    $('.top h1', page()).innerHTML = info.circuit || info.meeting ? `${flag({name: info.meeting || '', country: info.country, location: info.circuit}, 30)}${esc(info.circuit || info.meeting)}` : 'Live';
    const old = Date.now() - at > 15000 && s.kind === 'live', label = offline ? 'Reconnecting' : !s.running ? 'Stopped' : s.seeking ? 'Moving' : s.kind === 'replay' ? (s.paused ? 'Paused' : 'Replay') : s.connected === false ? 'Reconnecting' : 'Live';
    const status = `<span class="state ${offline || s.connected === false || old ? 'old' : s.running ? '' : 'off'}" role="status"><i></i><b>${label}</b><span class="mu">${at ? `${Math.max(0, Math.round((Date.now() - at) / 1000))} s ago` : ''}</span></span>`;
    const controls = $('#controls', root.parentElement) || $('#controls'); if (!controls) return;
    if (controls.contains(document.activeElement) && (document.activeElement.type === 'range' || document.activeElement.tagName === 'SELECT')) { $('.state', page())?.replaceWith(fragment(status)); return; }
    const focus = document.activeElement?.dataset?.live;
    controls.innerHTML = `<div class="live-bar">${s.kind === 'replay' ? `<button class="round-btn" data-live="pause" style="width:34px;height:34px;background:var(--ink);color:var(--on-ink)" aria-label="${s.paused ? 'Play' : 'Pause'}">${icon(s.paused ? 'play' : 'pause', 14)}</button>` : '<span style="width:8px"></span>'}<span>${lap}</span>${left ? `<span class="mu">${esc(left)} left</span>` : ''}${s.kind === 'replay' && s.duration ? `<input type="range" min="0" max="${Math.round(s.duration)}" step="5" value="${Math.round(s.position || 0)}" aria-label="Position in the session" data-live="seek">${jumps(s)}${segmented('speed', SPEEDS.map(v => [v, v + '×']), s.speed)}` : ''}</div>`;
    $('#status', page()).innerHTML = `${status}<button class="btn float" data-live="sessions">Sessions</button>`; if (focus) $(`[data-live="${focus}"]`, page())?.focus({preventScroll: true});
  }
  /** Where a replay can go straight to: the start, each lap, and every flag. */
  const jumps = s => {
    const time = v => { const m = Math.floor(v / 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; }, starts = (s.markers || []).filter(m => m[1] === 'Session started'), flags = (s.markers || []).filter(m => /car|flag|Green track/i.test(m[1])), quali = kind() === 'qualifying' && starts.length > 1;
    const items = [[starts, (m, i) => (quali ? `Q${i + 1}` : i ? 'Restart' : 'Start')], [flags, m => m[1]]].flatMap(([list, name]) => list.map((m, i) => [m[0], `${name(m, i)}, ${time(m[0])}`])).sort((a, b) => a[0] - b[0]), group = (label, list) => (list.length ? `<optgroup label="${label}">${list.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}</optgroup>` : '');
    return items.length || s.laps?.length ? `<label class="select flat jump"><span class="sr">Go to</span><select data-live="jump"><option value="">Go to</option>${group('Session', items)}${group('Laps', (s.laps || []).map(([n, v]) => [v, 'Lap ' + n]))}</select>${icon('down', 14)}</label>` : '';
  };
  const fragment = html => document.createRange().createContextualFragment(html), page = () => root.parentElement.querySelector('header.top') ? root.parentElement : root;
  function draw() {
    if (closed || choosing || !root || !state || !$('#tower', root)) { if (root && state && source?.running && !$('#tower', root)) { shell(); draw(); } return; }
    // At most once a second: faster changes cannot be read.
    const wait = 1000 - (Date.now() - drawnAt); if (wait > 0) { timer ||= setTimeout(() => { timer = null; draw(); }, wait); return; } drawnAt = Date.now();
    const focus = document.activeElement?.closest?.('[data-pick-driver]')?.dataset.pickDriver, scrolls = [...root.querySelectorAll('.scroll')].map(x => x.scrollLeft); bar();
    $('#tower', root).innerHTML = tower(); $('#strategy', root).innerHTML = strategy(); $('#map', root).innerHTML = trackMap(); $('#control', root).innerHTML = control();
    const f = FLAG[state.track_status?.code] || ['', state.track_status?.label || '']; $('#flag', root).innerHTML = `${trackFlag(f[0])}${esc(f[1])}`;
    const w = state.weather || {}, wet = Number(w.rain) > 0, battle = kind() === 'race' ? field().map(d => ({d, v: gapOf(d.interval)})).filter(x => x.v > 0 && !x.d.retired).sort((a, b) => a.v - b.v)[0] : null, loss = pitLoss();
    $('#weather', root).innerHTML = stats([w.air && [emoji('🌡️', 'Air'), fixed(Number(w.air), 1) + '°'], w.track && [emoji('🛣️', 'Track'), fixed(Number(w.track), 1) + '°'], w.humidity && [emoji('💧', 'Humidity'), fixed(Number(w.humidity), 0) + '%'], w.wind_speed && [emoji('💨', 'Wind'), fixed(Number(w.wind_speed), 1) + ' m/s', COMPASS[Math.round(Number(w.wind_direction) / 45) % 8]], [emoji(wet ? '🌧️' : '☀️', 'Rain'), wet ? 'Yes' : 'None'], battle && ['Closest', fixed(battle.v) + ' s', battle.d.code], finite(loss) && ['Pit loss', fixed(loss, 1) + ' s']]);
    charts(); offer(); compare(); void fetchTraces(); [...root.querySelectorAll('.scroll')].forEach((x, i) => { x.scrollLeft = scrolls[i] || 0; }); if (focus) $(`[data-pick-driver="${CSS.escape(focus)}"]`, root)?.focus({preventScroll: true});
    $('#history', root).textContent = history === 'loading' ? 'Loading earlier laps' : history === 'late' ? 'Earlier laps not published yet' : '';
  }
  function offer() { const box = $('#offer', root); box.innerHTML = newBest && !picks.some(p => p.driver === newBest) ? `<button class="btn" data-live="add-best">${pill(newBest, hex(driver(newBest)))}Fastest lap: compare ${esc(driver(newBest).code)}</button>` : ''; }
  let chartKey = '';
  function charts() {
    const last = Math.max(0, ...Object.values(laps).flatMap(l => l.map(x => x.lap))), key = `${session}:${last}:${Object.keys(laps).length}:${document.documentElement.dataset.theme}`; if (key === chartKey || !last) return; chartKey = key; const race = kind() === 'race', rows = field().filter(d => laps[d.number]?.length), labels = range(last).map(i => String(i + 1)), fresh = id => { const old = $('#' + id, root); if (!old) return null; const next = document.createElement('div'); next.id = id; old.replaceWith(next); return next; };
    const series = (get, n) => rows.slice(0, n).map((d, i) => { const m = new Map(laps[d.number].map(l => [l.lap, get(l, d)])); return {name: d.code, tag: d.code, colour: hex(d), dash: rows.slice(0, i).some(o => o.team === d.team), values: labels.map(l => { const v = m.get(Number(l)); return finite(v) ? v : null; })}; });
    if (race) plot(fresh('gaps'), 'Gap to the leader by lap', lines(series(l => (l.position === 1 ? 0 : gapOf(l.gap)), 10), labels, {height: 250, invert: true, lo: 0, format: v => fixed(v, 1), titles: labels.map(l => 'Lap ' + l)}));
    else { const low = Math.min(...rows.flatMap(d => clean(d.number).map(l => l.seconds))); plot(fresh('gaps'), 'Lap times', lines(series(l => (!l.pit && l.seconds <= low * 1.07 ? l.seconds : null), 8), labels, {height: 250, low: true, dots: true, format: v => clock(v, 1), titles: labels.map(l => 'Lap ' + l)})); }
    $('#stints', root).innerHTML = table([{label: 'Driver', w: 74, cls: 'l'}, {label: '<span class="sr">Stints</span>', w: 340, cls: 'l'}], rows.map(d => { const runs = []; for (const l of laps[d.number]) { const c = l.tyre?.compound || l.compound, s = l.tyre?.stint, r = runs.at(-1); if (r && r.s === s && r.c === c) r.n++; else runs.push({s, c, n: 1}); } return [driverCell(d.number, hex(d), d.code), `<span style="display:flex;gap:2px;width:${laps[d.number].length / last * 100}%">${runs.map(r => { const n = {SOFT: 'soft', MEDIUM: 'medium', HARD: 'hard', INTERMEDIATE: 'inter', WET: 'wet'}[r.c]; return `<span style="flex:${r.n};height:14px;border-radius:4px;background:var(--${n || 'track'});color:${n ? '#0c0e12' : 'var(--muted)'};font-size:10px;font-weight:600;line-height:14px;padding-left:5px;overflow:hidden">${r.n > 2 ? r.n : ''}</span>`; }).join('')}</span>`]; }), {row: 21, head: false});
  }
  function shell() {
    const race = kind() === 'race' || !kind();
    root.innerHTML = `<div class="grid"><div class="col s7 full fill live-left">${card('', '<div id="tower"></div>')}${card(kind() === 'qualifying' ? 'Who goes through' : race ? 'Strategy and best sectors' : 'Pace and best sectors', '<div id="strategy"></div>', {right: '<span class="mu" id="history"></span>'})}${card('Race control', '<div id="control"></div>')}</div><div class="col s5 full fill live-right">${card('Fastest laps', '<div id="heads" class="live-heads"></div><div id="offer"></div><div id="compare"></div>', {right: `<div style="display:flex;gap:8px;align-items:center"><button class="btn" style="height:29px;font-size:12px" data-live="follow" aria-pressed="${follow}">Follow top two</button>${segmented('mode', [['fastest', 'Best'], ['last', 'Last'], ['now', 'Now']], mode)}</div>`})}${card('Track', '<div id="map"></div>', {right: '<span class="who" id="flag" role="status"></span>'})}${card('Weather and pits', '<div id="weather"></div>')}</div>
      ${card(race ? 'Gap to leader' : 'Lap times', '<div id="gaps"></div>', {cls: 's6'})}${card('Stints', '<div id="stints"></div>', {cls: 's6'})}</div>`;
    chartKey = shownKey = ''; drawnAt = 0;
  }
  // ---------- choosing a session
  async function setup(open = false) {
    if (!root || (state && !open)) return; choosing = true;
    const years = [...new Set(replays.map(r => Number(r.year)))].sort((a, b) => b - a); chosenYear = years.includes(chosenYear) ? chosenYear : years[0] || new Date().getFullYear(); const own = chosenYear;
    if (!calendar.has(own)) calendar.set(own, await data.events(own).catch(() => [])); if (closed || own !== chosenYear || !choosing) return;
    // Every round and session of the calendar. A recording belongs to the round within a few days of it; tests and anything else follow.
    const list = replays.filter(r => Number(r.year) === own), used = new Set(), day = v => Date.parse(String(v || '').slice(0, 10)) / 864e5, played = source?.running && source.kind === 'replay' ? source.path : '';
    const button = (r, name) => `<button data-replay="${esc(r.path)}"${r.path === played ? ' aria-pressed="true"' : ''} aria-label="Replay ${esc(r.event)}, ${esc(name)}">${icon('play', 11)}${esc(SHORT[name] || name)}</button>`;
    const rounds = calendar.get(own).filter(e => Date.parse(e.date) < Date.now() + 3 * 864e5).map(e => {
      const names = ordered(e), dates = names.map(n => day(e.session_dates?.[n] || e.date)), here = list.filter(r => !used.has(r) && names.includes(r.session) && Math.abs(day(r.date) - dates[names.indexOf(r.session)]) <= 1.5); here.forEach(r => used.add(r));
      return {e, when: day(e.date), html: names.map(n => { const r = here.find(x => x.session === n); return r ? button(r, n) : `<span class="off" title="Not available to replay">${esc(SHORT[n] || n)}</span>`; }).join(''), have: here.length, of: names.length};
    });
    const others = Object.values(Object.groupBy ? Object.groupBy(list.filter(r => !used.has(r)), r => r.event) : list.filter(r => !used.has(r)).reduce((o, r) => ({...o, [r.event]: [...(o[r.event] || []), r]}), {})).map(rs => ({e: {name: rs[0].event}, when: day(rs[0].date), html: [...rs].reverse().map(r => button(r, r.session)).join(''), have: rs.length, of: rs.length}));
    const rows = [...rounds, ...others].sort((a, b) => b.when - a.when), have = sum(rows.map(r => r.have)), of = sum(rows.map(r => r.of));
    const more = archive === 'loading' ? '<p class="mu" role="status">Loading F1’s archive</p>' : archive === 'unavailable' ? '<p class="mu" role="status">F1’s archive did not answer. Trying again.</p>' : archive === 'sign-in-required' || !auth?.available ? '<p class="mu">Sessions not saved on this PC need an F1 TV sign-in.</p>' : '';
    root.innerHTML = `<div class="grid">${problem ? card('', `<p role="alert"><b>${played ? '' : 'Could not open it.'}</b> ${esc(problem)}</p>`) : ''}${card('', `<div class="connect"><div><h2>Live session</h2><p class="mu">${auth?.available ? 'Signed in to F1 TV' : 'Timing works without an account. Car data needs F1 TV.'}</p></div><p id="signin-note" class="mu" role="status"></p><button class="btn main" data-live="start">Connect</button>${auth?.available ? '<button class="btn" data-live="signout">Sign out of F1 TV</button>' : '<button class="btn" data-live="signin">Sign in on F1’s page</button>'}</div>`)}
      ${card('Replay a session', `${more}<ol class="replays">${rows.map(r => `<li><span class="who">${flag(r.e, 22)}<b>${esc(place(r.e))}</b></span><time class="mu">${date(r.when * 864e5)}</time><div class="lap-chips">${r.html}</div></li>`).join('') || `<li class="mu">${archive === 'loading' ? '' : 'No recordings on this PC yet'}</li>`}</ol>`, {right: `<div style="display:flex;gap:12px;align-items:center"><span class="mu">${have} of ${of} sessions</span>${years.length > 1 ? `<label class="select flat"><span class="sr">Season</span><select data-live="year">${years.map(y => `<option${y === own ? ' selected' : ''}>${y}</option>`).join('')}</select>${icon('down', 14)}</label>` : `<b>${own}</b>`}</div>`})}</div>`;
    const controls = $('#controls'); if (controls && !state) controls.innerHTML = ''; const right = $('#status', page()); if (right) right.innerHTML = state ? '<button class="btn float" data-live="back">Back to timing</button>' : '';
  }
  async function run(body) { choosing = false; toStart = body.mode === 'replay'; problem = ''; root.innerHTML = `<section class="card">${lights(body.mode === 'live' ? 'Connecting to F1 timing' : 'Opening the session')}</section>`; try { state = null; session = ''; const s = await post('start', body); source = s.source || source; problem = ''; connect(); } catch (error) { problem = error.message; await setup(true); } }
  let queued = null, moving = false; async function replay(change) { queued = {...queued, ...change}; if (moving) return; moving = true; while (queued) { const next = queued; queued = null; try { const s = await post('replay', next); if (s.source) source = s.source; } catch (error) { problem = error.message; } } moving = false; if (state && !choosing) bar(); }
  async function signIn() { const tab = window.open('about:blank', '_blank'), note = $('#signin-note', root); try { const r = await post('signin-browser'); if (tab) { tab.opener = null; tab.location.href = r.url; } note.textContent = 'Finish signing in on F1’s page. This updates by itself.'; const poll = setInterval(async () => { if (closed) { clearInterval(poll); return; } const s = await call('status').catch(() => null); if (!s) return; if (s.auth?.available || !s.browser_signin?.waiting) { clearInterval(poll); auth = s.auth; problem = s.browser_signin?.error || ''; void setup(true); } }, 2000); } catch (error) { tab?.close(); note.textContent = error.message; } }
  const toggle = number => { follow = false; saved('apex-live-follow-top', '0'); newBest = null; const i = picks.findIndex(p => p.driver === number); if (i >= 0) picks.splice(i, 1); else if (picks.length < MAX) picks.push({driver: number, lap: 'fastest'}); shownKey = ''; drawnAt = 0; $('[data-live="follow"]', root)?.setAttribute('aria-pressed', 'false'); if (mode === 'now') connect(); draw(); };
  return {title: 'Live', heading: 'Live', bar: '<div id="controls"></div>', right: '<div id="status" style="display:flex;gap:10px;flex-wrap:wrap"></div>', html: `<div id="live"><section class="card">${lights('Looking for a session')}</section></div>`, noCredits: true, mount(host) {
    root = $('#live', host); connect(); void status(); statusTimer = setInterval(() => { if (state && !closed && !choosing) bar(); }, 1000);
    host.addEventListener('click', event => {
      const row = event.target.closest('[data-pick-driver]'), drop = event.target.closest('[data-drop]'), rec = event.target.closest('[data-replay]'), act = event.target.closest('[data-live]')?.dataset.live;
      if (row) toggle(row.dataset.pickDriver); if (drop) toggle(drop.dataset.drop); if (rec) void run({mode: 'replay', path: rec.dataset.replay, speed: 10, start: 0});
      if (act === 'pause') void replay({paused: !source?.paused}); if (act === 'start') void run({mode: 'live'}); if (act === 'signin') void signIn(); if (act === 'signout') void post('signout').then(status); if (act === 'sessions') { choosing = true; void setup(true).then(status); } if (act === 'back') { choosing = false; shell(); draw(); } if (act === 'add-best') toggle(newBest);
      if (act === 'follow') { follow = !follow; saved('apex-live-follow-top', follow ? '1' : '0'); event.target.closest('[data-live]').setAttribute('aria-pressed', String(follow)); newBest = null; choose(); shownKey = ''; drawnAt = 0; draw(); }
    });
    host.addEventListener('keydown', event => { const row = event.target.closest('[data-pick-driver]'); if (row && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); toggle(row.dataset.pickDriver); } });
    host.addEventListener('change', event => { const what = event.target.dataset.live; if (what === 'seek') void replay({position: Number(event.target.value)}); if (what === 'year') { chosenYear = Number(event.target.value); void setup(true); } if (what === 'jump' && event.target.value) { const to = Number(event.target.value); event.target.blur(); void replay({position: to}); } });
    host.addEventListener('choose', event => { const {name, value} = event.detail; if (name === 'speed') void replay({speed: Number(value)}); if (name === 'mode') { const was = mode; mode = value; if ((was === 'now') !== (mode === 'now')) connect(); shownKey = ''; event.target.closest('[data-seg]').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === event.target))); compare(); void fetchTraces(); } });
  }, leave() { closed = true; stream?.close(); stream = null; clearInterval(statusTimer); clearTimeout(timer); clearTimeout(archiveTimer); clearTimeout(archivePoll); }};
}
