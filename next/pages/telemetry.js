// Telemetry: laps from one session, compared from line to line.
import {$, $$, esc, card, segmented, table, heatColumn, heatStep, cell, driverCell, pill, photo, flag, tyre, icon, stats, legend, lapTime, fixed, signed, finite, range, sum, split, best, nothing} from '../core.js';
import {plot, fitter, colouredTrack, cornerTags, lines} from '../charts.js';
import {traceChart, beside, WIDE, STEPS, LAPS} from '../traces.js';
import {colourOf, wordOf, setLaps} from '../lap-colours.js';
import {alignLaps, cleanSamples} from '../engine/align.js';
import {pickSession, readSession, phaseBest, pushLaps, compoundNames, sessionBar, title, SHORT} from '../sessions.js';
import {openDialog, closeDialog} from '../app.js';

export const COLOURS = Array.from({length: LAPS}, (_, i) => `lap${i + 1}`);
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
let tableView = 'best', mapView = 'gain', pedalLap = 0;
const cleaned = new WeakMap();
const LAST = 'apex-next-last', last = () => { try { return JSON.parse(localStorage.getItem(LAST)) || {}; } catch { return {}; } }, remember = v => { try { localStorage.setItem(LAST, JSON.stringify(v)); } catch { /* private window */ } };

export function parseLaps(value, session) {
  const picked = String(value || '').split(',').filter(Boolean).slice(0, COLOURS.length).map(item => {
    const [code, number] = item.split('.'), driver = session.drivers.find(d => d.code === code.toUpperCase());
    const lap = driver && (number ? driver.laps.find(l => l.lap === Number(number)) : driver.fastest);
    return driver && lap ? {driver, lap} : null;
  }).filter(Boolean);
  if (picked.length > 1 || (picked.length && String(value).includes('.'))) return picked;
  // One driver named, or none: compared with the session's quickest laps, or in a race with the drivers who finished highest.
  const race = /^(Race|Sprint)$/.test(session.session), others = [...session.drivers].filter(d => d.fastest && d !== picked[0]?.driver).sort((a, b) => (race ? (a.position ?? 99) - (b.position ?? 99) : 0) || a.fastest.time - b.fastest.time).map(d => ({driver: d, lap: d.fastest}));
  return [...picked, ...others].slice(0, 2);
}
const key = x => `${x.driver.code}.${x.lap.lap}`;

