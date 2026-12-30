// Telemetry: laps from one session, compared from line to line.
import {signed, $, $$, esc, card, segmented, table, heatColumn, heatStep, cell, driverCell, pill, tag, photo, flag, tyre, icon, emoji, legend, lapTime, fixed, finite, range, sum, split, picker, best, nothing, delta, flagFile, place as placeName, press, thisSeason} from '../core.js';
import {plot, readTrack, fitter, colouredTrack, cornerTags, lines} from '../charts.js';
import {lowest, traceChart, beside, prefs, alignment, WIDE, STEPS, LAPS} from '../traces.js';
import {lapChooser, chooseLaps} from '../lap-chooser.js';
import {colourOf, wordOf, setLaps} from '../lap-colours.js';
import {alignLaps, cleanSamples} from '../engine/align.js';
import {failed, pickSession, readSession, phaseBest, pushLaps, lapTimeSeries, compoundNames, sessionBar, title, SHORT, ordered, sessionKey, readKey, whereFrom, sameCircuit, compatible, raceWeek} from '../sessions.js';

export const COLOURS = Array.from({length: LAPS}, (_, i) => `lap${i + 1}`);
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
let offered = '', tableView = 'best', mapView = 'gain', pedalLap = 0, against = 1;
const cleaned = new WeakMap();
// What was last compared, for this visit only: a new visit starts with the latest race and nothing chosen. (Until December 2026 it was kept for good, and
// the laps the page itself picked in a race week came back every time.)
const LAST = 'apex-next-last', last = () => { try { return JSON.parse(sessionStorage.getItem(LAST)) || {}; } catch { return {}; } }, remember = v => { try { sessionStorage.setItem(LAST, JSON.stringify(v)); } catch { /* private window */ } };
try { localStorage.removeItem(LAST); } catch { /* private window */ }

/** The laps named in the address: "ANT.14,LEC.8", "ANT" for a driver's fastest, "VER.12@2025-18-Q" from another session. Nothing is chosen for the reader. */
export function parseLaps(value, session, others = new Map()) {
  return String(value || '').split(',').filter(Boolean).slice(0, COLOURS.length).map(item => {
    const [own, at = ''] = item.split('@'), from = at ? others.get(at)?.session : session, [code, number] = own.split('.'), driver = from?.drivers.find(d => d.code === code.toUpperCase());
    const lap = driver && (number ? driver.laps.find(l => l.lap === Number(number)) : driver.fastest);
    return driver && lap ? {driver, lap, at} : null;
  }).filter(Boolean);
}
const key = x => `${x.driver.code}.${x.lap.lap}${x.at ? '@' + x.at : ''}`;

/** Samples for each lap, aligned on one circuit path; a lap with no telemetry is returned with a reason instead. */
export async function loadTraces(laps, ask) {
  const loaded = await Promise.all(laps.map(async x => {
    try {
      let samples = cleaned.get(x.lap);
      const raw = samples ? null : await ask(x);
      if (!samples) { samples = cleanSamples(raw, {...x.lap, time: x.lap.out_lap ? null : x.lap.time}, x.year); samples.localOnly=raw.localOnly; samples.cornerRows = raw.corners || []; cleaned.set(x.lap, samples); }
      return samples.length > 20 ? {key: `${x.scope || ''}${key(x)}`, code: x.driver.code, lap: x.lap.lap, time: x.lap.out_lap ? null : x.lap.time, real: x.lap, samples, cornerMarkers: samples.cornerRows, x} : null;
    } catch (error) { return {missing: error.message, x}; }
  }));
  const ready = loaded.filter(l => l?.samples);
  if (!ready.length) return {ready, missing: loaded.filter(l => l?.missing)};
  const grid = alignLaps(ready, alignment), at = i => i / STEPS;
  const series = ready.map(l => {
    const read = field => range(STEPS + 1).map(i => grid.value(l.samples, at(i), field));
    return {...l, speed: read('Speed'), throttle: read('Throttle'), brake: read('Brake'), gear: read('nGear'), rpm: read('RPM'), drs: read('DRS'), px: read('X'), py: read('Y'), gap: range(STEPS + 1).map(i => (l === ready[0] ? 0 : grid.gap(l.samples, at(i))))};
  });
  // What each lap is called everywhere: the driver, with the session or the lap where the code alone is not enough.
  for (const s of series) s.label = s.code + (s.x.where ? ' ' + s.x.where : series.some(o => o !== s && o.code === s.code && !o.x.where) ? ' L' + s.lap : '');
  return {ready: series, grid, missing: loaded.filter(l => l?.missing)};
}
/** Corner rows: the session's own positions, else the lap's, else the season's track profile. */
export function placeCorners(grid, session, profile) {
  const xy = (session?.corners || []).filter(c => finite(c.x) && finite(c.y));
  for (const rows of [grid.markers?.length ? grid.markers : [], xy, (profile?.corners?.list || []).map(c => ({number: c.number, letter: c.letter || '', fraction: c.distance / profile.length}))]) {
    if (!rows.length) continue;
    const placed = grid.place(rows.map(r => ({...r, number: String(r.number)})));
    if (placed.length >= rows.length * .7) return placed.map(c => ({...c, label: `${c.number}${c.letter || ''}`}));
  }
  return [];
}

