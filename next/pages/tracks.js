// Tracks: every circuit of the season; pressing one opens it.
import {$, factLists, card, segmented, table, cell, heatColumn, heatStep, flag, place, esc, fixed, finite, stats, clock, legend, dateTime, date, driverCell, trackFlag, range, sum, teamHex, picker, tag, icon, leaders, drawn, press} from '../core.js';
import {readTrack, path, fitter, colouredTrack, cornerTags, outline, plot, text, rect, tipTable} from '../charts.js';
import {loadSeason, winner, finishGap} from '../season-model.js';
import {circuitHistory, circuitFacts} from '../form.js';

const SKY = code => (code >= 95 ? '⛈️' : code >= 71 && code <= 77 ? '🌨️' : code >= 51 ? '🌧️' : code >= 45 ? '🌫️' : code >= 3 ? '☁️' : code >= 1 ? '⛅' : '☀️');
export const render = ctx => (Number(ctx.params.round) ? circuit(ctx) : all(ctx));
/** Metres along the lap at each outline point. The points are evenly spaced in time, so this comes from their positions. */
function metres(p) {
  const q = p.map.outline, d = [0]; for (let i = 1; i < q.length; i++) d.push(d[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]));
  const all = d.at(-1) + Math.hypot(q[0][0] - q.at(-1)[0], q[0][1] - q.at(-1)[1]); const at = d.map(v => v / (all || 1) * p.length);
  // The feed gives a car's speed more often than its place, so some points stand where the one before did. The car went on: they are spread up to the next place.
  for (let i = 0; i < at.length; i++) { let j = i + 1; while (j < at.length && at[j] - at[i] < 4) j++; if (j - i > 1) { const from = at[i], to = j < at.length ? at[j] : p.length; for (let k = i + 1; k < j; k++) at[k] = from + (to - from) * (k - i) / (j - i); } i = j - 1; }
  return at;
}
/** Holes in the car's feed, where it repeats its last speed: [{from, to, a, b}], in metres, a and b the points read on either side. */
function holes(p, at) {
  // On the exact line they are filled from his next fastest lap (scripts/build-circuit-shapes.mjs) and only marked.
  if (p.map.filled) return p.map.filled.map(([a, b]) => ({from: at[Math.max(0, a - 1)], to: at[Math.min(b + 1, at.length - 1)], a: a - 1, b: b + 1}));
  const out = [], known = i => WORDS[pedalAt(p, i)]; if (!p.map.pedals) return out;
  for (let i = 0; i < at.length; i++) { if (known(i)) continue; let j = i; while (j < at.length && !known(j)) j++; out.push({from: at[Math.max(0, i - 1)], to: at[Math.min(j, at.length - 1)], a: i - 1, b: j}); i = j; }
  return out;
}
/** Speed every 4 m from points 10 to 40 m apart: at each place a parabola through its neighbours, the nearer the heavier, so the line has no steps and a corner keeps its lowest speed.
 * Where the speed changes slowly it reads over a longer stretch, as the place of a point is only good to about 10 m. */
