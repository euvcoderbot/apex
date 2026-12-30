// Drivers, Career: the same pages with every season added up. 2018 on comes from the season files, 1991 to 2017 from seasons-before.json; pace scores and style start with career.json.
import {$, NO_ONE, stand, card, table, cell, segmented, picker, pill, tag, mark, pairKey, esc, fixed, signed, finite, sum, stats, emoji, teamHex, teamCell, thisSeason, driverCell, heatColumn, press} from '../core.js';
import {kinds, mountKinds} from '../charts.js';
import {loadSeason, pointsBy, sprintOf} from '../season-model.js';
import {mateGap} from '../form.js';
import {setPair} from '../lap-colours.js';
import {figureRow, pressFigure, driverYear, older, seasonSheet, drawCourse, COLS, F1DB} from './seasons.js';

const SINCE = 2018, STARTS = 10, score = r => (r ? Math.max(1, Math.min(99, 50 + 70 * r[0])) : null);
let whole = null;
/** Everyone since 1991 with his seasons, and every pair of teammates by season: {people: Map(id → {…, rows}), pairs: [{year, a, b, …}]}. a is always the first by id. */
export const careers = data => (whole ||= read(data).catch(e => { whole = null; throw e; }));
async function read(data) {
  const years = Array.from({length: thisSeason() - SINCE + 1}, (_, i) => SINCE + i), [seasons, styles, before, rated, mates, sprints] = await Promise.all([Promise.all(years.map(year => loadSeason({data, year}))), Promise.all(years.map(y => data.drivingStyle(y))), data.seasonsBefore(), data.careers(), data.teammatesBefore(), data.sprintGaps()]);
  // A season short would be a wrong total: better none at all, and the page's own way to try again.
  if (!before) throw Error('The seasons before 2018 did not load');
  const people = new Map(), pairs = [], open = seasons.at(-1)?.rounds.every(r => r.status === 'done') ? 0 : years.at(-1), person = (id, d) => people.get(id) || people.set(id, {id, rows: [], ...d}).get(id);
  for (const [i, s] of [...seasons.entries()].reverse()) for (const x of s?.table || []) { const d = s.driver(x.id); person(x.id, {name: d.name, family: d.family, code: d.code, number: d.number, colour: d.colour, last: years[i], place: x.position}); }
  for (const [id, d] of Object.entries(before?.drivers || {})) { const ends = Math.max(...Object.keys(d.seasons).map(Number)), x = older(before, d.seasons[ends]); person(id, {name: d.name, family: d.family, code: d.code || d.family.slice(0, 3).toUpperCase(), number: d.code || d.family.slice(0, 3).toUpperCase(), colour: x.colour, last: ends, place: x.place ?? 99}); }
  for (const d of people.values()) {
    for (const [y, x] of Object.entries(before?.drivers[d.id]?.seasons || {})) d.rows.push({year: Number(y), ...older(before, x)});
    for (const [i, s] of seasons.entries()) { const x = s && driverYear(s, d.id, styles[i]?.drivers); if (x) d.rows.push({year: years[i], ...x, colour: teamHex(years[i], x.team)}); }
    d.rows.sort((x, y) => x.year - y.year); d.total = totals(d.rows, open); d.pace = rated?.drivers[d.id]?.ratings || {}; d.sole = (rated?.drivers[d.id]?.mates ?? 0) < 2;
  }
  const race = new Map((mates?.race || []).map(([y, a, b, gap]) => [`${y}|${a}|${b}`, gap])), pace = (y, a, b) => race.get(`${y}|${a}|${b}`) ?? (g => (finite(g) ? -g : null))(race.get(`${y}|${b}|${a}`));
  for (const [year, team, a, b, weekends, qa, qb, ra, rb, pa, pb, gap] of before?.pairs || []) pairs.push({year, team: before.teams[team][0], colour: before.teams[team][1], a, b, weekends, qualifying: [qa, qb], race: [ra, rb], points: [pa, pb], gap, pace: pace(year, a, b)});
  for (const [i, s] of seasons.entries()) for (const t of s?.teammates || []) {
    const flip = t.a > t.b, [a, b] = flip ? [t.b, t.a] : [t.a, t.b], way = v => (v ? (flip ? [v[1], v[0]] : [...v]) : [0, 0]), shared = s.done.filter(r => t.weekends.some(w => w.round === r.round)), own = id => sum(shared.map(r => pointsBy(s.results.get(id)?.get(r.round), sprintOf(r, id))));
    pairs.push({year: years[i], team: s.team(t.team).name, colour: teamHex(years[i], t.team), a, b, weekends: t.weekends.length, qualifying: way(t.tally.qualifying), race: way(t.tally.race), sprint: way(t.tally.sprint), points: [own(a), own(b)], gap: mateGap(shared, sprints?.[years[i]], a, b), pace: pace(years[i], a, b)});
  }
  return {people, pairs, order: [...people.values()].filter(d => d.last >= SINCE || d.total.races >= STARTS).sort((x, y) => y.last - x.last || x.place - y.place)};
}
/** What a driver's seasons add up to. Averages count every race once. */
function totals(rows, open) {
  const all = k => sum(rows.map(x => x[k] || 0)), races = all('races') || 1, by = (k, n) => { const v = rows.filter(x => finite(x[k]) && n(x) > 0); return v.length ? sum(v.map(x => x[k] * n(x))) / sum(v.map(n)) : null; }, ended = rows.filter(x => x.year !== open && finite(x.place) && x.place), best = ended.length ? Math.min(...ended.map(x => x.place)) : null;
  return {seasons: rows.length, races: all('races'), titles: ended.filter(x => x.place === 1).length, best, bestIn: ended.filter(x => x.place === best).map(x => x.year), points: all('points'), each: all('points') / races, share: by('share', x => x.races), wins: all('wins'), podiums: all('podiums'), poles: all('poles'), fastest: all('fastest'), winRate: all('wins') / races * 100, podiumRate: all('podiums') / races * 100, poleRate: all('poles') / races * 100, quali: by('quali', x => x.races), finish: by('finish', x => x.races - (x.out || 0)), out: all('out'), outRate: all('out') / races * 100, gap: by('gap', x => x.races)};
}
const span = v => (v.length > 1 ? `${Math.min(...v)}–${String(Math.max(...v)).slice(2)}` : String(v[0] ?? '')), list = v => { const out = []; for (const y of v) { const had = out.at(-1); if (had?.at(-1) === y - 1) had.push(y); else out.push([y]); } return out.map(span).join(', '); };
/** The seasons two drivers shared, seen from the first. */
const sharing = (pairs, x, y) => pairs.filter(p => (p.a === x && p.b === y) || (p.a === y && p.b === x)).map(p => (p.a === x ? p : {...p, a: x, b: y, ...Object.fromEntries(['qualifying', 'race', 'sprint', 'points'].map(k => [k, p[k] && [p[k][1], p[k][0]]])), gap: finite(p.gap) ? -p.gap : null, pace: finite(p.pace) ? -p.pace : null})).sort((p, q) => p.year - q.year || q.weekends - p.weekends);
const added = v => ({weekends: sum(v.map(p => p.weekends)), ...Object.fromEntries(['qualifying', 'race', 'sprint', 'points'].map(k => [k, [0, 1].map(i => sum(v.map(p => p[k]?.[i] || 0)))])), ...Object.fromEntries(['gap', 'pace'].map(k => { const w = v.filter(p => finite(p[k])); return [k, w.length ? sum(w.map(p => p[k] * p.weekends)) / sum(w.map(p => p.weekends)) : null]; }))});
/** Every teammate of a driver, the latest first: [[id, seasons together]]. */
const matesOf = (pairs, id) => { const got = new Map(); for (const p of pairs) if (p.a === id || p.b === id) { const o = p.a === id ? p.b : p.a; if (!got.has(o)) got.set(o, sharing(pairs, id, o)); } return [...got].sort((x, y) => Math.max(...y[1].map(p => p.year)) - Math.max(...x[1].map(p => p.year)) || sum(y[1].map(p => p.weekends)) - sum(x[1].map(p => p.weekends))); };
const points = v => fixed(v, Number.isInteger(v) ? 0 : 1), two = ([x, y] = [0, 0], f = String) => (x + y ? `<span class="${x > y ? 'b' : 'mu'}">${f(x)}</span> to <span class="${y > x ? 'b' : 'mu'}">${f(y)}</span>` : ''), ahead = (v, a, b) => (finite(v) ? `<span class="who">${fixed(Math.abs(v), 2)}${tag((v >= 0 ? a : b).code, (v >= 0 ? a : b).colour)}</span>` : '');
const face = d => driverCell(d.number || d.code, d.colour, d.family), names = c => c.order.map(d => [d.id, innerWidth < 700 ? d.family || d.name : d.name, pill(d.number || d.code, d.colour)]), older1991 = d => d.rows[0]?.year < SINCE, credit = (...who) => (who.some(older1991) ? F1DB : '');
/** Career pace scores with their range, faint where they rest on one teammate. */
const paces = d => ['quali', 'race'].filter(k => d.pace[k]).map(k => [k === 'quali' ? 'Quali rating' : 'Race rating', fixed(score(d.pace[k]), 0), `± ${fixed(70 * d.pace[k][1], 0)}${d.sole ? ', one teammate' : ''}`]);

