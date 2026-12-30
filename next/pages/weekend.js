// Season, Race weekend: one round. The race as one table, with how quick each driver was beside where he finished; its other sessions behind the same switch.
import {$, card, table, cell, heatColumn, driverCell, segmented, flag, place, date, esc, fixed, signed, finite, nothing, press, teamHex} from '../core.js';
import {loadSeason, finishText, finishGap, placeCell} from '../season-model.js';
import {sprintQualifying} from '../form.js';
import {raceCard} from '../race-card.js';
import {nextWeekend} from './preseason.js';
import {load, paceByRound, qualifyingAt, launches} from './cars.js';
import {sessionTable} from './season.js';

let list = '';
const begun = r => r.status === 'done' || Date.parse(r.sessions?.[0]?.start || r.start || r.date) < Date.now();

export async function render(ctx) {
  const {data, params, year, href, yearParam} = ctx, s = await loadSeason(ctx), to = (p, v, q) => href(p, v, {...yearParam, ...q}), link = (words, url) => `<a class="link" href="${url}">${words}</a>`;
  const r = s.rounds.find(x => x.round === Number(params.round) && begun(x)) || s.rounds.findLast(x => x.race?.length || begun(x));
  if (!r) return {title: 'Race weekend', heading: 'Race weekend', html: `<div class="grid">${await nextWeekend(data, await data.comingUp(year), href, '')}</div>`};
  const name = `${flag(r, 30)}${esc(place(r))}`, ran = r.race?.length > 0;
  const calendar = await data.events(year).catch(() => []), event = calendar.find(e => e.round === r.round) || r;
  const [[e], records, grid] = await Promise.all([load(ctx, [event], {pits: true}).catch(() => []), ran ? data.startRecords().catch(() => []) : [], r.sprint?.length || r.sprint_weekend ? sprintQualifying(data, year, r).catch(() => []) : []]);
  if (grid.length) r.sprintGrid = grid.map(x => ({...x, driver: Object.keys(s.drivers).find(id => s.drivers[id].code === x.code) || x.code}));
  // ---------- every driver, one row: where he started and finished, how quick the lap and the race were, his stops and his launch
  const best = e ? qualifyingAt(e).drivers : new Map(), pace = e ? paceByRound([e]).drivers : new Map(), launch = new Map((ran ? launches(records, s, year, calendar, [r])[0]?.list || [] : []).map(x => [x.driver, x.marks?.['100']?.seconds]));
  const stops = new Map(); for (const v of e?.pits?.visits || []) if (finite(v.stop_duration)) stops.set(v.driver, [...(stops.get(v.driver) || []), v.stop_duration]);
  const people = (ran ? r.race : []).map(x => { const d = s.driver(x.driver), q = r.qualifying?.find(y => y.driver === x.driver), own = pace.get(d.code)?.get(r.round); return {id: x.driver, d: {...d, colour: teamHex(year, x.team || d.team)}, team: x.team || d.team, x, q, quali: best.get(d.code), race: own?.pace, margin: own?.margin, stops: stops.get(d.code) || [], launch: launch.get(d.code)}; });
  const sorted = {finish: (a, b) => (a.x.position ?? 99) - (b.x.position ?? 99), quali: (a, b) => (a.quali ?? 99) - (b.quali ?? 99), race: (a, b) => (a.race ?? 99) - (b.race ?? 99)};
  // What stopped a car stands where its time would.
  const cause = new Map((e?.R?.teams || []).flatMap(t => (t.retirements || []).map(x => [x.driver, String(x.cause || x.category || '').replace(/^nowrap \| */, '').replace(/\/(?=\S)/g, ', ').replace(/ [A-Z](?=[a-z])/g, w => w.toLowerCase())])));
  const everyone = () => {
    const rows = [...people].sort((a, b) => (a.x.position ?? 99) - (b.x.position ?? 99)), number = d => v => fixed(v, d), gained = p => (p.x.grid && p.x.position ? p.x.grid - p.x.position : null), launched = rows.filter(p => finite(p.launch)).length * 2 >= rows.length, timed = rows.some(p => p.stops.length);
    const cols = [
      ['Qualifying', 58, p => (p.q ? placeCell(String(p.q.position)) : '')], ['Grid', 46, p => placeCell(p.x.grid ? String(p.x.grid) : 'PL')],
      ['Gained', 52, p => { const g = gained(p); return finite(g) ? cell(g ? signed(g, 0) : '0', g > 0 ? 'g' : g < 0 ? 'r' : 'n') : ''; }],
      ...(rows.some(p => finite(p.quali)) ? [['Quali pace, %', 66, heatColumn(rows, p => p.quali, number(2))]] : []), ...(rows.some(p => finite(p.race)) ? [['Race pace, %', 66, heatColumn(rows, p => p.race, number(2), {tip: p => (finite(p.margin) ? `±${fixed(p.margin, 2)}` : '')})]] : []),
      ...(launched ? [['0 to 100 m, s', 66, heatColumn(rows, p => p.launch, number(2))]] : []), ...(timed ? [['Best stop, s', 62, heatColumn(rows, p => (p.stops.length ? Math.min(...p.stops) : null), number(2))], ['Stops', 44, p => (p.stops.length ? `<span class="mu">${p.stops.length}</span>` : '')]] : []),
      ['Laps', 44, p => `<span class="mu">${p.x.laps ?? ''}</span>`], ['Time', 104, p => (/^\d+$/.test(finishText(p.x)) ? esc(finishGap(r.race, p.x) || '') : `<span class="mu">${esc(cause.get(p.d.code) || {DNF: 'Did not finish', DNS: 'Did not start', DSQ: 'Disqualified', WD: 'Withdrew'}[finishText(p.x)] || p.x.status || '')}</span>`)], ['Points', 48, p => (p.x.points ? `<b>${p.x.points}</b>` : '<span class="mu">0</span>')]];
    return table([{label: '', w: 40, cls: 'c'}, {label: 'Driver', w: 128, cls: 'l'}, ...cols.map(([label, w]) => ({label: label.replace(', ', '<br>'), w, cls: label === 'Time' ? 'r' : 'c'}))], rows.map((p, i) => [finishText(p.x), driverCell(p.d.number, p.d.colour, p.d.family), ...cols.map(([, , get]) => (Array.isArray(get) ? get[i] : get(p)))]), {row: 27, cls: 'wrap', gaps: false, attrs: rows.map(p => `data-go="${to('drivers', '', {driver: p.id})}"`)});
  };
  const kinds = [...(r.sprintGrid?.length ? [['sprint-qualifying', 'Sprint qualifying']] : []), ...(r.sprint?.length ? [['sprint', 'Sprint']] : []), ...(r.qualifying?.length ? [['qualifying', 'Qualifying']] : []), ...(ran ? [['race', 'Race']] : [])]; const shown = kinds.some(k => k[0] === list) ? list : kinds.at(-1)?.[0], sheet = kind => (kind === 'race' ? everyone() : sessionTable(s, r, kind, to));
  const [p1, p2] = r.qualifying || [];
  const links = `<div class="note">${ran ? link('Laps', to('laps', '', {round: r.round, session: 'Race'})) : ''}${p1 && p2 ? link('Pole laps', to('telemetry', '', {round: r.round, session: 'Qualifying', laps: `${s.driver(p1.driver).code},${s.driver(p2.driver).code}`})) : ''}${link('Circuit', to('tracks', '', {round: r.round}))}</div>`;
  const coming = !ran && r.sessions?.some(x => Date.parse(x.start) > Date.now()) ? {year, round: r, session: r.sessions.find(x => Date.parse(x.start) > Date.now())} : null;
  const html = `<div class="grid">${ran ? raceCard(s, r, {right: links, to, name: `Race, ${date(r.date)}`}) : coming ? await nextWeekend(data, coming, href, '') : ''}
    ${kinds.length ? card('Classification', `<div id="one">${sheet(shown)}</div>`, {right: segmented('list', kinds, shown)}) : card('', nothing('Not published yet'))}</div>`;
  return {title: `${place(r)} ${year}`, heading: name, round: r.round, html, mount(root) {
    root.addEventListener('choose', x => { const {name: what, value} = x.detail; if (what === 'list') { list = value; press(x); $('#one', root).innerHTML = sheet(value); } });
  }};
}
