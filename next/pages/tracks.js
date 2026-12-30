// Tracks: every circuit of the season; pressing one opens it.
import {$, $$, teamAlways, bar, tyre, card, segmented, table, cell, heatColumn, heatStep, flag, place, esc, fixed, finite, stats, clock, legend, dateTime, date, driverCell, trackFlag, range, sum, teamHex, picker, tag, icon, leaders, drawn, press} from '../core.js';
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
/** Where one circuit stands among the others: a line a figure, a dot a circuit, this one lit with its value. rows: [{name, of: [[circuit, value, whether it is this one]], say}]. */
const among = rows => w => {
  const ROW = 45, stops = []; let svg = '';
  rows.forEach((row, i) => {
    const y = i * ROW + 31, v = row.of.filter(q => finite(q[1])), lo = Math.min(...v.map(q => q[1])), hi = Math.max(...v.map(q => q[1])), X = n => 7 + (n - lo) / (hi - lo || 1) * (w - 14), own = v.find(q => q[2]), rank = 1 + v.filter(q => q[1] > own[1] + 1e-9).length, high = v.find(q => q[1] === hi), low = v.find(q => q[1] === lo);
    svg += text(0, y - 14, row.name, {size: 12.5}) + text(w, y - 14, row.say(own[1]), {size: 14, weight: 600, anchor: 'end', fill: 'var(--ink)'}) + rect(0, y - 2, w, 4, 'var(--track)', 2);
    for (const q of v) if (!q[2]) svg += `<circle cx="${X(q[1]).toFixed(1)}" cy="${y}" r="4" fill="var(--muted)" fill-opacity=".5"/>`;
    svg += `<circle cx="${X(own[1]).toFixed(1)}" cy="${y}" r="7" fill="var(--a)" stroke="var(--card)" stroke-width="2.5"/>`;
    stops.push({x: X(own[1]), y, band: [0, y - 31, w, ROW - 1], near: v.map(q => [X(q[1]), y, q[0], [[row.name, row.say(q[1])]], q[2] ? 'var(--a)' : 'var(--muted)']), html: tipTable(row.name, [[own[0], `${row.say(own[1])}, ${rank} of ${v.length}`], ...(rank > 1 ? [[high[0], row.say(hi)]] : []), ...(rank < v.length ? [[low[0], row.say(lo)]] : [])])});
  });
  return {svg, w, h: rows.length * ROW, stops, rows: true};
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
  const circuitsNow = p ? (await Promise.all(s.rounds.map(async x => [x, x === r ? p : await data.trackProfile(year, x.name, x.locality).catch(() => null)]))).filter(q => q[1]) : [];
  const holder = p && Object.values(s.drivers).find(d => d.code === p.driver), whole = v => `${fixed(v, 0)} km/h`, share = v => `${fixed(v * 100, 0)}%`;
  /** The figures that say what kind of circuit it is, each against all of the season's. */
  const kinds = p && [
    ['Speed', [['Average', q => q.average_speed, whole], ['Top speed', q => q.top_speed, whole], ['Slowest corner', q => q.minimum_speed, whole], ['Full throttle', q => q.full_throttle, share], ['Braking', q => q.braking, share]]],
    ['Track', [['Length', q => q.length, v => `${fixed(v / 1000, 3)} km`], ['Corners', q => q.corners.total, String], ['Braking zones', q => q.braking_zones, String], ['Gear changes', q => q.gear_changes, String], ['Pit loss', q => q.pit_loss?.normal, v => `${fixed(v, 1)} s`]]]
  ].map(([title, rows]) => [title, rows.map(([name, get, say]) => ({name, say, of: circuitsNow.map(([x, q]) => [place(x), get(q), q === p])})).filter(row => finite(row.of.find(q => q[2])?.[1]))]);
  // The lap by what the driver did, in time: full throttle and braking as counted for the lines below, the rest split as the map has it.
  const spent = p?.map.pedals && (() => { const t = {f: 0, p: 0, b: 0, c: 0}; p.map.outline.forEach((q, i) => { const k = pedalAt(p, i); if (k in t && q[2] > 0) t[k] += (((at0[i + 1] ?? p.length) - at0[i]) / q[2]); }); const all = sum(Object.values(t)); if (!all) return null; const rest = 1 - p.full_throttle - p.braking, of = {f: p.full_throttle, b: p.braking, p: rest * t.p / (t.p + t.c || 1), c: rest * t.c / (t.p + t.c || 1)}; return ['f', 'p', 'b', 'c'].map(k => [WORDS[k].replace(' throttle', '').replace('Braking', 'Brake').replace('Coasting', 'Coast'), of[k], PEDAL[k]]); })();
  const stretch = (from, to) => `data-from="${Math.round(from)}" data-to="${Math.round(to)}"`, longest = Math.max(1, ...straights.map(z => z.length), ...(p?.official?.zones || []).map(z => z.length || 0));
  const run = (z, name, title) => `<li ${stretch(z.from ?? z.at ?? z.normal?.at, z.to)}${title ? ` title="${esc(title)}"` : ''}><span>${esc(name)}</span>${bar(z.length / longest, 'var(--a)')}<b>${fixed(z.length, 0)} m</b><span class="mu">${fixed(z.top_speed, 0)}</span></li>`;
  /** What is only a fact, in one row. */
  const small = (more = []) => stats([p.compounds?.length && ['Tyres', `<span class="compounds">${p.compounds.map((k, i, a) => `${tyre(['SOFT', 'MEDIUM', 'HARD'][a.length - 1 - i], '', 18)}${esc(k)}`).join(' ')}</span>`], p.conditions && ['Air, track', `${fixed(p.conditions.air, 0)}°, ${fixed(p.conditions.track, 0)}°`], p.pit_loss && [`Pit loss under ${trackFlag('VSC')}`, `${fixed(p.pit_loss.vsc, 1)} s`], p.pit_loss && [`Pit loss under ${trackFlag('SC')}`, `${fixed(p.pit_loss.sc, 1)} s`], ...more].filter(Boolean));
  let size = mapSize(); const zones = p?.official?.zones || [], drs = p?.official?.kind === 'drs', zoned = zones.filter(z => finite(z.at) && finite(z.to) && z.to > z.at), speedy = p?.map.outline.every(q => finite(q[2]));
  const key = () => (colouring === 'pedals' ? legend([['Full', 'var(--green)'], ['Part', 'var(--yellow)'], ['Brake', 'var(--b)'], ['Coast', 'var(--coast)']]) : legend([['Slow', 'var(--slower)'], ['Fast', 'var(--quicker)']]));
  const HISTORY = '<div id="history" class="grid" style="grid-column:1/-1"></div>', html = !p ? `<div class="grid"><section class="card"><div class="wait"><p><b>No profile yet</b></p>${r.status === 'done' ? '' : '<p class="mu">It appears after qualifying.</p>'}</div></section>${HISTORY}</div>` : `<div class="grid">
    ${card('Map' + (old ? ` <small>${old}</small>` : ''), `<div id="map">${map(p, p.map.pedals ? colouring : 'speed', ...size)}</div>`, {right: `<div class="note"><span id="key">${key()}</span>${p.map.pedals ? segmented('colour', [['speed', 'Speed'], ['pedals', 'Pedals']], colouring) : ''}</div>`, cls: 's8 full circuit-map'})}
    ${card('Fastest lap', `<div class="lap-card"><div class="lap-head"><strong>${clock(p.lap_time)}</strong>${holder ? driverCell(holder.number, s.driver(holder.id).colour, holder.family) : `<b>${esc(p.driver || '')}</b>`}</div>
      ${p.sectors ? `<section><h3>Sectors</h3><div class="parts">${p.sectors.map((z, i) => `<div ${stretch(z.from, z.to)} style="flex:${z.time}"><span class="mu">S${i + 1}</span><b>${fixed(z.time)}</b><small class="mu">${fixed(z.average_speed, 0)} km/h</small></div>`).join('')}</div></section>` : ''}
      ${spent ? `<section><h3>Pedals</h3><div class="spent">${spent.filter(q => q[1] > .004).map(q => `<i style="flex:${q[1].toFixed(3)};background:${q[2]}"></i>`).join('')}</div><div class="legend">${spent.map(q => `<span><i style="background:${q[2]}"></i>${q[0]} <b>${share(q[1])}</b></span>`).join('')}</div></section>` : ''}
      ${straights.length ? `<section><h3>Full throttle<small>Top, km/h</small></h3><ol class="runs">${straights.slice(0, 5).map(z => run(z, between(z))).join('')}</ol></section>` : ''}
      ${zones.some(z => finite(z.length)) ? `<section><h3>${drs ? 'DRS' : 'Straight mode'}</h3><ol class="runs">${zones.filter(z => finite(z.length)).map(z => run(z, `${z.zone ?? z.number ?? ''}, ${(z.normal?.text || z.text || '').replace(/(\d)m\b/g, '$1 m').replace(/\bTurn (?=\d)/g, 'T').replace(' / ', ', ').replace(/^E/, 'e')}`)).join('')}</ol></section>` : ''}</div>`, {cls: 's4 full', id: 'beside'})}
    ${card('Against the other circuits', `<div class="kinds">${kinds.map(([title], i) => `<section><h3>${title}</h3><div data-kind="${i}"></div></section>`).join('')}<section id="races-here"><h3>Races</h3><div data-kind="races"></div></section></div><div id="about">${small()}</div>`)}
    ${speedy ? card('<span id="lap-title">Lap</span>', '<div id="lap" class="lap-trace"></div>', {right: zoned.length ? legend([[drs ? 'DRS zone' : 'Straight mode', 'color-mix(in srgb, var(--a) 40%, var(--card))']]) : ''}) : ''}
    ${list.length ? card('Corners', table([{label: 'Turn', w: 94, cls: 'l'}, ...list.map(c => ({label: `${c.number}${c.letter || ''}`, w: 60, cls: 'c'}))], [['<b>Speed, km/h</b>', ...heatColumn(list, c => c.speed, v => fixed(v, 0), {high: true, best: 'h9', blank: () => '<span class="none said" title="No car data through this corner">–</span>'})], ['<b>Gear</b>', ...heatColumn(list, c => c.gear, v => String(v), {high: true, best: 'h9'})], ['<span class="mu">Type</span>', ...list.map(c => `<span class="mu">${esc(c.type ? c.type[0].toUpperCase() + c.type.slice(1) : '')}</span>`)], ['<span class="mu">Distance, m</span>', ...list.map(c => `<span class="mu">${fixed(c.distance, 0)}</span>`)]], {row: 28}), {right: `<span class="mu">${p.corners.slow} slow, ${p.corners.medium} medium, ${p.corners.fast} fast</span>`}) : ''}
    ${card('Sessions, your time', table([{label: 'Session', w: 100, cls: 'l b'}, {label: 'Starts', w: 120}], r.sessions.map(x => [esc(x.name), dateTime(x.start)]), {row: 26}), {cls: weather?.length ? 's6 full' : 's4 full'})}
    ${weather?.length ? card('Forecast', table([{label: 'Day', w: 66, cls: 'l'}, {label: '<span class="sr">Sky</span>', w: 28}, {label: 'High', w: 42}, {label: 'Low', w: 42}, {label: 'Rain', w: 44}, {label: 'Wind', w: 44}], weather.map(x => [date(x.date), SKY(x.code), fixed(x.max, 0) + '°', fixed(x.min, 0) + '°', fixed(x.rain, 0) + '%', fixed(x.wind, 0)]), {row: 26}), {cls: 's6 full'}) : ''}<div id="most"></div>${HISTORY}</div>`;
  let activeTrace;
  return {leave() { activeTrace?.close(); }, title: place(r), heading: `${flag(r, 30)}${esc(place(r))}`, round: r.round, right: `<a class="btn float" href="${href('tracks', '', yearParam)}">All circuits</a>${r.status === 'done' ? `<a class="btn float" href="${href('laps', '', {...yearParam, round: r.round})}">Laps</a><a class="btn float" href="${href('telemetry', '', {...yearParam, round: r.round})}">Telemetry</a>` : ''}`, html, async mount(root) {
    root.addEventListener('choose', e => { if (e.detail.name === 'colour') { colouring = e.detail.value; press(e); $('#map', root).innerHTML = map(p, colouring, ...size); $('#key', root).innerHTML = key(); listen(); } });
    // The map is as tall as the cards beside it.
    const beside = $('#beside', root), own0 = $('#map', root); if (beside && innerWidth >= 900 && Math.abs(beside.getBoundingClientRect().top - own0.closest('.card').getBoundingClientRect().top) < 4) { size = [own0.clientWidth, Math.max(360, Math.round($('.lap-card', beside).getBoundingClientRect().height))]; own0.innerHTML = map(p, p.map.pedals ? colouring : 'speed', ...size); }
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
    // A sector, a straight or a zone pointed at is lit on the map.
    const lit = e => {
      const from = e.target.closest?.('[data-from]'), svg = $('#map svg', root); svg?.querySelector('.lit')?.remove(); $$('[data-from]', root).forEach(x => x.classList.toggle('read', x === from)); if (!from || !svg || !points) return;
      const [a, b] = [Number(from.dataset.from), Number(from.dataset.to)], inside = m => (b >= a ? m >= a && m <= b : m >= a || m <= b), first = at.findIndex((m, i) => inside(m) && !inside(at[(i + at.length - 1) % at.length])), way = []; for (let i = 0, k = Math.max(0, first); i < at.length && inside(at[k]); i++, k = (k + 1) % at.length) way.push(points[k]);
      if (way.length > 1) $('#spot', root).insertAdjacentHTML('beforebegin', path(way, 'var(--ink)', 5).replace('<path', '<path class="lit"'));
    };
    const besideCard = $('#beside', root); besideCard?.addEventListener('pointerover', lit); besideCard?.addEventListener('pointerleave', lit);
    kinds?.forEach(([title, rows], i) => plot($(`[data-kind="${i}"]`, root), `${title}: ${place(r)} against the season's other circuits`, among(rows)));
    // The lap itself, on the chart the Telemetry page uses. Where its telemetry is not published, the speed kept with the map stands in.
    const own = async () => {
      if (!speedy) return; const engine = Promise.all([import('./telemetry.js'), import('../traces.js'), import('../lap-colours.js')]), from = old || year, code = p.driver, driver = Object.values(s.drivers).find(d => d.code === code), [s1, s2, s3] = p.sectors?.map(z => z.time) || [];
      const names = [r.name, ...(await data.events(from).catch(() => [])).filter(e => e.round === r.round && !old).map(e => e.name)]; let raw = null; for (const name of new Set(names)) raw ||= await data.lapOfTime({year: from, name, sessionName: 'Qualifying', code, time: p.lap_time}).catch(() => null);
      // The lap chart's own code comes only here: the page is drawn without it.
      const [{loadTraces, placeCorners}, {traceChart, STEPS}, {setLaps}] = await engine, box = $('#lap', root); if (!box?.isConnected) return; $('#lap-title', root).textContent = 'Lap by distance';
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
    const m = past?.mine, person = (x, id) => { const d = x.drivers[id]; return d ? {number: d.number, code: d.code, family: d.family, colour: teamAlways(x.r.race.find(y => y.driver === id)?.team || d.team, '#8b8b93')} : null; }, name = (x, id) => { const d = person(x, id); return d ? driverCell(d.number, d.colour, d.family) : ''; };
    const most = pick => { const count = new Map(), who = new Map(); for (const x of past.races) for (const id of pick(x.r)) { count.set(id, (count.get(id) || 0) + 1); if (!who.has(id)) who.set(id, person(x, id)); } const top = [...count].filter(([id]) => who.get(id)).sort((x, y) => y[1] - x[1]).slice(0, 5); return top.map(([id, n]) => [tag(who.get(id).code || who.get(id).family.slice(0, 3).toUpperCase(), who.get(id).colour), n, n / top[0][1], drawn(who.get(id).colour)]); };
    const races = [history?.first ? ['First race', String(history.first), `${history.held} held`] : about?.firstgp && ['First Grand Prix', String(about.firstgp)], about?.opened && ['Opened', String(about.opened)], finite(about?.altitude) && ['Altitude', `${about.altitude} m`], ].filter(Boolean), here = $('#about', root);
    if (here) { here.innerHTML = small(races); }
    const slotRaces = $('#races-here', root), history4 = past && m ? [['Won from pole', 'pole', v => `${fixed(v, 0)}%`], ['Won from front row', 'front', v => `${fixed(v, 0)}%`], ['Places changed', 'gained', v => fixed(v, 1)], ['Not classified', 'out', v => `${fixed(v, 0)}%`]].map(([name, key, say]) => ({name, say, of: past.every(key).map(([x, v, own]) => [place(x), v, own])})).filter(row => finite(row.of.find(q => q[2])?.[1])) : [];
    if (slotRaces) { if (history4.length) plot($('[data-kind=races]', slotRaces), `Races: ${place(r)} against every circuit since 2018`, among(history4)); else slotRaces.remove(); }
    const third = (x, n) => { const y = x.r.race.find(z => z.position === n), d = y && person(x, y.driver); return d ? tag(d.code || d.family.slice(0, 3).toUpperCase(), d.colour) : ''; }, margin = x => { const y = x.r.race.find(z => z.position === 2); return y ? esc(finishGap(x.r.race, y) || '') : ''; };
    const slot = $('#most', root), mostHere = past ? card('Most here since 2018', leaders([['Wins', q => q.race.filter(x => x.position === 1).map(x => x.driver)], ['Poles', q => (q.qualifying || []).filter(x => x.position === 1).map(x => x.driver)], ['Podiums', q => q.race.filter(x => x.position && x.position < 4).map(x => x.driver)], ['Fastest laps', q => q.race.filter(x => x.fastest_lap_rank === 1).map(x => x.driver)]].map(([label, pick]) => [label, most(pick)])), {cls: slot ? `${weather?.length ? '' : 's8'} full most-here` : 's4 full'}) : '';
    if (slot) { if (mostHere) slot.outerHTML = mostHere; else slot.remove(); }
    box.innerHTML = `${!here && races.length ? card('Races', stats(races)) : ''}${past ? (slot ? '' : mostHere) + card('Races since 2018', table([{label: 'Year', w: 50, cls: 'l'}, {label: 'Winner', w: 130, cls: 'l'}, {label: 'Grid', w: 38, cls: 'c'}, {label: 'P2', w: 54, cls: 'c'}, {label: 'P3', w: 54, cls: 'c'}, {label: 'Margin', w: 70}, {label: 'Pole', w: 146, cls: 'l gap-left'}, {label: 'Pole lap', w: 74}, {label: 'Fastest lap', w: 74, cls: 'c'}, {label: 'DNFs', w: 54, cls: 'c'}], past.races.map(x => { const w = x.r.race.find(y => y.position === 1), pole = (x.r.qualifying || []).find(y => y.position === 1), quick = x.r.race.find(y => y.fastest_lap_rank === 1), q = quick && person(x, quick.driver); return [x.year, w ? name(x, w.driver) : '', w?.grid || (w ? 'Pit' : ''), third(x, 2), third(x, 3), margin(x), pole ? name(x, pole.driver) : '', pole ? clock(pole.q3 || pole.q2 || pole.q1) : '', q ? tag(q.code || q.family.slice(0, 3).toUpperCase(), q.colour) : '', x.r.race.filter(y => /^R|^D/.test(y.position_text)).length || '0']; }), {row: 30, sort: false}), {cls: slot ? '' : 's8 full'}) : ''}`;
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