export const render = async ctx => ({'head-to-head': headToHead, all: everyone})[ctx.view]?.(ctx, await careers(ctx.data)) || profile(ctx, await careers(ctx.data));
const wanted = (c, ...ids) => ids.find(id => c.people.has(id)) || c.order[0].id;

let measure = 'place';
async function profile({params, go, href}, c) {
  const d = c.people.get(wanted(c, params.driver, params.a)), t = d.total, rate = (n, of) => (n ? `${fixed(n / of * 100, 0)}%` : ''), keys = Object.keys(COLS).filter(k => d.rows.some(x => finite(x[k])));
  if (!keys.includes(measure)) measure = 'place'; setPair(d.colour, d.colour);
  const row = (name, get, {digits = 0, low = false, words} = {}) => ({name, low, say: v => fixed(v, digits), of: (c.order.includes(d) ? c.order : [...c.order, d]).map(x => [x.family, get(x.total), x === d, words?.(x.total)])}), part = k => ({words: v => `${v[k] || 0}${v[k] ? `, ${rate(v[k], v.races)}` : ''}`});
  const field = [['Results', [row('Wins', v => v.wins || 0, part('wins')), row('Podiums', v => v.podiums || 0, part('podiums')), row('Poles', v => v.poles || 0, part('poles')), row('Fastest laps', v => v.fastest || 0, part('fastest')), row('DNFs', v => (v.out || 0) / (v.races || 1), {...part('out'), low: true})]], ['Points and averages', [row('Points', v => v.points, {words: v => points(v.points)}), row('Points a race', v => v.each, {digits: 1}), row('Average qualifying', v => v.quali, {digits: 1, low: true}), row('Average finish', v => v.finish, {digits: 1, low: true})]]].map(([title, rows]) => [title, rows.filter(r => finite(r.of.find(q => q[2])[1]))]);
  const html = `<div class="grid pair-page">${card('', `<div class="profile">${stand({...d, number: d.number || d.code}, {heading: 'h2', name: d.name, lines: [`${pill(d.number || d.code, d.colour)} ${span(d.rows.map(x => x.year))}`]})}<div class="profile-facts">${stats([['Seasons', String(t.seasons), `${t.races} races`], [t.titles ? emoji('🏆', 'Titles') : 'Titles', String(t.titles), t.titles ? list(t.bestIn) : ''], !t.titles && t.best && ['Best season', 'P' + t.best, list(t.bestIn)], finite(t.share) && ['Of the champion’s points', fixed(t.share, 0) + '%'], ...paces(d)])}${kinds(field)}</div></div>`)}
    ${card('Season by season', seasonSheet(d.rows, d.rows.map(x => x.year), keys, year => (year < SINCE ? '' : href('drivers', '', {year, driver: d.id}))))}
    ${card(`<span id="what">${COLS[measure][0]}</span>`, `${figureRow(keys, measure)}<div id="course"></div>`)}
</div>${credit(d)}`;
  return {title: `${d.name}, career`, heading: 'Drivers', right: `<a class="btn float" href="${href('drivers', 'head-to-head', {year: 'career', a: d.id})}">Head to head</a><a class="btn float" href="${href('drivers', 'style', {year: 'career', a: d.id})}">Driving style</a>${picker('driver', names(c), d.id, 'Driver')}`, html, mount(root) {
    const chart = () => { $('#what', root).textContent = COLS[measure][0]; const from = d.rows[0].year, all = Array.from({length: d.rows.at(-1).year - from + 1}, (_, i) => from + i); drawCourse(root, [d], [all.map(y => d.rows.find(x => x.year === y) || null)], all, measure); }; chart();
    mountKinds(root, field, `${d.name} among every driver`, d.colour);
    root.addEventListener('choose', e => { const {name, value} = e.detail; if (name === 'driver') void go({driver: value, a: '', b: ''}); if (name === 'measure') { measure = value; pressFigure(root, value); chart(); } });
  }};
}
/** One row a teammate: how often each was ahead, and by how much. */
function mateTable(c, d, mates, href) {
  return table([{label: 'Teammate', w: 130, cls: 'l'}, {label: 'Seasons', w: 96, cls: 'l'}, {label: 'Weekends', w: 66, cls: 'c'}, {label: 'Qualifying', w: 84, cls: 'c'}, {label: 'Race', w: 84, cls: 'c'}, {label: 'Points', w: 110, cls: 'c'}, {label: 'Quali gap, %', w: 96, cls: 'c'}, {label: 'Race pace gap, %', w: 116, cls: 'c'}], mates.map(([id, v]) => { const o = c.people.get(id), t = added(v); return [o ? face(o) : esc(id), list([...new Set(v.map(p => p.year))]), t.weekends, two(t.qualifying), two(t.race), two(t.points, points), o ? ahead(t.gap, d, o) : '', o ? ahead(t.pace, d, o) : '']; }), {row: 30, sort: false, attrs: mates.map(([id]) => `data-go="${href('drivers', 'head-to-head', {year: 'career', a: d.id, b: id})}"`)});
}

