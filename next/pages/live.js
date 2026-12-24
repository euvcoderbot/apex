// Live: the session running now, or one replayed, from the timing service on this PC. The parts are in next/live: the connection,
// the replay's controls, the map and the session list. This file is the timing screen, the comparison and the charts.
import {findPC, compute} from '../compute.js';
import {$, card, esc, segmented, table, cell, heatColumn, driverCell, pill, photo, flag, tyre, icon, stats, clock, fixed, signed, finite, dataHex, drawn, date, emoji, trackFlag, nothing, range, sum, split, tag, teamHex, delta, flagFile, photoOf, place, thisSeason} from '../core.js';
import {nextWeekend} from './preseason.js';
import {manyControl, setMany, few, roomFor, plot, lines, placeScale} from '../charts.js';
import {alignLaps, cleanSamples} from '../engine/align.js';
import {colourOf, setLaps} from '../lap-colours.js';
import {traceChart} from '../traces.js';
import {press, trackMap, mapKey, pedalKey, cornerSpeeds, placeCorners} from './telemetry.js';
import {liveService} from '../live/service.js';
import {morph} from '../live/morph.js';
import {player} from '../live/player.js';
import {liveMap} from '../live/map.js';
import {chooser} from '../live/sessions.js';

const MINI = {2051: 'purple', 2049: 'green', 2048: 'yellow', 2064: 'a'}, COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], MAX = 4;
const seconds = value => { const m = String(value || '').match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/); return m ? Number(m[1] || 0) * 60 + Number(m[2]) : null; };
const gapOf = value => { const n = parseFloat(String(value || '').replace('+', '')); return /L/i.test(String(value || '')) || !finite(n) ? null : n; };
const median = v => { const s = v.filter(finite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; }, mean = v => sum(v) / v.length;
const saved = (key, value) => { try { if (value !== undefined) localStorage.setItem(key, value); return localStorage.getItem(key); } catch { return null; } };

/** The recorder on this PC is not running: one press starts it, and the page goes on by itself when it answers. */
async function asleep(data, href) {
  const coming = await data.comingUp(thisSeason()).catch(() => null), weekend = coming ? await nextWeekend(data, coming, href) : '';
  let look = 0; const starting = compute.state === 'starting';
  return {title: 'Live', heading: 'Live', noCredits: true, html: `<div class="grid">${weekend}<section class="card ${weekend ? 's7 full' : ''}">${nothing(starting ? 'Starting' : 'Live timing is not running on this PC', starting ? 'Approve the browser’s prompt if one appears.' : 'It starts by itself on session days. For a replay, start it here.', starting ? '' : `<a class="btn main" href="apex-local://start" data-native data-do="pc-start">Start live timing</a>`)}</section></div>`,
    mount() { look = setInterval(() => void findPC().then(at => { if (at && look) { clearInterval(look); look = 0; window.dispatchEvent(new CustomEvent('apex-compute-state', {detail: 'local'})); } }), 4000); }, leave() { clearInterval(look); look = 0; }};
}
export async function render({data, href}) {
  await window.apexComputeReady;
  const origin = window.APEX_LOCAL_MODE ? '' : await findPC();
  if (origin === null) return asleep(data, href);
  const service = liveService(origin), {s} = service, ui = {origin: origin || location.origin, problem: '', signinError: ''};

  let root = null, view = 'wait', controls = null, map = null, closed = false, drawnAt = 0, timer = null, clockTimer = null, toStart = false, opening = '', year = 0, profile = null, traces = new Map(), shownKey = '', newBest = null, seen = '', allowed, jumps;
  let mode = 'fastest', follow = saved('apex-live-follow-top') !== '0', picks = [], names = saved('apex-live-names') === '1', roster = new Map();
  const calendar = new Map(), ids = new Map(); let compared = null, mapView = 'gain', pedalLap = 0;
  // F1 sends names and colours once, in a stream of their own; without it the season's own entry list says who each number is.
  const driver = number => s.timing?.drivers?.find(d => d.number === number) || {number, code: number, name: number}, hex = d => dataHex(d.color);
  function complete() { for (const d of s.timing?.drivers || []) { const known = roster.get(d.number); if (!known) continue; if (!d.name || d.code === d.number) { d.code = known.code; d.name = d.name || known.name; } d.color ||= known.colour; d.team ||= known.team; } }
  async function identify() {
    const info = s.timing?.session || {}, own = Number(info.year) || new Date().getFullYear(), path = s.session, season = await data.season(own).catch(() => null); if (closed || path !== s.session) return;
    roster = new Map(Object.values(season?.drivers || {}).map(d => [String(d.number), {code: d.code, name: d.name, team: d.team, colour: teamHex(own, d.team)}])); ids.clear(); Object.values(season?.drivers || {}).forEach(d => ids.set(d.code, d.id));
    profile = info.meeting ? await data.trackProfile(own, info.meeting, info.circuit).catch(() => null) : null; if (!closed && path === s.session) { drawnAt = 0; shownKey = ''; draw(); }
  }
  const field = () => [...(s.timing?.drivers || [])].sort((a, b) => (a.position ?? 99) - (b.position ?? 99));
  const clean = number => { const l = (s.laps[number] || []).filter(x => x.seconds && !x.pit), low = Math.min(...l.map(x => x.seconds)); return l.filter(x => x.seconds <= low * 1.07); };
  const kind = () => { const t = `${s.timing?.session?.type || ''} ${s.timing?.session?.name || ''}`; return /quali|shootout/i.test(t) ? 'qualifying' : /practice/i.test(t) ? 'practice' : /race|sprint/i.test(t) ? 'race' : ''; };

  // ---------- which laps are compared
  function lapFor(pick) {
    const own = s.laps[pick.driver] || []; if (pick.lap === 'last') return own.filter(l => l.seconds && !l.pit).at(-1) || null;
    if (pick.lap !== 'fastest') return own.find(l => l.lap === Number(pick.lap)) || null;
    const time = seconds(driver(pick.driver).best); if (s.source?.kind === 'live' && finite(time)) return own.find(l => !l.pit && l.seconds === time) || {lap: null, seconds: time};
    return own.filter(l => l.seconds && !l.pit).reduce((a, b) => (!a || b.seconds < a.seconds ? b : a), null);
  }
  const ranked = () => field().map(d => ({number: d.number, s: lapFor({driver: d.number, lap: 'fastest'})?.seconds})).filter(x => finite(x.s)).sort((a, b) => a.s - b.s);
  function choose() {
    const top = ranked(); if (!top.length) return; const id = top[0].number + ':' + top[0].s;
    if (follow || !picks.length) picks = top.slice(0, 2).map(x => ({driver: x.number, lap: 'fastest'}));
    else if (seen && seen !== id && !picks.some(p => p.driver === top[0].number)) newBest = top[0].number;
    seen = id;
  }
  const active = () => (mode === 'last' ? picks.map(p => ({...p, lap: 'last'})) : picks), watch = () => service.follow(mode === 'now' ? picks.map(p => p.driver) : []);
  async function fetchTraces() {
    if (mode === 'now') return; const wanted = active().map(p => ({p, l: lapFor(p)})).filter(x => x.l);
    await Promise.all(wanted.map(async ({p, l}) => { const key = `${p.driver}:${l.lap ?? 'fastest'}:${l.seconds}`, held = traces.get(key); if (held?.x || (held && Date.now() - held.at < 8000)) return; traces.set(key, {at: Date.now()}); const t = await service.call(`lap?driver=${encodeURIComponent(p.driver)}&lap=${l.lap ?? 'fastest'}&code=${/^[A-Z]{3}$/.test(driver(p.driver).code) ? driver(p.driver).code : ''}`).catch(() => null); if (t?.x?.length > 1 && (l.lap !== null || t.seconds === l.seconds)) traces.set(key, t); }));
    if (!closed && view === 'timing') compare();
  }
  function samples(t, l, year) {
    const line = (x, at) => ({Distance: x, ElapsedSeconds: at, Speed: null, Throttle: null, Brake: null, nGear: null, RPM: null}), end = t.reference || t.distance;
    // A lap whose first or last metres the feed missed still runs from line to line: the missing part is empty, not stretched over.
    const s = cleanSamples({samples: [...(mode !== 'now' && t.x[0] > 5 ? [line(0, 0)] : []), ...t.x.map((x, i) => ({Distance: x, ElapsedSeconds: t.t[i], Speed: t.speed?.[i], Throttle: t.throttle?.[i], Brake: t.brake?.[i], nGear: t.gear?.[i], RPM: t.rpm?.[i], X: t.px?.[i], Y: t.py?.[i]})), ...(mode !== 'now' && l.seconds > t.t.at(-1) && end - t.x.at(-1) > 5 ? [line(end, l.seconds)] : [])]}, {time: l.seconds}, year); return s;
  }
  function compare() {
    const box = $('#compare', root); if (!box) return; const year = Number(s.timing?.session?.year) || new Date().getFullYear(), list = active();
    const now = mode === 'now' ? list.map(p => ({p, l: {seconds: null, lap: s.current?.laps?.[p.driver]?.lap}, t: s.current?.laps?.[p.driver]})) : list.map(p => { const l = lapFor(p); return {p, l, t: l && traces.get(`${p.driver}:${l.lap ?? 'fastest'}:${l.seconds}`)}; });
    const ready = now.filter(x => x.t?.x?.length > 12), key = mode + '|' + now.map(x => `${x.p.driver}:${x.l?.lap}:${x.l?.seconds}:${x.t?.x?.length || 0}`).join('|'); if (key === shownKey) return; shownKey = key;
    const first = now[0]?.l;
    setLaps([...ready, ...now.filter(o => !ready.includes(o))].map(x => ({key: x.p.driver, colour: hex(driver(x.p.driver))})));
    morph($('#heads', root), now.map((x, i) => { const d = driver(x.p.driver); return `<button class="live-head" data-drop="${esc(x.p.driver)}" aria-label="Remove ${esc(d.code)}" title="Remove ${esc(d.code)}"><i style="background:${colourOf([...ready, ...now.filter(o => !ready.includes(o))].indexOf(x))}"></i>${pill(d.number, hex(d))}<b>${esc(d.code)}</b><span>${x.l?.seconds ? clock(x.l.seconds) : x.l?.lap ? 'Lap ' + x.l.lap : ''}</span>${i && finite(x.l?.seconds) && finite(first?.seconds) ? delta(x.l.seconds - first.seconds) : ''}${icon('close', 10)}</button>`; }).join(''));
    const why = now.some(x => x.l && !x.t?.x) ? (s.source?.kind === 'live' && s.source.authenticated === false ? 'Sign in to F1 TV for telemetry' : mode === 'now' ? 'Waiting for a lap' : 'Waiting for telemetry') : 'Choose drivers on the timing screen';
    if (!ready.length) { box.innerHTML = nothing(why); detail(null); return; }
    const grid = alignLaps(ready.map(x => { const s = samples(x.t, x.l, year), marks = (x.t.corners || []).map(c => ({...c, number: String(c.number), fraction: finite(c.fraction) ? c.fraction : c.distance / x.t.x.at(-1)})); return {key: x.p.driver + mode, code: driver(x.p.driver).code, lap: x.l?.lap, time: x.l?.seconds ?? undefined, real: {time: x.l?.seconds, s1: x.l?.sectors?.[0]?.seconds, s2: x.l?.sectors?.[1]?.seconds, s3: x.l?.sectors?.[2]?.seconds}, samples: s, cornerMarkers: marks}; }));
    const N = 720, series = grid.laps.map((l, k) => { const read = f => range(N + 1).map(i => grid.value(l.samples, i / N, f)); return {...l, speed: read('Speed'), throttle: read('Throttle'), brake: read('Brake'), gear: read('nGear'), rpm: read('RPM'), px: read('X'), py: read('Y'), drs: range(N + 1).map(() => null), gap: range(N + 1).map(i => (k && mode !== 'now' ? grid.gap(l.samples, i / N) : 0))}; });
    // The service sends no positions with a lap: its distance puts it on the circuit's own drawing, from the start line on.
    const round = path(); if (round) for (const x of series) if (!x.px.every(finite)) { x.px = range(N + 1).map(i => round(i / N)[0]); x.py = range(N + 1).map(i => round(i / N)[1]); }
    const corners = placeCorners(grid, null, profile), host = document.createElement('div'); box.replaceChildren(host);
    // What the saved picture's lap cards say.
    const event = s.timing?.session || {}, part = (l, i) => l?.sectors?.[i]?.seconds, quickest = (list, i) => Math.min(...list.map(l => part(l, i)).filter(finite)), every = Object.values(s.laps).flat();
    const facts = (s, j) => {
      const {p, l} = ready[j], d = driver(p.driver), against = j ? ready[0].l : null, versus = (a, b) => (finite(a) && finite(b) ? a - b : null);
      return {code: d.code, name: d.name && d.name !== d.code ? d.name.split(' ').slice(1).join(' ') || d.name : photoOf('', ids.get(d.code))?.name || d.code, photoName: d.name === d.code ? '' : d.name, photoId: ids.get(d.code), number: d.number, colour: hex(d), tyre: tyre(l?.compound, null, 18), time: l?.seconds ? clock(l.seconds) : '', gap: versus(l?.seconds, against?.seconds), weather: [],
        meta: [finite(l?.tyre?.age) ? `${l.tyre.age} lap${l.tyre.age === 1 ? '' : 's'} old` : '', finite(l?.lap) ? `lap ${l.lap}` : ''].filter(Boolean),
        sectors: [0, 1, 2].map(i => { const v = part(l, i); return {time: v, gap: versus(v, part(against, i)), minis: [], tone: !finite(v) ? '' : v <= quickest(every, i) ? 'purple' : v <= quickest(s.laps[p.driver] || [], i) ? 'green' : 'yellow'}; })};
    };
    const trace = traceChart(host, series, {grid, corners, onMove: i => compared?.dots.forEach(f => f(i)), memory: 'live', heading: [event.circuit || event.meeting, event.name].filter(Boolean).join(' ') || 'Live', flag: flagFile({name: event.meeting, location: event.circuit}), note: event.year ? String(event.year) : '', facts, skip: mode === 'now' ? ['gap'] : [], label: 'Fastest laps compared'});
    detail(mode === 'now' ? null : {series, grid, corners, trace, dots: [], sections: corners.length ? grid.sections(corners) : []});
  }
  /** The circuit as a place for every fraction of the lap: the site's drawing, or the path learned from the cars once it is whole and its line is known. */
  function path() {
    let p = profile?.map?.outline?.length > 20 ? profile.map.outline : null; const o = s.outline;
    if (!p && o?.complete && o.line && o.points.length > 20) { const near = o.points.reduce((b, q, i) => { const d = Math.hypot(q[0] - o.line[0], q[1] - o.line[1]); return d < b[0] ? [d, i] : b; }, [Infinity, 0])[1]; p = [...o.points.slice(near), ...o.points.slice(0, near)]; }
    if (!p) return null; const q = [...p, p[0]], at = [0]; for (let i = 1; i < q.length; i++) at.push(at[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]));
    return f => { const v = Math.max(0, Math.min(1, f)) * at.at(-1); let i = at.findIndex(x => x >= v); if (i < 1) i = 1; const k = (v - at[i - 1]) / (at[i] - at[i - 1] || 1); return [q[i - 1][0] + k * (q[i][0] - q[i - 1][0]), q[i - 1][1] + k * (q[i][1] - q[i - 1][1])]; };
  }
  /** What the Telemetry page shows beside its traces: where each lap was quicker, the pedals, and the speed in every corner. A lap still being driven has none of it yet. */
  function detail(next) {
    compared = next; $('.live-grid', root).classList.toggle('no-laps', !next); if (!next) { for (const id of ['quick', 'pedals', 'corners']) $('#' + id, root).replaceChildren(); return; }
    const {series, grid, sections} = next, table = sections.length ? cornerSpeeds(series, grid, sections) : null; pedalLap = Math.min(pedalLap, series.length - 1);
    $('#quick-tools', root).innerHTML = series.length > 1 ? segmented('map', [['gain', 'Quicker'], ['speed', 'Speed']], mapView) : ''; $('#pedal-tools', root).innerHTML = series.length > 1 ? segmented('pedal', series.map((x, i) => [i, x.code]), pedalLap) : '';
    $('#corners', root).innerHTML = table?.turns.length ? table.html : nothing('No corners for this circuit yet'); drawMaps();
  }
  function drawMaps() {
    if (!compared) return; const {series, corners, trace} = compared, rotation = profile?.rotation || 0, wide = $('#quick', root).clientWidth, common = {corners, rotation, height: Math.round(Math.min(330, Math.max(220, wide * .72))), onRead: i => trace.read(i)}, view = series.length > 1 ? mapView : 'speed';
    compared.dots = [trackMap($('#quick', root), series, {...common, mode: view}), trackMap($('#pedals', root), series, {...common, mode: 'pedals', lap: pedalLap})]; $('#quick-key', root).innerHTML = mapKey(series, view); $('#pedal-key', root).innerHTML = pedalKey(series[pedalLap]);
  }

  // ---------- drawing
  function tower() {
    const rows = field(), k = kind(), race = k === 'race', times = rows.map(d => seconds(d.best)), low = Math.min(...times.filter(finite)), minis = s => (s?.segments?.length ? `<span class="minis-row">${s.segments.map(x => `<i${MINI[x] ? ` style="background:var(--${MINI[x]})"` : ''}></i>`).join('')}</span>` : '');
    const time = x => (x?.time ? `<span class="${x.overall ? 'sb' : x.personal ? 'pb' : ''}">${esc(x.time)}</span>` : ''), sector = s => (s ? `<span class="sec"><span class="${s.overall ? 'sb' : s.personal ? 'pb' : s.time ? 'yb' : 'mu'}">${esc(s.time || s.previous_time || '')}</span>${minis(s)}</span>` : '');
    return table([{label: 'Pos', w: 34, cls: 'c'}, {label: 'Driver', w: 92, cls: 'l'}, {label: race ? 'Gap' : 'Gap to P1', w: 66}, ...(race ? [{label: 'Interval', w: 58, cls: 'mu'}] : []), {label: 'Last lap', w: 72}, {label: 'Best lap', w: 76, cls: 'b'}, ...[1, 2, 3].map(n => ({label: 'S' + n, w: 78})), {label: 'Tyre', w: 52, cls: 'c'}, {label: race ? 'Pit stops' : 'Laps', w: race ? 58 : 40, cls: 'mu'}, {label: 'Trap', w: 46}], rows.map((d, i) => {
      const out = d.retired || d.stopped, change = race && d.grid && d.position ? d.grid - d.position : 0;
      return [d.position ?? '', `${driverCell(d.number, hex(d), d.code)}${change ? `<small class="${change > 0 ? 'up' : 'down'}" style="margin-left:5px">${change > 0 ? '↑' : '↓'}${Math.abs(change)}</small>` : ''}`, out ? `<span class="mu">${d.retired ? 'OUT' : 'STOPPED'}</span>` : d.in_pit ? '<span style="color:var(--yellow-text)">IN PIT</span>' : d.pit_out && !race ? '<span class="mu">OUT LAP</span>' : d.knocked_out ? '<span class="mu">OUT</span>' : race ? (d.position === 1 ? 'Leader' : esc(String(d.gap || '').toLowerCase())) : finite(times[i]) && times[i] > low ? signed(times[i] - low) : '', ...(race ? [d.position === 1 ? '' : esc(String(d.interval || '').toLowerCase())] : []), time(d.last), d.best && finite(times[i]) && times[i] === low ? `<span class="sb">${esc(d.best)}</span>` : esc(d.best || ''), ...[0, 1, 2].map(j => sector(d.sectors?.[j])), tyre(d.stint?.compound, d.stint?.laps), race ? d.pits || '' : d.laps ?? '', esc(d.top_speed || '')];
    }), {row: 32, selected: rows.map((d, i) => (picks.some(p => p.driver === d.number) ? i : -1)).filter(i => i >= 0), attrs: rows.map(d => `data-key="${esc(d.number)}" data-pick-driver="${esc(d.number)}" tabindex="0" style="cursor:pointer" aria-label="Compare ${esc(d.code)}"`)});
  }
  function strategy() {
    const k = kind(), rows = field(); if (k === 'qualifying') return cut(rows); const racing = rows.filter(d => d.position && !d.retired && !d.stopped), recent = n => { const l = clean(n).slice(-3); return l.length === 3 ? {pace: mean(l.map(x => x.seconds)), at: l.map(x => x.lap)} : null; }, lead = racing[0] && recent(racing[0].number), loss = pitLoss(), sectorsOf = rows.map(d => (d.best_sectors || []).map(seconds));
    const made = racing.map(d => { const m = recent(d.number), gap = d.position === 1 ? 0 : gapOf(d.gap), theirs = m && lead && d !== racing[0] ? clean(racing[0].number).filter(l => m.at.includes(l.lap)) : [], back = loss !== null && gap !== null ? 1 + racing.filter(o => o !== d && (o.position === 1 ? 0 : gapOf(o.gap)) !== null && (o.position === 1 ? 0 : gapOf(o.gap)) < gap + loss).length : null; return {d, pace: m?.pace ?? null, trend: theirs.length === 3 ? m.pace - mean(theirs.map(l => l.seconds)) : null, back, s: sectorsOf[rows.indexOf(d)]}; });
    const pace = heatColumn(made, r => r.pace, v => clock(v)), s = [0, 1, 2].map(i => heatColumn(made, r => r.s[i], v => fixed(v), {best: 'p'}));
    return table([{label: '', w: 22, cls: 'mu'}, {label: 'Driver', w: 78, cls: 'l'}, {label: 'Tyre', w: 48}, ...(k === 'race' ? [{label: 'Avg, last 3', w: 74, cls: 'c'}, {label: 'To leader', w: 60, cls: 'c'}, {label: 'Rejoin', w: 66}] : [{label: 'Avg, last 3', w: 74, cls: 'c'}]), ...[1, 2, 3].map(n => ({label: 'Best S' + n, w: 58, cls: 'c'}))], made.map((r, i) => [r.d.position, driverCell(r.d.number, hex(r.d), r.d.code), tyre(r.d.stint?.compound, r.d.stint?.laps), pace[i], ...(k === 'race' ? [finite(r.trend) ? cell(signed(r.trend, 2), r.trend < -.05 ? 'g' : r.trend > .05 ? 'r' : 'n') : '', r.back ? `P${r.back}${r.back > r.d.position ? ` <span class="mu">−${r.back - r.d.position}</span>` : ''}` : ''] : []), ...s.map(x => x[i])]), {row: 24, attrs: made.map(r => `data-key="${esc(r.d.number)}"`)});
  }
  /** Qualifying: who is through, by how much, and what a lap in progress would give. */
  function cut(rows) {
    const list = rows.filter(d => d.position), running = list.filter(d => !d.knocked_out).length, drop = list.length > 20 ? 6 : 5, through = running > list.length - drop ? list.length - drop : running > 10 ? 10 : 0, line = seconds((through ? list[through - 1] : list[0])?.best);
    const projected = d => { const done = (d.sectors || []).map(s => seconds(s.time)), n = done.findIndex(x => !finite(x)); if (n < 1 || d.in_pit || d.knocked_out) return null; const rest = (d.best_sectors || []).slice(n).map(seconds); return rest.every(finite) ? sum(done.slice(0, n)) + sum(rest) : null; };
    return table([{label: '', w: 22, cls: 'mu'}, {label: 'Driver', w: 84, cls: 'l'}, {label: 'Best lap', w: 76, cls: 'b'}, {label: through ? `Gap to P${through}` : 'Gap to P1', w: 74}, {label: 'Projected lap', w: 120, cls: 'c'}], list.map(d => { const own = seconds(d.best), p = projected(d), better = finite(p) && !(finite(own) && p >= own); return [d.position, driverCell(d.number, hex(d), d.code), esc(d.best || ''), finite(own) && finite(line) ? `<span class="${through && d.position > through ? 'down' : ''}">${signed(own - line)}</span>` : '', d.knocked_out ? '<span class="mu">KNOCKED OUT</span>' : d.in_pit ? '<span class="mu">IN PIT</span>' : better ? cell(`${clock(p)}, P${1 + list.filter(o => o !== d && finite(seconds(o.best)) && seconds(o.best) < p).length}`, 'g') : '']; }), {row: 24, attrs: list.map(d => `data-key="${esc(d.number)}"`), selected: through ? [through - 1] : []});
  }
  const pitLoss = () => median(Object.values(s.laps).flatMap(l => l.map((x, i) => { const n = l[i + 1]; if (!x.pit || !n?.pit || !x.seconds || !n.seconds) return null; const near = [l[i - 1], l[i + 2]].filter(y => y?.seconds && !y.pit).map(y => y.seconds); return near.length ? x.seconds + n.seconds - 2 * mean(near) : null; })));
  const FLAG = {1: ['green', 'Track clear'], 2: ['yellow', 'Yellow flag'], 4: ['SC', 'Safety Car'], 5: ['red', 'Red flag'], 6: ['VSC', 'Virtual Safety Car'], 7: ['VSC', 'VSC ending']};
  const control = () => `<ol class="control">${(s.timing.race_control || []).slice(0, 40).map(m => { const f = String(m.flag || '').toLowerCase(), mark = /double yellow|yellow/.test(f) ? 'yellow' : /clear|green/.test(f) ? 'green' : /red/.test(f) ? 'red' : /blue/.test(f) ? 'blue' : /chequered/.test(f) ? 'chequered' : /VIRTUAL SAFETY CAR|VSC/.test(m.message) ? 'VSC' : /SAFETY CAR/.test(m.message) ? 'SC' : ''; return `<li><span class="mu">${m.lap ? 'Lap ' + m.lap : esc(String(m.utc || '').slice(11, 16))}</span><span>${mark ? trackFlag(mark) : ''}</span><span>${esc(sentence(m.message))}</span></li>`; }).join('') || '<li><span></span><span></span><span class="mu">No messages</span></li>'}</ol>`;
  const sentence = m => String(m || '').toLowerCase().replace(/^./, c => c.toUpperCase()).replace(/\b(drs|fia|sc|vsc|q[123]|pu)\b/gi, x => x.toUpperCase()).replace(/\(([a-z]{3})\)/g, (_, x) => `(${x.toUpperCase()})`);
  const until = v => String(v || '').replace(/^00:/, '');
  function strip() {
    const t = s.timing, w = t.weather || {}, wet = Number(w.rain) > 0, race = kind() === 'race', f = FLAG[t.track_status?.code] || ['', t.track_status?.label || ''], battle = race ? field().map(d => ({d, v: gapOf(d.interval)})).filter(x => x.v > 0 && !x.d.retired).sort((a, b) => a.v - b.v)[0] : null, loss = pitLoss();
    const item = (label, value, more = '') => `<span><span class="mu">${label}</span><b>${value}</b>${more}</span>`;
    return `<div class="line-of">${[f[1] && `<span>${trackFlag(f[0])}<b>${esc(f[1])}</b></span>`, race && t.lap?.current ? item('Lap', `${t.lap.current}/${t.lap.total}`) : t.clock?.remaining && item('Time left', esc(until(t.clock.remaining))), battle && item('Closest battle', fixed(battle.v) + ' s', tag(battle.d.code, hex(battle.d))), race && finite(loss) && item('Pit loss', fixed(loss, 1) + ' s'),
      w.air && `<span class="sky">${[item(emoji('🌡️', 'Air'), fixed(Number(w.air), 1) + '°'), w.track && item(emoji('🛣️', 'Track'), fixed(Number(w.track), 1) + '°'), w.humidity && item(emoji('💧', 'Humidity'), fixed(Number(w.humidity), 0) + '%'), w.wind_speed && item(emoji('💨', 'Wind'), fixed(Number(w.wind_speed), 1) + ' m/s', `<span class="mu">${COMPASS[Math.round(Number(w.wind_direction) / 45) % 8]}</span>`), item(emoji(wet ? '🌧️' : '☀️', 'Rain'), wet ? 'Yes' : 'None')].filter(Boolean).join('')}</span>`].filter(Boolean).join('')}</div>`;
  }
  const page = () => root.parentElement;
  function header() {
    const r = s.source, info = view === 'timing' ? s.timing?.session || {} : {}, h1 = $('.top h1', page()), title = info.circuit || info.meeting;
    morph(h1, title ? `${flag({name: info.meeting || '', country: info.country, location: info.circuit}, 30)}<span>${esc(info.circuit || info.meeting)}</span> <small>${esc(info.name || '')}</small>` : 'Live');
    const old = r?.kind === 'live' && Date.now() - s.at > 15000, bad = s.offline || r?.connected === false || old, label = s.offline ? 'Reconnecting' : !r?.running ? 'Stopped' : r.seeking ? 'Jumping' : r.kind === 'replay' ? (r.ended ? 'Finished' : r.paused ? 'Paused' : 'Replay') : bad ? 'Reconnecting' : 'Live';
    morph($('#status', page()), view === 'timing' ? `${r?.kind === 'live' && r.authenticated === false ? '<button class="btn main float" data-live="signin">Sign in to F1 TV</button>' : r?.kind === 'replay' && s.recording?.current ? '<button class="btn main float" data-live="start">Watch live</button>' : ''}<span class="state ${bad ? 'old' : r?.running ? '' : 'off'}" role="status"><i></i><b>${label}</b></span><button class="btn float" data-live="sessions">Sessions</button>` : view === 'choose' && s.timing?.drivers?.length && s.source?.running ? '<button class="btn float" data-live="back">Back to timing</button>' : '');
  }
  function shell() {
    const race = kind() === 'race' || !kind();
    root.innerHTML = `<div class="grid live-grid no-laps">${card('', '<div id="strip"></div>', {cls: 'slim a-line'})}${card('', '<div id="tower"></div>', {cls: 'a-tower'})}
      ${card('Telemetry', '<div id="offer"></div><div id="compare"></div>', {cls: 'a-traces', right: `<div id="heads" class="live-heads"></div><div class="note"><button class="btn small" data-live="follow" aria-pressed="${follow}">Follow top two</button>${segmented('mode', [['fastest', 'Best lap'], ['last', 'Last lap'], ['now', 'This lap']], mode)}</div>`})}${card('Live map', '<div id="map"></div>', {cls: 'a-map', right: `<button class="btn small" data-live="names" aria-pressed="${names}">All names</button>`})}${card('Track', '<div id="quick"></div><div class="shares" id="quick-key"></div>', {cls: 'a-quick', right: '<span id="quick-tools"></span>'})}${card('Pedals', '<div id="pedals"></div><div class="shares" id="pedal-key"></div>', {cls: 'a-pedals', right: '<span id="pedal-tools"></span>'})}${card('Slowest speed in each corner, km/h', '<div id="corners"></div>', {cls: 'a-corners'})}${card('Race control', '<div id="control"></div>', {cls: 'a-control'})}
      ${card(kind() === 'qualifying' ? 'Knockout zone' : race ? 'Strategy' : 'Average pace', '<div id="strategy"></div>', {cls: 'a-strategy', right: '<span class="mu" id="history"></span>'})}${card(race ? segmented('course', [['gap', 'Gap'], ['position', 'Position'], ['times', 'Lap times']], course) : 'Lap times', '<div id="gaps"></div>', {cls: 'a-gaps', right: manyControl(22)})}${card('Tyre stints', '<div id="stints"></div>', {cls: 'a-stints'})}</div>`;
    chartKey = shownKey = ''; drawnAt = 0; map?.close(); map = liveMap($('#map', root)); let wide = 0; new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w && w !== wide) { wide = w; drawMaps(); } }).observe($('#quick', root));
  }
  function draw() {
    if (closed || view !== 'timing' || !s.timing?.drivers) return;
    // The map follows every update; figures change at most once a second, since faster changes cannot be read.
    complete(); if (!$('#tower', root)) shell(); drawMap(); const wait = 1000 - (Date.now() - drawnAt); if (wait > 0) { timer ||= setTimeout(() => { timer = null; draw(); }, wait); return; } drawnAt = Date.now();
    header(); morph($('#strip', root), strip()); morph($('#tower', root), tower()); morph($('#strategy', root), strategy()); morph($('#control', root), control());
    charts(); offer(); compare(); void fetchTraces(); $('#history', root).textContent = s.history === 'loading' ? 'Loading earlier laps' : s.history === 'late' ? 'Earlier laps not published yet' : '';
  }
  function drawMap() {
    const cars = s.timing.positions || {}, picked = new Set(picks.map(p => p.driver));
    map.update({profile, outline: s.outline, time: s.timing.data_time, speed: s.source?.kind === 'replay' ? s.source.speed || 1 : 1, list: field().map((d, i) => ({number: d.number, code: d.code, colour: hex(d), ...(cars[d.number] || {}), dim: d.in_pit || d.retired || d.stopped || cars[d.number]?.status === 'OffTrack', tagged: names || picked.has(d.number) || i < 3})).filter(d => finite(d.x))});
  }
  function offer() { morph($('#offer', root), newBest && !picks.some(p => p.driver === newBest) ? `<button class="btn" data-live="add-best">${pill(newBest, hex(driver(newBest)))}Fastest lap: compare ${esc(driver(newBest).code)}</button>` : ''); }
  let chartKey = '', course = saved('apex-live-chart') || 'gap';
  function charts() {
    const last = Math.max(0, ...Object.values(s.laps).flatMap(l => l.map(x => x.lap))), key = `${s.session}:${last}:${Object.keys(s.laps).length}:${document.documentElement.dataset.theme}`; if (key === chartKey || !last) return; chartKey = key; const race = kind() === 'race', rows = field().filter(d => s.laps[d.number]?.length), labels = range(last).map(i => String(i + 1)), fresh = id => { const old = $('#' + id, root); if (!old) return null; const next = document.createElement('div'); next.id = id; old.replaceWith(next); return next; };
    const series = get => few(rows).map((d, i) => { const m = new Map(s.laps[d.number].map(l => [l.lap, get(l, d)])); return {name: d.code, tag: d.code, colour: hex(d), dash: rows.slice(0, i).some(o => o.team === d.team), values: labels.map(l => { const v = m.get(Number(l)); return finite(v) ? v : null; })}; });
    const size = {height: roomFor(few(rows).length, Math.max(250, field().length * 24 + 24)), titles: labels.map(l => 'Lap ' + l)}, low = Math.min(...rows.flatMap(d => clean(d.number).map(l => l.seconds)));
    if (race && course !== 'times') plot(fresh('gaps'), course === 'gap' ? 'Gap to the leader by lap' : 'Position by lap', lines(series(course === 'gap' ? l => (l.position === 1 ? 0 : gapOf(l.gap)) : l => l.position), labels, {...size, invert: true, ...(course === 'gap' ? {lo: 0, format: v => fixed(v, 1)} : {...placeScale(rows.length), format: v => 'P' + v})}), {memory: 'live'});
    else plot(fresh('gaps'), 'Lap times', lines(series(l => (!l.pit && l.seconds <= low * (race ? 1.12 : 1.07) ? l.seconds : null)).map((x, i) => { const m = new Map(s.laps[few(rows)[i].number].map(l => [l.lap, `${l.pit ? 'Pit' : 'Slow'}${l.seconds > 0 ? ', ' + clock(l.seconds) : ''}`])); return {...x, why: race ? labels.map(n => m.get(Number(n)) || '') : []}; }), labels, {...size, low: true, bridge: race, dots: !race, format: v => clock(v, 1)}), {memory: 'live'});
    const most = Math.max(...rows.map(d => s.laps[d.number].length));
    morph($('#stints', root), table([{label: 'Driver', w: 96, cls: 'l'}, {label: '<span class="sr">Stints</span>', w: 180, cls: 'l'}], rows.map(d => { const runs = []; for (const l of s.laps[d.number]) { const c = l.tyre?.compound || l.compound, s = l.tyre?.stint, r = runs.at(-1); if (r && r.s === s && r.c === c) r.n++; else runs.push({s, c, n: 1}); } return [driverCell(d.number, hex(d), d.code), `<span style="display:flex;gap:2px;width:${s.laps[d.number].length / most * 100}%">${runs.map(r => { const n = {SOFT: 'soft', MEDIUM: 'medium', HARD: 'hard', INTERMEDIATE: 'inter', WET: 'wet'}[r.c]; return `<span style="flex:${r.n};height:14px;border-radius:4px;background:var(--${n || 'track'});color:${n ? '#0c0e12' : 'var(--muted)'};font-size:10px;font-weight:600;line-height:14px;padding-left:5px;overflow:hidden">${r.n > 2 ? r.n : ''}</span>`; }).join('')}</span>`]; }), {row: 25, head: false}));
  }
  // ---------- which view: the session list, a session opening, or its timing
  async function choosing() {
    const years = [...new Set([new Date().getFullYear(), ...s.replays.map(r => Number(r.year))])].sort((a, b) => b - a); if (!years.includes(year)) year = years[0]; const own = year;
    if (!calendar.has(own)) calendar.set(own, await data.events(own).catch(() => [])); if (closed || view !== 'choose' || own !== year) return;
    morph(root, chooser({s, ui, events: calendar.get(own), year, years})); header();
  }
  function show(next) { view = next; controls.draw(); if (next === 'choose') { map?.close(); map = null; root.replaceChildren(); root.morphed = null; void choosing(); } if (next === 'timing') { root.morphed = null; shell(); draw(); } header(); }
  function openingView() { const l = s.source?.loading; morph(root, `<section class="card opening"><b>${esc(opening)}</b><p class="mu" role="status">${l ? `Loading ${l.done} of ${l.of} data streams` : 'Connecting'}</p><div class="bar wide"><i style="width:${l ? l.done / l.of * 100 : 4}%"></i></div><button class="btn" data-live="stop">Cancel</button></section>`); header(); }
  function changed(what) {
    if (closed) return; const r = s.source;
    // Signed in during a session: what could not be shown before is asked for again.
    if (r && r.authenticated !== allowed) { allowed = r.authenticated; traces = new Map(); shownKey = ''; drawnAt = 0; }
    if (r?.jumps !== jumps) { jumps = r?.jumps; drawnAt = 0; }
    if (what === 'session') { traces = new Map(); picks = []; shownKey = ''; seen = ''; newBest = null; profile = null; map?.clear(); void identify(); if (view === 'timing') shell(); }
    if (what === 'laps') { if (view === 'timing') { choose(); drawnAt = 0; draw(); } return; }
    // A replay that could not be opened says why, on the page it was chosen from.
    if (view === 'opening' && r && !r.running && r.error) { ui.problem = r.error; show('choose'); return; }
    if (view === 'opening') {
      if (r?.kind === 'live' ? s.timing : r?.duration && !r.seeking) {
        // Recordings begin well before the session does: the first play goes to its start.
        if (toStart) { toStart = false; const from = (r.markers || []).find(m => m[1] === 'Session started')?.[0] ?? r.laps?.[0]?.[1] ?? 0; if (from > 20) { void service.control({position: from - 5}); return; } }
        show('timing');
      } else openingView(); return;
    }
    if (view === 'wait' && s.known) { if (s.recording?.current && r?.kind !== 'live' && !r?.running) void act.start(); else if (!r?.running) show('choose'); else show(r.kind === 'replay' && !r.duration ? 'opening' : 'timing'); return; }
    if (view === 'choose') { if (what !== 'timing') void choosing(); return; }
    if (what === 'source') { controls?.draw(); header(); } else draw();
  }
  async function run(body, name) { ui.problem = ''; opening = name; toStart = body.mode === 'replay'; view = 'opening'; root.replaceChildren(); root.morphed = null; openingView(); try { await service.start(body); } catch (error) { ui.problem = error.message; show('choose'); } }
  const toggle = number => { follow = false; saved('apex-live-follow-top', '0'); newBest = null; const i = picks.findIndex(p => p.driver === number); if (i >= 0) picks.splice(i, 1); else if (picks.length < MAX) picks.push({driver: number, lap: 'fastest'}); shownKey = ''; drawnAt = 0; $('[data-live="follow"]', root)?.setAttribute('aria-pressed', 'false'); watch(); draw(); };
  const act = {
    start: () => run({mode: 'live'}, 'F1 live timing'), stop: () => service.stop().catch(() => {}).then(() => show('choose')), sessions: () => { show('choose'); void service.status(); }, back: () => show('timing'), 'add-best': () => toggle(newBest),
    follow: b => { follow = !follow; saved('apex-live-follow-top', follow ? '1' : '0'); b.setAttribute('aria-pressed', String(follow)); newBest = null; choose(); shownKey = ''; drawnAt = 0; watch(); draw(); },
    names: b => { names = !names; saved('apex-live-names', names ? '1' : '0'); b.setAttribute('aria-pressed', String(names)); drawMap(); },
    // The password is typed into a page this PC serves, in a small window: never into this site.
    signin: () => { ui.signinError = ''; const own = window.open(`${ui.origin}/signin`, 'f1tv', 'popup,width=460,height=600'); if (!own) window.open(`${ui.origin}/signin`, '_blank'); service.expectSignIn(); }, signout: () => service.signOut().catch(e => { ui.signinError = e.message; void choosing(); }), 'signin-cancel': () => service.cancelSignIn(),
    // The tab opens with the press itself, or the browser blocks it; its address follows when the PC has it.
    'signin-page': async () => { ui.signinError = ''; const tab = window.open('about:blank', '_blank'); try { const url = await service.signInPage(); if (tab) { tab.opener = null; tab.location.href = url; } } catch (error) { tab?.close(); ui.signinError = error.message; void choosing(); } },
  };
  return {title: 'Live', heading: 'Live', right: '<div id="status" class="note"></div>', html: '<div id="player" hidden></div><div id="live"></div>', noCredits: true, mount(host) {
    root = $('#live', host); controls = player($('#player', host), service, {quali: () => kind() === 'qualifying', wanted: () => view === 'timing'}); service.on(changed); void service.open(); clockTimer = setInterval(() => { if (view === 'timing') header(); }, 2000);
    host.addEventListener('click', event => {
      const row = event.target.closest('[data-pick-driver]'), drop = event.target.closest('[data-drop]'), rec = event.target.closest('[data-replay]'), b = event.target.closest('[data-live]');
      const zone = event.target.closest('[data-zone]'); if (zone && compared) { const z = compared.sections[zone.dataset.zone], pad = 80 / compared.grid.length; compared.trace.focus(z.start - pad, z.end + pad); }
      if (row) toggle(row.dataset.pickDriver); if (drop) toggle(drop.dataset.drop); if (b && b.tagName !== 'SELECT') void act[b.dataset.live]?.(b);
      if (rec) { const r = s.replays.find(x => x.path === rec.dataset.replay); void run({mode: 'replay', path: rec.dataset.replay, speed: 1, start: 0}, r ? `${r.event}, ${r.session}` : 'Session'); }
    });
    host.addEventListener('keydown', event => { const row = event.target.closest('[data-pick-driver]'); if (row && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); toggle(row.dataset.pickDriver); } });
    host.addEventListener('change', event => { if (event.target.dataset.live === 'year') { year = Number(event.target.value); void choosing(); } });
    host.addEventListener('choose', event => { const {name, value} = event.detail; if (name === 'course' || name === 'many') { if (name === 'many') setMany(value); else saved('apex-live-chart', course = value); press(event); chartKey = ''; charts(); return; } if (name === 'map') { mapView = value; press(event); drawMaps(); return; } if (name === 'pedal') { pedalLap = Number(value); press(event); drawMaps(); return; } if (name !== 'mode') return; mode = value; press(event); shownKey = ''; watch(); compare(); void fetchTraces(); });
  }, leave() { closed = true; service.close(); controls?.close(); map?.close(); clearInterval(clockTimer); clearTimeout(timer); }};
}