// ---------- drawing
const PEDALS = [['Full', 'var(--green)', 'f'], ['Part', 'var(--yellow)', 'p'], ['Brake', 'var(--b)', 'b'], ['Coast', 'var(--coast)', 'c']];
const pedalAt = (s, i) => (s.brake[i] > 0 ? 'b' : s.throttle[i] >= 98 ? 'f' : s.throttle[i] > 5 ? 'p' : 'c');
export function trackMap(element, series, {mode = 'gain', corners = [], rotation = 0, height = 300, lap = 0, tags = true, level = false, onRead}) {
  const w = Math.max(200, Math.floor(element?.clientWidth || 300)), source = series.find(s => s.px.every(finite) && s.py.every(finite));
  if (!element) return () => {};
  if (!source) { element.innerHTML = nothing('No position data'); return () => {}; }
  const raw = range(STEPS + 1).map(i => [source.px[i], source.py[i]]), fit = fitter(raw, w, height, tags ? 26 : 14, rotation), points = raw.map(fit), s = series[lap] || series[0], block = 12;
  let colours;
  if (mode === 'gain' && series.length > 1) {
    colours = new Array(STEPS);
    for (let a = 0; a < STEPS; a += block) {
      const end = Math.min(STEPS, a + block);
      const gains = series.map(x => x.gap[end] - x.gap[a]);
      const fastest = Math.min(...gains), spread = Math.max(...gains) - fastest;
      colours.fill(level && spread < .003 ? 'color-mix(in oklab, var(--muted) 45%, var(--card))' : colourOf(gains.indexOf(fastest)), a, end);
    }
  }
  else if (mode === 'pedals') colours = range(STEPS).map(i => PEDALS.find(p => p[2] === pedalAt(s, i))[1]);
  else { const lo = Math.min(...s.speed.filter(finite)), hi = Math.max(...s.speed.filter(finite)); colours = range(STEPS).map(i => { const f = Math.round((s.speed[i] - lo) / (hi - lo) * 8) / 8; return `color-mix(in oklab, var(--quicker) ${Math.round(f * 100)}%, var(--slower))`; }); }
  const cx = sum(points.map(p => p[0])) / points.length, cy = sum(points.map(p => p[1])) / points.length;
  const at = c => { const p = points[Math.round(c.fraction * STEPS)]; return {x: p[0], y: p[1], label: c.label}; };
  element.innerHTML = `<svg viewBox="0 0 ${w} ${height}" style="display:block;width:${w}px;max-width:100%;height:${height}px" role="img" aria-label="Track map">${colouredTrack(points, colours, tags ? 9 : 6)}${tags ? cornerTags(points, corners.map(at), [cx, cy]) : ''}<circle r="6" fill="var(--ink)" stroke="var(--card)" stroke-width="2.5" visibility="hidden"/></svg>`;
  const dot = $('circle', element); if (onRead) readTrack($('svg', element), points, onRead);
  return i => { if (i < 0) dot.setAttribute('visibility', 'hidden'); else { dot.setAttribute('visibility', 'visible'); dot.setAttribute('cx', points[i][0]); dot.setAttribute('cy', points[i][1]); } };
}

/** Under a map: how much of the lap's distance each lap is the quickest over, from the same stretches the map colours; or what the speed colours mean. */
export function mapKey(ready, mode) {
  if (ready.length < 2 || mode !== 'gain') return '<span><i style="background:var(--slower)"></i><span class="mu">Slow</span></span><span><i style="background:var(--quicker)"></i><span class="mu">Fast</span></span>';
  const won = ready.map(() => 0); for (let i = 0; i < STEPS; i += 12) { const gains = ready.map(s => s.gap[Math.min(STEPS, i + 12)] - s.gap[i]); won[gains.indexOf(Math.min(...gains))] += 12 / STEPS * 100; } return ready.map((s, j) => `<span><i style="background:${colourOf(j)}"></i><span class="mu">${esc(s.label || s.code)}</span><b>${fixed(won[j], 0)}%</b></span>`).join('');
}
/** The share of a lap's time spent on each pedal. */
export function pedalKey(s) {
  const o = {f: 0, p: 0, b: 0, c: 0}; for (let i = 0; i < STEPS; i++) o[pedalAt(s, i)] += 1 / Math.max(20, s.speed[i] || 20); const t = sum(Object.values(o));
  return PEDALS.map(p => `<span><i style="background:${p[1]}"></i><span class="mu">${p[0]}</span><b>${fixed(o[p[2]] / t * 100, 0)}%</b></span>`).join('');
}
/**
 * Every lap's slowest speed in each corner. For two laps, or for the first lap and the one named by `against`, also the
 * difference, the time won or lost in each turn and on the way to it, and what both add up to. The four biggest losses and gains are shaded.
 */