const pairBar = (c, a, b = '') => `${picker('a', names(c), a, 'First driver')}${b ? '<span class="mu">vs</span>' : ''}${picker('b', [NO_ONE, ...names(c).filter(x => x[0] !== a)], b, 'Second driver')}`;
const pairChoice = (root, go, a, b) => root.addEventListener('choose', e => { const {name, value} = e.detail; if (name === 'a') void go({a: value, b: value === b ? '' : b, driver: ''}); if (name === 'b') void go({a, b: value, driver: ''}); });
async function headToHead(ctx, c) {
  const {params, go, href} = ctx, first = wanted(c, params.a, params.driver); if (!c.people.has(params.b) || params.b === first) return teammates(ctx, c, first);
  const second = params.b, [a, b] = [first, second].map(id => c.people.get(id)), v = sharing(c.pairs, first, second), t = added(v), score2 = (label, [x, y], note) => `<div><dt>${label}</dt><dd>${x}<i>–</i>${y}<small>${note || '&nbsp;'}</small></dd></div>`, lead = x => (x >= 0 ? a : b).code;
  const person = (d, cls) => `<div class="person ${cls}">${stand({...d, number: d.number || d.code}, {cls, side: cls ? 'b' : 'a', heading: 'h2', lines: [`${pill(d.number || d.code, d.colour)} ${span(d.rows.map(x => x.year))}`]})}</div>`;
  const scores = v.length ? `${score2('Qualifying', t.qualifying, finite(t.gap) ? `${fixed(Math.abs(t.gap), 2)}% ${lead(t.gap)}` : '')}${score2('Race', t.race, finite(t.pace) ? `${fixed(Math.abs(t.pace), 2)}% ${lead(t.pace)}` : '')}${score2('Points', t.points.map(points))}` : `${score2('Titles', [a.total.titles, b.total.titles])}${score2('Wins', [a.total.wins, b.total.wins])}${score2('Poles', [a.total.poles, b.total.poles])}`;
  const cols = [['Quali rating', d => score(d.pace.quali), 0], ['Race rating', d => score(d.pace.race), 0], ['Titles', d => d.total.titles, 0], ['Seasons', d => d.total.seasons, 0], ['Races', d => d.total.races, 0], ['Wins', d => d.total.wins, 0], ['Races won, %', d => d.total.winRate, 1], ['Podiums', d => d.total.podiums, 0], ['Races on the podium, %', d => d.total.podiumRate, 1], ['Poles', d => d.total.poles, 0], ['Races from pole, %', d => d.total.poleRate, 1], ['Fastest laps', d => d.total.fastest, 0], ['Of the champion’s points, %', d => d.total.share, 0], ['Average quali', d => d.total.quali, 1, 1], ['Average finish', d => d.total.finish, 1, 1], ['DNFs, %', d => d.total.outRate, 1, 1]];
  const duel = cols.map(([label, get, digits, low]) => [label, get(a), get(b), digits, low]).filter(([, x, y]) => finite(x) && finite(y)).map(([label, x, y, digits, low]) => { const w = fixed(x, digits) === fixed(y, digits) || ['Seasons', 'Races'].includes(label) ? 0 : (low ? x < y : x > y) ? 1 : -1, share = q => (low ? (q === Math.min(x, y) ? 1 : Math.min(x, y) / q) : q / (Math.max(x, y) || 1)) * 100; return `<div><span class="${w > 0 ? 'win' : 'mu'}">${fixed(x, digits)}</span><span class="bar left"><i style="width:${share(x)}%;background:${w >= 0 ? 'var(--a)' : 'var(--muted)'};opacity:${w >= 0 ? 1 : .45}"></i></span><span>${label}</span><span class="bar"><i style="left:0;width:${share(y)}%;background:${w <= 0 ? 'var(--s)' : 'var(--muted)'};opacity:${w <= 0 ? 1 : .45}"></i></span><span class="${w < 0 ? 'win' : 'mu'}">${fixed(y, digits)}</span></div>`; }).join('');
  const from = Math.min(a.rows[0].year, b.rows[0].year), years = Array.from({length: Math.max(a.last, b.last) - from + 1}, (_, i) => from + i), keys = Object.keys(COLS).filter(k => [a, b].some(d => d.rows.some(x => finite(x[k])))); if (!keys.includes(measure)) measure = 'place'; setPair(a.colour, b.colour);
  const sprints = sum(t.sprint) > 0, line = (label, team, p) => [label, team, p.weekends, two(p.qualifying), two(p.race), ...(sprints ? [two(p.sprint)] : []), two(p.points, points), ahead(p.gap, a, b), ahead(p.pace, a, b)];
  const html = `<div class="grid pair-page">${card('', `<div class="versus">${person(a, '')}<dl class="score">${scores}</dl>${person(b, 'side-b')}</div>`)}
    ${v.length ? card('As teammates', table([{label: 'Season', w: 62, cls: 'l b'}, {label: 'Team', w: 120, cls: 'l'}, {label: 'Weekends', w: 66, cls: 'c'}, {label: 'Qualifying', w: 84, cls: 'c'}, {label: 'Race', w: 84, cls: 'c'}, ...(sprints ? [{label: 'Sprint', w: 72, cls: 'c'}] : []), {label: 'Points', w: 110, cls: 'c'}, {label: 'Quali gap, %', w: 92, cls: 'c'}, {label: 'Race pace gap, %', w: 116, cls: 'c'}], [...v.map(p => line(p.year, teamCell(p.team, p.colour), p)).reverse(), ...(v.length > 1 ? [line('All', '', t)] : [])], {row: 30, sort: false, gaps: false, attrs: v.map(p => (p.year < SINCE ? '' : `data-go="${href('drivers', 'head-to-head', {year: p.year, a: first, b: second})}"`)).reverse()}), {right: pairKey(a.code, b.code)}) : ''}
    ${card('Career', `<div class="duel">${duel}</div>`, {id: 'duel', right: pairKey(a.code, b.code)})}${card(`<span id="what">${COLS[measure][0]}</span>`, `${figureRow(keys, measure)}<div id="course"></div>`)}</div>${credit(a, b)}`;
  return {title: `${a.family} and ${b.family}, career`, heading: 'Head to head', bar: pairBar(c, first, second), html, mount(root) {
    const chart = () => { $('#what', root).textContent = COLS[measure][0]; drawCourse(root, [a, b], [a, b].map(d => years.map(y => d.rows.find(x => x.year === y) || null)), years, measure, 300); }; chart();
    root.addEventListener('choose', e => { const {name, value} = e.detail; if (name === 'measure') { measure = value; pressFigure(root, value); chart(); } }); pairChoice(root, go, first, second);
  }};
}