export function speedLine(at, speeds, length, rough = speedLine(at, speeds, length, null)) {
  const out = []; let first = 0; const steep = rough && rough.map(([, v], i) => Math.abs(v - (rough[i - 2] || rough[i])[1]) / 8), calm = m => { if (!steep) return 0; const i = Math.round(m / 4); return Math.max(0, 1 - Math.max(...steep.slice(Math.max(0, i - 11), i + 12)) / .9); };
  for (let m = 0; m <= length; m += 4) {
    let lo = first; while (lo < at.length && at[lo] < m - 130) lo++; first = lo; const near = []; for (let i = lo; i < at.length && at[i] <= m + 130; i++) near.push([at[i] - m, speeds[i]]); if (near.length < 3) continue;
    const reach = Math.max(34, [...near].map(q => Math.abs(q[0])).sort((a, b) => a - b)[Math.min(4, near.length - 1)] * 1.15) + 75 * calm(m), s = [0, 0, 0, 0, 0], t = [0, 0, 0];
    for (const [d, v] of near) { const u = Math.abs(d) / reach; if (u >= 1) continue; const w = (1 - u ** 3) ** 3, x = d / reach; for (let k = 0; k < 5; k++) s[k] += w * x ** k; for (let k = 0; k < 3; k++) t[k] += w * v * x ** k; }
    const det = s[0] * (s[2] * s[4] - s[3] ** 2) - s[1] * (s[1] * s[4] - s[2] * s[3]) + s[2] * (s[1] * s[3] - s[2] ** 2), v = det > 1e-6 ? (t[0] * (s[2] * s[4] - s[3] ** 2) - s[1] * (t[1] * s[4] - t[2] * s[3]) + s[2] * (t[1] * s[3] - t[2] * s[2])) / det : t[0] / s[0];
    const seen = near.filter(q => Math.abs(q[0]) < reach).map(q => q[1]); out.push([m, Math.max(Math.min(...seen), Math.min(Math.max(...seen), v))]);
  }
  return out;
}
const PEDAL = {f: 'var(--green)', p: 'var(--yellow)', b: 'var(--b)', c: 'var(--coast)'}, WORDS = {f: 'Full throttle', p: 'Part throttle', b: 'Braking', c: 'Coasting'};
const pedalAt = (p, i) => (p.map.pedals || '')[Math.floor(i / p.map.outline.length * (p.map.pedals || '').length)];
/** The outline with a colour per piece: speed, or the pedals. The dot marks the place read on the lap chart. */
function map(p, mode, w, h) {
  const points = p.map.outline.map(q => [q[0], q[1]]), fit = fitter(points, w, h, 28, p.rotation || 0), drawn = points.map(fit), n = points.length;
  const speed = p.map.outline.every(q => finite(q[2])) ? p.map.outline.map(q => q[2]) : null, lo = speed && Math.min(...speed), hi = speed && Math.max(...speed);
  const colours = range(n - 1).map(i => {
    if (mode === 'pedals') return PEDAL[pedalAt(p, i)] || 'var(--track)';
    if (!speed) return 'var(--ink)'; const f = Math.round((speed[i] - lo) / (hi - lo || 1) * 10) / 10; return `color-mix(in oklab, var(--quicker) ${Math.round(f * 100)}%, var(--slower))`;
  });
  const c = [sum(drawn.map(q => q[0])) / n, sum(drawn.map(q => q[1])) / n], corners = (p.map.corners || []).map(k => { const [x, y] = fit([k.x, k.y]); return {x, y, label: `${k.number}${k.letter || ''}`}; });
  // The start line, square across the track.
  const [x0, y0] = drawn[0], [x1, y1] = drawn[1], along = Math.hypot(x1 - x0, y1 - y0) || 1, nx = -(y1 - y0) / along * 11, ny = (x1 - x0) / along * 11;
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="${mode === 'pedals' ? 'Pedals' : 'Speed'} around ${esc(p.circuit)}">${colouredTrack(drawn, colours, 9)}${path([[x0 - nx, y0 - ny], [x0 + nx, y0 + ny]], 'var(--ink)', 3)}${cornerTags(drawn, corners, c)}<circle id="spot" r="7" fill="var(--ink)" stroke="var(--card)" stroke-width="3" visibility="hidden" data-at="${drawn.map(q => q.map(v => v.toFixed(1)).join()).join(' ')}"/></svg>`;
}
/** The lap by distance: speed, with the corners (on a phone only those whose number has room), the sectors, the zones and the pedals along it. */
const lap = (p, corners, zones, at) => w => {
  const speeds = p.map.outline.map(q => q[2]), height = 250, left = 36, right = 8, top = 34, bottom = height - 40, hi = Math.ceil(Math.max(...speeds) / 50) * 50, X = m => left + m / p.length * (w - left - right), Y = v => bottom - v / hi * (bottom - top);
  let svg = '', edge = -99; const names = []; for (let v = 0; v <= hi; v += 100) svg += path([[left, Y(v)], [w - right, Y(v)]], 'var(--line)', 1) + text(left - 8, Y(v) + 4, String(v), {anchor: 'end'});
  for (const z of zones) svg += rect(X(z.at), top, X(z.to) - X(z.at), bottom - top, 'var(--a)', 4, 'fill-opacity=".1"');
  p.sectors.forEach((s, i) => { if (i) svg += path([[X(s.from), top - 26], [X(s.from), bottom + 16]], 'var(--muted)', 1, 'stroke-dasharray="3 4" stroke-opacity=".7"'); svg += text((X(s.from) + X(s.to)) / 2, 9, `S${i + 1}`, {anchor: 'middle', weight: 600}); });
  for (const c of corners) { const x = X(c.distance), label = `${c.number}${c.letter || ''}`; svg += path([[x, top], [x, bottom]], 'var(--line)', 1); const near = x - edge < 9 + label.length * 5 && names.at(-1); if (near && w < 600) continue; if (near) { near.label = near.first + '–' + label; near.to = x; edge = x + near.label.length * 2.5; } else { names.push({from: x, to: x, label, first: label}); edge = x; } }
  for (const n of names) svg += text((n.from + n.to) / 2, top - 8, n.label, {anchor: 'middle', weight: 600, fill: 'var(--ink)'});
  const lost = holes(p, at), gone = new Set(lost.flatMap(h => range(h.b - h.a - 1).map(k => h.a + 1 + k))), sure = speeds.map((_, i) => i).filter(i => p.map.filled || !gone.has(i)), drawn = speedLine(sure.map(i => at[i]), sure.map(i => speeds[i]), p.length), read = m => drawn[Math.max(0, Math.min(drawn.length - 1, Math.round((m - drawn[0][0]) / 4)))]?.[1] ?? 0;
  // Dots lead over a hole of 60 m or more: the feed sent nothing there, and a car may have braked in it. A shorter one is drawn through.
  const wide = lost.filter(h => h.to - h.from >= 60 && (p.map.filled || (h.a >= 0 && h.b < at.length))); let from0 = 0;
  for (const h of [...wide, null]) { const part = drawn.filter(([m]) => m >= from0 && (!h || m <= h.from)); if (part.length > 1) svg += path(part.map(([m, v]) => [X(m), Y(v)]), 'var(--ink)', 2); if (h) { svg += p.map.filled ? path(drawn.filter(([m]) => m >= h.from && m <= h.to).map(([m, v]) => [X(m), Y(v)]), 'var(--ink)', 2, 'stroke-dasharray="5 4" data-estimate') : path([[X(h.from), Y(read(h.from))], [X(h.to), Y(read(h.to))]], 'var(--ink)', 2, 'stroke-dasharray="1 6" stroke-linecap="round" stroke-opacity=".6"'); from0 = h.to; } }
  let from = 0; const n = speeds.length; if (p.map.pedals) for (let i = 1; i <= n; i++) if (i === n || pedalAt(p, i) !== pedalAt(p, from)) { const x = X(at[from]); svg += rect(x, bottom + 6, X(i === n ? p.length : at[i]) - x, 9, PEDAL[pedalAt(p, from)] || 'var(--track)', 0); from = i; }
  const step = w < 600 ? 1000 : 500; for (let m = 0; m <= p.length; m += step) svg += text(X(m), height - 6, m ? fixed(m / 1000, 1) + (m + step > p.length ? ' km' : '') : '0', {anchor: 'middle'});
  const near = m => corners.reduce((a, c) => (!a || Math.abs(c.distance - m) < Math.abs(a.distance - m) ? c : a), null);
  return {svg, w, h: height, columns: true, stops: speeds.map((_, i) => { const c = near(at[i]), v = read(at[i]); return {x: X(at[i]), y: Y(v), i, guide: [top, bottom + 16], left, dots: gone.has(i) && !p.map.filled ? [] : [[X(at[i]), Y(v), 'var(--ink)']], html: tipTable(`${fixed(at[i], 0)} m`, [['Speed', gone.has(i) && !p.map.filled ? 'No data' : `${gone.has(i) ? '≈ ' : ''}${fixed(v, 0)} km/h`], ...(c && Math.abs(c.distance - at[i]) < 80 ? [['Turn', `${c.number}${c.letter || ''}`]] : []), ...(WORDS[pedalAt(p, i)] ? [['Pedals', WORDS[pedalAt(p, i)]]] : [])])}; })};
};
let colouring = 'speed';
/** The map's drawing size: smaller on a phone, so its corner numbers stay readable. */
const mapSize = () => (innerWidth < 900 ? [Math.max(260, Math.min(760, innerWidth - 56)), 320] : innerWidth < 1700 ? [620, 420] : [760, 440]);
async function circuit(ctx) {
  const {data, year, params, href, yearParam, go} = ctx, s = await loadSeason(ctx), r = s.rounds.find(x => x.round === Number(params.round)) || s.rounds[0], p = await data.trackDetail(year, r.name, r.locality), next = r.status === 'next';
  const at0 = p ? metres(p) : [], silent = p && !p.map.filled ? holes(p, at0).filter(h => h.to - h.from >= 60) : [], list = (p?.corners?.list || []).map(c => (silent.some(h => c.distance > h.from && c.distance < h.to && p.map.outline.slice(h.a + 1, h.b).some(q => q[2] === c.speed)) ? {...c, speed: null, gear: null, type: ''} : c)), old = p?.borrowed || 0, straights = [...(p?.straights || [])].sort((a, b) => b.length - a.length).slice(0, 8), history = next ? s.next_history : null, weather = next && Date.parse(r.start || r.date) > Date.now() ? s.next_weather : null;
  // The corners either side of a stretch, by distance.
  const between = z => { const before = [...list].reverse().find(c => c.distance <= z.from + 60), after = list.find(c => c.distance >= z.to - 60); return before && after ? `T${before.number} to T${after.number}` : before ? `T${before.number} to line` : `Line to T${after?.number ?? ''}`; };
  // Every circuit of the season, so each figure can say where it stands.
  const others = p ? (await Promise.all(s.rounds.map(x => (x === r ? p : data.trackProfile(year, x.name, x.locality).catch(() => null))))).filter(Boolean) : [], rank = get => { const v = others.map(get).filter(finite), own = get(p); return finite(own) && v.length > 3 ? `${1 + v.filter(x => x > own + 1e-9).length} of ${v.length}` : ''; };
  const holder = p && Object.values(s.drivers).find(d => d.code === p.driver), ranked = (label, get, format) => finite(get(p)) && [label, format(get(p)), rank(get)], degrees = v => fixed(v, 0) + '°';
  const lapFacts = p && [['Fastest lap', clock(p.lap_time), holder ? {html: tag(holder.code, s.driver(holder.id).colour)} : p.driver], ranked('Average', q => q.average_speed, v => `${fixed(v, 0)} km/h`), ranked('Top speed', q => q.top_speed, v => `${fixed(v, 0)} km/h`), ranked('Slowest', q => q.minimum_speed, v => `${fixed(v, 0)} km/h`), ranked('Full throttle', q => q.full_throttle, v => `${fixed(v * 100, 0)}%`), ranked('Braking', q => q.braking, v => `${fixed(v * 100, 0)}%`), ranked('Braking zones', q => q.braking_zones, String), ranked('Gear changes', q => q.gear_changes, String), p.conditions && ['Air, track', `${degrees(p.conditions.air)}, ${degrees(p.conditions.track)}`]];
  const trackFacts = p && [ranked('Length', q => q.length, v => `${fixed(v / 1000, 3)} km`), ranked('Corners', q => q.corners.total, String), ['Slow, medium, fast', [p.corners.slow, p.corners.medium, p.corners.fast].join(', ')], ranked('Pit loss', q => q.pit_loss?.normal, v => `${fixed(v, 1)} s`), p.pit_loss && [`Under ${trackFlag('VSC')}`, `${fixed(p.pit_loss.vsc, 1)} s`], p.pit_loss && [`Under ${trackFlag('SC')}`, `${fixed(p.pit_loss.sc, 1)} s`], p.compounds?.length && ['Tyres', p.compounds.join(' ')]];
  // A value as a list has it: where it stands among the season's circuits comes after it, small.
  const listed = items => items.filter(Boolean).map(([label, value, note]) => (note?.html ? [label, `${value} ${note.html}`] : [label, value, note])), facts = races => factLists([['Lap', listed(lapFacts)], ['Track', listed(trackFacts)], ...(races?.length ? [['Races', listed(races)]] : [])]);
  let size = mapSize(); const zones = p?.official?.zones || [], drs = p?.official?.kind === 'drs', zoned = zones.filter(z => finite(z.at) && finite(z.to) && z.to > z.at), speedy = p?.map.outline.every(q => finite(q[2]));
  const key = () => (colouring === 'pedals' ? legend([['Full', 'var(--green)'], ['Part', 'var(--yellow)'], ['Brake', 'var(--b)'], ['Coast', 'var(--coast)']]) : legend([['Slow', 'var(--slower)'], ['Fast', 'var(--quicker)']]));
  const HISTORY = '<div id="history" class="grid" style="grid-column:1/-1"></div>', html = !p ? `<div class="grid"><section class="card"><div class="wait"><p><b>No profile yet</b></p>${r.status === 'done' ? '' : '<p class="mu">It appears after qualifying.</p>'}</div></section>${HISTORY}</div>` : `<div class="grid">
    ${card('Map' + (old ? ` <small>${old}</small>` : ''), `<div id="map">${map(p, p.map.pedals ? colouring : 'speed', ...size)}</div>`, {right: `<div class="note"><span id="key">${key()}</span>${p.map.pedals ? segmented('colour', [['speed', 'Speed'], ['pedals', 'Pedals']], colouring) : ''}</div>`, cls: 's8 full circuit-map'})}
    <div class="col s4 full" id="beside">${card('Sectors', table([{label: 'Sector', w: 50, cls: 'l'}, {label: 'Time', w: 60, cls: 'b'}, {label: 'Lap', w: 44}, {label: 'km/h', w: 48}, {label: 'Turns', w: 44}], p.sectors.map((z, i) => [i + 1, fixed(z.time), fixed(z.time / p.lap_time * 100, 0) + '%', fixed(z.average_speed, 0), list.filter(c => c.distance >= z.from && c.distance < z.to).length]), {row: 26}))}
    ${card('Full throttle', table([{label: 'Section', w: 90, cls: 'l'}, {label: 'Metres', w: 56, cls: 'b'}, {label: 'In', w: 44}, {label: 'Top', w: 44}], straights.map(z => [between(z), fixed(z.length, 0), fixed(z.entry_speed, 0), fixed(z.top_speed, 0)]), {row: 26}))}
    ${zones.length ? card(drs ? 'DRS zones' : 'Straight mode zones', (cols => table(cols.map(c => c[0]), zones.map(z => cols.map(c => c[1](z))), {row: 26}))([[{label: 'Zone', w: 40, cls: 'l b'}, z => esc(z.zone ?? z.number ?? '')], [{label: 'Starts', w: 150, cls: 'l'}, z => esc((z.normal?.text || z.text || '').replace(/(\d)m\b/g, '$1 m').replace(/\bTurn (?=\d)/g, 'T').replace(' / ', ', '))], [{label: 'Metres', w: 48, cls: 'b'}, z => fixed(z.length, 0)], [{label: 'Top', w: 38}, z => fixed(z.top_speed, 0)]].filter(c => zones.some(z => c[1](z))))) : ''}</div>
    ${card('', `<div id="about">${facts()}</div>`)}
    ${speedy ? card('<span id="lap-title">Lap</span>', '<div id="lap" class="lap-trace"></div>', {right: zoned.length ? legend([[drs ? 'DRS zone' : 'Straight mode', 'color-mix(in srgb, var(--a) 40%, var(--card))']]) : ''}) : ''}
    ${list.length ? card('Corners', table([{label: 'Turn', w: 94, cls: 'l'}, ...list.map(c => ({label: `${c.number}${c.letter || ''}`, w: 60, cls: 'c'}))], [['<b>Speed, km/h</b>', ...heatColumn(list, c => c.speed, v => fixed(v, 0), {high: true, best: 'h9', blank: () => '<span class="none said" title="No car data through this corner">–</span>'})], ['<b>Gear</b>', ...heatColumn(list, c => c.gear, v => String(v), {high: true, best: 'h9'})], ['<span class="mu">Type</span>', ...list.map(c => `<span class="mu">${esc(c.type ? c.type[0].toUpperCase() + c.type.slice(1) : '')}</span>`)], ['<span class="mu">Distance, m</span>', ...list.map(c => `<span class="mu">${fixed(c.distance, 0)}</span>`)]], {row: 28})) : ''}
    ${card('Sessions, your time', table([{label: 'Session', w: 100, cls: 'l b'}, {label: 'Starts', w: 120}], r.sessions.map(x => [esc(x.name), dateTime(x.start)]), {row: 26}), {cls: weather?.length ? 's6 full' : 's4 full'})}
    ${weather?.length ? card('Forecast', table([{label: 'Day', w: 66, cls: 'l'}, {label: '<span class="sr">Sky</span>', w: 28}, {label: 'High', w: 42}, {label: 'Low', w: 42}, {label: 'Rain', w: 44}, {label: 'Wind', w: 44}], weather.map(x => [date(x.date), SKY(x.code), fixed(x.max, 0) + '°', fixed(x.min, 0) + '°', fixed(x.rain, 0) + '%', fixed(x.wind, 0)]), {row: 26}), {cls: 's6 full'}) : ''}<div id="most"></div>${HISTORY}</div>`;
  let activeTrace;
  return {leave() { activeTrace?.close(); }, title: place(r), heading: `${flag(r, 30)}${esc(place(r))}`, round: r.round, right: `<a class="btn float" href="${href('tracks', '', yearParam)}">All circuits</a>${r.status === 'done' ? `<a class="btn float" href="${href('laps', '', {...yearParam, round: r.round})}">Laps</a><a class="btn float" href="${href('telemetry', '', {...yearParam, round: r.round})}">Telemetry</a>` : ''}`, html, async mount(root) {
    root.addEventListener('choose', e => { if (e.detail.name === 'colour') { colouring = e.detail.value; press(e); $('#map', root).innerHTML = map(p, colouring, ...size); $('#key', root).innerHTML = key(); listen(); } });
    // The map is as tall as the cards beside it.
    const beside = $('#beside', root), own0 = $('#map', root); if (beside && innerWidth >= 900 && Math.abs(beside.getBoundingClientRect().top - own0.closest('.card').getBoundingClientRect().top) < 4) { size = [own0.clientWidth, Math.max(320, Math.round(beside.getBoundingClientRect().height) - 80)]; own0.innerHTML = map(p, p.map.pedals ? colouring : 'speed', ...size); }
    // Reading the lap chart moves a dot around the map.
    const at = p ? metres(p) : [];
    let show = () => {}, spot, points, last;
    const dot = i => {
      if (!spot || i === last) return;
      last = i;
      spot.setAttribute('visibility', i >= 0 ? 'visible' : 'hidden');
      if (i >= 0) {
        const [x, y] = points[i];
        spot.setAttribute('cx', x); spot.setAttribute('cy', y);
      }
    };
    const listen = () => {
      spot = $('#spot', root); last = undefined;
      if (!spot) return;
      points = spot.dataset.at.split(' ').map(q => q.split(',').map(Number));
      if (speedy) readTrack($('#map svg', root), points, i => show(i));
    };
    listen();
    // The lap itself, on the chart the Telemetry page uses. Where its telemetry is not published, the speed kept with the map stands in.
    const own = async () => {
      if (!speedy) return; const engine = Promise.all([import('./telemetry.js'), import('../traces.js'), import('../lap-colours.js')]), from = old || year, code = p.driver, driver = Object.values(s.drivers).find(d => d.code === code), [s1, s2, s3] = p.sectors?.map(z => z.time) || [];
      const names = [r.name, ...(await data.events(from).catch(() => [])).filter(e => e.round === r.round && !old).map(e => e.name)]; let raw = null; for (const name of new Set(names)) raw ||= await data.lapOfTime({year: from, name, sessionName: 'Qualifying', code, time: p.lap_time}).catch(() => null);
      // The lap chart's own code comes only here: the page is drawn without it.
      const [{loadTraces, placeCorners}, {traceChart, STEPS}, {setLaps}] = await engine, box = $('#lap', root); if (!box?.isConnected) return; $('#lap-title', root).textContent = 'Fastest lap';
      const {ready, grid} = raw ? await loadTraces([{driver: {code}, lap: {lap: raw.lap, time: p.lap_time, s1, s2, s3}, year: from}], async () => raw) : {ready: []};
      if (!box.isConnected) return;
      if (!ready.length) { $('#lap-title', root).textContent = 'Lap, km/h'; const chart = plot(box, 'Speed through the lap by distance', lap(p, list, zoned, at), {onStop: stop => dot(stop ? stop.i : -1)}); show = i => chart.show(i); return; }
      setLaps([{key: code, colour: driver ? teamHex(from, driver.team) : '#8b8b93'}]);
      const trace = traceChart(box, ready, {grid, corners: placeCorners(grid, null, p), zones: zoned.map(z => [z.at / p.length, z.to / p.length]), memory: `track-${from}-${r.round}`, label: `Fastest lap, ${p.circuit}`, heading: place(r), note: String(from), onMove: i => dot(i < 0 ? -1 : at.reduce((best, m, j) => (Math.abs(m - i / STEPS * p.length) < Math.abs(at[best] - i / STEPS * p.length) ? j : best), 0))});
      activeTrace = trace;
      show = i => trace.read(i < 0 ? -1 : Math.round(at[i] / p.length * STEPS));
    };
    void own();
    const [past, about] = await Promise.all([circuitHistory(data, s, r).catch(() => null), circuitFacts(r).catch(() => null)]), box = $('#history', root); if (!box?.isConnected) return;
    const standing = key => { const v = past.rank(key); return v ? `${v[0]} of ${v[1]}` : ''; }, m = past?.mine, person = (x, id) => { const d = x.drivers[id]; return d ? {number: d.number, code: d.code, family: d.family, colour: teamHex(x.year, x.r.race.find(y => y.driver === id)?.team || d.team)} : null; }, name = (x, id) => { const d = person(x, id); return d ? driverCell(d.number, d.colour, d.family) : ''; };
    const most = pick => { const count = new Map(), who = new Map(); for (const x of past.races) for (const id of pick(x.r)) { count.set(id, (count.get(id) || 0) + 1); if (!who.has(id)) who.set(id, person(x, id)); } const top = [...count].filter(([id]) => who.get(id)).sort((x, y) => y[1] - x[1]).slice(0, 5); return top.map(([id, n]) => [tag(who.get(id).code || who.get(id).family.slice(0, 3).toUpperCase(), who.get(id).colour), n, n / top[0][1], drawn(who.get(id).colour)]); };
    const races = [history?.first ? ['First race', String(history.first), `${history.held} held`] : about?.firstgp && ['First Grand Prix', String(about.firstgp)], about?.opened && ['Opened', String(about.opened)], finite(about?.altitude) && ['Altitude', `${about.altitude} m`], m && ['Won from pole', fixed(m.pole, 0) + '%', standing('pole')], m && ['Won from front row', fixed(m.front, 0) + '%', standing('front')], m && finite(m.gained) && ['Places changed', fixed(m.gained, 1), standing('gained')], m && finite(m.out) && ['Not classified', fixed(m.out, 0) + '%', standing('out')]].filter(Boolean), here = $('#about', root);
    if (here) { if (races.length) here.innerHTML = facts(races); }
    const third = (x, n) => { const y = x.r.race.find(z => z.position === n), d = y && person(x, y.driver); return d ? tag(d.code || d.family.slice(0, 3).toUpperCase(), d.colour) : ''; }, margin = x => { const y = x.r.race.find(z => z.position === 2); return y ? esc(finishGap(x.r.race, y) || '') : ''; };
    const slot = $('#most', root), mostHere = past ? card('Most here since 2018', leaders([['Wins', q => q.race.filter(x => x.position === 1).map(x => x.driver)], ['Poles', q => (q.qualifying || []).filter(x => x.position === 1).map(x => x.driver)], ['Podiums', q => q.race.filter(x => x.position && x.position < 4).map(x => x.driver)], ['Fastest laps', q => q.race.filter(x => x.fastest_lap_rank === 1).map(x => x.driver)]].map(([label, pick]) => [label, most(pick)])), {cls: slot ? `${weather?.length ? '' : 's8'} full most-here` : 's4 full'}) : '';
    if (slot) { if (mostHere) slot.outerHTML = mostHere; else slot.remove(); }
    box.innerHTML = `${!here && facts.length ? card('Races', stats(facts)) : ''}${past ? (slot ? '' : mostHere) + card('Races since 2018', table([{label: 'Year', w: 50, cls: 'l'}, {label: 'Winner', w: 130, cls: 'l'}, {label: 'Grid', w: 38, cls: 'c'}, {label: 'P2', w: 54, cls: 'c'}, {label: 'P3', w: 54, cls: 'c'}, {label: 'Margin', w: 70}, {label: 'Pole', w: 146, cls: 'l gap-left'}, {label: 'Pole lap', w: 74}, {label: 'Fastest lap', w: 74, cls: 'c'}, {label: 'DNFs', w: 54, cls: 'c'}], past.races.map(x => { const w = x.r.race.find(y => y.position === 1), pole = (x.r.qualifying || []).find(y => y.position === 1), quick = x.r.race.find(y => y.fastest_lap_rank === 1), q = quick && person(x, quick.driver); return [x.year, w ? name(x, w.driver) : '', w?.grid || (w ? 'Pit' : ''), third(x, 2), third(x, 3), margin(x), pole ? name(x, pole.driver) : '', pole ? clock(pole.q3 || pole.q2 || pole.q1) : '', q ? tag(q.code || q.family.slice(0, 3).toUpperCase(), q.colour) : '', x.r.race.filter(y => /^R|^D/.test(y.position_text)).length || '0']; }), {row: 30, sort: false}), {cls: slot ? '' : 's8 full'}) : ''}`;
  }};
}
let mode = 'value', listed = 'maps';
async function all(ctx) {
  const {data, year, href, yearParam} = ctx, s = await loadSeason(ctx), found = await Promise.all(s.rounds.map(r => data.trackProfile(year, r.name, r.locality).catch(() => null))), every = s.rounds.map((r, i) => ({r, p: found[i]})), rows = every.filter(x => x.p), to = r => href('tracks', '', {...yearParam, round: r.round});
  const cols = [['Length, km', p => p.length / 1000, 3, 1], ['Average km/h', p => p.average_speed, 0, 1], ['Top km/h', p => p.top_speed, 0, 1], ['Slowest km/h', p => p.minimum_speed, 0, 1], ['Full throttle, %', p => p.full_throttle * 100, 0, 1], ['Braking, %', p => p.braking * 100, 0, 1], ['Braking zones', p => p.braking_zones, 0, 1], ['Gear changes', p => p.gear_changes, 0, 1], ['Corners', p => p.corners.total, 0, 1], ['Slow', p => p.corners.slow, 0, 1], ['Medium', p => p.corners.medium, 0, 1], ['Fast', p => p.corners.fast, 0, 1], ['Pit loss, s', p => p.pit_loss?.normal, 1, 1], ['Under VSC', p => p.pit_loss?.vsc, 1, 1], ['Under SC', p => p.pit_loss?.sc, 1, 1], ['Track °C', p => p.conditions?.track, 0, 1]];
  const draw = () => { const made = cols.map(([, get, digits]) => { const v = rows.map(x => get(x.p)); if (mode === 'value') return heatColumn(rows.map((_, i) => v[i]), x => x, x => fixed(x, digits), {high: true}); return heatColumn(v.map(x => (finite(x) ? 1 + v.filter(y => finite(y) && y > x + 1e-9).length : null)), x => x, String); });
    return table([{label: '', w: 30, cls: 'mu'}, {label: 'Circuit', w: 130, cls: 'l'}, {label: 'Fastest lap', w: 104, cls: 'l'}, ...cols.map(([l]) => ({label: l, w: 51, cls: 'c'})), {label: 'Tyres', w: 74, cls: 'mu'}], rows.map(({r, p}, i) => { const d = Object.values(s.drivers).find(x => x.code === p.driver); return [r.round, `<span class="who">${flag(r)}<b>${esc(place(r))}</b></span>`, `<span class="who">${d ? tag(d.code, s.driver(d.id).colour) : ''}${clock(p.lap_time)}</span>`, ...made.map(m => m[i]), (p.compounds || []).join(' ')]; }), {row: 26, cls: 'wrap all', attrs: rows.map(x => `data-go="${to(x.r)}"`)}); };
  return {title: 'Tracks', heading: 'Circuits', bar: rows.length ? segmented('listed', [['maps', 'Circuits'], ['table', 'Compared']], listed) : '', html: rows.length ? `<div class="grid">${listed === 'maps' ? `<div class="circuits">${every.map(({r, p}) => { const w = winner(r), d = w && s.driver(w.driver); return `<a href="${to(r)}"><header><span class="mu">${r.round}</span>${flag(r, 20)}<b>${esc(place(r))}</b>${d ? tag(d.code, teamHex(year, w.team)) : `<time>${date(r.date)}</time>`}</header>${p?.map?.outline ? outline(p.map.outline, 190, 112, {rotation: p.rotation || 0, width: 3, stroke: r.status === 'next' ? 'var(--a)' : 'var(--ink)'}) : '<svg viewBox="0 0 190 112"></svg>'}<dl>${p ? [['Km', fixed(p.length / 1000, 3)], ['Lap', clock(p.lap_time)], ['Top', fixed(p.top_speed, 0) + ' km/h'], ['Turns', String(p.corners.total)]].map(([l, v]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join('') : ''}</dl></a>`; }).join('')}</div>` : card('Compared', draw(), {right: segmented('mode', [['value', 'Value'], ['rank', 'Rank']], mode)})}</div>` : '<section class="card"><div class="wait"><p><b>No profiles for this season</b></p></div></section>', mount(root) { root.addEventListener('choose', e => { if (e.detail.name === 'listed') { listed = e.detail.value; void ctx.go({}, {replace: true}); } if (e.detail.name === 'mode') { mode = e.detail.value; press(e); $('.all', root).closest('.scroll').outerHTML = draw(); } }); }};
}