/** What each lap does at one corner. Places are metres from the slowest point of the first lap; the car is read four or five times a second, so they are good to about 10 m and are given to 5. */
export function cornerActions(ready, grid, z) {
  const step = grid.length / STEPS, from = Math.floor(z.start * STEPS), to = Math.min(STEPS, Math.ceil(z.end * STEPS)), slowest = s => { let k = from; for (let i = from; i <= to; i++) if (finite(s.speed[i]) && (!finite(s.speed[k]) || s.speed[i] < s.speed[k])) k = i; return k; }, zero = slowest(ready[0]);
  return ready.map(s => {
    const low = slowest(s), reach = Math.round(350 / step); let end = -1, start = -1, press = -1, full = -1;
    for (let i = low + Math.round(20 / step); i >= Math.max(0, low - reach); i--) { if (s.brake[i] > 50) { if (end < 0) end = i; start = i; } else if (end >= 0 && start - i > 25 / step) break; }
    for (let i = Math.max(from, end >= 0 ? Math.min(end, low) : low); i <= Math.min(STEPS, low + reach); i++) { if (press < 0 && s.throttle[i] >= 10 && !(s.brake[i] > 50)) press = i; if (i >= low && s.throttle[i] >= 95) { full = i; break; } }
    const metres = i => (i < 0 ? null : Math.round((i - zero) * step / 5) * 5), time = grid.sectionTime(s.samples, z);
    return {brake: start < 0 ? null : -metres(start), entry: start < 0 ? null : s.speed[start], low: s.speed[low], at: metres(low), gear: Math.round(s.gear[low]) || null, press: metres(press), full: metres(full), time: finite(time) ? time : null};
  });
}
/** What each lap does with the pedals, from its own readings: shares of the lap, and the seconds with the throttle shut and with both pedals down. */
export function pedalFigures(samples) {
  const t = {all: 0, full: 0, part: 0, brake: 0, coast: 0, shut: 0, both: 0};
  for (let i = 1; i < samples.length; i++) { const p = samples[i], dt = p.ElapsedSeconds - samples[i - 1].ElapsedSeconds, th = p.Throttle, down = p.Brake > 0 && p.Brake <= 100 && !(th >= 30); if (!(dt > 0 && dt < 2) || !finite(th) || th > 100) continue; t.all += dt; if (down) t.brake += dt; else if (th >= 95) t.full += dt; else if (th > 5) t.part += dt; else t.coast += dt; if (th < 2) t.shut += dt; if (down && th >= 2) t.both += dt; }
  return t.all > 20 ? {full: t.full / t.all * 100, part: t.part / t.all * 100, brake: t.brake / t.all * 100, coast: t.coast / t.all * 100, shut: t.shut, both: t.both} : null;
}
/** A lap at the head of its row: the driver's letters in the lap's colour, and which lap where that is not clear. */
const lapName = (s, i) => `<span class="who lap-name">${tag(s.code, `var(--lap${i + 1})`)}${s.label && s.label !== s.code ? `<span class="mu">${esc(s.label.slice(s.code.length + 1))}</span>` : ''}</span>`;
function pedalTable(ready) {
  const cols = [['full', 'Full throttle<br>%', 1], ['part', 'Part throttle<br>%', 1], ['brake', 'Braking<br>%', 1], ['coast', 'Coasting<br>%', 1], ['shut', 'Throttle shut<br>s', 1, 'Throttle under 2%'], ['both', 'Both pedals<br>s', 1, 'On the brake with 2% throttle or more']], rows = ready.map(s => pedalFigures(s.samples || []));
  if (!rows.some(Boolean)) return ''; return table([{label: 'Lap', w: 78, cls: 'l'}, ...cols.map(([, label, , title]) => ({label, w: 74, cls: 'c', title}))], rows.map((q, i) => [lapName(ready[i], i), ...cols.map(([k, , digits]) => { const v = rows.map(x => x?.[k]).filter(finite), top = Math.max(...v); return q ? cell(fixed(q[k], digits), v.length > 1 && fixed(q[k], digits) === fixed(top, digits) && fixed(top, digits) !== fixed(Math.min(...v), digits) ? 'h4' : '') : ''; })]), {row: 30, cls: 'wrap', sort: false});
}
function cornerDetail(ready, grid, z) {
  const rows = cornerActions(ready, grid, z), ref = rows[0], side = v => (!finite(v) ? '' : v ? signed(v, 0) : '0'), most = (key, high) => { const v = rows.map(q => q[key]).filter(finite); return v.length > 1 && Math.min(...v) !== Math.max(...v) ? (high ? Math.max : Math.min)(...v) : null; }, top = {brake: most('brake', false), low: most('low', true), press: most('press', false), full: most('full', false)};
  const mark = (key, v, shown) => (!finite(v) ? '' : cell(shown, v === top[key] ? 'g' : ''));
  return table([{label: 'Lap', w: 78, cls: 'l'}, {label: 'Brakes<br>m before', w: 70, cls: 'c'}, {label: 'Speed there<br>km/h', w: 78, cls: 'c'}, {label: 'Slowest<br>km/h', w: 66, cls: 'c'}, {label: 'Slowest at<br>m', w: 66, title: 'From the slowest point of the first lap: − before it, + after it', cls: 'c'}, {label: 'Gear', w: 46, cls: 'c'}, {label: 'Throttle at<br>m', w: 74, title: 'From the slowest point of the first lap: − before it, + after it', cls: 'c'}, {label: 'Full throttle<br>m', w: 78, title: 'From the slowest point of the first lap', cls: 'c'}, {label: 'Corner time<br>s', w: 76, cls: 'c'}, {label: 'Difference<br>s', w: 74, cls: 'c'}],
    rows.map((q, i) => [lapName(ready[i], i), finite(q.brake) ? mark('brake', q.brake, String(q.brake)) : '<span class="mu">No brake</span>', mark('entry', q.entry, fixed(q.entry, 0)), mark('low', q.low, fixed(q.low, 0)), side(q.at), q.gear, finite(q.press) ? cell(side(q.press), q.press === top.press ? 'g' : '') : '', finite(q.full) ? cell(side(q.full), q.full === top.full ? 'g' : '') : '', fixed(q.time), i && finite(q.time) && finite(ref.time) ? delta(q.time - ref.time) : '']), {row: 30, cls: 'wrap', sort: false});
}
export function cornerSpeeds(ready, grid, sections, against = ready.length === 2 ? 1 : 0) {
  const turns = sections.filter(z => z.kind === 'corner'), n = ready.length, a = ready[0], b = ready[against], time = (s, z) => grid.sectionTime(s.samples, z), minimum = turns.map(z => ready.map(s => lowest(grid, s, z)?.value ?? null));
  // The difference is between the whole numbers shown, so that it always adds up.
  const rows = ready.map((s, j) => [lapName(s, j), ...minimum.map(v => { const max = Math.max(...v.filter(finite)); return finite(v[j]) ? cell(fixed(v[j], 0), n > 1 && Math.round(v[j]) === Math.round(max) && v.some(q => Math.round(q) < Math.round(max)) ? `lc lc${j + 1}` : '') : ''; })]);
  const columns = [{label: 'Turn', w: against ? 88 : 76, cls: 'l'}, ...turns.map(z => ({label: `<button data-zone="${sections.indexOf(z)}" title="Show on the chart">${esc(z.label)}</button>`, w: 48, cls: 'c'}))];
  if (against) {
    // The links follow the corners in `sections`: one before each turn, and the last one runs to the line.
    const lost = z => { const v = z && z.end > z.start ? time(b, z) - time(a, z) : null; return finite(v) ? v : null; }, inside = turns.map(lost), before = range(turns.length + 1).map(i => lost(sections[turns.length + i])), end = before.at(-1) !== null, blank = ' ';
    const all = [...inside, ...before].filter(finite), mark = new Map([[1, 'r'], [-1, 'g']].flatMap(([sign, tone]) => all.filter(v => v * sign > .0005).sort((x, y) => sign * (y - x)).slice(0, 4).map(v => [v, tone]))), total = v => (v.some(finite) ? `<b>${delta(sum(v.filter(finite)))}</b>` : blank);
    const show = (v, z) => (v === null ? blank : `<button class="q small${mark.has(v) ? ' ' + mark.get(v) : ' bare'}" data-zone="${sections.indexOf(z)}" title="Show on the chart">${mark.has(v) ? signed(v) : delta(v)}</button>`), pad = end ? [blank, blank] : [blank];
    rows.forEach(r => r.push(...pad)); if (end) columns.push({label: 'Line', w: 48, cls: 'c', title: 'From the last turn to the line'}); columns.push({label: 'Total', w: 54, cls: 'c'});
    rows.push(['<span class="mu">Difference</span>', ...minimum.map(v => (finite(v[0]) && finite(v[against]) ? delta(Math.round(v[against]) - Math.round(v[0]), 0, {high: true}) : '')), ...pad], ['<span class="mu">Straight, s</span>', ...before.slice(0, end ? undefined : -1).map((v, i) => show(v, sections[turns.length + i])), total(before)], ['<span class="mu">Corner, s</span>', ...inside.map((v, i) => show(v, turns[i])), ...(end ? [blank] : []), total(inside)]);
  }
  return {turns, html: table(columns, rows, {row: 28})};
}