/** One driver: every teammate he has had. */
async function teammates({go, href}, c, first) {
  const d = c.people.get(first), mates = matesOf(c.pairs, d.id), t = added(mates.flatMap(([, v]) => v)), won = k => mates.filter(([, v]) => { const q = added(v)[k]; return q[0] > q[1]; }).length, count = mates.length, best = k => [...mates].filter(([, v]) => finite(added(v)[k]) && added(v).weekends >= 10).sort((x, y) => added(x[1])[k] - added(y[1])[k]), closest = best('gap')[0], name = q => ({html: tag(c.people.get(q[0]).code, c.people.get(q[0]).colour)});
  const html = `<div class="grid">${card('', `<div class="profile">${stand({...d, number: d.number || d.code}, {heading: 'h2', name: d.name, lines: [`${pill(d.number || d.code, d.colour)} ${span(d.rows.map(x => x.year))}`]})}<div class="profile-facts">${stats([['Teammates', String(count)], ['Qualifying', two(t.qualifying), `beat ${won('qualifying')} of ${count}`], ['Race', two(t.race), `beat ${won('race')} of ${count}`], ['Points', two(t.points, points), `beat ${won('points')} of ${count}`], closest && ['Hardest in qualifying', signed(added(closest[1]).gap, 2) + '%', name(closest)]])}</div></div>`)}
    ${count ? card('Every teammate', mateTable(c, d, mates, href)) : ''}</div>${credit(d)}`;
  return {title: `${d.name}, head to head`, heading: 'Head to head', bar: pairBar(c, first), html, mount(root) { pairChoice(root, go, first, ''); }};
}

