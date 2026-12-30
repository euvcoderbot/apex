// Laps: every lap of a session, by driver.
import {$, nothing, card, segmented, table, driverCell, flag, cell, heatStep, heatColumn, tyre, TYRES, lapTime, fixed, signed, finite, range, pillColours, stats, trackFlag, esc, tag, legend, picker, pill, press} from '../core.js';
import {plot, lines, placeScale, manyControl, setMany, few, roomFor, text, rect, tipTable} from '../charts.js';
import {failed, pickSession, readSession, pushLaps, lapTimeSeries, sessionBar, title, rules} from '../sessions.js';

import {raceLaps as modelLaps, fitRace} from '../race-pace.js';
let view = 'time', compound = 'all', story = 'stints', reading = '', section = 'every';
/** A finishing position, or R for a car that stopped. */
const place = d => d.position ?? (d.result?.status === 'DNF' ? 'DNF' : '');
const median = v => { const s = [...v].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null; };
/** One row per driver, one column per lap. Qualifying is laid out by part, so runs line up; everything else by lap number. */
function everyLap(session, link) {
  const {drivers} = session, parts = session.phases.length ? session.phases : null, cols = [], at = [];
  if (parts) for (const p of parts) { const phase = new Map(drivers.map(d => [d, d.laps.filter(l => l.phase === p)])), n = Math.max(...drivers.map(d => phase.get(d).length)); range(n).forEach(i => { cols.push({label: i ? String(i + 1) : p, w: 52, cls: 'c'}); at.push(d => phase.get(d)[i]); }); }
  else { const first = Math.min(...drivers.flatMap(d => d.laps.map(l => l.lap))), last = Math.max(...drivers.flatMap(d => d.laps.map(l => l.lap))); range(last - first + 1).forEach(i => { const n = first + i; cols.push({label: String(n), w: 52, cls: 'c'}); at.push(d => (d.at ||= new Map(d.laps.map(l => [l.lap, l]))).get(n)); }); }
  const quick = session.record, slow = quick * 1.035, race = /^(Race|Sprint)$/.test(session.session), leads = new Map();
  // The trap view is shaded by speed, not by the lap's time: the session's highest is purple, each driver's own highest green.
  const bestTrap = view === 'trap' ? new Map(drivers.map(d => [d, Math.max(...d.laps.map(l => l.speed_st).filter(finite))])) : null;
  const traps = view === 'trap' ? drivers.flatMap(d => d.laps.map(l => l.speed_st)).filter(finite) : [], topTrap = Math.max(...traps), lowTrap = [...traps].sort((a, b) => a - b)[Math.floor(traps.length / 4)];
  // A race lap is shaded against that lap's quickest, since fuel makes every later lap quicker.
  if (race) for (const d of drivers) for (const l of d.laps) if (l.time > 0 && !l.in_lap && !l.out_lap) leads.set(l.lap, Math.min(leads.get(l.lap) ?? Infinity, l.time));
  const show = (d, l) => {
    if (!l) return '';
    const url = () => `data-go="${esc(link(d, l))}"`;
    if (view === 'tyre' && l.compound && l.compound !== 'UNKNOWN') return cell(tyre(l.compound, l.tyre_life), l.in_lap || l.out_lap ? 'n mu' : 'n').replace('<span', `<span title="Lap ${l.lap}${l.out_lap ? ', out lap' : l.in_lap ? ', in lap' : ''}"`);
    if (view === 'trap' && finite(l.speed_st)) { const s = l.speed_st, step = heatStep(s, lowTrap, topTrap, true); return `<button class="q ${s === topTrap ? 'p' : s === bestTrap.get(d) ? 'g' : step ? 'h' + step : ''}" style="width:100%" ${url()} title="Lap ${l.lap}">${fixed(s, 0)}</button>`; }
    if (l.in_lap || l.out_lap) return `<span class="q n" title="Lap ${l.lap}">${l.out_lap && l.in_lap ? 'Out, in' : l.out_lap ? 'Out lap' : 'In lap'}</span>`;
    if (!finite(l.time)) return '<span class="q n">No time</span>';
    const label = view === 'gap' ? fixed(l.time - quick) : view === 'trap' ? '' : lapTime(l.time); if (!label) return '';
    if (l.deleted) return `<span class="q n" title="Deleted"><s>${label}</s></span>`;
    const own = d.fastest === l, step = race ? heatStep(l.time, leads.get(l.lap), leads.get(l.lap) * 1.025) : heatStep(l.time, quick, slow), state = own && l.time === quick ? 'p' : own ? 'g' : step ? 'h' + step : '';
    const caution = rules.neutralised(l) ? 'SC' : '';
    return `<button class="q ${state}" style="width:100%" ${url()} title="Lap ${l.lap}${caution ? ', neutralised' : ''}">${label}</button>`;
  };
  return table([{label: '', w: 42, cls: 'c'}, {label: 'Driver', w: 120, cls: 'l'}, ...cols.map(c => ({...c, w: view === 'time' ? 66 : 54}))], drivers.map(d => [place(d), driverCell(d.number, d.colour, d.family), ...at.map(f => show(d, f(d)))]), {row: 26, cls: 'every'});
}
/** A phone has no room for a race across: one driver at a time, his laps downwards. */
const narrow = () => innerWidth <= 600;
function oneDriver(session, link) {
  const d = session.drivers.find(x => x.code === reading) || session.drivers[0], race = /^(Race|Sprint)$/.test(session.session), quick = new Map(), trapped = d.laps.some(l => finite(l.speed_st)); if (race) for (const o of session.drivers) for (const l of o.laps) if (l.time > 0) quick.set(l.lap, Math.min(quick.get(l.lap) ?? Infinity, l.time));
  const step = l => { const base = race ? quick.get(l.lap) : session.record; return d.fastest === l ? (l.time === session.record ? 'p' : 'g') : (n => (n ? 'h' + n : ''))(heatStep(l.time, base, base * (race ? 1.025 : 1.035))); };
  return `<div class="one-driver">${picker('reading', session.drivers.map(x => [x.code, x.name || x.family, pill(x.number, x.colour)]), d.code, 'Driver')}</div>${table([{label: 'Lap', w: 40, cls: 'c'}, {label: 'Time', w: 80, cls: 'c'}, {label: race ? 'Behind' : 'To best', w: 62, cls: 'c'}, {label: 'Tyre', w: 62, cls: 'c'}, ...(trapped ? [{label: 'Trap', w: 46}] : [])], d.laps.map(l => {
    const timed = finite(l.time) && !l.in_lap && !l.out_lap, base = race ? quick.get(l.lap) : session.record, name = l.out_lap ? 'Out lap' : l.in_lap ? 'In lap' : 'No time', own = timed ? (l.deleted ? `<span class="q n" title="Deleted"><s>${lapTime(l.time)}</s></span>` : `<button class="q ${step(l)}" style="width:100%" data-go="${esc(link(d, l))}">${lapTime(l.time)}</button>`) : `<span class="q n">${name}</span>`;
    return [l.phase ? `${l.lap} <small class="mu">${l.phase}</small>` : l.lap, own, timed && finite(base) ? '+' + fixed(l.time - base) : '', l.compound && l.compound !== 'UNKNOWN' ? tyre(l.compound, l.tyre_life) : '', ...(trapped ? [finite(l.speed_st) ? fixed(l.speed_st, 0) : ''] : [])];
  }), {row: 30, sort: false})}`;
}
const NAMES = {SOFT: 'Soft', MEDIUM: 'Medium', HARD: 'Hard', INTERMEDIATE: 'Inter', WET: 'Wet', HYPERSOFT: 'Hypersoft', ULTRASOFT: 'Ultrasoft', SUPERSOFT: 'Supersoft', SUPERHARD: 'Superhard'}, shade = c => `var(--${TYRES[c]?.[1] || 'muted'})`, quantile = (v, q) => { const i = (v.length - 1) * q, k = Math.floor(i); return v[k] + ((v[k + 1] ?? v[k]) - v[k]) * (i - k); };
/** Every racing lap: not into or out of the pits, not lap 1, not behind a safety car, not deleted, and none over 10% off the driver's own median. */
const racing = d => { const v = d.laps.filter(l => rules.timed(l) && !rules.neutralised(l) && l.lap > 1), m = median(v.map(l => l.time)); return v.filter(l => l.time < m * 1.1); };
/** Those laps as dots in their tyre's colour, a column per driver, quickest median first: the middle half is shaded, the median a diamond, joined from driver to driver. */
const raceLaps = (rows, height = 440) => w => {
  const all = rows.flatMap(r => r.laps.map(l => l.time)), lo = Math.min(...all), hi = Math.max(...all), left = 44, top = 8, bottom = height - 42, step = (w - left - 4) / rows.length, Y = v => bottom - 8 - (v - lo) / (hi - lo || 1) * (bottom - top - 14), size = step < 34 ? 2 : 2.8, room = step / 2 - size - 2;
  let svg = ''; const every = [.5, 1, 2, 5, 10].find(n => (hi - lo) / n <= 9) || 20; for (let v = Math.ceil(lo / every) * every; v <= hi; v += every) svg += `<path d="M${left},${Y(v).toFixed(1)}H${w - 4}" stroke="var(--line)"/>` + text(left - 8, Y(v) + 4, lapTime(v, every < 1 ? 1 : 0), {anchor: 'end'});
  const line = [], stops = rows.map((r, i) => {
    const x = left + (i + .5) * step, times = r.laps.map(l => l.time).sort((a, b) => a - b), [fill, ink] = pillColours(r.d.colour), wide = Math.min(34, step - 2), upright = wide < 21, bw = Math.min(step - 6, 54), placed = [], near = [];
    svg += `<g class="series" data-series="${i}">` + rect(x - bw / 2, Y(quantile(times, .75)), bw, Math.max(2, Y(quantile(times, .25)) - Y(quantile(times, .75))), 'var(--track)', 6, 'fill-opacity=".55"');
    // Laps of nearly the same time sit side by side, so each one is seen.
    svg += [...r.laps].sort((a, b) => a.time - b.time).map(l => { const y = Y(l.time); let dx = 0; for (let k = 0; k * size * .5 <= room; k++) { const at = [k, -k].map(n => n * size * 1.05).find(q => Math.abs(q) <= room && placed.every(p => Math.hypot(p[0] - q, p[1] - y) >= size * 1.9)); if (at !== undefined) { dx = at; break; } } placed.push([dx, y]); near.push([x + dx, y, `${r.d.family}, lap ${l.lap}`, [['Time', lapTime(l.time)], ['To median', signed(l.time - r.middle)], [NAMES[l.compound] || 'Tyre', finite(l.tyre_life) ? `${l.tyre_life} lap${l.tyre_life === 1 ? '' : 's'} old` : '', shade(l.compound)]], shade(l.compound)]); return `<circle cx="${(x + dx).toFixed(1)}" cy="${y.toFixed(1)}" r="${size}" fill="${shade(l.compound)}"/>`; }).join('') + `</g><g class="series tag" data-series="${i}">`;
    line.push([x, Y(r.middle)]);
    svg += upright ? rect(x - wide / 2, height - 35, wide, 31, fill, 5) + `<g transform="translate(${(x + 3).toFixed(1)},${height - 19.5}) rotate(-90)">${text(0, 0, r.d.code, {anchor: 'middle', weight: 700, fill: ink})}</g>` : rect(x - wide / 2, height - 35, wide, 17, fill, 5) + text(x, height - 22.7, r.d.code, {anchor: 'middle', weight: 700, fill: ink, size: wide < 27 ? 9 : 10.5});
    if (step > 28) svg += text(x, height - 5, i ? '+' + fixed(r.middle - rows[0].middle, step > 42 ? 3 : 2) : step > 52 ? lapTime(r.middle) : lapTime(r.middle, 1), {anchor: 'middle', fill: 'var(--ink)', size: 11}); svg += '</g>';
    const sets = [...new Set(r.laps.map(l => l.compound))].map(c => { const v = r.laps.filter(l => l.compound === c).map(l => l.time); return [`${NAMES[c] || 'Unknown'}, ${v.length} laps`, lapTime(median(v)), shade(c)]; });
    return {x, y: Y(r.middle), near, pick: i, band: [x - step / 2, 0, step, height], ring: 9, html: tipTable(r.d.family, [['Median', lapTime(r.middle)], ...(i ? [['Gap', '+' + fixed(r.middle - rows[0].middle)]] : []), ['Fastest', lapTime(times[0])], ['Middle half', fixed(quantile(times, .75) - quantile(times, .25)) + ' s'], ...sets])};
  });
  svg += `<path d="M${line.map(p => p.map(n => n.toFixed(1)).join(',')).join('L')}" fill="none" stroke="var(--ink)" stroke-opacity=".55" stroke-width="1.2" stroke-dasharray="2 4"/>` + line.map(([x, y]) => `<path d="M${x},${y - 6}L${x + 6},${y}L${x},${y + 6}L${x - 6},${y}Z" fill="var(--ink)" stroke="var(--card)" stroke-width="1.5"/>`).join('');
  return {svg, w, h: height, stops, columns: true, names: rows.map(r => r.d.code)};
};
/** Positions through a race with what moved them: safety cars shaded, a stop as a dot in the new tyre's colour, a cross where a car went out. */
export const eventful = (draw, shown, numbers, session, until = Infinity) => w => {
  const base = draw(w), at = new Map(); base.paths?.forEach(p => p.forEach((q, i) => { if (q) at.set(i, q[0]); })); const known = [...at].sort((a, b) => a[0] - b[0]); if (known.length < 2) return base;
  const wide = (known.at(-1)[1] - known[0][1]) / (known.at(-1)[0] - known[0][0] || 1), X = i => known[0][1] + (i - known[0][0]) * wide, held = numbers.map(n => n <= until && session.drivers.filter(d => { const l = d.laps.find(x => x.lap === n); return l && rules.neutralised(l); }).length > 2);
  let under = '', over = ''; for (let i = 0; i < held.length; i++) if (held[i] && !held[i - 1]) { let j = i; while (held[j + 1]) j++; under += rect(X(i) - wide / 2, 12, (j - i + 1) * wide, base.h - 40, 'var(--yellow)', 3, 'fill-opacity=".16"'); }
  const last = Math.max(...numbers); shown.forEach((d, k) => { d.laps.forEach(l => { const i = numbers.indexOf(l.lap), p = base.paths[k]?.[i]; if (l.out_lap && p && l.lap > 1) over += `<circle class="series" data-series="${k}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4" fill="${shade(l.compound)}" stroke="var(--card)" stroke-width="1.5"/>`; }); const end = d.laps.at(-1)?.lap, p = base.paths[k]?.[numbers.indexOf(end)]; if (p && /^(DNF|R|Ret)/i.test(String(d.result || '')) && end < last) over += `<path class="series" data-series="${k}" d="M${p[0] - 4},${p[1] - 4}l8,8m0,-8l-8,8" stroke="var(--ink)" stroke-width="2"/>`; });
  return {...base, svg: under + base.svg + over};
};
/**
 * Places won by stopping before a rival (undercut) or after him (overcut): two cars within 5 s of each other the lap before the first of them stopped, both stopping
 * within 8 laps, on green laps, and the other way round two laps after the second stop. [{lap, by, past, kind, before, after}], gaps in seconds.
 */
