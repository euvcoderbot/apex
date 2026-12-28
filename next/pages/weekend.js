// Season, Race weekend: everything one round gave, on one page. Each part has its own page for the whole season; here they meet.
import {$, card, table, cell, heatColumn, driverCell, segmented, split, flag, place, date, drawn, esc, fixed, signed, finite, tag, nothing, press, teamHex} from '../core.js';
import {loadSeason, finishText, placeCell, pointsBy, sprintOf} from '../season-model.js';
import {sharedGap, sprintQualifying} from '../form.js';
import {readSession} from '../sessions.js';
import {raceCard} from '../race-card.js';
import {nextWeekend} from './preseason.js';
import {load, paceByRound, qualifyingAt, launches} from './cars.js';
import {stints} from './laps.js';
import {sessionTable} from './season.js';

let list = '', order = 'finish';
const begun = r => r.status === 'done' || Date.parse(r.sessions?.[0]?.start || r.start || r.date) < Date.now();

export async function render(ctx) {
  const {data, params, year, href, yearParam} = ctx, s = await loadSeason(ctx), to = (p, v, q) => href(p, v, {...yearParam, ...q}), link = (words, url) => `<a class="link" href="${url}">${words}</a>`;
  const r = s.rounds.find(x => x.round === Number(params.round) && begun(x)) || s.rounds.findLast(x => x.race?.length || begun(x));
  if (!r) return {title: 'Race weekend', heading: 'Race weekend', html: `<div class="grid">${await nextWeekend(data, await data.comingUp(year), href, '')}</div>`};
  const name = `${flag(r, 30)}${esc(place(r))}`, ran = r.race?.length > 0, seen = s.done.findIndex(x => x.round === r.round);
  const calendar = await data.events(year).catch(() => []), event = calendar.find(e => e.round === r.round) || r;
  const [[e], records, upgrades, grid] = await Promise.all([load(ctx, [event], {pits: true}).catch(() => []), ran ? data.startRecords().catch(() => []) : [], year >= 2022 ? data.upgrades(year).catch(() => null) : null, r.sprint?.length || r.sprint_weekend ? sprintQualifying(data, year, r).catch(() => []) : []]);
  if (grid.length) r.sprintGrid = grid.map(x => ({...x, driver: Object.keys(s.drivers).find(id => s.drivers[id].code === x.code) || x.code}));
  // ---------- every driver, one row: where he started and finished, how quick the lap and the race were, his stops and his launch
  const best = e ? qualifyingAt(e).drivers : new Map(), pace = e ? paceByRound([e]).drivers : new Map(), launch = new Map((ran ? launches(records, s, year, calendar, [r])[0]?.list || [] : []).map(x => [x.driver, x.marks?.['100']?.seconds]));
  const stops = new Map(); for (const v of e?.pits?.visits || []) if (finite(v.stop_duration)) stops.set(v.driver, [...(stops.get(v.driver) || []), v.stop_duration]);
  const people = (ran ? r.race : r.sprint?.length ? r.sprint : r.qualifying || []).map(x => { const d = s.driver(x.driver), q = r.qualifying?.find(y => y.driver === x.driver), sprint = sprintOf(r, x.driver), own = pace.get(d.code)?.get(r.round); return {id: x.driver, d: {...d, colour: teamHex(year, x.team || d.team)}, team: x.team || d.team, x, q, sprint, quali: best.get(d.code), race: own?.pace, margin: own?.margin, stops: stops.get(d.code) || [], launch: launch.get(d.code), points: pointsBy(ran ? x : null, sprint)}; });
  const sorted = {finish: (a, b) => (a.x.position ?? 99) - (b.x.position ?? 99), quali: (a, b) => (a.quali ?? 99) - (b.quali ?? 99), race: (a, b) => (a.race ?? 99) - (b.race ?? 99)};
  const everyone = () => {
    const rows = [...people].sort(sorted[order] || sorted.finish), number = d => v => fixed(v, d), gained = p => (p.x.grid && p.x.position ? p.x.grid - p.x.position : null), launched = rows.filter(p => finite(p.launch)).length * 2 >= rows.length, timed = rows.some(p => p.stops.length);
    const cols = [
      ['Qualifying', 58, p => (p.q ? placeCell(String(p.q.position)) : '')], ['Grid', 46, p => placeCell(p.x.grid ? String(p.x.grid) : 'PL')], ['Finish', 52, p => placeCell(finishText(p.x))],
      ['Gained', 52, p => { const g = gained(p); return finite(g) ? cell(g ? signed(g, 0) : '0', g > 0 ? 'g' : g < 0 ? 'r' : 'n') : ''; }],
      ...(rows.some(p => finite(p.quali)) ? [['Quali pace, %', 66, heatColumn(rows, p => p.quali, number(2))]] : []), ...(rows.some(p => finite(p.race)) ? [['Race pace, %', 66, heatColumn(rows, p => p.race, number(2), {tip: p => (finite(p.margin) ? `±${fixed(p.margin, 2)}` : '')})]] : []),
      ...(launched ? [['0 to 100 m, s', 66, heatColumn(rows, p => p.launch, number(2))]] : []), ...(timed ? [['Best stop, s', 62, heatColumn(rows, p => (p.stops.length ? Math.min(...p.stops) : null), number(2))], ['Stops', 44, p => (p.stops.length ? `<span class="mu">${p.stops.length}</span>` : '')]] : []),
      ...(r.sprint?.length ? [['Sprint', 50, p => (p.sprint ? placeCell(finishText(p.sprint)) : '')]] : []), ['Points', 48, p => (p.points ? `<b>${p.points}</b>` : '<span class="mu">0</span>')]];
    return table([{label: 'Driver', w: 128, cls: 'l'}, ...cols.map(([label, w]) => ({label: label.replace(', ', '<br>'), w, cls: 'c'}))], rows.map((p, i) => [driverCell(p.d.number, p.d.colour, p.d.family), ...cols.map(([, , get]) => (Array.isArray(get) ? get[i] : get(p)))]), {row: 27, cls: 'wrap', gaps: false, sort: false, attrs: rows.map(p => `data-go="${to('drivers', '', {driver: p.id})}"`)});
  };
  // ---------- teammates: the same car, so the gap is the driver
  const cars = [...new Set(people.map(p => p.team))].map(t => { const [a, b] = people.filter(p => p.team === t).sort((x, y) => (s.table.findIndex(d => d.id === x.id) - s.table.findIndex(d => d.id === y.id))); return a && b ? {t, a, b, quali: sharedGap(a.q, b.q), race: finite(a.race) && finite(b.race) ? b.race - a.race : null} : null; }).filter(c => c && (finite(c.quali) || finite(c.race)));
  const mates = () => { const wide = Math.max(.1, ...cars.flatMap(c => [c.quali, c.race]).filter(finite).map(Math.abs)), side = (c, v) => (finite(v) ? `<span class="duo">${split(-v, wide, drawn(c.a.d.colour), drawn(c.a.d.colour))}<b>${fixed(Math.abs(v), 2)}</b>${tag((v >= 0 ? c.a : c.b).d.code, c.a.d.colour)}</span>` : ''); return table([{label: 'Team', w: 122, cls: 'l'}, {label: 'Qualifying, %', w: innerWidth < 700 ? 118 : 160, cls: 'l'}, {label: 'Race pace, %', w: innerWidth < 700 ? 118 : 160, cls: 'l'}], cars.map(c => [s.teamCell(c.t), side(c, c.quali), side(c, c.race)]), {row: 27, gaps: false, sort: false}); };
  // ---------- the championship before and after
  const at = i => s.standings.drivers[i]?.table || [], table1 = at(s.standings.drivers.findIndex(x => x.round === r.round)), table0 = seen > 0 ? at(s.standings.drivers.findIndex(x => x.round === s.done[seen - 1].round)) : [];
  const title = () => table([{label: '', w: 26, cls: 'c'}, {label: 'Driver', w: 124, cls: 'l'}, {label: 'Points', w: 50, cls: 'b'}, {label: 'Gap', w: 50, cls: 'mu'}, {label: 'Scored', w: 52, cls: 'c'}, ...(table0.length ? [{label: 'Places', w: 48, cls: 'c'}] : [])], table1.slice(0, 10).map((d, i) => { const was = table0.find(x => x.id === d.id), up = was ? was.position - d.position : 0; return [d.position, s.cell(d.id), d.points, i ? signed(d.points - table1[0].points, 0) : '', cell(signed(d.points - (was?.points || 0), 0) || '0', d.points > (was?.points || 0) ? 'h5' : 'n'), ...(table0.length ? [up ? `<span class="${up > 0 ? 'up' : 'down'}">${signed(up, 0)}</span>` : '<span class="mu">0</span>'] : [])]; }), {row: 27, sort: false});
  // ---------- what the teams brought, and what stopped them
  const brought = (upgrades?.items || []).filter(x => x.round === r.round), out = (e?.R?.teams || []).flatMap(t => (t.retirements || []).map(x => ({...x, team: t.team})));
  const teams = [...new Set(brought.map(x => x.team))].map(t => [s.teamCell(t), esc(brought.filter(x => x.team === t).map((x, i) => (i ? String(x.component).toLowerCase() : x.component)).join(', '))]);
  const kinds = [...(r.sprintGrid?.length ? [['sprint-qualifying', 'Sprint qualifying']] : []), ...(r.sprint?.length ? [['sprint', 'Sprint']] : []), ...(r.qualifying?.length ? [['qualifying', 'Qualifying']] : []), ...(ran ? [['race', 'Race']] : [])]; const shown = kinds.some(k => k[0] === list) ? list : (kinds.find(k => k[0] === 'qualifying') || kinds.at(-1))?.[0];
  const [p1, p2] = r.qualifying || [];
  const links = `<div class="note">${ran ? link('Laps', to('laps', '', {round: r.round, session: 'Race'})) : ''}${p1 && p2 ? link('Pole laps', to('telemetry', '', {round: r.round, session: 'Qualifying', laps: `${s.driver(p1.driver).code},${s.driver(p2.driver).code}`})) : ''}${link('Circuit', to('tracks', '', {round: r.round}))}</div>`;
  const coming = !ran && r.sessions?.some(x => Date.parse(x.start) > Date.now()) ? {year, round: r, session: r.sessions.find(x => Date.parse(x.start) > Date.now())} : null;
  const html = `<div class="grid">${ran ? raceCard(s, r, {cls: 's7 full', right: links, name: `Race, ${date(r.date)}`}) : coming ? await nextWeekend(data, coming, href, '') : ''}
    ${ran && table1.length ? card('Championship', title(), {cls: 's5 full', right: link('Standings', to('season', '', {}))}) : ''}
    ${ran && people.length ? card('Every driver', `<div id="people">${everyone()}</div>`, {right: segmented('order', [['finish', 'Finish'], ...(people.some(p => finite(p.quali)) ? [['quali', 'Quali pace']] : []), ...(people.some(p => finite(p.race)) ? [['race', 'Race pace']] : [])], order)}) : ''}
    ${ran && e ? card('Strategy', `<div id="stints"><div class="hold" style="min-height:${people.length * 24 + 24}px"></div></div>`, {cls: 's7 full', right: link('Laps by tyre', to('laps', '', {round: r.round, session: 'Race'}))}) : ''}
    ${cars.length || out.length ? `<div class="col ${ran ? 's5' : ''} full">${cars.length ? card('Teammates', mates(), {right: link('Season', to('drivers', 'teammates', {}))}) : ''}${out.length ? card('DNFs', table([{label: 'Driver', w: 78, cls: 'l'}, {label: 'Cause', w: 190, cls: 'l multiline'}, {label: 'Lap', w: 40, cls: 'mu'}], out.map(x => { const p = people.find(y => y.d.code === x.driver); return [driverCell(p?.d.number ?? '', p?.d.colour || '#8b8b93', x.driver), esc(String(x.cause || x.category || 'Unknown').replace(/^nowrap \| */, '').replace(/\/(?=\S)/g, ', ').replace(/ [A-Z](?=[a-z])/g, x => x.toLowerCase())), p?.x.laps ?? '']; }), {row: 27, gaps: false}), {right: link('Reliability', to('cars', 'reliability', {}))}) : ''}</div>` : ''}
    ${kinds.length ? card('Classification', `<div id="one">${sessionTable(s, r, shown, to)}</div>`, {cls: `${teams.length ? 's7' : ''} full`, right: segmented('list', kinds, shown)}) : card('', nothing('Not published yet'))}
    ${teams.length ? card('Upgrades', table([{label: 'Team', w: 104, cls: 'l'}, {label: 'Parts', w: 240, cls: 'l multiline'}], teams, {row: 27, gaps: false, sort: false}), {cls: 's5 full own-height', right: link('Upgrades', to('cars', 'upgrades', {}))}) : ''}</div>`;
  return {title: `${place(r)} ${year}`, heading: name, round: r.round, html, mount(root) {
    root.addEventListener('choose', x => { const {name: what, value} = x.detail; if (what === 'order') { order = value; press(x); $('#people', root).innerHTML = everyone(); } if (what === 'list') { list = value; press(x); $('#one', root).innerHTML = sessionTable(s, r, value, to); } });
    // The race's laps are the largest file of the weekend: its stints follow the rest of the page.
    const box = $('#stints', root); if (box) void data.session(year, event, 'Race').then(raw => { if (box.isConnected) box.innerHTML = stints(readSession({...raw, session: 'Race'})); }).catch(() => { if (box.isConnected) box.innerHTML = nothing('Not published yet'); });
  }};
}