let who = 'now';
async function everyone({href}, c) {
  const now = thisSeason(), cols = [['Seasons', d => d.total.seasons, 0], ['Races', d => d.total.races, 0], ['Titles', d => d.total.titles, 0, 1], ['Wins', d => d.total.wins, 0, 1], ['Won, %', d => d.total.winRate, 1, 1], ['Podiums', d => d.total.podiums, 0, 1], ['Podium, %', d => d.total.podiumRate, 1, 1], ['Poles', d => d.total.poles, 0, 1], ['Pole, %', d => d.total.poleRate, 1, 1], ['Fastest laps', d => d.total.fastest, 0, 1], ['Points', d => d.total.points, 0, 1], ['Points share, %', d => d.total.share, 0, 1, 'His points against the champion’s, over his seasons: free of the points systems'], ['Average quali', d => d.total.quali, 1, 0], ['Average finish', d => d.total.finish, 1, 0], ['DNFs, %', d => d.total.outRate, 0, 0], ['Quali rating', d => score(d.pace.quali), 0, 1], ['Race rating', d => score(d.pace.race), 0, 1]];
  const draw = () => { const rows = c.order.filter(d => who === 'all' || d.last === now); if (who === 'all') rows.sort((x, y) => y.total.titles - x.total.titles || y.total.wins - x.total.wins || y.total.podiums - x.total.podiums || y.total.races - x.total.races); const made = cols.map(([, get, digits, high]) => (high === undefined ? rows.map(d => cell(get(d), 'n')) : heatColumn(rows.map(get), v => v, v => fixed(v, digits), {high: Boolean(high)}))); return table([{label: 'Driver', w: 128, cls: 'l'}, {label: 'Years', w: 104, cls: 'l'}, ...cols.map(([l, , , , title]) => ({label: l, w: 52, cls: 'c', title}))], rows.map((d, i) => [face(d), `<span class="mu">${span(d.rows.map(x => x.year))}</span>`, ...made.map(m => m[i])]), {row: 26, cls: 'wrap all', attrs: rows.map(d => `data-go="${href('drivers', '', {year: 'career', driver: d.id})}"`)}); };
  return {title: 'All drivers, career', heading: 'All drivers', html: `<div class="grid">${card('Career', draw(), {right: segmented('who', [['now', `${now} drivers`], ['all', 'Since 1991']], who)})}</div>${F1DB}`, mount(root) { root.addEventListener('choose', e => { if (e.detail.name === 'who') { who = e.detail.value; press(e); $('.all', root).closest('.scroll').outerHTML = draw(); } }); }};
}