export function stopsThatPaid(drivers) {
  const clock = d => new Map(d.laps.filter(l => finite(l.lap_end_seconds)).map(l => [l.lap, l.lap_end_seconds])), cars = drivers.map(d => ({d, at: clock(d), stops: d.laps.filter(l => l.out_lap && l.lap > 1).map(l => l.lap - 1), held: new Set(d.laps.filter(rules.neutralised).map(l => l.lap))})), out = [];
  for (const x of cars) for (const y of cars) { if (x === y) continue; for (const p of x.stops) {
    const q = y.stops.find(n => n > p && n - p <= 8); if (!q || x.stops.some(n => n > p && n <= q + 2)) continue; let green = true; for (let l = p - 1; l <= q + 2; l++) if (x.held.has(l) || y.held.has(l)) green = false; if (!green) continue;
    const gap = l => (x.at.has(l) && y.at.has(l) ? x.at.get(l) - y.at.get(l) : NaN), before = gap(p - 1), after = gap(q + 2); if (!finite(before) || !finite(after) || Math.abs(before) > 5) continue;
    // Partition each crossing interval once, even when one out-lap is the other in-lap.
    const swing = [0,0,0,0];
    for(let i=p;i<=q+2;i++){
      const bucket = i===p || i===q ? (i===p+1?3:0) : i===p+1||i===q+1?1:2;
      swing[bucket]+=Math.sign(before)*(gap(i-1)-gap(i));
    }
    const cycle={p,q,swing};
    // before > 0: the one who stopped first was behind.
    if (before > 0 && after < 0) out.push({...cycle,lap: p, by: x.d, past: y.d, kind: 'Undercut', before, after: -after}); if (before < 0 && after > 0) out.push({...cycle,lap: q, by: y.d, past: x.d, kind: 'Overcut', before: -before, after});
  } }
  return out.sort((a, b) => a.lap - b.lap);
}
/** A race's stints: one row per driver, a block per set of tyres. */
export function stints(session) {
  const laps = Math.max(...session.drivers.flatMap(d => d.laps.map(l => l.lap)));
  return table([{label: '', w: 42, cls: 'c'}, {label: 'Driver', w: 118, cls: 'l'}, {label: '<span class="sr">Stints</span>', w: 460, cls: 'l'}], session.drivers.map(d => {
    const runs = []; for (const l of d.laps) { const r = runs.at(-1); if (r && ((r.stint === l.stint && r.compound === l.compound) || !l.compound || l.compound === 'UNKNOWN')) r.to = l.lap; else runs.push({stint: l.stint, compound: l.compound, from: l.lap, to: l.lap, age: l.tyre_life}); }
    return [place(d), driverCell(d.number, d.colour, d.family), `<span style="display:flex;gap:2px;width:${(d.laps.at(-1)?.lap || 0) / laps * 100}%">${runs.map(r => { const name = TYRES[r.compound]?.[1], n = r.to - r.from + 1; return `<span title="${esc(r.compound || 'Unknown')}, laps ${r.from} to ${r.to}" style="flex:${n};height:16px;border-radius:5px;overflow:hidden;background:var(--${name || 'track'});color:${name ? '#000' : 'var(--muted)'};font-size:var(--t2);font-weight:600;line-height:16px;padding-left:6px">${n > 2 ? n : ''}</span>`; }).join('')}</span>`];
  }), {row: 23, min: 280, cls: 'stints'});
}
export async function render(ctx) {
  const {data, year, go, href, yearParam} = ctx, choice = await pickSession(ctx, {latest: true}), {event, name} = choice, heading = title(event, flag), bar = sessionBar(choice, segmented);
  // The stops' times in the lane are asked for with the laps, not after them.
  const lanes = name === 'Race' ? data.seasonResult(year, event, 'pits').catch(() => null) : null;
  const raw = await data.session(year, event, name).catch(error => ({error})); if (raw.error) return failed({heading, bar, event, name, go, error: raw.error, data});
  const session = readSession({...raw, session: name}), {drivers} = session, race = /^(Race|Sprint)$/.test(name), quali = session.phases.length > 0, top = drivers.find(d => d.fastest?.time === session.record), ideal = drivers.filter(d => finite(d.ideal)).sort((a, b) => a.ideal - b.ideal)[0];
  const lapUrls = new WeakMap();
  const lost = drivers.filter(d => finite(d.ideal) && d.fastest).map(d => ({d, v: d.fastest.time - d.ideal})).sort((a, b) => a.v - b.v), trap = drivers.filter(d => finite(d.trap)).sort((a, b) => b.trap - a.trap)[0], link = (d, l) => {
    if (!lapUrls.has(l)) lapUrls.set(l, href('telemetry', '', {...yearParam, round: event.round, session: name, laps: `${d.code}.${l.lap}`}));
    return lapUrls.get(l);
  };
  const compounds = race ? Object.keys(NAMES).filter(c => drivers.some(d => d.laps.some(l => l.compound === c))) : []; if (!compounds.includes(compound)) compound = 'all';
  const paced = () => drivers.map(d => ({d, laps: racing(d).filter(l => compound === 'all' || l.compound === compound)})).filter(r => r.laps.length > 3).map(r => ({...r, middle: median(r.laps.map(l => l.time))})).sort((a, b) => a.middle - b.middle);
  const numbers = [...new Set(drivers.flatMap(d => (race ? d.laps : pushLaps(d)).map(l => l.lap)))].sort((a, b) => a - b), trapped = drivers.some(d => d.laps.some(l => finite(l.speed_st)));
  // Race gaps to the leader, lap by lap, from the timed laps themselves.
  const clocked = race && drivers.some(d => d.laps.some(l => finite(l.lap_end_seconds)));
  const position = clocked ? (() => {
    const ends = new Map(drivers.map(d => [d, new Map(d.laps.slice().reverse().map(l => [l.lap, l.lap_end_seconds]))]));
    const at = n => drivers.map(d => ({d, t: ends.get(d).get(n)})).filter(x => finite(x.t)).sort((a, b) => a.t - b.t); return numbers.map(n => at(n)); })() : null;
  const caution = race ? [...new Set(drivers.flatMap(d => d.laps.filter(rules.neutralised).map(l => l.lap)))].length : 0;
  const who = (...ds) => ({html: ds.map(d => tag(d.code, d.colour)).join(' ')});
  const tall = Math.max(420, drivers.length * 23 + 30), titles = numbers.map(n => 'Lap ' + n), each = (f, some = few(drivers)) => some.map((d, i) => ({name: d.code, tag: d.code, colour: d.colour, dash: some.slice(0, i).some(o => o.team === d.team), values: f(d, i)}));
  const lapTimes = () => { const shown = few(drivers), times = lapTimeSeries(shown, race, d => d.laps.filter(l => rules.timed(l) && !rules.neutralised(l) && !(race && l.lap === 1) && l.time < session.record * 1.12)); return lines(each((d, i) => times.values[i], shown).map((x, i) => ({...x, why: times.why[i]})), times.numbers.map(String), {bridge: race, height: roomFor(shown.length, tall), low: true, ...(race ? {at: times.numbers} : {}), format: v => lapTime(v, 1), detail: v => lapTime(v), titles: times.titles, dots: !race}); };
  // Behind the leader on each lap; a car a lap down has no gap on that lap, and a car far behind all others leaves the chart.
  const gapTop = () => { const all = few(drivers).flatMap(d => gaps.get(d)).filter(finite).sort((a, b) => a - b), limit = quantile(all, .97) * 2.5; return Math.max(5, (all.filter(v => v <= limit).at(-1) || 5) * 1.05); }, gaps = position && new Map(drivers.map(d => [d, position.map(p => { const k = p.find(x => x.d === d); return k ? k.t - p[0].t : null; })]));
  const stories = [['stints', 'Stints', 'Stints', null], ...(position ? [['position', 'Position', 'Position, stops and safety cars', () => eventful(lines(each(d => position.map(p => { const k = p.findIndex(x => x.d === d); return k < 0 ? null : k + 1; })), numbers.map(String), {height: tall, ...placeScale(drivers.length), format: v => 'P' + v, titles}), few(drivers), numbers, session)], ['gap', 'Gap', 'Gap to the leader, s', () => lines(each(d => gaps.get(d)), numbers.map(String), {height: tall, invert: true, lo: 0, hi: gapTop(), format: v => fixed(v, 0), detail: v => (v ? '+' + fixed(v) : 'Leader'), titles})]] : []), ['times', 'Lap times', 'Lap times', lapTimes]];
  if (!stories.some(x => x[0] === story)) story = 'stints';
  const paid = clocked ? stopsThatPaid(drivers) : [];
  const visits=paid.length&&name==='Race' ? (await lanes)?.visits||[] : [];
  const lane=(d,n)=>visits.find(v=>(v.driver===d.code||Number(v.driver_number)===Number(d.number))&&Number(v.lap??v.lap_number)===n)?.lane_duration;
  const laneGain=x=>{
    const a=lane(x.by,x.lap),b=lane(x.past,x.lap===x.p?x.q:x.p);
    return finite(a)&&finite(b)?signed(b-a):'–';
  };
  if(race)stories.push(['runs','Compare stints','Compare stints',null]);
  // A phone shows one part of the page at a time, and only that part is drawn.
  const best = drivers.some(d => d.best.some(finite)), sections = narrow() ? [['every', 'Laps'], race && ['tyre', 'Tyres'], (race || numbers.length > 1) && ['story', race ? 'Stints' : 'Lap times'], best && ['sectors', 'Sectors'], paid.length && ['paid', 'Undercuts']].filter(Boolean) : null; if (!sections?.some(x => x[0] === section)) section = 'every';
  const on = key => !sections || section === key;
  const html = `<div class="grid">${sections?.length > 1 ? segmented('section', sections, section, 'sections') : ''}${top && on('every') ? card('', stats([top && ['Fastest lap', lapTime(session.record), who(top)], ideal && ['Best ideal lap', lapTime(ideal.ideal), who(ideal)], lost.length && ['Closest to ideal lap', fixed(lost[0].v) + ' s', lost[0].v < .0005 ? who(...lost.filter(x => x.v < .0005).map(x => x.d).slice(0, 3)) : who(lost[0].d)], lost.length && ['Furthest from ideal lap', fixed(lost.at(-1).v) + ' s', who(lost.at(-1).d)], trap && ['Top speed trap', fixed(trap.trap, 0) + ' km/h', who(...drivers.filter(d => d.trap === trap.trap).slice(0, 4))], race && [`${trackFlag('SC')} Neutralised`, String(caution), 'laps']])) : ''}
    ${!on('every') ? '' : card('Every lap', `<div id="laps-table">${narrow() ? oneDriver(session, link) : everyLap(session, link)}</div>`, {right: narrow() ? '' : segmented('laps', [['time', 'Time'], ['gap', 'Gap'], ['tyre', 'Tyre age'], ...(trapped ? [['trap', 'Trap']] : [])], view), id: 'every', cls: 'long'})}
    ${race && on('tyre') ? card('Race laps by tyre', '<div id="laps-by-tyre"></div>', {right: `<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">${legend(compounds.map(c => [NAMES[c], shade(c)]))}${compounds.length > 1 ? segmented('compound', [['all', 'All tyres'], ...compounds.map(c => [c, NAMES[c]])], compound) : ''}</div>`}) : ''}
    ${(race || numbers.length > 1) && on('story') ? card('<span id="story-title"></span>', '<div id="story"></div>', {cls: 's8 full', right: `<div class="tools"><span id="many"></span>${race ? segmented('story', stories.map(x => [x[0], x[1]]), story) : ''}</div>`}) : ''}
    ${best && on('sectors') ? card('Best sectors', table([{label: 'Driver', w: 92, cls: 'l'}, {label: 'S1', w: 56, cls: 'c'}, {label: 'S2', w: 56, cls: 'c'}, {label: 'S3', w: 56, cls: 'c'}, {label: 'Ideal lap', w: 70, cls: 'c'}, {label: quali ? 'To ideal' : 'Median', w: quali ? 56 : 70, cls: 'c'}], drivers.map((d, i) => [driverCell(d.number, d.colour, d.code), ...[0, 1, 2].map(j => (drivers.cols ||= [0, 1, 2].map(k => heatColumn(drivers, x => x.best[k], v => fixed(v), {best: 'p'})))[j][i]), (drivers.ideals ||= heatColumn(drivers, x => x.ideal, lapTime, {best: 'p'}))[i], (drivers.middles ||= quali ? heatColumn(drivers, x => (finite(x.ideal) && x.fastest ? x.fastest.time - x.ideal : null), v => fixed(v), {best: 'g'}) : heatColumn(drivers, x => median(pushLaps(x).map(l => l.time)), lapTime, {best: 'p'}))[i]]), {row: race ? 25 : 23}), {cls: race || numbers.length > 1 ? 's4 full' : ''}) : ''}
    ${paid.length && on('paid') ? card('Undercuts and overcuts', (narrow()?paid.map(x=>`<div class="pit-bridge"><b>L${x.lap} · ${esc(x.by.code)} past ${esc(x.past.code)}</b><b>${fixed(x.before+x.after)} s</b>${[...x.swing.map((v,i)=>finite(v)&&(i!==3||x.q===x.p+1)?signed(v):'–'),laneGain(x)].map((v,i)=>'<span><small class="mu">'+['In','Out','Racing','Shared','Incl. lane'][i]+'</small>'+v+'</span>').join('')}</div>`).join(''):'')+table([{label: 'Lap', w: 44, cls: 'c'}, {label: 'Driver', w: 130, cls: 'l'}, {label: 'Past', w: 130, cls: 'l'}, {label: 'How', w: 90, cls: 'l'}, {label: 'Behind before, s', w: 110, cls: 'c'}, {label: 'Ahead after, s', w: 110, cls: 'c'}, ...['In, s','Out, s','Racing, s','Shared lap, s','Of which lane, s'].map(label=>({label,w:94,cls:'c'})),{label: 'Gained, s', w: 90, cls: 'c'}], paid.map(x => [x.lap, driverCell(x.by.number, x.by.colour, x.by.family), driverCell(x.past.number, x.past.colour, x.past.family), x.kind, fixed(x.before),fixed(x.after),...x.swing.map((v,i)=>finite(v)&&(i!==3||x.q===x.p+1)?signed(v):'–'),laneGain(x),`<b>${fixed(x.before + x.after)}</b>`]), {row: 28, sort: false}),{cls:'pit-cycles',right:'<span class="mu">Green laps · lane included where recorded</span>'}) : ''}</div>`;
  return {title: `${event.location || event.name} laps`, heading, round: event.round, session: name, bar, html, mount(root) {
    root.addEventListener('choose', e => { if (e.detail.name === 'section') { section = e.detail.value; void go({}, {replace: true}); } if (e.detail.name === 'session') void go({session: e.detail.value, round: event.round, laps: ''}); if (e.detail.name === 'laps' && view !== e.detail.value) { view = e.detail.value; press(e); $('#laps-table', root).innerHTML = everyLap(session, link); } if (e.detail.name === 'reading') { reading = e.detail.value; $('#laps-table', root).innerHTML = oneDriver(session, link); } });
    const fresh = id => { const old = $(id, root), box = old.cloneNode(false); box.className = ''; old.replaceWith(box); return box; };
    const byTyre = () => { if (!$('#laps-by-tyre', root)) return; const box = fresh('#laps-by-tyre'), rows = paced(); if (rows.length) plot(box, 'Race laps by driver and tyre, with medians', raceLaps(rows)); else box.innerHTML = nothing('No racing laps on this tyre'); };
    let runs,axis='age',metric='raw',entries,fit,selection;
    const compareRuns=box=>{
      if(!runs){
        runs=drivers.flatMap(d=>[...new Set(d.laps.map(l=>l.stint).filter(finite))].map(stint=>{
          const laps=d.laps.filter(l=>l.stint===stint);
          return {d,laps,label:`${d.code} · ${NAMES[laps[0].compound]||'–'} · L${laps[0].lap}–${laps.at(-1).lap}`};
        })).filter(r=>r.laps.length>1);
        selection=[0,Math.max(0,runs.findIndex(r=>r.d!==runs[0].d))];
        entries=modelLaps(session,'all'); fit=fitRace(entries);
      }
      if(!runs.length){box.textContent='No recorded stints';return;}
      const choices=runs.map((r,i)=>[i,r.label]);
      const selected=selection.map(i=>runs[i]), index=(l,r)=>axis==='age'?l.tyre_life:l.lap-r.laps[0].lap+1;
      const ticks=[...new Set(selected.flatMap(r=>r.laps.map(l=>index(l,r))).filter(finite))].sort((a,b)=>a-b);
      const steps=ticks.length?range(ticks.at(-1)-ticks[0]+1).map(i=>ticks[0]+i):[];
      const items=selected.map((r,i)=>{
        const why=[],values=steps.map((t,j)=>{
          const l=r.laps.find(l=>index(l,r)===t);if(!l)return null;
          const v=entries.find(x=>x.driver===r.d.code&&x.lap===l.lap);
          const flag=l.neutralised|| (l.in_lap?'In lap':l.out_lap?'Out lap':l.deleted?'Deleted':!v?'Excluded':finite(v.gap)&&v.gap<2.5?'Traffic':'');
          why[j]=`L${l.lap} · ${lapTime(l.time)} ${flag}`;
          if(metric==='raw')return l.time||null;
          if(!v||!fit||l.deleted)return null;
          const correct=x=>x.time*Math.exp(-((finite(x.gap)?Math.max(0,1-x.gap/2.5):0)*fit.traffic[0]+(finite(x.gap)&&x.gap<1?fit.traffic[1]:0))/100);
          const others=entries.filter(x=>x.lap===v.lap&&x.kind===v.kind).map(correct);
          return others.length>=4?correct(v)-median(others):null;
        });
        return {name:r.label,tag:r.d.code,colour:r.d.colour,dash:i===1,values,why};
      });
      box.innerHTML=`<div class="match-tools">${selection.map((id,i)=>picker('run'+i,choices,id,'Stint '+(i+1))).join('')}${segmented('run-axis',[['age','Tyre age'],['lap','Lap in stint']],axis)}${segmented('run-metric',[['raw','Lap time'],['field','Traffic adjusted vs field, s',!fit]],metric)}</div><div class="run-plot"></div><div class="run-detail"></div>`;
      const target=$('.run-plot',box);
      if(items.every(r=>r.values.some(finite)))plot(target,'Stint comparison',lines(items,steps.map(String),{height:300,low:true,dots:true,bridge:false,format:v=>metric==='raw'?lapTime(v):signed(v)}));else target.textContent='Insufficient comparable laps';
      $('.run-detail',box).innerHTML=table([{label:axis==='age'?'Age':'Lap',w:52},...items.map(r=>({label:esc(r.name),w:220}))],steps.map((v,i)=>[v,...items.map(r=>esc(r.why[i]||'–'))]),{row:28,sort:false});
    };
    root.addEventListener('choose',e=>{
      const {name,value}=e.detail;if(!name.startsWith('run'))return;
      if(name==='run-axis')axis=value;else if(name==='run-metric')metric=value;else selection[Number(name.at(-1))]=Number(value);
      compareRuns(fresh('#story'));
    });
    const tell = () => { if (!$('#story', root)) return; const x = stories.find(q => q[0] === (race ? story : 'times')), box = fresh('#story'); $('#story-title', root).textContent = x[2]; $('#many', root).innerHTML = x[3] ? manyControl(drivers.length) : ''; if (x[0]==='runs')compareRuns(box);else if (x[3]) plot(box, x[2], x[3]()); else box.innerHTML = stints(session); };
    root.addEventListener('choose', e => { if (e.detail.name === 'compound') { compound = e.detail.value; press(e); byTyre(); } if (e.detail.name === 'many') { setMany(e.detail.value); tell(); } if (e.detail.name === 'story') { story = e.detail.value; press(e); tell(); } });
    byTyre(); tell();
  }};
}
