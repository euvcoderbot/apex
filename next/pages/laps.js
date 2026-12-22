// Laps: every lap of a session, by driver.
import {$, card, segmented, table, driverCell, flag, cell, heatStep, heatColumn, tyre, lapTime, fixed, finite, range, drawn, pillColours, stats, trackFlag, esc, tag} from '../core.js';
import {plot, lines, text, rect, path, tipTable} from '../charts.js';
import {pickSession, readSession, pushLaps, phaseBest, lapTimeSeries, sessionBar, title, rules} from '../sessions.js';
import {failed, press} from './telemetry.js';

let view = 'time';
/** A finishing position, or R for a car that stopped. */
const place = d => d.position ?? (d.result?.status === 'DNF' ? 'R' : '');
const median = v => { const s = [...v].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null; };
/** One row per driver, one column per lap. Qualifying is laid out by part, so runs line up; everything else by lap number. */
function everyLap(session, link) {
  const {drivers} = session, parts = session.phases.length ? session.phases : null, cols = [], at = [];
  if (parts) for (const p of parts) { const n = Math.max(...drivers.map(d => d.laps.filter(l => l.phase === p).length)); range(n).forEach(i => { cols.push({label: i ? String(i + 1) : p, w: 52, cls: 'c'}); at.push(d => d.laps.filter(l => l.phase === p)[i]); }); }
  else { const first = Math.min(...drivers.flatMap(d => d.laps.map(l => l.lap))), last = Math.max(...drivers.flatMap(d => d.laps.map(l => l.lap))); range(last - first + 1).forEach(i => { const n = first + i; cols.push({label: String(n), w: 52, cls: 'c'}); at.push(d => (d.at ||= new Map(d.laps.map(l => [l.lap, l]))).get(n)); }); }
  const quick = session.record, slow = quick * 1.035, race = /^(Race|Sprint)$/.test(session.session), leads = new Map();
  // The trap view is shaded by speed, not by the lap's time: the session's highest is purple, each driver's own highest green.
  const traps = view === 'trap' ? drivers.flatMap(d => d.laps.map(l => l.speed_st)).filter(finite) : [], topTrap = Math.max(...traps), lowTrap = [...traps].sort((a, b) => a - b)[Math.floor(traps.length / 4)];
  // A race lap is shaded against that lap's quickest, since fuel makes every later lap quicker.
  if (race) for (const d of drivers) for (const l of d.laps) if (l.time > 0 && !l.in_lap && !l.out_lap) leads.set(l.lap, Math.min(leads.get(l.lap) ?? Infinity, l.time));
  const show = (d, l) => {
    if (!l) return '';
    const url = `data-go="${esc(link(d, l))}"`;
    if (view === 'tyre' && l.compound && l.compound !== 'UNKNOWN') return cell(tyre(l.compound, l.tyre_life), l.in_lap || l.out_lap ? 'n mu' : 'n').replace('<span', `<span title="Lap ${l.lap}${l.out_lap ? ', out lap' : l.in_lap ? ', in lap' : ''}"`);
    if (view === 'trap' && finite(l.speed_st)) { const s = l.speed_st, step = heatStep(s, lowTrap, topTrap, true); return `<button class="q ${s === topTrap ? 'p' : s === Math.max(...d.laps.map(x => x.speed_st).filter(finite)) ? 'g' : step ? 'h' + step : ''}" style="width:100%" ${url} title="Lap ${l.lap}">${fixed(s, 0)}</button>`; }
    if (l.in_lap || l.out_lap) return `<span class="q n" title="Lap ${l.lap}">${l.out_lap && l.in_lap ? 'Out in' : l.out_lap ? 'Out' : 'In'}</span>`;
    if (!finite(l.time)) return '<span class="q n">No time</span>';
    const label = view === 'gap' ? fixed(l.time - quick) : view === 'trap' ? '' : lapTime(l.time); if (!label) return '';
    if (l.deleted) return `<span class="q n" title="Deleted"><s>${label}</s></span>`;
    const own = d.fastest === l, step = race ? heatStep(l.time, leads.get(l.lap), leads.get(l.lap) * 1.025) : heatStep(l.time, quick, slow), state = own && l.time === quick ? 'p' : own ? 'g' : step ? 'h' + step : '';
    const caution = rules.neutralised(l) ? 'SC' : '';
    return `<button class="q ${state}" style="width:100%" ${url} title="Lap ${l.lap}${caution ? ', neutralised' : ''}">${label}</button>`;
  };
  return table([{label: '', w: 24, cls: 'c'}, {label: 'Driver', w: 120, cls: 'l'}, ...cols.map(c => ({...c, w: view === 'time' ? 66 : 52}))], drivers.map(d => [place(d), driverCell(d.number, d.colour, d.family), ...at.map(f => show(d, f(d)))]), {row: 26, min: 150 + cols.length * (view === 'time' ? 66 : 54), cls: 'every'});
}
/** Each driver's push laps as dots, the median as a bar. */
const spread = (rows, height = 280) => w => {
  const all = rows.flatMap(r => r.times), lo = Math.min(...all), hi = Math.max(...all), left = 44, bottom = height - 40, step = (w - left - 6) / rows.length, Y = v => bottom - 6 - (v - lo) / (hi - lo || 1) * (bottom - 16);
  let svg = ''; for (let v = Math.ceil(lo); v <= hi; v += Math.max(1, Math.ceil((hi - lo) / 6))) svg += `<path d="M${left},${Y(v).toFixed(1)}H${w - 6}" stroke="var(--line)"/>` + text(left - 8, Y(v) + 4, lapTime(v, 0), {anchor: 'end'});
  const stops = rows.map((r, i) => {
    const x = left + (i + .5) * step, colour = drawn(r.d.colour), bw = Math.min(18, step * .55), [fill, ink] = pillColours(r.d.colour), wide = Math.min(30, step - 2), upright = wide < 21;
    svg += rect(x - bw / 2, Y(Math.max(...r.times)) - 6, bw, Y(Math.min(...r.times)) - Y(Math.max(...r.times)) + 12, colour, 8, 'fill-opacity=".14"') + r.times.map((t, j) => `<circle cx="${(x + ((j * 7) % 9 - 4) * bw / 26).toFixed(1)}" cy="${Y(t).toFixed(1)}" r="2.6" fill="${colour}"/>`).join('') + rect(x - bw / 2 - 2, Y(r.middle) - 1.25, bw + 4, 2.5, 'var(--ink)', 1) + (upright ? rect(x - wide / 2, height - 33, wide, 31, fill, 5) + `<g transform="translate(${(x + 3).toFixed(1)},${height - 17.5}) rotate(-90)">${text(0, 0, r.d.code, {anchor: 'middle', weight: 700, fill: ink, size: 9})}</g>` : rect(x - wide / 2, height - 32, wide, 17, fill, 5) + text(x, height - 19.7, r.d.code, {anchor: 'middle', weight: 700, fill: ink, size: wide < 27 ? 9 : 10.5}));
    if (step > 28) svg += text(x, height - 3, fixed(r.middle % 60, 1), {anchor: 'middle'});
    return {x, y: Y(r.middle), html: tipTable(r.d.family, [['Median', lapTime(r.middle)], ['Fastest', lapTime(Math.min(...r.times))], ['Push laps', String(r.times.length)]])};
  });
  return {svg, w, h: height, stops, columns: true};
};
/** Qualifying: each driver's best lap in Q1, Q2 and Q3, numbered, in the order they finished. */
const parts = (session, height = 300) => w => {
  const rows = session.drivers.map(d => ({d, laps: session.phases.map(p => phaseBest(d, p))})).filter(r => r.laps.some(finite)), all = rows.flatMap(r => r.laps).filter(finite), lo = Math.min(...all), hi = Math.min(Math.max(...all), lo * 1.045);
  const left = 44, bottom = height - 40, step = (w - left - 6) / rows.length, dot = step > 30 ? 6.5 : 2.8, apart = Math.min(11, step * .28), Y = v => Math.max(12, bottom - 10 - (v - lo) / (hi - lo || 1) * (bottom - 24));
  let svg = ''; for (let v = Math.ceil(lo); v <= hi; v += Math.max(1, Math.ceil((hi - lo) / 6))) svg += `<path d="M${left},${Y(v).toFixed(1)}H${w - 6}" stroke="var(--line)"/>` + text(left - 8, Y(v) + 4, lapTime(v, 0), {anchor: 'end'});
  const stops = rows.map((r, i) => {
    const x = left + (i + .5) * step, colour = drawn(r.d.colour), [fill, ink] = pillColours(r.d.colour), points = r.laps.map((t, k) => (finite(t) ? [x + (k - 1) * apart, Y(t), k] : null)).filter(Boolean), best = Math.min(...r.laps.filter(finite)), wide = Math.min(30, step - 2), upright = wide < 21;
    svg += path(points, colour, 1.5, 'stroke-opacity=".55"') + points.map(([px, py, k]) => `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${dot}" fill="${fill}" stroke="var(--card)" stroke-width="1"/>` + (dot > 5 ? text(px, py + 3.4, String(k + 1), {anchor: 'middle', weight: 700, fill: ink, size: 9.5}) : '')).join('')
      + (upright ? rect(x - wide / 2, height - 33, wide, 31, fill, 5) + `<g transform="translate(${(x + 3).toFixed(1)},${height - 17.5}) rotate(-90)">${text(0, 0, r.d.code, {anchor: 'middle', weight: 700, fill: ink, size: 9})}</g>` : rect(x - wide / 2, height - 32, wide, 17, fill, 5) + text(x, height - 19.7, r.d.code, {anchor: 'middle', weight: 700, fill: ink, size: wide < 27 ? 9 : 10.5}));
    if (step > 28) svg += text(x, height - 3, best === lo ? lapTime(lo, 1) : '+' + fixed(best - lo, 1), {anchor: 'middle'});
    return {x, y: Y(best), html: tipTable(r.d.family, r.laps.map((t, k) => [session.phases[k], finite(t) ? lapTime(t) : '–']))};
  });
  return {svg, w, h: height, stops, columns: true};
};
/** A race's stints: one row per driver, a block per set of tyres. */
function stints(session) {
  const laps = Math.max(...session.drivers.flatMap(d => d.laps.map(l => l.lap)));
  return table([{label: '', w: 24, cls: 'c'}, {label: 'Driver', w: 116, cls: 'l'}, {label: 'Stints', w: 900, cls: 'l'}], session.drivers.map(d => {
    const runs = []; for (const l of d.laps) { const r = runs.at(-1); if (r && ((r.stint === l.stint && r.compound === l.compound) || !l.compound || l.compound === 'UNKNOWN')) r.to = l.lap; else runs.push({stint: l.stint, compound: l.compound, from: l.lap, to: l.lap, age: l.tyre_life}); }
    return [place(d), driverCell(d.number, d.colour, d.family), `<span style="display:flex;gap:2px;width:${(d.laps.at(-1)?.lap || 0) / laps * 100}%">${runs.map(r => { const name = {SOFT: 'soft', MEDIUM: 'medium', HARD: 'hard', INTERMEDIATE: 'inter', WET: 'wet'}[r.compound], n = r.to - r.from + 1; return `<span title="${esc(r.compound || 'Unknown')}, laps ${r.from} to ${r.to}" style="flex:${n};height:16px;border-radius:5px;overflow:hidden;background:var(--${name || 'track'});color:${name ? '#0c0e12' : 'var(--muted)'};font-size:10.5px;font-weight:600;line-height:16px;padding-left:6px">${n > 2 ? n : ''}</span>`; }).join('')}</span>`];
  }), {row: 23});
}
export async function render(ctx) {
  const {data, year, go, href, yearParam} = ctx, choice = await pickSession(ctx), {event, name} = choice, heading = title(event, flag), bar = sessionBar(choice, segmented);
  const raw = await data.session(year, event, name).catch(error => ({error})); if (raw.error) return failed({heading, bar, event, name, go, error: raw.error, data});
  const session = readSession({...raw, session: name}), {drivers} = session, race = /^(Race|Sprint)$/.test(name), quali = session.phases.length > 0, top = drivers.find(d => d.fastest?.time === session.record), ideal = drivers.filter(d => finite(d.ideal)).sort((a, b) => a.ideal - b.ideal)[0];
  const lost = drivers.filter(d => finite(d.ideal) && d.fastest).map(d => ({d, v: d.fastest.time - d.ideal})).sort((a, b) => a.v - b.v), trap = drivers.filter(d => finite(d.trap)).sort((a, b) => b.trap - a.trap)[0], link = (d, l) => href('telemetry', '', {...yearParam, round: event.round, session: name, laps: `${d.code}.${l.lap}`});
  const rows = drivers.map(d => ({d, times: pushLaps(d).filter(l => (race ? rules.green(l) : l.time <= d.fastest.time * 1.04)).map(l => l.time)})).filter(r => r.times.length).map(r => ({...r, middle: median(r.times)})).sort((a, b) => a.middle - b.middle), shown = [...drivers].slice(0, race ? 6 : 5);
  const numbers = [...new Set(shown.flatMap(d => (race ? d.laps : pushLaps(d)).map(l => l.lap)))].sort((a, b) => a - b), trapped = drivers.some(d => d.laps.some(l => finite(l.speed_st)));
  // Race gaps to the leader, lap by lap, from the timed laps themselves.
  const clocked = race && drivers.some(d => d.laps.some(l => finite(l.lap_end_seconds)));
  const position = clocked ? (() => { const at = n => drivers.map(d => ({d, t: d.laps.find(l => l.lap === n)?.lap_end_seconds})).filter(x => finite(x.t)).sort((a, b) => a.t - b.t); return numbers.map(n => at(n)); })() : null;
  const caution = race ? [...new Set(drivers.flatMap(d => d.laps.filter(rules.neutralised).map(l => l.lap)))].length : 0;
  const who = (...ds) => ({html: ds.map(d => tag(d.code, d.colour)).join(' ')});
  const html = `<div class="grid">${card('', stats([top && ['Fastest lap', lapTime(session.record), who(top)], ideal && ['Best ideal lap', lapTime(ideal.ideal), who(ideal)], lost.length && ['Least left', fixed(lost[0].v) + ' s', lost[0].v < .0005 ? who(...lost.filter(x => x.v < .0005).map(x => x.d).slice(0, 3)) : who(lost[0].d)], lost.length && ['Most left', fixed(lost.at(-1).v) + ' s', who(lost.at(-1).d)], trap && ['Top speed trap', fixed(trap.trap, 0) + ' km/h', who(...drivers.filter(d => d.trap === trap.trap).slice(0, 4))], race && [`${trackFlag('SC')} Neutralised`, String(caution), 'laps']]))}
    ${card('Every lap', everyLap(session, link), {right: segmented('laps', [['time', 'Time'], ['gap', 'Gap'], ['tyre', 'Tyre age'], ...(trapped ? [['trap', 'Trap']] : [])], view), id: 'every'})}
    ${race ? card('Stints', stints(session)) : ''}
    ${position ? card('Position', '<div id="position"></div>') : ''}
    <div class="col s8 full">${quali ? card('Best lap in each part', '<div id="parts"></div>') : rows.length ? card(race ? 'Green laps and median' : 'Push laps and median', '<div id="spread"></div>') : ''}${numbers.length > 1 ? card('Lap times', '<div id="times"></div>') : ''}</div>
    ${card('Best sectors', table([{label: 'Driver', w: 92, cls: 'l'}, {label: 'S1', w: 56, cls: 'c'}, {label: 'S2', w: 56, cls: 'c'}, {label: 'S3', w: 56, cls: 'c'}, {label: 'Ideal', w: 70, cls: 'c'}, {label: quali ? 'Left' : 'Median', w: quali ? 56 : 70, cls: 'c'}], drivers.map((d, i) => [driverCell(d.number, d.colour, d.code), ...[0, 1, 2].map(j => (drivers.cols ||= [0, 1, 2].map(k => heatColumn(drivers, x => x.best[k], v => fixed(v), {best: 'p'})))[j][i]), (drivers.ideals ||= heatColumn(drivers, x => x.ideal, lapTime, {best: 'p'}))[i], (drivers.middles ||= quali ? heatColumn(drivers, x => (finite(x.ideal) && x.fastest ? x.fastest.time - x.ideal : null), v => fixed(v), {best: 'g'}) : heatColumn(drivers, x => median(pushLaps(x).map(l => l.time)), lapTime, {best: 'p'}))[i]]), {row: 23}), {cls: 's4 full'})}</div>`;
  return {title: `${event.location || event.name} laps`, heading, bar, html, mount(root) {
    root.addEventListener('choose', e => { if (e.detail.name === 'session') void go({session: e.detail.value, round: event.round, laps: ''}); if (e.detail.name === 'laps') { view = e.detail.value; press(e); $('.every', root).closest('.scroll').outerHTML = everyLap(session, link); } });
    plot($('#parts', root), 'Best lap in each part of qualifying by driver', quali ? parts(session) : null);
    plot($('#spread', root), 'Push laps and median by driver', rows.length ? spread(rows) : null);
    const times = lapTimeSeries(shown, race, d => d.laps.filter(l => rules.timed(l) && !rules.neutralised(l) && l.time < session.record * 1.12));
    plot($('#times', root), 'Lap times', lines(shown.map((d, i) => ({name: d.code, tag: d.code, colour: d.colour, dash: shown.slice(0, i).some(o => o.team === d.team), values: times.values[i]})), times.numbers.map(String), {height: 240, low: true, format: v => lapTime(v, 1), detail: v => lapTime(v), titles: times.titles, dots: !race}));
    if (position) plot($('#position', root), 'Position by lap', lines(drivers.map((d, i) => ({name: d.code, tag: d.code, colour: d.colour, dash: drivers.slice(0, i).some(o => o.team === d.team), values: position.map(p => { const k = p.findIndex(x => x.d === d); return k < 0 ? null : k + 1; })})), numbers.map(String), {height: 460, invert: true, lo: 1, hi: drivers.length, ticks: [1, 5, 10, 15, 20].filter(n => n <= drivers.length), format: v => 'P' + v, titles: numbers.map(n => 'Lap ' + n)}));
  }};
}