/** Samples for each lap, aligned on one circuit path; a lap with no telemetry is returned with a reason instead. */
export async function loadTraces(laps, ask) {
  const loaded = await Promise.all(laps.map(async x => {
    try {
      let samples = cleaned.get(x.lap);
      const raw = samples ? null : await ask(x);
      if (!samples) { samples = cleanSamples(raw, {...x.lap, time: x.lap.time}, x.year); samples.cornerRows = raw.corners || []; cleaned.set(x.lap, samples); }
      return samples.length > 20 ? {key: `${x.scope || ''}${key(x)}`, code: x.driver.code, lap: x.lap.lap, time: x.lap.time, real: x.lap, samples, cornerMarkers: samples.cornerRows, x} : null;
    } catch (error) { return {missing: error.message, x}; }
  }));
  const ready = loaded.filter(l => l?.samples);
  if (!ready.length) return {ready, missing: loaded.filter(l => l?.missing)};
  const grid = alignLaps(ready), at = i => i / STEPS;
  const series = ready.map(l => {
    const read = field => range(STEPS + 1).map(i => grid.value(l.samples, at(i), field));
    return {...l, speed: read('Speed'), throttle: read('Throttle'), brake: read('Brake'), gear: read('nGear'), rpm: read('RPM'), drs: read('DRS'), px: read('X'), py: read('Y'), gap: range(STEPS + 1).map(i => (l === ready[0] ? 0 : grid.gap(l.samples, at(i))))};
  });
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
const PEDALS = [['Full', 'var(--green)', 'f'], ['Part', 'var(--yellow)', 'p'], ['Brake', 'var(--b)', 'b'], ['Coast', 'var(--a)', 'c']];
const pedalAt = (s, i) => (s.brake[i] > 0 ? 'b' : s.throttle[i] >= 98 ? 'f' : s.throttle[i] > 5 ? 'p' : 'c');
export function trackMap(element, series, {mode = 'gain', corners = [], rotation = 0, height = 300, lap = 0, tags = true}) {
  const w = Math.max(200, Math.floor(element?.clientWidth || 300)), source = series.find(s => s.px.every(finite) && s.py.every(finite));
  if (!element) return () => {};
  if (!source) { element.innerHTML = nothing('No position data'); return () => {}; }
  const raw = range(STEPS + 1).map(i => [source.px[i], source.py[i]]), fit = fitter(raw, w, height, tags ? 26 : 14, rotation), points = raw.map(fit), s = series[lap] || series[0], block = 12;
  let colours;
  if (mode === 'gain' && series.length > 1) colours = range(STEPS).map(i => { const a = Math.floor(i / block) * block, gains = series.map(x => x.gap[Math.min(STEPS, a + block)] - x.gap[a]), quickest = gains.indexOf(Math.min(...gains)), spread = Math.max(...gains) - Math.min(...gains); return spread < .003 ? 'color-mix(in oklab, var(--muted) 45%, var(--card))' : colourOf(quickest); });
  else if (mode === 'pedals') colours = range(STEPS).map(i => PEDALS.find(p => p[2] === pedalAt(s, i))[1]);
  else { const lo = Math.min(...s.speed.filter(finite)), hi = Math.max(...s.speed.filter(finite)); colours = range(STEPS).map(i => { const f = Math.round((s.speed[i] - lo) / (hi - lo) * 8) / 8; return `color-mix(in oklab, var(--quicker) ${Math.round(f * 100)}%, var(--slower))`; }); }
  const cx = sum(points.map(p => p[0])) / points.length, cy = sum(points.map(p => p[1])) / points.length;
  const at = c => { const p = points[Math.round(c.fraction * STEPS)]; return {x: p[0], y: p[1], label: c.label}; };
  element.innerHTML = `<svg viewBox="0 0 ${w} ${height}" width="100%" role="img" aria-label="Track map">${colouredTrack(points, colours, tags ? 9 : 6)}${tags ? cornerTags(points, corners.map(at), [cx, cy]) : ''}<circle r="6" fill="var(--ink)" stroke="var(--card)" stroke-width="2.5" visibility="hidden"/></svg>`;
  const dot = $('circle', element);
  return i => { if (i < 0) dot.setAttribute('visibility', 'hidden'); else { dot.setAttribute('visibility', 'visible'); dot.setAttribute('cx', points[i][0]); dot.setAttribute('cy', points[i][1]); } };
}

// ---------- parts of the page
const weather = c => { if (!c) return ''; const track = c.track_temperature > 0 || c.air_temperature < 5 ? c.track_temperature : null; return `<dl class="weather" aria-label="Weather on this lap">${[['Air', finite(c.air_temperature) && fixed(c.air_temperature, 1) + '°'], ['Track', finite(track) && fixed(track, 1) + '°'], ['Wind', finite(c.wind_speed) && fixed(c.wind_speed, 1) + ' m/s', finite(c.wind_direction) ? COMPASS[Math.round(c.wind_direction / 45) % 8] : ''], ['Humidity', finite(c.humidity) && fixed(c.humidity, 0) + '%'], ['Rain', c.rainfall === undefined ? '' : c.rainfall ? 'Yes' : 'None']].filter(([, v]) => v).map(([l, v, note]) => `<div><dt>${l}</dt><dd>${v}${note ? ` <small>${note}</small>` : ''}</dd></div>`).join('')}</dl>`; };
const MINI = {2048: 'yellow', 2049: 'green', 2051: 'purple'};
function lapPanel({driver: d, lap}, i, all, session, place) {
  const names = compoundNames(session), first = all[0].lap, crowded = all.length > 3, gap = i && finite(lap.time) && finite(first.time) ? lap.time - first.time : null;
  const sectors = ['s1', 's2', 's3'].map((k, j) => { const v = lap[k]; if (!finite(v)) return `<div class="sector"><small>S${j + 1}</small><b class="mu">No time</b></div>`; const colour = Math.abs(v - session.sectors[j]) < .0005 ? 'purple' : Math.abs(v - d.best[j]) < .0005 ? 'green' : 'yellow', minis = (lap.minis?.[j] || []).map(m => `<i style="background:var(--${MINI[m] || 'track'})"></i>`).join('');
    return `<div class="sector ${colour}" title="${colour === 'purple' ? 'Session best' : colour === 'green' ? 'Personal best' : 'No improvement'}"><small>S${j + 1}${i && finite(first[k]) ? `<em>${signed(v - first[k])}</em>` : ''}</small><b>${fixed(v)}</b><span class="minis-row">${minis || `<i style="background:var(--${colour})"></i>`}</span></div>`; }).join('');
  return `<article class="lap" style="--own:${colourOf(place)};--word:${wordOf(place)}"><div class="lap-in"><div class="headline"><span class="photo-box">${photo({name: d.name, number: d.number, colour: d.colour}, crowded ? 36 : 44)}</span><div class="who-lap"><div class="name">${pill(d.number, d.colour)}<b>${esc(d.family)}</b></div><div class="meta">${tyre(lap.compound, null, 18)}<span>${[names[lap.compound], finite(lap.tyre_life) ? `${lap.tyre_life} lap${lap.tyre_life === 1 ? '' : 's'} old` : '', `${lap.phase ? lap.phase + ', ' : ''}lap ${lap.lap}`].filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('')}</span></div></div><div class="clock"><div class="big">${lapTime(lap.time ?? lap.display_time)}</div><div class="to">${gap === null ? '' : signed(gap)}</div></div></div><div class="sectors">${sectors}</div>${weather(lap.conditions)}</div></article>`;
}
function classification(session, view, picked, link) {
  const rows = [...session.drivers], race = /race|sprint$/i.test(session.session || ''), selected = rows.map((d, i) => (picked.some(p => p.driver === d) ? i : -1)).filter(i => i >= 0), attrs = rows.map(d => (d.fastest ? `data-go="${esc(link(d))}"` : ''));
  const who = {label: 'Driver', w: 124, cls: 'l'}, base = rows.map(d => [d.position ?? '', driverCell(d.number, d.colour, d.family)]), lead = [{label: '', w: 22, cls: 'c'}, who];
  const spread = (cols, values) => table([...lead, ...cols], rows.map((d, i) => [...base[i], ...values.map(v => v[i])]), {row: 25.5, selected, attrs, cls: 'cls'});
  if (view === 'sectors') {
    const s = [0, 1, 2].map(j => heatColumn(rows, d => d.best[j], v => fixed(v), {best: 'p'}));
    return spread([{label: 'Best S1', w: 62, cls: 'c'}, {label: 'Best S2', w: 62, cls: 'c'}, {label: 'Best S3', w: 62, cls: 'c'}, {label: 'Ideal', w: 74, cls: 'c'}, {label: 'To ideal', w: 58, cls: 'c'}, {label: 'Median', w: 74, cls: 'c'}, {label: 'Push laps', w: 58, cls: 'c'}, {label: 'Trap', w: 48, cls: 'c'}], [...s, heatColumn(rows, d => d.ideal, lapTime, {best: 'p'}), heatColumn(rows, d => (d.ideal && d.fastest ? d.fastest.time - d.ideal : null), v => fixed(v)), heatColumn(rows, d => median(pushLaps(d).map(l => l.time)), lapTime, {best: 'p'}), rows.map(d => pushLaps(d).length || ''), heatColumn(rows, d => d.trap, v => fixed(v, 0), {high: true, best: 'p'})]);
  }
  const phases = session.phases.map(p => heatColumn(rows, d => phaseBest(d, p), lapTime, {best: 'p'})), quickest = best(rows, d => d.fastest?.time);
  const cols = [{label: 'Tyre', w: 52}, {label: 'Best', w: 74, cls: 'c'}, {label: 'Gap', w: 54, cls: 'c'}, ...session.phases.map(p => ({label: p, w: 74, cls: 'c'})), {label: 'S1', w: 60, cls: 'c'}, {label: 'S2', w: 60, cls: 'c'}, {label: 'S3', w: 60, cls: 'c'}, {label: 'Ideal', w: 74, cls: 'c'}, {label: 'To ideal', w: 56, cls: 'c'}, {label: 'Trap', w: 46, cls: 'c'}, {label: 'Laps', w: 38, cls: 'mu'}];
  const values = [rows.map(d => tyre(d.fastest?.compound, d.fastest?.tyre_life)), heatColumn(rows, d => d.fastest?.time, lapTime, {best: 'p'}), heatColumn(rows, d => (d.fastest ? d.fastest.time - quickest : null), v => (v ? fixed(v) : race ? 'Best' : 'Pole'), {best: 'p'}), ...phases, ...['s1', 's2', 's3'].map((k, j) => rows.map(d => { const v = d.fastest?.[k]; if (!finite(v)) return ''; const all = rows.map(x => x.fastest?.[k]).filter(finite); return Math.abs(v - session.sectors[j]) < .0005 ? cell(fixed(v), 'p') : ((h => cell(fixed(v), h ? 'h' + h : ''))(heatStep(v, Math.min(...all), Math.max(...all)))); })), heatColumn(rows, d => d.ideal, lapTime, {best: 'p'}), heatColumn(rows, d => (d.ideal && d.fastest ? d.fastest.time - d.ideal : null), v => fixed(v)), heatColumn(rows, d => d.trap, v => fixed(v, 0), {high: true, best: 'p'}), rows.map(d => d.laps.length)];
  // A column nobody has a value for is left out.
  const kept = cols.map((c, i) => values[i].some(v => v !== '') ? i : -1).filter(i => i >= 0);
  return spread(kept.map(i => cols[i]), kept.map(i => values[i]));
}
const median = v => { const s = v.filter(finite).sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null; };

/** Chooses up to six laps from the session. */
export function lapPicker(session, current, done) {
  let picked = current.map(x => ({...x}));
  const draw = root => {
    const names = [...new Set(picked.map(p => p.driver))];
    root.innerHTML = `<div class="lap-picker"><div class="list"><h2 style="font-size:15px;font-weight:600;margin:0 10px 10px">Drivers</h2>${session.drivers.filter(d => d.fastest).map((d, i) => `<button data-add="${d.code}" aria-pressed="${names.includes(d)}"><span class="mu">${i + 1}</span>${driverCell(d.number, d.colour, d.family)}<span class="mu">${lapTime(d.fastest.time)}</span></button>`).join('')}</div>
      <div><div style="display:flex;gap:8px;justify-content:flex-end;margin-bottom:12px"><button class="btn" data-top>Two fastest</button><button class="btn main" data-apply${picked.length ? '' : ' disabled'}>Compare</button></div>${names.map(d => `<div class="lap-row"><div>${photo({name: d.name, number: d.number, colour: d.colour}, 40)}<div><b>${esc(d.family)}</b><div class="mu" style="font-size:12px">Best ${lapTime(d.fastest.time)}</div></div><button class="round-btn" data-remove="${d.code}" aria-label="Remove ${esc(d.family)}">${icon('close', 13)}</button></div><div class="lap-chips">${d.laps.filter(l => finite(l.time) && !l.in_lap && !l.out_lap).map(l => { const on = picked.some(p => p.driver === d && p.lap === l); return `<button data-lap="${d.code}.${l.lap}" aria-pressed="${on}" title="Lap ${l.lap}${l.deleted ? ', deleted' : ''}"${!on && picked.length >= COLOURS.length ? ' disabled' : ''}>${tyre(l.compound)}${l.deleted ? `<s>${lapTime(l.time)}</s>` : lapTime(l.time)}<span style="opacity:.6">${l.phase || 'L' + l.lap}</span></button>`; }).join('')}</div></div>`).join('') || nothing('Choose a driver')}</div></div>`;
  };
  openDialog('', {wide: true, mount: root => {
    draw(root);
    root.onclick = event => {
      const b = event.target.closest('button'); if (!b) return; const {add, remove, lap} = b.dataset, of = code => session.drivers.find(d => d.code === code);
      if (add) { const d = of(add); if (!picked.some(p => p.driver === d) && picked.length < COLOURS.length) picked.push({driver: d, lap: d.fastest}); else picked = picked.filter(p => p.driver !== d); }
      else if (remove) picked = picked.filter(p => p.driver.code !== remove);
      else if (lap) { const [code, n] = lap.split('.'), d = of(code), l = d.laps.find(x => x.lap === Number(n)); picked = picked.some(p => p.lap === l) ? picked.filter(p => p.lap !== l) : [...picked, {driver: d, lap: l}]; }
      else if ('top' in b.dataset) picked = parseLaps('', session);
      else if ('apply' in b.dataset) { root.onclick = null; closeDialog(); done(picked); return; } else return;
      const scroll = $$('.lap-picker>div', root).map(x => x.scrollTop); draw(root); $$('.lap-picker>div', root).forEach((x, i) => { x.scrollTop = scroll[i]; });
    };
  }});
}

export async function render(ctx) {
  const {data, year, params, go, href, yearParam} = ctx, before = last();
  // Opened without an address of its own: back to the last comparison, not the newest race.
  if (!params.round && !params.session && !params.laps && before.year === year && before.round) { void go({round: before.round, session: before.session, laps: before.laps || ''}, {replace: true}); return {title: 'Telemetry', html: ''}; }
  const choice = await pickSession(ctx), {event, name} = choice, profileP = data.trackProfile(year, event.name, event.location).catch(() => null);
  const raw = await data.session(year, event, name).catch(error => ({error})), heading = title(event, flag), bar = sessionBar(choice, segmented);
  if (raw.error) return failed({heading, bar, event, name, go, error: raw.error, data});
  const session = readSession({...raw, session: name}), chosen = params.laps || (before.drivers?.length > 1 ? before.drivers.filter(c => session.drivers.some(d => d.code === c && d.fastest)).join(',') : ''), picked = parseLaps(chosen, session).map(x => ({...x, year, shown: lapTime(x.lap.time ?? x.lap.display_time), scope: `${year}.${event.round}.${name}.`})), profile = await profileP;
  remember({year, round: event.round, session: name, laps: params.laps || '', drivers: params.laps ? picked.map(p => p.driver.code) : before.drivers});
  const {ready, grid, missing} = await loadTraces(picked, x => data.telemetry({year, event, sessionName: name, data: raw, driver: x.driver, lap: x.lap}));
  // Laps with telemetry come first, in the order the charts draw them; every other mention of a lap looks its place up here.
  const code = x => `${x.driver.code}.${x.lap.lap}`, order = [...ready.map(s => picked.find(x => x.driver.code === s.code && x.lap.lap === s.lap)), ...missing.map(m => m.x)].filter(Boolean), slot = x => Math.max(0, order.findIndex(o => code(o) === code(x)));
  setLaps(order.map(x => ({key: code(x), colour: x.driver.colour})));
  const corners = ready.length ? placeCorners(grid, raw, profile) : [], sections = ready.length && corners.length ? grid.sections(corners) : [], turns = sections.filter(z => z.kind === 'corner'), n = ready.length;
  const query = {...yearParam, round: event.round, session: name}, link = d => { const now = picked.map(key), mine = `${d.code}.${d.fastest.lap}`; return href('telemetry', '', {...query, laps: (now.includes(mine) ? now : [now[0], mine]).filter(Boolean).join(',')}); };
  const chips = `<div class="chips">${picked.map(x => `<button data-laps aria-label="Change laps, ${esc(x.driver.family)} lap ${x.lap.lap}"><i style="background:${colourOf(slot(x))}"></i>${x.driver.code}<span class="mu" style="font-weight:400">${x.lap.phase ? x.lap.phase + ', ' : ''}lap ${x.lap.lap}</span></button>`).join('')}<button class="add" data-laps aria-label="Add a lap">${icon('plus')}</button></div>`;

  const time = (s, z) => grid.sectionTime(s.samples, z), a = ready[0], b = ready[1];
  const losses = b ? sections.map((z, i) => { const v = time(b, z) - time(a, z); return finite(v) && z.end > z.start ? {i, v, z, name: z.kind === 'corner' ? 'Turn ' + z.label : z.label.replace(/^(Straight|Link) before /, 'To turn ').replace(/^(Straight|Link) after /, 'After turn ').replace(/^(Straight|Link) /, 'Turns ')} : null; }).filter(Boolean) : [];
  const total = kind => sum(losses.filter(l => (l.z.kind === 'corner') === kind).map(l => l.v)), big = [...losses].sort((x, y) => Math.abs(y.v) - Math.abs(x.v)).slice(0, 9).sort((x, y) => y.v - x.v), wide = Math.max(...big.map(l => Math.abs(l.v)), .001);
  const minimum = turns.map(z => ready.map(s => grid.corner(s.samples, z)?.minimumSpeed ?? null)), top = ready.map(s => Math.max(...s.speed.filter(finite)));
  const diffs = b ? minimum.map(([x, y]) => (finite(x) && finite(y) ? y - x : null)) : [], slow = diffs.reduce((m, v, i) => (finite(v) && (m < 0 || Math.abs(v) > Math.abs(diffs[m])) ? i : m), -1);
  const cornerRows = [...ready.map((s, j) => [`<b style="color:${wordOf(j)}">${esc(s.code)}${ready.filter(r => r.code === s.code).length > 1 ? ' L' + s.lap : ''}</b>`, ...minimum.map(v => { const max = Math.max(...v.filter(finite)); return finite(v[j]) ? cell(fixed(v[j], 0), n > 1 && Math.round(v[j]) === Math.round(max) && v.some(q => Math.round(q) < Math.round(max)) ? `lc lc${j + 1}` : '') : ''; })]),
    ...(n === 2 ? [['<span class="mu">Difference</span>', ...diffs.map(v => `<span class="mu">${finite(v) ? signed(v, 0) : ''}</span>`)], ['<span class="mu">Time, s</span>', ...turns.map(z => { const v = time(b, z) - time(a, z); return finite(v) ? `<span class="mu" style="font-size:11.5px;letter-spacing:-.03em">${signed(v)}</span>` : ''; })]] : [])];
  const share = s => { const o = {f: 0, p: 0, b: 0, c: 0}; for (let i = 0; i < STEPS; i++) o[pedalAt(s, i)] += 1 / Math.max(20, s.speed[i] || 20); const t = sum(Object.values(o)); return PEDALS.map(p => o[p[2]] / t * 100); };
  const rotation = profile?.rotation ?? raw.circuit_rotation ?? 0, trapGap = b ? top[1] - top[0] : 0;
  const html = `<div class="grid">
    ${card('', `<div class="compare" style="--n:${picked.length === 4 ? 2 : Math.min(3, picked.length)}">${picked.map((x, i) => lapPanel(x, i, picked, session, slot(x))).join('')}</div>`)}
    ${n ? `<div class="trace-area${beside() ? ' beside' : ''}">${card('', '<div id="traces"></div>')}<div class="trace-maps">${card('Track', '<div id="map"></div>', {right: segmented('map', [...(n > 1 ? [['gain', 'Quicker']] : []), ['speed', 'Speed']], n > 1 ? mapView : 'speed')})}${card('Pedals', `<div class="split-row"><div id="pedals"></div><div id="shares"></div></div>`, {right: n > 1 ? segmented('pedal', ready.slice(0, 4).map((s, i) => [i, s.code]), Math.min(pedalLap, n - 1)) : ''})}</div></div>` : card('', nothing('No telemetry for these laps', missing[0]?.missing || '', `<button class="btn" data-laps>Choose laps</button>`))}
    ${missing.length && n ? card('', `<p class="mu">No telemetry: ${missing.map(m => `${m.x.driver.code} lap ${m.x.lap.lap}`).join(', ')}</p>`) : ''}
    ${b && losses.length ? card(`${esc(b.code)} against ${esc(a.code)}`, stats([['In corners', signed(total(true)) + ' s'], ['Between corners', signed(total(false)) + ' s'], ['Top speed', signed(trapGap, 0) + ' km/h', `${fixed(top[1], 0)} and ${fixed(top[0], 0)}`], slow >= 0 && [`Slowest point, T${turns[slow].label}`, signed(diffs[slow], 0) + ' km/h'], ['Most lost', signed(Math.max(...losses.map(l => l.v))) + ' s', losses.reduce((m, l) => (l.v > m.v ? l : m)).name], ['Most gained', signed(Math.min(...losses.map(l => l.v))) + ' s', losses.reduce((m, l) => (l.v < m.v ? l : m)).name]])) : ''}
    ${turns.length ? card('Slowest speed in each corner, km/h', table([{label: 'Turn', w: 76, cls: 'l'}, ...turns.map(z => ({label: esc(z.label), w: 48, cls: 'c'}))], cornerRows, {row: 28}), {right: n === 2 ? legend([[`${a.code} faster`, colourOf(0)], [`${b.code} faster`, colourOf(1)]]) : ''}) : ''}
    ${card(SHORT[name] || name, classification(session, tableView, picked, link), {right: segmented('table', [['best', 'Best laps'], ['sectors', 'Sectors and pace']], tableView)})}
    ${b && big.length ? `${card('Gained and lost', table([{label: 'Section', w: 92, cls: 'l'}, {label: '<span class="sr">Bar</span>', w: 90, cls: 'l'}, {label: `${esc(b.code)}, s`, w: 54, cls: 'b'}], big.map(l => [esc(l.name), split(l.v, wide, colourOf(0), colourOf(1)), signed(l.v)]), {row: 30, attrs: big.map(l => `data-zone="${l.i}" tabindex="0" style="cursor:pointer"`)}), {cls: 's5'})}${card('Lap times', '<div id="times"></div>', {cls: 's7'})}` : ''}</div>`;
  return {title: `${choice.event.testing ? event.name : event.location} telemetry`, heading, bar, right: chips, html, mount(root) {
    root.addEventListener('click', e => { if (e.target.closest('[data-laps]')) lapPicker(session, picked, laps => go({round: event.round, session: name, laps: laps.map(key).join(',')})); });
    const marks = corners; let dot = () => {}, pedalDot = () => {};
    const roomy = () => beside() && WIDE.matches; // Beside the chart, and wide enough for full-size maps.
    const place = () => { if (!root.isConnected || !$('.trace-area', root)) return WIDE.removeEventListener('change', place); $('.trace-area', root).classList.toggle('beside', beside()); drawMap(); drawPedals(); };
    const drawMap = () => { dot = trackMap($('#map', root), ready, {mode: n > 1 ? mapView : 'speed', corners: marks, rotation, height: roomy() ? 316 : 300}); };
    const drawPedals = () => { const i = Math.min(pedalLap, n - 1); pedalDot = trackMap($('#pedals', root), ready, {mode: 'pedals', rotation, height: roomy() ? 316 : beside() ? 128 : 270, lap: i, tags: roomy() || !beside(), corners: marks}); $('#shares', root).innerHTML = PEDALS.map((p, j) => `<div style="display:flex;align-items:center;gap:7px;line-height:22px;font-size:12px"><i class="swatch" style="background:${p[1]}"></i><span class="mu">${p[0]}</span><b style="margin-left:auto">${fixed(share(ready[i])[j], 0)}%</b></div>`).join(''); };
    let trace = {focus() {}};
    if (n) { drawMap(); drawPedals(); trace = traceChart($('#traces', root), ready, {grid, corners: marks, sections, heading: `${event.testing ? event.name : event.location} ${SHORT[name] || name}`, onMove: i => { dot(i); pedalDot(i); }, onBeside: place}); WIDE.addEventListener('change', place); }
    root.addEventListener('choose', e => {
      const {name: what, value} = e.detail;
      if (what === 'session') void go({session: value, laps: '', round: event.round}); if (what === 'map') { mapView = value; press(e); drawMap(); } if (what === 'pedal') { pedalLap = Number(value); press(e); drawPedals(); }
      if (what === 'table') { tableView = value; press(e); $('.cls', root).closest('.scroll').outerHTML = classification(session, value, picked, link); }
    });
    const zoom = e => { const row = e.target.closest('[data-zone]'); if (!row || (e.type === 'keydown' && e.key !== 'Enter')) return; const z = sections[row.dataset.zone], pad = 80 / grid.length; trace.focus(z.start - pad, z.end + pad); $('#traces', root).scrollIntoView({block: 'nearest', behavior: 'smooth'}); };
    root.addEventListener('click', zoom); root.addEventListener('keydown', zoom);
    const own = [...new Set(picked.map(p => p.driver))].slice(0, 4), times = own.map(d => pushLaps(d)), numbers = [...new Set(times.flat().map(l => l.lap))].sort((x, y) => x - y);
    plot($('#times', root), 'Lap times', lines(own.map((d, i) => ({name: d.code, tag: d.code, colour: d.colour, values: numbers.map(q => times[i].find(l => l.lap === q)?.time ?? null), dash: i > 0 && own.slice(0, i).some(o => o.team === d.team)})), numbers.map(String), {height: 300, invert: true, format: v => lapTime(v, 1), titles: numbers.map(q => 'Lap ' + q), dots: numbers.length < 20}));
  }};
}
export const press = event => { const group = event.target.closest('[data-seg]'); if (group) $$('button', group).forEach(b => b.setAttribute('aria-pressed', String(b === event.target))); };
/** A session that cannot be opened: the weekend's other sessions stay one press away. */
export function failed({heading, bar, event, name, go, error, data}) {
  const missing = error instanceof data.NotPublished, ahead = Date.parse(event.session_dates?.[name]) > Date.now();
  if (!missing) console.error(error);
  return {title: event.location || event.name, heading, bar, html: `<section class="card">${ahead ? nothing('Not run yet', new Intl.DateTimeFormat('en-GB', {weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'}).format(new Date(event.session_dates[name]))) : nothing(missing ? 'Not published yet' : 'This session did not load', missing ? 'This PC can work it out.' : error.message, missing ? '<button class="btn main" data-do="compute">Use this PC</button>' : '<button class="btn" data-do="retry">Try again</button>')}</section>`,
    mount(root) { root.addEventListener('choose', e => { if (e.detail.name === 'session') void go({session: e.detail.value, round: event.round, laps: ''}); }); }};
}
