// Telemetry: laps from one session, compared from line to line.
import {$, $$, esc, card, segmented, table, heatColumn, heatStep, cell, driverCell, pill, photo, flag, tyre, icon, stats, legend, lapTime, fixed, signed, finite, range, sum, emoji, split, best, nothing} from '../core.js';
import {plot, path, text, rect, line, fitter, colouredTrack, cornerTags, lines} from '../charts.js';
import {alignLaps, cleanSamples} from '../engine/align.js';
import {pickSession, readSession, phaseBest, pushLaps, compoundNames, sessionBar, title, SHORT} from '../sessions.js';
import {openDialog, closeDialog} from '../app.js';

export const COLOURS = ['a', 'b', 'c3', 'c4', 'c5', 'c6'];
const colourOf = i => `var(--${COLOURS[i]})`, STEPS = 720;
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
let tableView = 'best', mapView = 'gain', pedalLap = 0;
const cleaned = new WeakMap();

export function parseLaps(value, session) {
  const picked = String(value || '').split(',').filter(Boolean).slice(0, COLOURS.length).map(item => {
    const [code, number] = item.split('.'), driver = session.drivers.find(d => d.code === code.toUpperCase());
    const lap = driver && (number ? driver.laps.find(l => l.lap === Number(number)) : driver.fastest);
    return driver && lap ? {driver, lap} : null;
  }).filter(Boolean);
  if (picked.length > 1 || (picked.length && String(value).includes('.'))) return picked;
  // One driver named, or none: compared with the session's quickest laps.
  const others = [...session.drivers].filter(d => d.fastest && d !== picked[0]?.driver).sort((a, b) => a.fastest.time - b.fastest.time).map(d => ({driver: d, lap: d.fastest}));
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
const CHANNELS = [['speed', 'Speed', 'km/h', 176], ['gap', 'Gap', 's', 64], ['throttle', 'Throttle', '%', 42], ['brake', 'Brake', '', 0], ['drs', 'DRS', '', 0], ['gear', 'Gear', '', 40], ['rpm', 'RPM', '', 34]];
export function traceChart(element, series, {grid, corners = [], small = false, onMove, skip = [], label = 'Lap traces'}) {
  if (!element || !series.length) return {focus() {}};
  let view = [0, 1], width = 0, geometry = null, at = -1;
  element.classList.add('plot', 'traces'); element.tabIndex = 0; element.setAttribute('role', 'application'); element.setAttribute('aria-label', label + '. Arrow keys move along the lap, Home and End jump to its ends.');
  const km = grid.length / 1000, rows = CHANNELS.filter(([k]) => !skip.includes(k) && (k === 'gap' ? series.length > 1 : k === 'rpm' && small ? false : series.some(s => s[k].some(finite))));
  const draw = () => {
    const w = width, left = 36, right = 8, W = w - left - right, [f0, f1] = view, X = f => left + (f - f0) / (f1 - f0) * W, first = Math.max(0, Math.floor(f0 * STEPS)), last = Math.min(STEPS, Math.ceil(f1 * STEPS)), seen = range(last - first + 1).map(i => i + first);
    let y = corners.length ? 26 : 8, back = '', front = ''; const top = y, dots = [];
    for (const [k, name, unit, tall] of rows) {
      const pair = k === 'brake' || k === 'drs', h = pair ? Math.max(12, series.length * 9) : small ? Math.round(tall * .82) : tall; y += 16;
      const values = pair ? [] : series.flatMap(s => seen.map(i => s[k][i])).filter(finite); let lo, hi, ticks;
      if (k === 'speed') { lo = Math.min(...values) - 10; hi = Math.max(...values) + 8; ticks = [50, 100, 150, 200, 250, 300, 350].filter(v => v > lo && v < hi && (f1 - f0 < .3 || v % 100 === 0)); }
      else if (k === 'gap') { lo = Math.min(0, ...values); hi = Math.max(0, ...values); const pad = Math.max(.02, (hi - lo) * .08); lo -= pad; hi += pad; const step = [.02, .05, .1, .2, .5, 1, 2, 5].find(s => (hi - lo) / s <= 4) || 10; ticks = range(41).map(i => (i - 20) * step).filter(v => v >= lo && v <= hi); }
      else if (k === 'throttle') { lo = 0; hi = 100; ticks = [0, 100]; } else if (k === 'gear') { lo = 1; hi = 8; ticks = [2, 8]; } else if (k === 'rpm') { lo = Math.min(...values); hi = Math.max(...values); ticks = [6000, 12000].filter(v => v > lo && v < hi); }
      const Y = v => y + h - (v - lo) / (hi - lo || 1) * h;
      front += text(left, y - 5, name + (k === 'gap' ? ` to ${series[0].code}` : ''), {size: 12, weight: 600, fill: 'var(--ink)'}); if (unit) front += text(left + (k === 'gap' ? 74 : k === 'throttle' ? 54 : 40), y - 5, unit, {size: 11});
      if (pair) {
        const tallRow = h / series.length;
        series.forEach((s, j) => { const yy = y + j * tallRow; back += rect(left, yy, W, tallRow - 2, 'var(--chip)'); for (let a = 0; a < seen.length; a++) if (s[k][seen[a]] > 0) { let b = a; while (b < seen.length - 1 && s[k][seen[b + 1]] > 0) b++; front += rect(X(seen[a] / STEPS), yy, Math.max(3, (seen[b] - seen[a]) / STEPS / (f1 - f0) * W), tallRow - 2, colourOf(j)); a = b; } });
      } else {
        for (const v of ticks) back += `<path d="M${left},${Y(v).toFixed(1)}H${left + W}" stroke="var(--line)"/>` + text(left - 7, Y(v) + 4, k === 'rpm' ? v / 1000 + 'k' : k === 'gap' ? fixed(v, 2) : v, {anchor: 'end'});
        series.forEach((s, j) => {
          if (k === 'gap' && !j) return;
          let points = seen.map(i => (finite(s[k][i]) ? [X(i / STEPS), Y(k === 'gear' ? Math.round(s[k][i]) : s[k][i])] : null));
          if (k === 'gear') points = points.flatMap((p, i) => (p && points[i - 1] ? [[p[0], points[i - 1][1]], p] : [p]));
          if (j === (k === 'gap' ? 1 : 0) && ['speed', 'gap', 'throttle'].includes(k) && series.length < 4 && points.every(Boolean)) back += `<path d="${line(points)}L${X(last / STEPS).toFixed(1)},${(k === 'gap' ? Y(0) : y + h).toFixed(1)}L${X(first / STEPS).toFixed(1)},${(k === 'gap' ? Y(0) : y + h).toFixed(1)}Z" fill="${k === 'gap' ? colourOf(j) : 'var(--ink)'}" fill-opacity="${k === 'gap' ? .12 : .045}"/>`;
          front += path(points, colourOf(j), k === 'speed' || k === 'gap' ? 2 : 1.6);
        });
        if (k === 'speed') series.forEach((s, j) => dots.push([s, colourOf(j), Y]));
      }
      y += h + 6;
    }
    const bottom = y; let marks = '', lastX = -99;
    for (const f of grid.sectors) if (f > f0 && f < f1) back += `<path d="M${X(f).toFixed(1)},${top}V${bottom}" stroke="var(--track)" stroke-width="1.5" stroke-dasharray="2 5" stroke-linecap="round"/>`;
    corners.forEach((c, i) => { if (c.fraction < f0 || c.fraction > f1) return; const x = X(c.fraction); if (x - lastX < 17) return; lastX = x; marks += `<g data-corner="${i}" style="cursor:pointer">${rect(x - 9, 2, 18, 16, 'var(--chip)', 6)}${text(x, 14, c.label, {anchor: 'middle', weight: 600})}</g>`; });
    const step = [.1, .2, .5, 1, 2].find(s => (f1 - f0) * km / s <= W / 80) || 2; let axis = '';
    for (let k = Math.ceil(f0 * km / step) * step; k <= f1 * km + 1e-9; k += step) if (k > 0 && X(k / km) < w - 16) axis += text(X(k / km), bottom + 12, `${Number(k.toFixed(1))} km`, {anchor: 'middle'});
    geometry = {X, left, W, dots, bottom, top, w};
    element.innerHTML = `<svg viewBox="0 0 ${w} ${bottom + 16}" aria-hidden="true">${back}${front}${marks}${axis}<g class="cursor" visibility="hidden"><path d="M0,${top}V${bottom}" stroke="var(--ink)" stroke-width="1.5" stroke-opacity=".55"/>${dots.map(([, c]) => `<circle r="5" fill="${c}" stroke="var(--card)" stroke-width="2.5"/>`).join('')}</g></svg><div class="tip" hidden></div>${view[1] - view[0] < 1 ? `<button class="btn whole" style="position:absolute;right:0;top:-6px;height:28px;font-size:12px">Whole lap</button>` : ''}<span class="sr" aria-live="polite"></span>`;
    if (at >= 0) move(at);
  };
  function move(i) {
    at = i; const cursor = $('.cursor', element), tip = $('.tip', element); if (!cursor) return;
    if (i < 0) { cursor.setAttribute('visibility', 'hidden'); tip.hidden = true; onMove?.(-1); return; }
    const f = i / STEPS, x = geometry.X(f), corner = corners.length ? corners.reduce((a, c) => (Math.abs(c.fraction - f) < Math.abs(a.fraction - f) ? c : a)) : null;
    cursor.setAttribute('visibility', 'visible'); cursor.setAttribute('transform', `translate(${x.toFixed(1)},0)`);
    $$('circle', cursor).forEach((c, j) => { const [s, , Y] = geometry.dots[j]; const v = s.speed[i]; c.setAttribute('cy', finite(v) ? Y(v).toFixed(1) : -20); });
    const value = (k, s) => (k === 'speed' || k === 'throttle' ? fixed(s[k][i], 0) : k === 'gear' ? fixed(Math.round(s.gear[i]), 0) : k === 'brake' || k === 'drs' ? (s[k][i] > 0 ? 'On' : 'Off') : k === 'rpm' ? fixed(s.rpm[i], 0) : s === series[0] ? '' : signed(s.gap[i]));
    tip.innerHTML = `<table><tr><td class="mu">${(f * km).toFixed(2)} km${corner && Math.abs(corner.fraction - f) * km < .12 ? `, T${corner.label}` : ''}</td>${series.map((s, j) => `<td style="color:${colourOf(j)}">${esc(s.code)}</td>`).join('')}</tr>${rows.map(([k, name]) => `<tr><td>${name}</td>${series.map(s => `<td>${value(k, s)}</td>`).join('')}</tr>`).join('')}</table>`;
    tip.hidden = false; const scale = element.clientWidth / geometry.w, sx = x * scale;
    tip.style.left = (sx + 16 + tip.offsetWidth > element.clientWidth ? sx - tip.offsetWidth - 16 : sx + 16) + 'px'; tip.style.top = '96px'; onMove?.(i);
  }
  const under = event => { const b = element.getBoundingClientRect(), x = (event.clientX - b.left) * geometry.w / b.width, f = view[0] + (x - geometry.left) / geometry.W * (view[1] - view[0]); return Math.round(Math.max(view[0], Math.min(view[1], f)) * STEPS); };
  const focus = (a, b) => { view = [Math.max(0, a), Math.min(1, b)]; at = -1; draw(); };
  element.addEventListener('pointermove', event => geometry && move(under(event)));
  element.addEventListener('pointerleave', () => move(-1));
  element.addEventListener('blur', () => move(-1));
  element.addEventListener('click', event => {
    if (event.target.closest('.whole')) return focus(0, 1);
    const mark = event.target.closest('[data-corner]'); if (mark) { const c = corners[mark.dataset.corner], half = 260 / grid.length; focus(c.fraction - half, c.fraction + half); }
  });
  element.addEventListener('keydown', event => {
    if (event.key === 'Escape') { if (view[1] - view[0] < 1) focus(0, 1); else move(-1); return; }
    const step = event.shiftKey ? 20 : 3, from = at < 0 ? Math.round(view[0] * STEPS) : at, next = {ArrowRight: from + step, ArrowLeft: from - step, Home: Math.round(view[0] * STEPS), End: Math.round(view[1] * STEPS)}[event.key];
    if (next === undefined) return; event.preventDefault(); move(Math.max(Math.round(view[0] * STEPS), Math.min(Math.round(view[1] * STEPS), next)));
    $('.sr', element).textContent = `${(at / STEPS * km).toFixed(2)} km. ` + series.map(s => `${s.code} ${fixed(s.speed[at], 0)} km/h${s === series[0] ? '' : ', gap ' + signed(s.gap[at])}`).join('. ');
  });
  new ResizeObserver(() => { const w = Math.floor(element.clientWidth); if (w && w !== width) { width = w; draw(); } }).observe(element);
  return {focus};
}
const PEDALS = [['Full', 'var(--green)', 'f'], ['Part', 'var(--yellow)', 'p'], ['Brake', 'var(--b)', 'b'], ['Coast', 'var(--a)', 'c']];
const pedalAt = (s, i) => (s.brake[i] > 0 ? 'b' : s.throttle[i] >= 98 ? 'f' : s.throttle[i] > 5 ? 'p' : 'c');
export function trackMap(element, series, {mode = 'gain', corners = [], rotation = 0, height = 300, lap = 0, tags = true}) {
  const w = Math.max(200, Math.floor(element?.clientWidth || 300)), source = series.find(s => s.px.every(finite) && s.py.every(finite));
  if (!element) return () => {};
  if (!source) { element.innerHTML = nothing('No position data'); return () => {}; }
  const raw = range(STEPS + 1).map(i => [source.px[i], source.py[i]]), fit = fitter(raw, w, height, tags ? 26 : 14, rotation), points = raw.map(fit), s = series[lap] || series[0], block = 12;
  let colours;
  if (mode === 'gain' && series.length > 1) colours = range(STEPS).map(i => { const a = Math.floor(i / block) * block, gains = series.map(x => x.gap[Math.min(STEPS, a + block)] - x.gap[a]), quickest = gains.indexOf(Math.min(...gains)), spread = Math.max(...gains) - Math.min(...gains); return spread < .003 ? 'var(--muted)' : colourOf(quickest); });
  else if (mode === 'pedals') colours = range(STEPS).map(i => PEDALS.find(p => p[2] === pedalAt(s, i))[1]);
  else { const lo = Math.min(...s.speed.filter(finite)), hi = Math.max(...s.speed.filter(finite)); colours = range(STEPS).map(i => { const f = Math.round((s.speed[i] - lo) / (hi - lo) * 8) / 8; return `color-mix(in oklab, var(--quicker) ${Math.round(f * 100)}%, var(--slower))`; }); }
  const cx = sum(points.map(p => p[0])) / points.length, cy = sum(points.map(p => p[1])) / points.length;
  const at = c => { const p = points[Math.round(c.fraction * STEPS)]; return {x: p[0], y: p[1], label: c.label}; };
  element.innerHTML = `<svg viewBox="0 0 ${w} ${height}" width="100%" role="img" aria-label="Track map">${colouredTrack(points, colours, tags ? 9 : 6)}${tags ? cornerTags(points, corners.map(at), [cx, cy]) : ''}<circle r="6" fill="var(--ink)" stroke="var(--card)" stroke-width="2.5" visibility="hidden"/></svg>`;
  const dot = $('circle', element);
  return i => { if (i < 0) dot.setAttribute('visibility', 'hidden'); else { dot.setAttribute('visibility', 'visible'); dot.setAttribute('cx', points[i][0]); dot.setAttribute('cy', points[i][1]); } };
}

// ---------- parts of the page
const weather = c => (c ? `<div class="weather" aria-label="Weather on this lap">${[[emoji('🌡️', 'Air'), finite(c.air_temperature) && fixed(c.air_temperature, 1) + '°'], [emoji('🛣️', 'Track'), finite(c.track_temperature) && fixed(c.track_temperature, 1) + '°'],
  [emoji('💨', 'Wind'), finite(c.wind_speed) && `${fixed(c.wind_speed, 1)} m/s${finite(c.wind_direction) ? ' ' + COMPASS[Math.round(c.wind_direction / 45) % 8] : ''}`], [emoji('💧', 'Humidity'), finite(c.humidity) && fixed(c.humidity, 0) + '%'], [emoji(c.rainfall ? '🌧️' : '☀️', 'Rain'), c.rainfall === undefined ? '' : c.rainfall ? 'Yes' : 'None']].filter(([, v]) => v).map(([l, v]) => `<span>${l}<b>${v}</b></span>`).join('')}</div>` : '');
function lapPanel({driver: d, lap}, i, all, session) {
  const names = compoundNames(session), first = all[0].lap, size = all.length > 3 ? 44 : 58;
  const sectors = ['s1', 's2', 's3'].map((k, j) => { const v = lap[k]; if (!finite(v)) return '<div><i style="background:var(--track)"></i></div>'; const colour = Math.abs(v - session.sectors[j]) < .0005 ? 'purple' : Math.abs(v - d.best[j]) < .0005 ? 'green' : 'yellow'; return `<div><i style="background:var(--${colour})" title="${colour === 'purple' ? 'Session best' : colour === 'green' ? 'Personal best' : 'No improvement'}"></i><span>${fixed(v)}<small>${i ? signed(v - first[k]) : 'S' + (j + 1)}</small></span></div>`; }).join('');
  return `<div class="lap" style="--own:${colourOf(i)}"><div class="headline"><span class="photo-box">${photo({name: d.name, number: d.number, colour: d.colour}, size)}</span><div><div class="name">${pill(d.number, d.colour)}${esc(d.family)}</div><div class="meta">${tyre(lap.compound)}${esc(names[lap.compound] || '')}${finite(lap.tyre_life) ? `<span>${lap.tyre_life} lap${lap.tyre_life === 1 ? '' : 's'} old</span>` : ''}<span>${lap.phase ? lap.phase + ', ' : ''}lap ${lap.lap}</span></div></div><div style="flex:none"><div class="big" ${all.length > 3 ? 'style="font-size:27px"' : ''}>${lapTime(lap.time ?? lap.display_time)}</div>${i && finite(lap.time) && finite(first.time) ? `<div class="to">${signed(lap.time - first.time)}</div>` : ''}</div></div><div class="sectors">${sectors}</div>${weather(lap.conditions)}</div>`;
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
  const cols = [{label: 'Tyre', w: 40}, {label: 'Best', w: 74, cls: 'c'}, {label: 'Gap', w: 54, cls: 'c'}, ...session.phases.map(p => ({label: p, w: 74, cls: 'c'})), {label: 'S1', w: 60, cls: 'c'}, {label: 'S2', w: 60, cls: 'c'}, {label: 'S3', w: 60, cls: 'c'}, {label: 'Ideal', w: 74, cls: 'c'}, {label: 'To ideal', w: 56, cls: 'c'}, {label: 'Trap', w: 46, cls: 'c'}, {label: 'Laps', w: 38, cls: 'mu'}];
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
  const {data, year, params, go, href, yearParam} = ctx, choice = await pickSession(ctx), {event, name} = choice;
  const profileP = data.trackProfiles(year).catch(() => ({}));
  const raw = await data.session(year, event, name).catch(error => ({error})), heading = title(event, flag), bar = sessionBar(choice, segmented);
  if (raw.error) return failed({heading, bar, event, name, go, error: raw.error, data});
  const session = readSession({...raw, session: name}), picked = parseLaps(params.laps, session).map(x => ({...x, year, scope: `${year}.${event.round}.${name}.`})), profile = (await profileP)[event.name];
  const {ready, grid, missing} = await loadTraces(picked, x => data.telemetry({year, event, sessionName: name, data: raw, driver: x.driver, lap: x.lap}));
  const corners = ready.length ? placeCorners(grid, raw, profile) : [], sections = ready.length && corners.length ? grid.sections(corners) : [], turns = sections.filter(z => z.kind === 'corner'), n = ready.length;
  const query = {...yearParam, round: event.round, session: name}, link = d => { const now = picked.map(key), mine = `${d.code}.${d.fastest.lap}`; return href('telemetry', '', {...query, laps: (now.includes(mine) ? now : [now[0], mine]).filter(Boolean).join(',')}); };
  const chips = `<div class="chips">${picked.map((x, i) => `<button data-laps aria-label="Change laps, ${esc(x.driver.family)} lap ${x.lap.lap}"><i style="background:${colourOf(i)}"></i>${x.driver.code}<span class="mu" style="font-weight:400">${x.lap.phase ? x.lap.phase + ', ' : ''}lap ${x.lap.lap}</span></button>`).join('')}<button class="add" data-laps aria-label="Add a lap">${icon('plus')}</button></div>`;

  const time = (s, z) => grid.sectionTime(s.samples, z), a = ready[0], b = ready[1];
  const losses = b ? sections.map((z, i) => { const v = time(b, z) - time(a, z); return finite(v) && z.end > z.start ? {i, v, z, name: z.kind === 'corner' ? 'Turn ' + z.label : z.label.replace(/^(Straight|Link) before /, 'To turn ').replace(/^(Straight|Link) after /, 'After turn ').replace(/^(Straight|Link) /, 'Turns ')} : null; }).filter(Boolean) : [];
  const total = kind => sum(losses.filter(l => (l.z.kind === 'corner') === kind).map(l => l.v)), big = [...losses].sort((x, y) => Math.abs(y.v) - Math.abs(x.v)).slice(0, 9).sort((x, y) => y.v - x.v), wide = Math.max(...big.map(l => Math.abs(l.v)), .001);
  const minimum = turns.map(z => ready.map(s => grid.corner(s.samples, z)?.minimumSpeed ?? null)), top = ready.map(s => Math.max(...s.speed.filter(finite)));
  const diffs = b ? minimum.map(([x, y]) => (finite(x) && finite(y) ? y - x : null)) : [], slow = diffs.reduce((m, v, i) => (finite(v) && (m < 0 || Math.abs(v) > Math.abs(diffs[m])) ? i : m), -1);
  const cornerRows = [...ready.map((s, j) => [`<b style="color:${colourOf(j)}">${esc(s.code)}${ready.filter(r => r.code === s.code).length > 1 ? ' L' + s.lap : ''}</b>`, ...minimum.map(v => { const max = Math.max(...v.filter(finite)); return finite(v[j]) ? cell(fixed(v[j], 0), n > 1 && Math.round(v[j]) === Math.round(max) && v.some(q => Math.round(q) < Math.round(max)) ? (j === 0 ? 'a' : j === 1 ? 'r' : 'h5') : '') : ''; })]),
    ...(n === 2 ? [['<span class="mu">Difference</span>', ...diffs.map(v => `<span class="mu">${finite(v) ? signed(v, 0) : ''}</span>`)], ['<span class="mu">Time, s</span>', ...turns.map(z => { const v = time(b, z) - time(a, z); return finite(v) ? `<span class="mu">${signed(v)}</span>` : ''; })]] : [])];
  const share = s => { const o = {f: 0, p: 0, b: 0, c: 0}; for (let i = 0; i < STEPS; i++) o[pedalAt(s, i)] += 1 / Math.max(20, s.speed[i] || 20); const t = sum(Object.values(o)); return PEDALS.map(p => o[p[2]] / t * 100); };
  const rotation = profile?.rotation ?? raw.circuit_rotation ?? 0, trapGap = b ? top[1] - top[0] : 0;
  const html = `<div class="grid">
    ${card('', `<div class="compare" style="--n:${Math.min(3, picked.length)}">${picked.map((x, i) => lapPanel(x, i, picked, session)).join('')}</div>`)}
    ${n ? `${card('', '<div id="traces"></div>', {cls: 's9'})}<div class="col s3 fill">${card('Track', '<div id="map"></div>', {right: segmented('map', [...(n > 1 ? [['gain', 'Quicker']] : []), ['speed', 'Speed']], n > 1 ? mapView : 'speed')})}${card('Pedals', `<div class="split-row"><div id="pedals" style="width:170px"></div><div id="shares"></div></div>`, {right: n > 1 ? segmented('pedal', ready.slice(0, 4).map((s, i) => [i, s.code]), Math.min(pedalLap, n - 1)) : ''})}</div>` : card('', nothing('No telemetry for these laps', missing[0]?.missing || '', `<button class="btn" data-laps>Choose laps</button>`))}
    ${missing.length && n ? card('', `<p class="mu">No telemetry: ${missing.map(m => `${m.x.driver.code} lap ${m.x.lap.lap}`).join(', ')}</p>`) : ''}
    ${b && losses.length ? card(`${esc(b.code)} against ${esc(a.code)}`, stats([['In corners', signed(total(true)) + ' s'], ['Between corners', signed(total(false)) + ' s'], ['Top speed', signed(trapGap, 0) + ' km/h', `${fixed(top[1], 0)} and ${fixed(top[0], 0)}`], slow >= 0 && [`Slowest point, T${turns[slow].label}`, signed(diffs[slow], 0) + ' km/h'], ['Most lost', signed(Math.max(...losses.map(l => l.v))) + ' s', losses.reduce((m, l) => (l.v > m.v ? l : m)).name], ['Most gained', signed(Math.min(...losses.map(l => l.v))) + ' s', losses.reduce((m, l) => (l.v < m.v ? l : m)).name]])) : ''}
    ${turns.length ? card('Slowest speed in each corner, km/h', table([{label: 'Turn', w: 84, cls: 'l'}, ...turns.map(z => ({label: esc(z.label), w: 54, cls: 'c'}))], cornerRows, {row: 28}), {right: n === 2 ? legend([[`${a.code} faster`, colourOf(0)], [`${b.code} faster`, colourOf(1)]]) : ''}) : ''}
    ${card(SHORT[name] || name, classification(session, tableView, picked, link), {cls: b && big.length ? 's9 full' : '', right: segmented('table', [['best', 'Best laps'], ['sectors', 'Sectors and pace']], tableView)})}
    ${b && big.length ? `<div class="col s3 fill">${card('Gained and lost', table([{label: 'Section', w: 92, cls: 'l'}, {label: '<span class="sr">Bar</span>', w: 90, cls: 'l'}, {label: `${esc(b.code)}, s`, w: 54, cls: 'b'}], big.map(l => [esc(l.name), split(l.v, wide, colourOf(0), colourOf(1)), signed(l.v)]), {row: 30, attrs: big.map(l => `data-zone="${l.i}" tabindex="0" style="cursor:pointer"`)}))}${card('Lap times', '<div id="times"></div>')}</div>` : ''}</div>`;
  return {title: `${choice.event.testing ? event.name : event.location} telemetry`, heading, bar, right: chips, html, mount(root) {
    root.addEventListener('click', e => { if (e.target.closest('[data-laps]')) lapPicker(session, picked, laps => go({round: event.round, session: name, laps: laps.map(key).join(',')})); });
    const marks = corners; let dot = () => {}, pedalDot = () => {};
    const drawMap = () => { dot = trackMap($('#map', root), ready, {mode: n > 1 ? mapView : 'speed', corners: marks, rotation, height: 290}); };
    const drawPedals = () => { const i = Math.min(pedalLap, n - 1); pedalDot = trackMap($('#pedals', root), ready, {mode: 'pedals', rotation, height: 128, lap: i, tags: false}); $('#shares', root).innerHTML = PEDALS.map((p, j) => `<div style="display:flex;align-items:center;gap:7px;line-height:22px;font-size:12px"><i class="swatch" style="background:${p[1]}"></i><span class="mu">${p[0]}</span><b style="margin-left:auto">${fixed(share(ready[i])[j], 0)}%</b></div>`).join(''); };
    let trace = {focus() {}};
    if (n) { drawMap(); drawPedals(); trace = traceChart($('#traces', root), ready, {grid, corners: marks, onMove: i => { dot(i); pedalDot(i); }}); }
    root.addEventListener('choose', e => {
      const {name: what, value} = e.detail;
      if (what === 'session') void go({session: value, laps: '', round: event.round}); if (what === 'map') { mapView = value; press(e); drawMap(); } if (what === 'pedal') { pedalLap = Number(value); press(e); drawPedals(); }
      if (what === 'table') { tableView = value; press(e); $('.cls', root).closest('.scroll').outerHTML = classification(session, value, picked, link); }
    });
    const zoom = e => { const row = e.target.closest('[data-zone]'); if (!row || (e.type === 'keydown' && e.key !== 'Enter')) return; const z = sections[row.dataset.zone], pad = 80 / grid.length; trace.focus(z.start - pad, z.end + pad); $('#traces', root).scrollIntoView({block: 'nearest', behavior: 'smooth'}); };
    root.addEventListener('click', zoom); root.addEventListener('keydown', zoom);
    const own = [...new Set(picked.map(p => p.driver))].slice(0, 4), times = own.map(d => pushLaps(d)), numbers = [...new Set(times.flat().map(l => l.lap))].sort((x, y) => x - y);
    plot($('#times', root), 'Lap times', lines(own.map((d, i) => ({name: d.code, tag: d.code, colour: d.colour, values: numbers.map(q => times[i].find(l => l.lap === q)?.time ?? null), dash: i > 0 && own.slice(0, i).some(o => o.team === d.team)})), numbers.map(String), {height: 210, invert: true, format: v => lapTime(v, 1), titles: numbers.map(q => 'Lap ' + q), dots: numbers.length < 20}));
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