// ---------- parts of the page
/** The feed sometimes sends 0 for the track temperature: the nearest lap in time that has one is used instead. */
function trackTemperature(session, lap) {
  const own = lap.conditions?.track_temperature; if (own > 0 || !lap.conditions) return own > 0 ? own : null;
  const when = l => l.lap_start_seconds ?? Date.parse(l.date_start) / 1000, at = when(lap); if (!finite(at)) return null;
  const near = session.drivers.flatMap(d => d.laps).filter(l => l.conditions?.track_temperature > 0 && Math.abs(when(l) - at) < 900).sort((a, b) => Math.abs(when(a) - at) - Math.abs(when(b) - at))[0];
  return near ? near.conditions.track_temperature : null;
}
const weatherOf = (c, track) => (c ? [['🌡️', 'Air', finite(c.air_temperature) && fixed(c.air_temperature, 1) + '°'], ['🛣️', 'Track', finite(track) && fixed(track, 1) + '°'], ['💨', 'Wind', finite(c.wind_speed) && fixed(c.wind_speed, 1) + ' m/s', finite(c.wind_direction) ? COMPASS[Math.round(c.wind_direction / 45) % 8] : ''], ['💧', 'Humidity', finite(c.humidity) && fixed(c.humidity, 0) + '%'], [c.rainfall ? '🌧️' : '☀️', 'Rain', c.rainfall === undefined ? '' : c.rainfall ? 'Yes' : 'None']].filter(([, , v]) => v) : []);
const MINI = {2048: 'yellow', 2049: 'green', 2051: 'purple'};
/** Everything a lap's card says. The page and the saved picture both draw from this. */
function lapFacts({driver: d, lap, whole}, first, session) {
  const versus = lap !== first && !lap.out_lap && !first.out_lap, names = compoundNames(session);
  return {code: d.code, name: d.family, photoName: d.name, number: d.number, colour: d.colour, tyre: tyre(lap.compound, null, 18), time: lapTime(lap.time ?? lap.display_time), gap: versus && finite(lap.time) && finite(first.time) ? lap.time - first.time : null,
    meta: [names[lap.compound], finite(lap.tyre_life) ? `${lap.tyre_life} lap${lap.tyre_life === 1 ? '' : 's'} old` : '', `${lap.phase ? lap.phase + ', ' : ''}lap ${lap.lap}`, whole].filter(Boolean),
    sectors: ['s1', 's2', 's3'].map((k, j) => { const v = lap[k]; return finite(v) ? {time: v, tone: Math.abs(v - session.sectors[j]) < .0005 ? 'purple' : Math.abs(v - d.best[j]) < .0005 ? 'green' : 'yellow', gap: versus && finite(first[k]) ? v - first[k] : null, minis: (lap.minis?.[j] || []).map(m => MINI[m] || 'track')} : {time: null, tone: '', gap: null, minis: []}; }),
    weather: weatherOf(lap.conditions, trackTemperature(session, lap))};
}
const TONES = {purple: 'Session best', green: 'Personal best', yellow: 'No improvement'};
function lapPanel(x, i, all, session, place) {
  const f = lapFacts(x, all[0].lap, x.from?.session || session), crowded = all.length > 3;
  const sectors = f.sectors.map((s, j) => (finite(s.time) ? `<div class="sector ${s.tone}" title="${TONES[s.tone]}"><small>S${j + 1}${finite(s.gap) ? `<em>${delta(s.gap)}</em>` : all.length > 1 ? '<em>&nbsp;</em>' : ''}</small><b>${fixed(s.time)}</b><span class="minis-row">${(s.minis.length ? s.minis : [s.tone]).map(m => `<i style="background:var(--${m},var(--track))"></i>`).join('')}</span></div>` : `<div class="sector"><small>S${j + 1}</small><b class="mu">No time</b></div>`)).join('');
  const under = finite(f.gap) ? delta(f.gap) : !i && all.length > 1 ? '<span class="mu">Reference</span>' : '';
  return `<article class="lap" style="--own:${colourOf(place)};--word:${wordOf(place)}"><div class="lap-in"><div class="headline"><span class="photo-box">${photo({name: f.photoName, number: f.number, colour: f.colour}, crowded ? 36 : 44)}</span><div class="who-lap"><div class="name">${pill(f.number, f.colour)}<b>${esc(f.name)}</b><b class="short">${esc(x.driver.code)}</b>${i ? `<button class="ref" data-ref="${key(x)}" aria-label="Use ${esc(f.name)} lap ${x.lap.lap} as the reference" title="Use as reference">${icon('swap', 13)}</button>` : ''}</div><div class="meta">${f.tyre}<span>${f.meta.map(m => `<span>${esc(m)}</span>`).join('')}</span></div></div><div class="clock"><div class="big">${f.time}</div><div class="to">${under}</div></div></div><div class="sectors">${sectors}</div>${f.weather.length ? `<dl class="weather" aria-label="Weather on this lap">${f.weather.map(([mark, l, v, note]) => `<div><dt>${emoji(mark, l)}</dt><dd>${v}${note ? ` <small>${note}</small>` : ''}</dd></div>`).join('')}</dl>` : ''}</div></article>`;
}
function classification(session, view, picked, link) {
  const rows = [...session.drivers], race = /race|sprint$/i.test(session.session || ''), selected = rows.map((d, i) => (picked.some(p => p.driver === d) ? i : -1)).filter(i => i >= 0), attrs = rows.map(d => (d.fastest ? `data-go="${esc(link(d))}"` : ''));
  const who = {label: 'Driver', w: 124, cls: 'l'}, base = rows.map(d => [d.position ?? '', driverCell(d.number, d.colour, d.family)]), lead = [{label: '', w: 22, cls: 'c'}, who];
  const spread = (cols, values) => table([...lead, ...cols], rows.map((d, i) => [...base[i], ...values.map(v => v[i])]), {row: 25.5, selected, attrs, cls: 'cls'});
  if (view === 'sectors') {
    const s = [0, 1, 2].map(j => heatColumn(rows, d => d.best[j], v => fixed(v), {best: 'p'}));
    return spread([{label: 'Best S1', w: 62, cls: 'c'}, {label: 'Best S2', w: 62, cls: 'c'}, {label: 'Best S3', w: 62, cls: 'c'}, {label: 'Ideal lap', w: 74, cls: 'c'}, {label: 'To ideal', w: 58, cls: 'c'}, {label: 'Median', w: 74, cls: 'c'}, {label: 'Push laps', w: 58, cls: 'c'}, {label: 'Trap', w: 48, cls: 'c'}], [...s, heatColumn(rows, d => d.ideal, lapTime, {best: 'p'}), heatColumn(rows, d => (d.ideal && d.fastest ? d.fastest.time - d.ideal : null), v => fixed(v)), heatColumn(rows, d => median(pushLaps(d).map(l => l.time)), lapTime, {best: 'p'}), rows.map(d => pushLaps(d).length || ''), heatColumn(rows, d => d.trap, v => fixed(v, 0), {high: true, best: 'p'})]);
  }
  const phases = session.phases.map(p => heatColumn(rows, d => phaseBest(d, p), lapTime, {best: 'p'})), quickest = best(rows, d => d.fastest?.time);
  const cols = [{label: 'Tyre', w: 52}, {label: 'Best', w: 74, cls: 'c'}, {label: 'Gap', w: 54, cls: 'c'}, ...session.phases.map(p => ({label: p, w: 74, cls: 'c'})), {label: 'S1', w: 60, cls: 'c'}, {label: 'S2', w: 60, cls: 'c'}, {label: 'S3', w: 60, cls: 'c'}, {label: 'Ideal lap', w: 74, cls: 'c'}, {label: 'To ideal', w: 56, cls: 'c'}, {label: 'Trap', w: 46, cls: 'c'}, {label: 'Laps', w: 38, cls: 'mu'}];
  const values = [rows.map(d => tyre(d.fastest?.compound, d.fastest?.tyre_life)), heatColumn(rows, d => d.fastest?.time, lapTime, {best: 'p'}), heatColumn(rows, d => (d.fastest ? d.fastest.time - quickest : null), v => (v ? fixed(v) : race ? 'Best' : 'Pole'), {best: 'p'}), ...phases, ...['s1', 's2', 's3'].map((k, j) => rows.map(d => { const v = d.fastest?.[k]; if (!finite(v)) return ''; const all = rows.map(x => x.fastest?.[k]).filter(finite); return Math.abs(v - session.sectors[j]) < .0005 ? cell(fixed(v), 'p') : ((h => cell(fixed(v), h ? 'h' + h : ''))(heatStep(v, Math.min(...all), Math.max(...all)))); })), heatColumn(rows, d => d.ideal, lapTime, {best: 'p'}), heatColumn(rows, d => (d.ideal && d.fastest ? d.fastest.time - d.ideal : null), v => fixed(v)), heatColumn(rows, d => d.trap, v => fixed(v, 0), {high: true, best: 'p'}), rows.map(d => d.laps.length)];
  // A column nobody has a value for is left out.
  const kept = cols.map((c, i) => values[i].some(v => v !== '') ? i : -1).filter(i => i >= 0);
  return spread(kept.map(i => cols[i]), kept.map(i => values[i]));
}
const median = v => { const s = v.filter(finite).sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null; };

const opened = new Map();
/** Another session at the same circuit, by its key: {year, event, name, raw, session}. */
function openSession(data, key) {
  if (!opened.has(key)) {
    const made = (async () => { const at = readKey(key), event = at && (await (at.round>=90?data.testing(at.year):data.events(at.year))).find(e => e.round === at.round); if (!event || !ordered(event).includes(at.name)) throw new Error('No such session'); const raw = await data.session(at.year, event, at.name); return {year: at.year, event, name: at.name, raw, session: readSession({...raw, session: at.name})}; })();
    opened.set(key, made); made.catch(() => opened.delete(key));
  }
  return opened.get(key);
}
export async function render(ctx) {
  const {data, year, params, go, href, yearParam} = ctx, before = last();
  if (params.viewRange) {
    against=/^[1-5]$/.test(params.rival)?Number(params.rival):1; mapView=params.trackMode==='speed'?'speed':'gain'; pedalLap=/^[0-5]$/.test(params.inputs)?Number(params.inputs):0;
  }
  // Opened without a session of its own: back to the one last looked at and the laps compared there, unless another race was asked for.
  if ((!params.round || Number(params.round) === before.round) && before.session && !params.session && !params.laps && before.year === year && before.round) { void go({round: before.round, session: before.session, laps: before.laps || ''}, {replace: true}); return {title: 'Telemetry', html: '', moved: true}; }
  const choice = await pickSession(ctx), {event, name} = choice;
  if (params.laps) data.expectTelemetry(year, event, name, String(params.laps).split(',').filter(x => !x.includes('@')));
  const raw = await data.session(year, event, name).catch(error => ({error})), heading = title(event, flag), bar = sessionBar(choice, segmented);
  if (raw.error) return failed({heading, bar, event, name, go, error: raw.error, data});
  const session = readSession({...raw, session: name}), own = sessionKey(year, event.round, name);
  // Laps may come from other sessions at this circuit: each is opened once and kept.
  const wanted = [...new Set(String(params.laps || '').split(',').map(x => x.split('@')[1]).filter(k => k && k !== own))], others = new Map((await Promise.all(wanted.map(k => openSession(data, k).then(o => [k, o]).catch(() => null)))).filter(x => x?.[1] && compatible(year,event,x[1].year,x[1].event)));
  const picked = parseLaps(String(params.laps || '').replaceAll('@' + own, ''), session, others).map(x => { const from = others.get(x.at) || {year, event, name, raw, session}; return {...x, from, year: from.year, where: x.at ? whereFrom(from.year, from.name, {year}) : '', whole: x.at ? (from.year === year ? '' : from.year + ' ') + from.name : '', shown: lapTime(x.lap.time ?? x.lap.display_time), scope: `${from.year}.${from.event.round}.${from.name}.`}; });
  // The other sessions are looked up when the chooser first asks for them.
  let near = null; const more = {key: own, get groups() { return (near ||= sameCircuit(data, year, event)); }, ...(year > 2018 ? {more: () => sameCircuit(data, year, event, true)} : {}), load: async k => (await openSession(data, k)).session, label: k => { const at = readKey(k); return at ? whereFrom(at.year, at.name, {year}) : ''; }};
  // Laps the page opened by itself in a race week are not the reader's choice.
  remember({year, round: event.round, session: name, laps: params.laps && params.laps !== offered ? params.laps : ''});
  const open = laps => go({viewRange:'',rival:'',inputs:'',trackMode:'',round: event.round, session: name, laps: laps.map(key).join(',')});
  // In a race week everyone comes for the same two laps, so a visit that asks for nothing opens on them. The rest of the year the reader chooses.
  const quickest = !params.round && !params.session && !params.laps && !before.session && year === thisSeason() && raceWeek(event) ? session.drivers.filter(d => d.fastest).sort((a, b) => a.fastest.time - b.fastest.time).slice(0, 2) : [];
  if (quickest.length === 2) { offered = quickest.map(d => key({driver: d, lap: d.fastest})).join(','); void go({round: event.round, session: name, laps: offered}, {replace: true}); return {title: 'Telemetry', html: '', moved: true}; }
  // Nothing chosen yet: the chooser itself is the page, over the session's classification.
  if (!picked.length) {
    setLaps([]); const add = d => href('telemetry', '', {...yearParam, round: event.round, session: name, laps: `${d.code}.${d.fastest.lap}`});
    return {title: `${event.testing ? event.name : event.location} telemetry`, heading, round: event.round, session: name, laps: params.laps || '', bar, html: `<div class="grid">${card('', '<div id="chooser"></div>', {cls: 'chooser'})}${card(SHORT[name] || name, classification(session, tableView, [], add), {right: segmented('table', [['best', 'Best laps'], ['sectors', 'Sectors and pace']], tableView)})}</div>`, mount(root) {
      lapChooser($('#chooser', root), session, [], open, more);
      root.addEventListener('choose', e => { const {name: what, value} = e.detail;
      if (what === 'session') void go({session: value, laps: '', round: event.round}); if (what === 'table') { tableView = value; press(e); $('.cls', root).closest('.scroll').outerHTML = classification(session, value, [], add); } });
    }};
  }
  const profileP = data.trackDetail(year, event.name, event.location).catch(() => null);
  const {ready, grid, missing} = await loadTraces(picked, x => data.telemetry({year: x.from.year, event: x.from.event, sessionName: x.from.name, data: x.from.raw, driver: x.driver, lap: x.lap}));
  // Laps with telemetry come first, in the order the charts draw them; every other mention of a lap looks its place up here.
  const profile = await profileP;
  if (ctx.alive && !ctx.alive()) return {moved: true};
  const order = [...ready.map(s => s.x), ...missing.map(m => m.x)], slot = x => Math.max(0, order.findIndex(o => key(o) === key(x)));
  setLaps(order.map(x => ({key: key(x), colour: x.driver.colour})));
  const corners = ready.length ? placeCorners(grid, raw, profile) : [], sections = ready.length && corners.length ? grid.sections(corners) : [], turns = sections.filter(z => z.kind === 'corner'), n = ready.length;
  const query = {...yearParam, round: event.round, session: name}, link = d => { const now = picked.map(key), mine = `${d.code}.${d.fastest.lap}`; return href('telemetry', '', {...query, laps: (now.includes(mine) ? now.filter(q => q !== mine) : [...now, mine].slice(0, LAPS)).join(',')}); };
  const chips = `<div class="chips">${picked.map(x => `<span class="lap-chip"><button data-laps aria-label="Change laps, ${esc(x.driver.family)} lap ${x.lap.lap}"><i style="background:${colourOf(slot(x))}"></i>${x.driver.code}<span class="mu" style="font-weight:400">${x.where ? esc(x.where) + ', ' : ''}${x.lap.phase ? x.lap.phase + ', ' : ''}lap ${x.lap.lap}</span></button><button class="x" data-drop="${key(x)}" aria-label="Remove ${esc(x.driver.family)} lap ${x.lap.lap}">${icon('close', 11)}</button></span>`).join('')}${n?'<button class="btn" data-copy-view>Copy view</button>':''}<button class="add" data-laps aria-label="Add a lap">${icon('plus')}</button></div>`;

  const a = ready[0], b = ready[Math.min(against, n - 1) || 1], cornerTable = cornerSpeeds(ready, grid, sections, b ? ready.indexOf(b) : 0).html;
  const rotation = profile?.rotation ?? raw.circuit_rotation ?? 0;
  // The corner looked at closely: the one pressed, or at first the one with most time between the first two laps.
  const spread = z => Math.abs(b ? (grid.sectionTime(b.samples, z) ?? 0) - (grid.sectionTime(a.samples, z) ?? 0) : 0); let turn = turns.length ? turns.reduce((x, y) => (spread(y) > spread(x) ? y : x)) : null;
  const turnPicker = () => picker('turn', turns.map((z, i) => [i, `Turn ${String(z.label).replace(/^T(?=\d)/, '')}`]), turns.indexOf(turn), 'Corner');
  const html = `<div class="grid">
    ${picked.some(x=>x.from.event.testing)?'<div class="mu">'+picked.map(x=>esc(x.driver.code+' · '+String(x.from.event.session_dates?.[x.from.name]||x.from.event.date).slice(0,10)+' · '+(x.lap.compound||'—')+' · '+(x.lap.conditions?.track_temperature??'—')+' °C track')).join(' / ')+' · Testing · tyre labels only · fuel and engine modes unknown</div>':''}
    ${card('', `<div class="compare" style="--n:${picked.length === 4 ? 2 : Math.min(3, picked.length)}">${picked.map((x, i) => lapPanel(x, i, picked, session, slot(x))).join('')}</div>`)}
    ${n ? `<div class="trace-area${beside() ? ' beside' : ''}">${card('', '<div id="traces"></div>')}<div class="trace-maps">${card('Track', '<div id="map"></div><div class="shares" id="quicker"></div>', {right: `${segmented('map', [...(n > 1 ? [['gain', 'Quicker']] : []), ['speed', 'Speed']], n > 1 ? mapView : 'speed')}`})}${card('Pedals', '<div id="pedals"></div><div class="shares" id="shares"></div>', {right: n > 1 ? segmented('pedal', ready.map((s, i) => [i, s.label]), Math.min(pedalLap, n - 1)) : ''})}</div></div>` : card('', nothing('No telemetry for these laps', missing[0]?.missing || '', `<button class="btn" data-laps>Choose laps</button>`))}
    ${missing.length && n ? card('', `<p class="mu">No telemetry: ${missing.map(m => `${m.x.driver.code}${m.x.where ? ' ' + m.x.where : ''} lap ${m.x.lap.lap}`).join(', ')}</p>`) : ''}
    ${b && turns.length ? card('Time gained and lost, s','<div id="ledger"></div>',{right:segmented('ledger',[['gap','Largest gaps'],['track','Lap order']],'gap')}) : ''}
    ${turns.length ? card('Slowest speed in each corner, km/h', cornerTable, {right: n === 2 ? legend([[`${a.label} faster`, colourOf(0)], [`${b.label} faster`, colourOf(1)]]) : n > 2 ? `<div class="note">${segmented('against', ready.slice(1).map((s, i) => [i + 1, s.label]), ready.indexOf(b))}<span class="mu">against ${esc(a.label)}</span></div>` : '', cls: 'corner-speeds'}) : ''}
    ${turn ? card('Corner by corner', `<div id="turn">${cornerDetail(ready, grid, turn)}</div>`, {cls: 's7 full', right: turnPicker()}) : ''}
    ${n ? (html => (html ? card('Pedals over the lap', html, {cls: `pedal-lap${turn ? ' s5 full' : ''}`}) : ''))(pedalTable(ready)) : ''}
    ${card(SHORT[name] || name, classification(session, tableView, picked, link), {right: segmented('table', [['best', 'Best laps'], ['sectors', 'Sectors and pace']], tableView)})}
    ${n && picked.some(x => !x.at) ? card('Lap times', '<div id="times"></div>') : ''}</div>`;
  let cleanup;
  return {leave() { cleanup?.(); }, title: `${choice.event.testing ? event.name : event.location} telemetry`, heading, round: event.round, session: name, laps: params.laps || '', bar, right: chips, html, mount(root) {
    root.addEventListener('click', e => { const drop = e.target.closest('[data-drop]')?.dataset.drop; const ref = e.target.closest('[data-ref]')?.dataset.ref; if (drop) void open(picked.filter(x => key(x) !== drop)); else if (ref) void open([...picked].sort((x, y) => Number(key(y) === ref) - Number(key(x) === ref))); else if (e.target.closest('[data-laps]')) chooseLaps(session, picked, open, more); });
    const marks = corners; let dot = () => {}, pedalDot = () => {};
    const roomy = () => beside() && WIDE.matches; // Beside the chart, and wide enough for full-size maps.
    const place = () => { if (!root.isConnected || !$('.trace-area', root)) return WIDE.removeEventListener('change', place); $('.trace-area', root).classList.toggle('beside', beside()); match(); drawMap(); drawPedals(); };
    // Side by side, the two maps together are as tall as the traces.
    let tall = 316; const match = () => { const t = $('.trace-area>.card', root)?.offsetHeight; if (t && roomy()) tall = Math.max(230, Math.round((t - 12) / 2) - 90); return tall; };
    // Both maps are drawn at one size, and reading either moves the traces and the dot on the other.
    const size = () => (roomy() ? tall : beside() ? 210 : innerWidth <= 900 ? 230 : 300), onRead = i => trace.read(i);
    let cursorAt=-1;
    const drawMap = () => { dot = trackMap($('#map', root), ready, {mode: n > 1 ? mapView : 'speed', corners: marks, rotation, height: size(), level: prefs.level, onRead}); if(cursorAt>=0) dot(cursorAt); $('#quicker', root).innerHTML = mapKey(ready, mapView); };
    const drawPedals = () => { const i = Math.min(pedalLap, n - 1); pedalDot = trackMap($('#pedals', root), ready, {mode: 'pedals', rotation, height: size(), lap: i, corners: marks, onRead}); if(cursorAt>=0) pedalDot(cursorAt); $('#shares', root).innerHTML = pedalKey(ready[i]); };
    let orderBy='gap';
    const ledger = () => {
      const node=$('#ledger',root); if(!node)return;
      const rival=ready[against]||ready[1];
      const ordered=sections.map((z,i)=>({z,i})).filter(({z})=>z.end>z.start).sort((x,y)=>x.z.start-y.z.start);
      let edge=0,total=0;
      const rows=[];
      for(const {z,i} of ordered){
        const from=Math.max(edge,z.start),to=z.end;
        if(to<=from)continue;
        const times=[a,rival].map(s=>grid.sectionTime(s.samples,{start:from,end:to}));
        edge=to;
        if(!times.every(finite))continue;
        const gap=times[1]-times[0];total+=gap;
        rows.push({gap,i,label:z.kind==='corner'?'T'+String(z.label).replace(/^T/,''):`Straight ${Math.round(from*grid.length)} m`,end:to});
      }
      const widest=Math.max(.001,...rows.map(r=>Math.abs(r.gap)));
      const residual=finite(a.time)&&finite(rival.time)?signed(rival.time-a.time-total):'–';
      for(const [j,r] of rows.entries()){
        const next=rows[j+1];
        r.net=sections[r.i].kind==='corner'&&next&&sections[next.i].kind!=='corner'&&Math.abs(sections[next.i].start-r.end)<.001?r.gap+next.gap:null;
      }
      if(orderBy==='gap')rows.sort((x,y)=>Math.abs(y.gap)-Math.abs(x.gap));
      node.innerHTML=`<div class="match-tools"><b>${esc(rival.label)} vs ${esc(a.label)}</b><span class="mu">→ With next straight</span><span>Sections ${signed(total)}</span><span class="mu">Residual ${residual}</span></div><div class="gain-grid">${rows.map(r=>`<button data-zone="${r.i}" title="${finite(r.net)?'Including next straight '+signed(r.net)+' s':'Show section'}"><span>${esc(r.label)}</span>${split(r.gap,widest,colourOf(0),colourOf(ready.indexOf(rival)))}<b>${signed(r.gap)}</b><small class="mu">${finite(r.net)?'→ '+signed(r.net):''}</small></button>`).join('')}</div>`;
    };
    ledger();
    let trace = {focus() {}, read() {}};
    if (n) { drawMap(); drawPedals(); trace = traceChart($('#traces', root), ready, {grid, corners: marks, heading: `${event.testing ? event.name : placeName(event)} ${name}`, flag: flagFile(event), note: event.testing ? String(year) : `Round ${event.round}, ${year}`, facts: q => lapFacts(q.x, ready[0].x.lap, q.x.from.session), onMove: i => { cursorAt=i; dot(i); pedalDot(i);
      const zone=i<0?-1:sections.findIndex(z=>i/STEPS>=z.start&&i/STEPS<z.end);
      if(root.dataset.activeZone!==String(zone)){
        root.dataset.activeZone=zone;
        $$('[data-zone]',root).forEach(el=>el.classList.toggle('reading',Number(el.dataset.zone)===zone));
      } }, onDisplay: what => { if (what === 'beside') place(); else if (what === 'level' && mapView === 'gain') drawMap(); }, onEstimate: () => go({}, {replace: true})}); WIDE.addEventListener('change', place);
      const observer = new ResizeObserver(() => requestAnimationFrame(() => { const old = tall; if (root.isConnected && roomy() && Math.abs(match() - old) > 1) place(); }));
      observer.observe($('.trace-area>.card', root));
      cleanup = () => { observer.disconnect(); WIDE.removeEventListener('change', place); trace.close(); };
    }
    root.addEventListener('choose', e => {
      const {name: what, value} = e.detail;
      if(what==='ledger'){orderBy=value;press(e);ledger();}
      if (what === 'session') void go({session: value, laps: '', round: event.round}); if (what === 'map') { mapView = value; press(e); drawMap(); } if (what === 'pedal') { pedalLap = Number(value); press(e); drawPedals(); } if (what === 'against') { against = Number(value); ledger(); press(e); $('.corner-speeds .scroll', root).outerHTML = cornerSpeeds(ready, grid, sections, against).html; }
      if (what === 'table') { tableView = value; press(e); $('.cls', root).closest('.scroll').outerHTML = classification(session, value, picked, link); }
    });
    const rangeFromURL=String(params.viewRange||'').split(',').map(Number);
    if(n&&rangeFromURL.length===2&&rangeFromURL[0]>=0&&rangeFromURL[1]<=1&&rangeFromURL[0]<rangeFromURL[1])trace.focus(...rangeFromURL);
    root.addEventListener('click',async e=>{
      const btn=e.target.closest('[data-copy-view]');if(!btn)return;
      if(ready.some(s=>cleaned.get(s.x.lap)?.localOnly)||picked.some(x=>x.from.raw?.local_only||x.from.raw?.private)){btn.textContent='PC only';return;}
      const url=new URL(location.href);
      for(const [k,v] of Object.entries({...query,year,laps:picked.map(key).join(','),viewRange:trace.range().join(','),rival:against,trackMode:mapView,inputs:pedalLap}))url.searchParams.set(k,v);
      try {await navigator.clipboard.writeText(url.href);btn.textContent='Copied';}catch{btn.textContent='Copy failed';}
      setTimeout(()=>{btn.textContent='Copy view';},1800);
    });
    const zoom = e => { const row = e.target.closest('[data-zone]'); if (!row || (e.type === 'keydown' && e.key !== 'Enter')) return; const z = sections[row.dataset.zone], pad = 80 / grid.length; trace.focus(z.start - pad, z.end + pad); $('#traces', root).scrollIntoView({block: 'nearest', behavior: 'smooth'}); };
    root.addEventListener('click', zoom); root.addEventListener('keydown', zoom);
    // A corner pressed on the chart or in the table of speeds, or chosen here, is the one the table below the speeds is about.
    const show = z => { if (!z || !$('#turn', root)) return; turn = z; $('#turn', root).innerHTML = cornerDetail(ready, grid, z); $('[data-pick="turn"]', root).value = turns.indexOf(z); };
    root.addEventListener('click', e => { const c = e.target.closest('[data-corner]'), z = e.target.closest('[data-zone]'); if (c && corners[c.dataset.corner]) { const f = corners[c.dataset.corner].fraction; show(turns.find(q => f >= q.start && f <= q.end)); } else if (z) show(turns.find(q => q === sections[z.dataset.zone])); });
    root.addEventListener('choose', e => { if (e.detail.name === 'turn') { const z = turns[Number(e.detail.value)]; show(z); trace.focus(z.start - 80 / grid.length, z.end + 80 / grid.length); } });
    const mine = [...new Set(picked.filter(p => !p.at).map(p => p.driver))], times = lapTimeSeries(mine, /^(Race|Sprint)$/.test(name));
    plot($('#times', root), 'Lap times', lines(mine.map((d, i) => ({name: d.code, tag: d.code, colour: d.colour, values: times.values[i], why: times.why[i], dash: mine.slice(0, i).some(o => o.team === d.team)})), times.numbers.map(String), {height: 220, low: true, bridge: /^(Race|Sprint)$/.test(name), format: v => lapTime(v, 1), detail: v => lapTime(v), titles: times.titles, dots: times.numbers.length < 20}));
  }};
}
