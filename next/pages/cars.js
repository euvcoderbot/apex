// Cars: how the cars compare, measure by measure.
import {$, card, segmented, picker, table, cell, heatColumn, signedColumn, delta, heatStep, teamCell, driverCell, swatch, dataHex, drawn, flag, place, esc, fixed, signed, finite, best, split, sum, range, roundCode, roundHead, stats, legend, teamShort, teamTag, nothing, press} from '../core.js';
import {plot, scatter, lines, manyControl, setMany, few, roomFor, text, rect, tipTable} from '../charts.js';
import {loadSeason, whyNot, finishText} from '../season-model.js';
import {readSession} from '../sessions.js';
import {raceRound, pool} from '../race-laps.js';
import * as E from '../engine/cars.js';
import {acrossRounds, qualifyingPace, movement, degradation, lapsCompleted, marginOf, FIELD, STINT_LAPS, STINT_SUM} from '../estimates.js';
import {speedDomainSeason, speedDomainTradeOff} from '../../speed-domain.js';
import {enough, speedChoice} from '../../lib/speed-choice.mjs';

const tag = teamTag;
export const render = ctx => ({pace, corners, tyres, starts, upgrades, reliability})[ctx.view]?.(ctx) || overview(ctx);

// ---------- loading: one GP is one record, kept for every page
const store = new Map(), inFlight = new WeakMap();
/** The rounds in scope: the season unless asked otherwise, the latest three with results, or a list chosen by hand. */
async function scopeOf(ctx, fallback = 'season') {
  const events = await ctx.data.events(ctx.year), now = Date.now(), ran = events.filter(e => E.completed(e, 'Race', now) || E.completed(e, 'Qualifying', now));
  const known = await Promise.all(ran.map(e => ctx.data.availability(ctx.year, e))), usable = ran.filter((e, i) => known[i].has('Race') || known[i].has('Qualifying')), list = usable.length ? usable : ran;
  const both = usable.length ? ran.filter((e, i) => known[i].has('Race')) : list, chosen = String(ctx.params.races || '').split(',').map(Number).filter(n => ran.some(e => e.round === n));
  const scope = chosen.length ? 'races' : ctx.params.scope === 'season' ? 'season' : ctx.params.scope === 'recent' ? 'recent' : fallback, recent = (both.length >= 3 ? both : list).slice(-3);
  return {scope, all: ran, recent, rounds: scope === 'races' ? ran.filter(e => chosen.includes(e.round)) : scope === 'season' ? ran : recent};
}
export async function load(ctx, rounds, {speed = null, pits = false, sprint = false, laps = true, part = false} = {}) {
  const {data, year} = ctx, now = Date.now(), items = rounds.map(e => { const key = year + ':' + e.round; if (!store.has(key)) store.set(key, {...e, traces: {}}); return store.get(key); }), raced = items.filter(e => E.sessionAvailable(e, 'Race', now));
  let done = 0;
  const jobs = [], quiet = p => p.catch(() => null);
  // A progressive render and another page can request the same round concurrently.
  const ensure = async (e, key, read) => {
    if (e[key] !== undefined) return;
    const active = inFlight.get(e) || new Map();
    inFlight.set(e, active);
    if (!active.has(key)) active.set(key, read(e).finally(() => active.delete(key)));
    e[key] = await active.get(key);
  };
  const add = (list, key, read) => {
    for (const e of list) if (e[key] === undefined) jobs.push(async () => {
      await ensure(e, key, read);
      if (!part) ctx.progress(`${++done} of ${jobs.length}`);
    });
  };
  // Results first: a page can be drawn from them while the laps and the telemetry follow.
  add(items, 'Q', e => quiet(data.seasonResult(year, e, 'Q'))); add(raced, 'R', e => quiet(data.seasonResult(year, e, 'R')));
  if (pits) add(raced, 'pits', e => quiet(data.seasonResult(year, e, 'pits')));
  if (sprint) add(items.filter(e => (e.sessions || []).includes('Sprint') && E.sessionAvailable(e, 'Sprint', now)), 'S', e => quiet(data.seasonResult(year, e, 'S')));
  if (laps) add(raced, 'pace', e => raceRound(data, year, e));
  if (speed) add(items, 'tried' + speed, async e => { await ensure(e, 'Q', event => quiet(data.seasonResult(year, event, 'Q'))); if (e.Q?.teams && !e.speedDomain?.[speed]) await loadSpeed(ctx, e, speed); return true; });
  await pool(jobs);
  // A round with a sprint result but no race file: its drivers' teams go by the names the other rounds use.
  const team = new Map(items.flatMap(e => (e.R?.teams || []).flatMap(t => (t.drivers || []).map(code => [code, t.team]))));
  for (const e of items) if (e.S?.drivers && !e.R?.teams) for (const d of e.S.drivers) d.team = team.get(d.code) || d.team;
  return items.filter(e => e.Q || e.R || e.pits || e.pace);
}
/** Two laps per entrant where published, otherwise each entrant's fastest. */
async function loadSpeed({data, year}, e, subject) {
  const put = (domain, repeat) => { (e.speedDomain ||= {})[subject] = {...domain, ...(repeat ? {samplePolicy: 'repeat'} : {})}; }, ahead = await data.seasonSpeeds(year, e, subject).catch(() => null);
  if (ahead) { if (ahead.drivers) e.qualifyingDrivers ||= ahead.drivers; put(ahead.domain, !ahead.single); return; }
  // The laps are chosen from the whole result: the season's file leaves out what only this needs.
  const whole = await data.result(year, e, 'Q').catch(() => null); if (!whole?.teams) return; const {repeat, single, drivers} = speedChoice(whole.teams, year, e.name, subject); if (drivers) e.qualifyingDrivers ||= drivers;
  const full = repeat && await (window.APEX_COMPUTE_ORIGIN ? data.api(repeat).catch(() => null) : data.publishedOnly(repeat)); if (enough(full)) { put(full.speed_domain, true); return; }
  const lesser = single && await data.api(single).catch(() => null); if (Object.keys(lesser?.speed_domain?.cars || {}).length) put(lesser.speed_domain);
}
const SPEED = [['slow', 'corner_low'], ['medium', 'corner_medium'], ['fast', 'corner_high'], ['exit', 'exit'], ['straights', 'track_straights'], ['braking', 'braking']];
const middle = v => { const s = v.filter(finite).sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null; };
/** Race pace by round, from race-pace.js: {teams, drivers}, each name → Map(round → {pace, margin, laps, driver}). A race whose laps are not published falls back to its published figure. */
export function paceByRound(events, track = 'all') {
  const teams = new Map(), drivers = new Map(), put = (map, name, round, v) => { if (!map.has(name)) map.set(name, new Map()); map.get(name).set(round, v); };
  for (const e of events) {
    const listed = [...(e.R?.teams || []), ...(e.Q?.teams || [])], fit = e.pace?.[track], own = new Map();
    if (!fit) { if (e.pace === null) for (const t of e.R?.teams || []) { if (finite(t.pace)) put(teams, t.team, e.round, {pace: Math.max(0, t.pace)}); for (const d of t.race_drivers || []) if (finite(d.pace)) put(drivers, d.driver, e.round, {pace: Math.max(0, d.pace), team: t.team}); } continue; }
    for (const [code, d] of Object.entries(fit.drivers)) { const team = listed.find(t => (t.drivers || []).includes(code))?.team || d.team; put(drivers, code, e.round, {...d, team}); own.set(team, [...(own.get(team) || []), {...d, driver: code}]); }
    // A team is its quicker driver, as in qualifying, once he has a fair share of the laps.
    const chosen = [...own].map(([team, list]) => { const most = Math.max(...list.map(d => d.laps)); return [team, list.filter(d => d.laps >= most * .4).sort((a, b) => a.pace - b.pace)[0]]; }), low = Math.min(...chosen.map(([, d]) => d.pace));
    for (const [team, d] of chosen) put(teams, team, e.round, {...d, pace: ((100 + d.pace) / (100 + low) - 1) * 100});
  }
  return {teams, drivers};
}
/** "2 stops: S15 M24 H17", compounds by initial and laps on each. */
const strategy = v => (v.tyres?.length ? `${v.stops} stop${v.stops === 1 ? '' : 's'}: ${v.tyres.map(([c, n]) => (c || '?')[0] + n).join(' ')}` : '');
const paceTip = v => (v ? [v.driver, finite(v.margin) && v.margin ? `±${fixed(v.margin, 2)}` : '', v.laps ? `${v.laps} laps, ${v.clear} in clear air` : '', strategy(v), finite(v.time) ? `race time ${v.time ? signed(v.time, 2) + '%' : 'quickest'}` : ''].filter(Boolean).join(', ') : '');
const listedIn = e => { const all = [...(e.R?.teams || []), ...(e.Q?.teams || [])]; return (code, team) => all.find(t => (t.drivers || []).includes(code))?.team || team; };
/** Tyre degradation, by team or driver, on one compound of the season's range (C1 to C5) or all. */
const tyreLoss = (events, by = 'team', grade = 'OVERALL') => degradation(events.map(e => ({wear: (e.pace?.dry || e.pace?.all)?.wear, compounds: e.pace?.compounds, teamOf: listedIn(e)})), {by, grade: grade === 'OVERALL' ? '' : grade});
/** Qualifying pace at a round, track improvement taken out: {drivers, teams (the quicker car), both (the two cars' mean)}, each name → % off the fastest. */
export function qualifyingAt(e) {
  if (e.qualiPace) return e.qualiPace; const laps = (e.Q?.teams || []).flatMap(t => (t.phase_details || []).filter(p => finite(p.time) && p.driver).map(p => ({driver: p.driver, part: p.phase, time: p.time, team: t.team}))), drivers = qualifyingPace(laps), teams = new Map(), both = new Map(), team = new Map(laps.map(l => [l.driver, l.team]));
  for (const [code, v] of drivers) { const t = team.get(code); teams.set(t, Math.min(teams.get(t) ?? 99, v)); both.set(t, [...(both.get(t) || []), v]); }
  return (e.qualiPace = {drivers, teams, both: new Map([...both].map(([t, v]) => [t, sum(v) / v.length]))});
}
const wetQualifying = e => (e.Q?.teams || []).some(t => t.lap?.rain === true || /^(INTERMEDIATE|WET)$/i.test(t.lap?.compound || ''));
/**
 * Braking: how many metres more (or fewer, minus) than the field's middle a car needs for every 100 m of braking, at equal speed. A team is both its
 * cars. One race is noisy (about 3 m), so a season is a mean that gives odd races less weight: random halves of 2026 agree at .80. {name → {value, margin}}; margin is one standard error.
 */
function brakingOf(events, subject) {
  const found = new Map();
  for (const e of events) for (const [name, c] of Object.entries(e.speedDomain?.[subject]?.cars || {})) { const v = c.braking?.distance_vs_median_pct; if (finite(v)) found.set(name, [...(found.get(name) || []), v]); }
  const least = Math.min(3, events.length), kept = [...found].filter(([, v]) => v.length >= least).map(([name, v]) => {
    let at = middle(v); const spread = Math.max(.5, 1.4826 * middle(v.map(x => Math.abs(x - at))));
    for (let i = 0; i < 20; i++) { const w = v.map(x => Math.min(1, 1.3 * spread / Math.max(Math.abs(x - at), 1e-9))); at = sum(v.map((x, j) => x * w[j])) / sum(w); }
    return [name, at, v.length > 2 ? spread / Math.sqrt(v.length) : null];
  }), zero = middle(kept.map(k => k[1]));
  return new Map(kept.map(([name, v, margin]) => [name, {value: v - zero, margin}]));
}
/** A retirement that was the car's own doing. */
const broke = x => x.is_mechanical ?? /^(PU|Chassis)/.test(x.category || '');
/** Every team in the results loaded, in the order they are first met, with its points, starts and finishes. */
function teamsOf(events) {
  const found = new Map();
  for (const e of [...events].sort((a, b) => a.round - b.round)) for (const kind of ['Q', 'R']) for (const t of e[kind]?.teams || []) {
    if (!found.has(t.team)) found.set(t.team, {team: t.team, color: t.color, points: 0, pointsKnown: true, starts: 0, finishes: 0}); if (kind === 'Q') continue;
    const own = found.get(t.team); own.points += t.points; own.pointsKnown &&= t.points_known; own.starts += t.starts; own.finishes += t.finishes;
  }
  return [...found.values()];
}
/** Every measure for the rounds loaded, one record per team (or driver, for the telemetry measures). */
function measure(events, year, track = 'all') {
  E.useEvents(events, year);
  const teams = teamsOf(events), several = events.length > 1, rows = new Map(teams.map(t => [t.team, {name: t.team, colour: dataHex(t.color), qualifying: null, race: null, team: t}])), of = name => rows.get(name);
  for (const [key, metric] of SPEED) for (const [name, v] of telemetry(events, 'team', metric, several)) if (key !== 'braking' && of(name)) of(name)[key] = v;
  for (const [name, v] of brakingOf(events, 'team')) if (of(name)) of(name).braking = v.value;
  const quali = new Map(); for (const e of events) for (const [t, v] of qualifyingAt(e).teams) quali.set(t, [...(quali.get(t) || []), v]);
  const typical = new Map([...quali].map(([t, v]) => [t, middle(v)])), first = Math.min(...typical.values()); for (const [t, v] of typical) if (of(t)) of(t).qualifying = ((100 + v) / (100 + first) - 1) * 100;
  const pace = paceByRound(events, track).teams, level = new Map([...pace].map(([name, at]) => [name, middle([...at.values()].map(v => v.pace))])), low = Math.min(...level.values());
  for (const row of rows.values()) { const v = level.get(row.name); row.race = finite(v) ? ((100 + v) / (100 + low) - 1) * 100 : null; row.raceAt = pace.get(row.name) || new Map(); }
  for (const r of tyreLoss(events)) if (of(r.name)) of(r.name).tyre = r.rate;
  // Wet qualifying says little about development; it is left out while four dry rounds remain.
  const timed = events.filter(e => qualifyingAt(e).both.size), dry = timed.filter(e => !wetQualifying(e)); for (const [t, v] of movement((dry.length > 3 ? dry : timed).map(e => ({round: e.round, at: qualifyingAt(e).both})))) if (of(t)) of(t).change = v;
  const pit = E.pitSummary(events, teams); for (const p of pit.teams) if (of(p.team)) Object.assign(of(p.team), {pitMedian: p.stop.median, pitMean: p.stop.mean, pitBest: p.stop.fastest, pitSpread: p.stop.count > 1 && finite(p.stop.p75) && finite(p.stop.p25) ? p.stop.p75 - p.stop.p25 : null, stop: p.stop, lane: p.lane, laneRelative: p.laneRelative});
  for (const row of rows.values()) { const t = row.team, sprint = E.sprintPointsForTeam(events, t.team); row.racePoints = t.pointsKnown ? t.points : null; row.sprintPoints = sprint.known ? sprint.points : null; row.points = t.pointsKnown && sprint.known ? t.points + sprint.points : null; row.perStart = t.starts && t.pointsKnown ? t.points / t.starts : null; row.finishes = t.finishes; row.starts = t.starts; }
  return {rows: [...rows.values()].sort((a, b) => (a.qualifying ?? 99) - (b.qualifying ?? 99)), pit, teams};
}
/** Time lost in the exit phase of every corner, against the middle car: % of the lap, or seconds at one GP. */
const exitLoss = (car, several) => { const v = Object.values(car.cornering || {}).filter(b => finite(b?.index) && finite(b.phases_s?.exit)).map(b => b.phases_s.exit), lap = car.field_lap_time_s; return !v.length || (several && !(lap > 0)) ? null : several ? sum(v) / lap * 100 : sum(v); };
/** One telemetry measure as [entrant, deficit to the best]. Several GPs use the share of the lap. */
function telemetry(events, subject, metric, several) {
  // These vary more from round to round, so a round far from the rest counts for less, and every round measured counts.
  const own = {exit: c => exitLoss(c, several), straight_mid: c => c.straight_mid?.gap_to_median_s, straight_top: c => c.straight_top?.gap_to_median_s}[metric];
  if (own) { const rounds = events.map(e => new Map(Object.entries(e.speedDomain?.[subject]?.cars || {}).map(([n, c]) => [n, own(c)]).filter(([, v]) => finite(v)))).filter(r => r.size > 2), v = [...acrossRounds(rounds, Math.ceil(rounds.length / 2))], least = Math.min(...v.map(x => x[1])); return v.map(([n, x]) => [n, x - least]); }
  const key = several && /^(corner_|track_)/.test(metric) ? metric + '_lap' : metric, list = speedDomainSeason(events, subject, key).rows.filter(r => finite(r.value)), low = Math.min(...list.map(r => r.value));
  return list.map(r => [r.name, r.value - low]);
}
const scopeBar = (at, tabs) => segmented('scope', [['season', 'Season'], ['recent', 'Last 3 races'], ...(tabs === false ? [] : [['races', at.scope === 'races' ? at.rounds.map(roundCode).slice(0, 4).join(' ') : 'Races']])], at.scope);
/** The scope control, and the round picker behind "Races". */
function scoped(root, ctx, at) {
  root.addEventListener('choose', e => {
    if (e.detail.name !== 'scope') return; const {value} = e.detail;
    if (value !== 'races') { void ctx.go({scope: value, races: ''}); return; }
    ctx.openDialog(`<div class="settings"><h2>Races</h2><div class="lap-chips" style="margin:14px 0">${at.all.map(r => `<button data-race="${r.round}" aria-pressed="${at.rounds.includes(r)}">${flag(r)}${esc(place(r))}</button>`).join('')}</div><div class="row"><button class="btn main" data-use>Compare</button><button class="btn" data-do="close">Cancel</button></div></div>`, {mount: d => { d.onclick = x => { const b = x.target.closest('[data-race]'); if (b) b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); if (x.target.closest('[data-use]')) { const picked = [...d.querySelectorAll('[data-race][aria-pressed=true]')].map(y => y.dataset.race); d.onclick = null; ctx.closeDialog(); if (picked.length) void ctx.go({races: picked.join(','), scope: ''}); } }; }});
  });
}
const withDialog = async ctx => { const {openDialog, closeDialog} = await import('../app.js'); return {...ctx, openDialog, closeDialog}; };
const who = r => teamCell(r.name, r.colour), num = d => v => fixed(v, d);
const COLUMNS = {
  qualifying: ['Quali', num(2)], race: ['Race pace', num(2)], change: ['Quali change', {signed: 2, even: .05}], slow: ['Slow corners', num(2)], medium: ['Medium corners', num(2)], fast: ['Fast corners', num(2)], exit: ['Corner exit', num(2)], straights: ['Straights', num(2)], braking: ['Braking, m in 100', {signed: 1, even: .8}],
  tyre: ['Tyre deg, s/lap', num(3)], pitMedian: ['Pit stop, s', num(2)], reliability: ['Reliability, %', num(0), 1], points: ['Points', num(0), 1], racePoints: ['Race pts', num(0), 1], sprintPoints: ['Sprint pts', num(0), 1], perStart: ['Pts per start', num(1), 1],
};
function measures(rows, keys, {titles = {}, row = 31, first = 120, name = who, label = 'Team', after = [], cls = '', waiting = [], rank = null} = {}) {
  const kept = keys.filter(k => waiting.includes(k) || rows.some(r => finite(r[k]))), made = kept.map(k => rank ? heatColumn(rank(k), v => v, String) : COLUMNS[k][1].signed ? signedColumn(rows, r => r[k], COLUMNS[k][1].signed, {even: COLUMNS[k][1].even}) : heatColumn(rows, r => r[k], COLUMNS[k][1], {high: Boolean(COLUMNS[k][2])}));
  return table([{label, w: first, cls: 'l'}, ...kept.map(k => ({label: COLUMNS[k][0], title: titles[k], w: k === 'reliability' ? 68 : 53, cls: 'c'})), ...after.map(a => ({label: a[0], w: a[2] || (a[0] === 'Finishes' ? 64 : 52), cls: a[2] ? 'l mu' : 'mu'}))], rows.map((r, i) => [name(r), ...made.map(m => m[i]), ...after.map(a => a[1](r))]), {row, cls: 'wrap ' + cls});
}
const points = (rows, x, y) => rows.map(r => ({name: teamShort(r.name), tag: tag(r.name), colour: r.colour, x: r[x], y: r[y]}));
const missing = (at, events) => { const n = at.rounds.length - events.length; return n > 0 ? `<span class="mu">${events.length} of ${at.rounds.length} rounds published</span>` : ''; };

// ---------- overview
let carsBy = 'value';
const PLANES = [['trade', 'Time lost, % of lap', 'Straights, %', 'Corners, %'], ['qr', 'Qualifying and race, % off the fastest', 'Qualifying, %', 'Race, %']];
async function overview(base) {
  const ctx = await withDialog(base), at = await scopeOf(ctx), year = ctx.year, had = at.rounds.every(e => { const x = store.get(year + ':' + e.round); return x?.triedteam && (x.pace !== undefined || !E.sessionAvailable(e, 'Race', Date.now())); });
  // The first time, the table is drawn from the results; race pace, tyres and telemetry take their places in it when they arrive.
  const rest = load(ctx, at.rounds, {speed: 'team', pits: true, sprint: true}), whole = had || at.rounds.length < 4, events = await (whole ? rest : load(ctx, at.rounds, {pits: true, sprint: true, laps: false, part: true})); if (!events.length) throw new ctx.data.NotPublished('');
  const season = await loadSeason(ctx).catch(() => null), m = measure(events, year), {rows} = m, waiting = whole ? [] : ['race', 'tyre', ...SPEED.map(([k]) => k)], trade = whole ? tradeRows(events, rows) : []; for (const r of rows) for (const k of waiting) r[k] = null;
  const ran = season?.done.filter(r => events.some(e => e.round === r.round)) || []; for (const r of rows) r.reliability = lapsCompleted(ran, x => matches(r.name, season.team(x.team).name));
  // By rank, each team's place in every measure, and what it is best at among the parts of a lap.
  const PARTS = {qualifying: 'Qualifying', race: 'Race pace', slow: 'Slow corners', medium: 'Medium corners', fast: 'Fast corners', straights: 'Straights', exit: 'Corner exit'};
  const rank = k => { const v = rows.map(r => r[k]), high = Boolean(COLUMNS[k][2]); return v.map(x => (finite(x) ? 1 + v.filter(y => finite(y) && (high ? y > x + 1e-9 : y < x - 1e-9)).length : null)); }, placed = Object.keys(PARTS).filter(k => rows.some(r => finite(r[k]))).map(k => [PARTS[k], rank(k)]);
  const strongest = r => { const i = rows.indexOf(r), v = placed.filter(([, p]) => finite(p[i])), low = Math.min(...v.map(([, p]) => p[i])); return v.find(([, p]) => p[i] === low)?.[0] || ''; }, change = `Qualifying pace of both cars against the field, round ${events[0].round} to ${events.at(-1).round}. Minus is quicker, plus is slower.`;
  const titles = {change, tyre: 'Seconds a lap lost for every lap on the tyre, fuel, track and traffic taken out.', qualifying: '% off the fastest, with the track’s improvement through qualifying taken out.', exit: '% of the lap lost between the slowest point and the end of each corner.', braking: 'Metres more than the field needs for every 100 m of braking, at the same speed. Minus stops shorter. Both cars, every qualifying.', pitMedian: 'The team’s typical stop: the median time stationary.', reliability: 'Share of the race laps completed. A car running at the end counts in full.'}, main = () => (carsBy === 'rank' ? measures(rows, Object.keys(COLUMNS), {waiting, titles, rank, after: [['Best at', strongest, 104]], cls: 'main-table'}) : measures(rows, Object.keys(COLUMNS), {waiting, titles, after: [['Finishes', r => `${r.finishes}/${r.starts}`]], cls: 'main-table'}));
  const html = `<div class="grid">${card({season: String(year), recent: 'Last 3 races'}[at.scope] || at.rounds.map(place).slice(0, 4).map(esc).join(', '), main(), {right: segmented('by', [['value', 'Value'], ['rank', 'Rank']], carsBy)})}
    ${PLANES.map(([key]) => (key === 'qr' || trade.length || !whole ? card(`<span id="${key}-title"></span>`, `<div id="${key}" style="min-height:300px"></div>`, {cls: trade.length || !whole ? 's6 full' : ''}) : '')).join('')}</div>`;
  return {title: 'Cars', heading: 'Cars', bar: scopeBar(at), right: missing(at, events), html, rest: whole ? null : rest, mount(root) { scoped(root, ctx, at); 
    const data = {trade, qr: points(rows, 'qualifying', 'race')};
    for (const [key, name, xLabel, yLabel] of PLANES) { const box = $('#' + key, root); if (!box) continue; $(`#${key}-title`, root).textContent = name; if (whole) plot(box, name, scatter(data[key], {height: 300, xLabel, yLabel})); }
    root.addEventListener('choose', e => { if (e.detail.name === 'by') { carsBy = e.detail.value; press(e); $('.main-table', root).closest('.scroll').outerHTML = main(); } });
  }};
}
/** Straights against corners on the same cars and weekends, each from the best. */
function tradeRows(events, rows) {
  const {rows: list} = speedDomainTradeOff(events, events.length > 1); if (!list.length) return [];
  const lx = Math.min(...list.map(r => r.x)), ly = Math.min(...list.map(r => r.y));
  return list.map(r => { const t = rows.find(x => x.name === r.name); return t && {name: teamShort(r.name), tag: tag(r.name), colour: t.colour, x: r.x - lx, y: r.y - ly}; }).filter(Boolean);
}

// ---------- pace
let paceSubject = 'team', paceKind = 'race', smooth = '3', paceView = 'table', paceOpen = '';
async function pace(base) {
  const ctx = await withDialog(base), {data, year} = ctx, at = await scopeOf(ctx, 'season'), [events, s] = await Promise.all([load(ctx, at.rounds), loadSeason(ctx).catch(() => null)]), track = ['dry', 'wet'].includes(ctx.params.track) ? ctx.params.track : 'all', wet = events.some(e => e.pace?.wetLaps);
  if (!events.length) throw new data.NotPublished('');
  // Opened anew: the table, of the latest session there is. A change made on the page itself keeps what was chosen.
  if (!document.querySelector('#pace-tools') || paceOpen !== String(year)) { paceView = 'table'; paceKind = events.at(-1).R?.teams || events.at(-1).pace ? 'race' : 'qualifying'; } paceOpen = String(year);
  const {rows} = measure(events, year, track), heads = events.map(e => ({...roundHead(e), w: 42})), race = paceByRound(events, track).drivers, drivers = new Map(), known = new Map();
  for (const e of events) for (const t of [...(e.Q?.teams || []), ...(e.R?.teams || [])]) for (const code of t.drivers || []) known.set(code, {colour: dataHex(t.color), team: t.team});
  const add = code => { if (!drivers.has(code)) drivers.set(code, {name: code, colour: known.get(code)?.colour || '#8b8b93', team: known.get(code)?.team, race: race.get(code) || new Map(), quali: new Map()}); return drivers.get(code); };
  for (const code of race.keys()) add(code);
  for (const e of events) for (const t of e.Q?.teams || []) for (const d of t.phase_details || []) { if (!finite(d.time) || !d.driver) continue; const x = add(d.driver), had = x.quali.get(e.round)?.pace; if (!finite(had)) { const v = qualifyingAt(e).drivers.get(d.driver); if (finite(v)) x.quali.set(e.round, {pace: v}); } x.number ??= d.number; }
  for (const d of Object.values(s?.drivers || {})) if (drivers.has(d.code)) drivers.get(d.code).number ??= d.number;
  // Race time: what each car lost a lap over the race, stops included. It belongs to a driver and his strategy, so it has no team view.
  const lost = new Map(); for (const [code, at] of race) for (const [round, v] of at) if (finite(v.time)) { if (!lost.has(code)) lost.set(code, new Map()); lost.get(code).set(round, {...v, pace: v.time}); }
  const byTeam = () => paceSubject === 'team' && paceKind !== 'time', none = new Map(), timed = lost.size > 0; if (paceKind === 'time' && !timed) paceKind = 'race';
  const list = () => (byTeam() ? rows.map(r => ({...r, at: paceKind === 'race' ? r.raceAt : new Map(events.flatMap(e => (v => (finite(v) ? [[e.round, {pace: v}]] : []))(qualifyingAt(e).teams.get(r.name))))})) : [...drivers.values()].map(d => ({...d, at: paceKind === 'time' ? lost.get(d.name) || none : d[paceKind === 'race' ? 'race' : 'quali']}))).filter(r => r.at.size);
  /** Every entrant's gap to the quickest at each round, and the median of them, quickest first. */
  const gaps = () => {
    const all = list(), low = new Map(events.map(e => [e.round, best(all, r => r.at.get(e.round)?.pace)]));
    for (const r of all) { r.gaps = events.map(e => { const v = r.at.get(e.round)?.pace, b = low.get(e.round); return !finite(v) ? null : Math.max(0, ((100 + v) / (100 + b) - 1) * 100); }); r.middle = middle(r.gaps); }
    return all.sort((a, b) => (a.middle ?? 99) - (b.middle ?? 99));
  };
  const grid = () => {
    const all = gaps(); if (!all.length) return nothing(track === 'wet' ? 'No wet race laps in these rounds' : 'No pace published for these rounds');
    // An empty cell says why: the car did not start, or stopped before it had enough laps to compare.
    const sure = paceKind !== 'time'; const codes = r => (byTeam() ? [...known].filter(([, k]) => k.team === r.name).map(([c]) => c) : [r.name]), cars = (e, r) => (byTeam() ? codes(r).filter(c => [...(e.R?.teams || []), ...(e.Q?.teams || [])].some(t => t.team === r.name && (t.drivers || []).includes(c))) : codes(r)), blank = e => r => (paceKind !== 'qualifying' ? whyNot(s, e.round, cars(e, r)) : noTime(s, e, codes(r)));
    // Race pace within its margin of the quickest is level with it, which the cell's title says.
    const tied = (r, e, i) => paceKind === 'race' && r.gaps[i] > 0 && r.gaps[i] <= r.at.get(e.round)?.margin;
    const cols = events.map((e, i) => heatColumn(all, r => r.gaps[i], num(2), {tip: r => paceTip(r.at.get(e.round)) + (tied(r, e, i) ? ', level within the margin' : ''), blank: blank(e)})), total = heatColumn(all, r => r.middle, num(2));
    return table([{label: byTeam() ? 'Team' : 'Driver', w: 118, cls: 'l'}, ...heads, {label: 'Median', w: 54, cls: 'c'}, ...(sure ? [{label: '±', w: 40, cls: 'mu', title: 'Margin of the median, one standard error'}] : [])], all.map((r, i) => [byTeam() ? who(r) : driverCell(r.number ?? '', r.colour, r.name), ...cols.map(c => c[i]), total[i], ...(sure ? [fixed(marginOf(r.gaps, FIELD), 2)] : [])]), {row: 27, cls: 'pace'});
  };
  const both = [...rows].filter(r => finite(r.qualifying) || finite(r.race)).sort((a, b) => (a.race ?? 99) - (b.race ?? 99)), widest = Math.max(...both.flatMap(r => [r.qualifying, r.race]).filter(finite), .1), trends = rows.filter(r => finite(r.change)).sort((a, b) => a.change - b.change), far = Math.max(...trends.map(r => Math.abs(r.change)), .1);
  const dumbbell = r => { const a = (r.qualifying ?? r.race) / widest * 96, b = (r.race ?? r.qualifying) / widest * 96, c = drawn(r.colour), dot = (x, fill) => `<i style="left:calc(${x}% - 1px);top:-3px;width:12px;height:12px;border-radius:50%;${fill}"></i>`; return `<span class="bar"><i style="left:${Math.min(a, b)}%;width:${Math.max(1, Math.abs(a - b))}%;background:${c};opacity:.4"></i>${finite(r.qualifying) ? dot(a, `background:var(--card);box-shadow:inset 0 0 0 2.5px ${c}`) : ''}${finite(r.race) ? dot(b, `background:${c}`) : ''}</span>`; };
  const half = events.length > 1 && trends.length, charted = events.length > 2, tools = () => `${charted && paceView === 'chart' ? segmented('smooth', [['3', 'Three-round median'], ['1', 'Each round']], smooth) + manyControl(gaps().length) : ''}${paceKind === 'time' ? '' : segmented('subject', [['team', 'Teams'], ['driver', 'Drivers']], paceSubject)}${segmented('kind', [['qualifying', 'Qualifying'], ['race', 'Race'], ...(timed ? [['time', 'Race time']] : [])], paceKind)}${charted ? segmented('paceview', [['table', 'Table'], ['chart', 'Chart']], paceView) : ''}`; if (!charted) paceView = 'table';
  const html = `<div class="grid">${card('% off the fastest', '<div id="pace"></div>', {right: `<div class="tools" id="pace-tools">${tools()}</div>`})}
    ${card('Qualifying and race, % off the fastest', table([{label: 'Team', w: 114, cls: 'l'}, {label: '<div class="legend"><span><i style="border-radius:50%;box-shadow:inset 0 0 0 2px var(--muted)"></i>Qualifying</span><span><i style="border-radius:50%;background:var(--muted)"></i>Race</span></div>', w: 190, cls: 'l'}, {label: 'Quali', w: 48, cls: 'c'}, {label: 'Race', w: 48, cls: 'c'}], (q => { const a = heatColumn(both, r => r.qualifying, num(2)), b = heatColumn(both, r => r.race, num(2)); return q.map((r, i) => [who(r), dumbbell(r), a[i], b[i]]); })(both), {row: 28, min: 280, cls: 'pace-split'}), {cls: half ? 's7' : ''})}
    ${half ? card(`Change in qualifying pace, R${events[0].round} to R${events.at(-1).round}`, table([{label: 'Team', w: 114, cls: 'l'}, {label: '<span class="sr">Change</span>', w: 120, cls: 'l'}, {label: '%', w: 50, cls: 'b'}], trends.map(r => [who(r), split(r.change, far, 'var(--b)', 'var(--green)'), delta(r.change, 2)]), {row: 28}), {cls: 's5'}) : ''}
    ${events.length>=3?card('Race pace by circuit demand, % off fastest','<div id="demands"></div>'):''}</div>`;
  return {title: 'Pace', heading: 'Pace', bar: scopeBar(at), right: missing(at, events) + (wet ? segmented('track', [['all', 'All laps'], ['dry', 'Dry'], ['wet', 'Wet']], track) : ''), html, mount(root) {
    scoped(root, ctx, at);
    const draw = () => {
      $('#pace-tools', root).innerHTML = tools(); const old = $('#pace', root), box = old.cloneNode(false); box.className = ''; old.replaceWith(box); if (paceView === 'table') { box.innerHTML = grid(); return; }
      const n = Number(smooth), shown = few(gaps()), series = shown.map((r, i) => ({name: byTeam() ? teamShort(r.name) : r.name, tag: byTeam() ? tag(r.name) : r.name, colour: r.colour, dash: shown.slice(0, i).some(o => o.colour === r.colour), values: r.gaps.map((v, j) => (n === 1 ? v : (w => (w.length ? middle(w) : null))(r.gaps.slice(Math.max(0, j - n + 1), j + 1).filter(finite))))}));
      const all = series.flatMap(x => x.values).filter(finite).sort((a, b) => a - b); if (!all.length) { box.innerHTML = nothing(track === 'wet' ? 'No wet race laps in these rounds' : 'No pace published for these rounds'); return; }
      plot(box, `${{race: 'Race pace', time: 'Race time with stops', qualifying: 'Qualifying pace'}[paceKind]} by round, percent off the fastest`, lines(series, events.map(roundCode), {flags: events, height: roomFor(series.length, 380), invert: true, lo: 0, hi: Math.max(1, all.at(-1) * 1.03), titles: events.map(e => e.name), format: v => fixed(v, 1), detail: v => fixed(v, 2), join: n > 1, bridge: n === 1}));
    };
    const target=$('#demands',root);
    if(target){
      const times=paceByRound(events,track).teams;
      const features=[['Fast corners',p=>p.corners?.fast],['Slow corners',p=>p.corners?.slow],['Full throttle',p=>p.full_throttle],['Braking',p=>p.braking]];
      const excluded=new Set();
      target.textContent='Loading circuits…';
      Promise.all(events.map(async e=>({e,p:await data.trackProfile(year,e.name,e.location).catch(()=>null)}))).then(list=>{
        const field=rows.filter(r=>times.get(r.name)?.size>=events.length/2);
        const common=list.filter(({e,p})=>p&&!p.borrowed&&field.length&&field.every(r=>finite(times.get(r.name)?.get(e.round)?.pace)));
        const drawGroups=()=>{
          const groups=features.map(([label,get])=>{
            const top=common.filter(({p})=>finite(get(p))).sort((a,b)=>get(b.p)-get(a.p));
            const cutoff=top[Math.ceil(top.length/3)-1];
            return {label,rounds:top.filter(x=>get(x.p)>=get(cutoff.p)&&!excluded.has(x.e.round)).map(x=>x.e.round)};
          });
          if(!common.length){target.textContent='No shared rounds with circuit data';return;}
          target.innerHTML=`<div class="match-tools"><div class="match-actions">${common.map(({e})=>`<button class="btn" data-demand="${e.round}" aria-pressed="${!excluded.has(e.round)}" title="${esc(e.name)}">R${e.round}</button>`).join('')}</div><span class="mu">Highest third · shared rounds</span></div>`+
            table([{label:'Team',w:128,cls:'l'},...groups.map(g=>({label:g.label+' · '+g.rounds.length,w:130,title:g.rounds.map(n=>'R'+n).join(', ')}))],field.map(r=>[who(r),...groups.map(g=>g.rounds.length?fixed(middle(g.rounds.map(n=>times.get(r.name).get(n).pace))):'–')]),{row:30})+
            `<div class="match-tools mu">${groups.map(g=>`<span>${g.label} · ${g.rounds.map(n=>'R'+n).join(' ')||'–'}</span>`).join('')}</div>`;
        };
        target.onclick=e=>{const btn=e.target.closest('[data-demand]');if(!btn)return;const n=+btn.dataset.demand;if(!excluded.delete(n))excluded.add(n);drawGroups();};
        drawGroups();
      });
    }
    draw(); root.addEventListener('choose', e => { const {name, value} = e.detail; if (name === 'track') { void ctx.go({track: value === 'all' ? '' : value}, {replace: true}); return; } if (name === 'smooth') smooth = value; else if (name === 'kind') paceKind = value; else if (name === 'subject') paceSubject = value; else if (name === 'paceview') paceView = value; else if (name === 'many') setMany(value); else return; draw(); $(`#pace-tools [data-seg="${name}"] [aria-pressed=true]`, root)?.focus({preventScroll: true}); });
  }};
}

/** Why there is no qualifying figure: no time set, not entered, or (left empty) a round whose qualifying is not published. */
const noTime = (s, e, codes) => { const r = s?.rounds.find(x => x.round === e.round), here = [...(r?.qualifying || []), ...(r?.race || [])].some(x => codes.includes(s.drivers[x.driver]?.code)); return !e.Q ? '' : here ? '<span class="none said" title="No qualifying time">NT</span>' : r?.qualifying?.length ? '<span class="sr">Not entered</span>' : ''; };

// ---------- corners and straights
let cornerSubject = 'team', plane = 'corners';
/** A circuit can lack fast corners, or slow ones: the chart then takes the two kinds it has. */
const BY_SPEED = ['slow', 'medium', 'fast'], named = k => (k || 'slow')[0].toUpperCase() + (k || 'slow').slice(1);
async function corners(base) {
  const ctx = await withDialog(base), {data, year} = ctx, at = await scopeOf(ctx), subject = cornerSubject, [events, s] = await Promise.all([load(ctx, at.rounds, {speed: subject, laps: false}), loadSeason(ctx).catch(() => null)]), several = events.length > 1; if (!events.length) throw new data.NotPublished('');
  E.useEvents(events, year); const names = new Map(); for (const e of events) for (const t of subject === 'team' ? e.Q?.teams || [] : e.qualifyingDrivers || []) if (!names.has(t.team)) names.set(t.team, {name: t.team, colour: dataHex(t.color), number: t.number});
  for (const [key, metric] of [...SPEED, ['mid', 'straight_mid'], ['top', 'straight_top'], ['fade', 'energy']]) for (const [name, v] of telemetry(events, subject, metric, several)) if (key !== 'braking' && names.has(name)) names.get(name)[key] = v;
  const stopping = brakingOf(events, subject), shortest = Math.min(...[...stopping.values()].map(v => v.value)); for (const [name, v] of stopping) if (names.has(name)) Object.assign(names.get(name), {braking: v.value, brakingGap: v.value - shortest});
  const total = r => (['slow', 'medium', 'fast', 'straights'].every(k => finite(r[k])) ? r.slow + r.medium + r.fast + r.straights : 99), rows = [...names.values()].filter(r => SPEED.some(([k]) => finite(r[k]))).sort((a, b) => total(a) - total(b)), name = r => (subject === 'team' ? who(r) : driverCell(r.number, r.colour, r.name));
  const unit = several ? '%' : 's', digits = several ? 2 : 3, cols = [['slow', `Slow, ${unit}`, digits], ['medium', `Medium, ${unit}`, digits], ['fast', `Fast, ${unit}`, digits], ['exit', `Exit, ${unit}`, digits], ['straights', `Straights, ${unit}`, digits], ['mid', '160 to 250, s', 3], ['top', 'Over 250, s', 3], ['fade', 'Speed loss, km/h', 0], ['braking', 'Braking, m in 100', 1]].filter(([k]) => rows.some(r => finite(r[k])));
  const made = cols.map(([k, , d]) => (k === 'braking' ? signedColumn(rows, r => r[k], d, {even: .8}) : heatColumn(rows, r => r[k], num(d)))), speeds = new Map(), peaks = new Map(); for (const e of events) for (const [k, v] of E.topSpeedValues(e, subject)) { if (!speeds.has(k)) speeds.set(k, new Map()); speeds.get(k).set(e.round, v.median ?? v.peak); if (finite(v.peak)) peaks.set(k + ':' + e.round, v.peak); }
  const trap = [...speeds].map(([k, v]) => ({...(names.get(k) || {name: k, colour: '#8b8b93'}), at: v})), races = events.filter(e => trap.some(r => finite(r.at.get(e.round)))), ran = (e, r) => (subject === 'team' ? [...(e.R?.teams || []), ...(e.Q?.teams || [])].filter(t => t.team === r.name).flatMap(t => t.drivers || []) : [r.name]), halfway = r => middle([...r.at.values()]);
  const spots = (x, y) => rows.map(r => ({name: subject === 'team' ? teamShort(r.name) : r.name, tag: subject === 'team' ? tag(r.name) : r.name, colour: r.colour, x: r[x], y: r[y]}));
  let shaded = null; const speedCells = () => (shaded ||= races.map(e => heatColumn(trap, q => q.at.get(e.round), num(0), {high: true, tip: q => (peaks.has(q.name + ':' + e.round) ? `highest ${fixed(peaks.get(q.name + ':' + e.round), 0)}` : ''), blank: q => whyNot(s, e.round, ran(e, q))})));
  // A short speed trap table fits under the losses; a long one takes the whole row.
  const trapCard = races.length ? card('<span title="A typical race lap; the highest is in each figure’s title">Race speed trap, km/h</span>', table([{label: subject === 'team' ? 'Team' : 'Driver', w: 112, cls: 'l'}, ...races.map(e => ({...roundHead(e), w: 46})), {label: 'Median', w: 54, cls: 'b'}], trap.sort((a, b) => halfway(b) - halfway(a)).map((r, i) => [name(r), ...speedCells().map(c => c[i]), fixed(halfway(r), 0)]), {row: 27})) : '', few = races.length < 5;
  const [from = 'slow', to = from] = BY_SPEED.filter(k => rows.some(r => finite(r[k]))).filter((k, i, all) => !i || i === all.length - 1), planes = [['corners', 'Corners', `${named(from)} and ${to} corners`, () => scatter(spots(from, to), {height: tall, xLabel: `${named(from)}, ${unit}`, yLabel: `${named(to)}, ${unit}`, unit: several ? '%' : ' s'})], ...(subject === 'team' ? [['straights', 'Straights', 'Straights and corners', () => scatter(tradeRows(events, rows), {height: tall, xLabel: `Straights, ${unit}`, yLabel: `Corners, ${unit}`, unit: several ? '%' : ' s'})]] : []), ['braking', 'Braking', 'Straights and braking', () => scatter(spots('straights', 'brakingGap'), {height: tall, xLabel: `Straights, ${unit}`, yLabel: 'Braking, m in 100'})]], tall = Math.max(380, rows.length * (subject === 'team' ? 30 : 26) + 22 + (few && races.length ? trap.length * 27 + 96 : 0)); if (!planes.some(p => p[0] === plane)) plane = 'corners';
  const html = `<div class="grid">${rows.length ? `<div class="col s7 full">${card('Time lost', table([{label: subject === 'team' ? 'Team' : 'Driver', w: 112, cls: 'l'}, ...cols.map(([, l]) => ({label: l.replace(', ', '<br>'), w: 60, cls: 'c'}))], rows.map((r, i) => [name(r), ...made.map(m => m[i])]), {row: subject === 'team' ? 30 : 26, cls: 'wrap'}))}${few ? trapCard : ''}</div>${card('<span id="against"></span>', '<div id="spots"></div>', {cls: 's5 full', right: segmented('plane', planes.map(p => [p[0], p[1]]), plane)})}` : card('', nothing('No qualifying telemetry published for these races'))}
    ${few && rows.length ? '' : trapCard}</div>`;;
  return {title: 'Corners and straights', heading: 'Corners and straights', bar: scopeBar(at), right: missing(at, events) + segmented('subject', [['team', 'Teams'], ['driver', 'Drivers']], subject), html, mount(root) {
    scoped(root, ctx, at); root.addEventListener('choose', e => { if (e.detail.name === 'subject') { cornerSubject = e.detail.value; void ctx.go({}); } });
    const chart = () => { const p = planes.find(x => x[0] === plane), old = $('#spots', root); if (!old) return; const box = old.cloneNode(false); box.className = ''; old.replaceWith(box); $('#against', root).textContent = p[2]; plot(box, p[2], p[3]()); };
    chart(); root.addEventListener('choose', e => { if (e.detail.name === 'plane') { plane = e.detail.value; press(e); chart(); } });
  }};
}

// ---------- tyres and stops
let grade = 'OVERALL', wearBy = 'team', stopView = 'stop', quickView = 'stop';
async function tyres(base) {
  const ctx = await withDialog(base), {year, data} = ctx, at = await scopeOf(ctx), [events, s] = await Promise.all([load(ctx, at.rounds, {pits: true}), loadSeason(ctx).catch(() => null)]); if (!events.length) throw new data.NotPublished('');
  const {rows, pit} = measure(events, year), colour = new Map(rows.map(r => [r.name, r.colour])), grades = [...new Set(events.flatMap(e => (e.pace?.dry?.wear?.own || []).map(q => e.pace.compounds[q.compound])))].filter(Boolean).sort(), number0 = new Map(events.flatMap(e => (e.Q?.teams || []).flatMap(t => (t.phase_details || []).map(p => [p.driver, p.number]))));
  if (!grades.includes(grade)) grade = 'OVERALL';
  const loss = () => {
    const list = tyreLoss(events, wearBy, grade), far = Math.max(...list.map(r => Math.abs(r.off)), .001), rates = heatColumn(list, r => r.rate, num(3)), driver = wearBy === 'driver'; if (!list.length) return nothing('No stints long enough');
    return table([{label: driver ? 'Driver' : 'Team', w: 110, cls: 'l'}, {label: '<span class="sr">Against the field</span>', w: 96, cls: 'l'}, {label: 'A lap', w: 54, cls: 'c', title: 'Seconds a lap lost for every lap on the tyre'}, {label: `${STINT_LAPS} laps`, w: 50, title: `Lost over the whole of a ${STINT_LAPS}-lap stint`}, {label: 'To field', w: 52, cls: 'b', title: `Over a ${STINT_LAPS}-lap stint. Minus is less`}, {label: '±', w: 36, cls: 'mu', title: 'Margin of the figure against the field, one standard error'}, {label: 'Laps', w: 44, cls: 'mu', title: 'Race laps measured'}],
      list.map((r, i) => [driver ? driverCell(number0.get(r.name) ?? '', colour.get(r.team) || '#8b8b93', r.name) : teamCell(r.name, colour.get(r.name)), split(r.off, far, 'var(--b)', 'var(--green)'), rates[i], fixed(r.rate * STINT_SUM, 1), delta(r.off * STINT_SUM, 1), fixed(r.margin * STINT_SUM, 1), r.laps]), {row: driver ? 25 : 27, min: 280, cls: 'wear-table'});
  };
  const st = pit.teams.filter(t => t.stop.count).sort((a, b) => a.stop.median - b.stop.median).map(t => ({...t, name: t.team, colour: colour.get(t.team) || dataHex(t.color)})), lane = pit.teams.filter(t => t.lane.count).sort((a, b) => (a.laneRelative.median ?? 99) - (b.laneRelative.median ?? 99)).map(t => ({...t, name: t.team, colour: colour.get(t.team) || dataHex(t.color)})), spread = t => (t.stop.count > 1 ? t.stop.p75 - t.stop.p25 : null);
  const matrix = (list, cols) => { const made = cols.map(([, get, f, plain]) => (plain ? list.map(t => `<span class="mu">${f(get(t))}</span>`) : f.signed ? signedColumn(list, get, f.signed) : heatColumn(list, get, f))); return table([{label: 'Team', w: 124, cls: 'l'}, ...cols.map(([l]) => ({label: l, w: 48, cls: 'c'}))], list.map((t, i) => [teamCell(t.name, t.colour), ...made.map(m => m[i])]), {row: 27}); };
  const drivers = pit.drivers.filter(d => d.stop.count).sort((a, b) => a.stop.median - b.stop.median), half = Math.ceil(drivers.length / 2), number = new Map(events.flatMap(e => (e.pits?.entrants || []).map(x => [x.driver, x.driver_number]))), dcell = d => driverCell(number.get(d.driver) || '', colour.get(d.team) || '#8b8b93', d.driver);
  const quickest = pit.visits.filter(v => finite(v.stop_duration)).sort((a, b) => a.stop_duration - b.stop_duration).slice(0, 10), event = name => events.find(e => e.name === name);
  const season = s?.pit_stops, views = [
    ...(st.length ? [['stop', 'Stationary', () => matrix(st, [['Median', t => t.stop.median, num(2)], ['Mean', t => t.stop.mean, num(2)], ['Best', t => t.stop.fastest, num(2)], ['Spread', spread, num(2)], ['Stops', t => t.stop.count, num(0), true]])]] : []),
    ...(lane.length ? [['lane', 'Pit lane', () => matrix(lane, [['Median', t => t.lane.median, num(2)], ['Best', t => t.lane.fastest, num(2)], ['To field', t => t.laneRelative.median, {signed: 2}], ['Visits', t => t.lane.count, num(0), true]])]] : []),
    ...(drivers.length ? [['driver', 'By driver', () => table([{label: 'Driver', w: 80, cls: 'l'}, {label: 's', w: 50}, {label: 'Driver', w: 88, cls: 'l'}, {label: 's', w: 50}], range(half).map(i => [dcell(drivers[i]), fixed(drivers[i].stop.median, 3), drivers[half + i] ? `<span style="padding-left:14px">${dcell(drivers[half + i])}</span>` : '', drivers[half + i] ? fixed(drivers[half + i].stop.median, 3) : '']), {row: 27})]] : []),
    ...(season?.teams?.length ? [['season', 'Pit lane, season', () => table([{label: 'Team', w: 112, cls: 'l'}, {label: 'Median', w: 60, cls: 'c'}, {label: 'Best', w: 60, cls: 'c'}, {label: 'To field', w: 60, cls: 'c'}, {label: 'Stops', w: 50, cls: 'c'}], (list => { const a = heatColumn(list, t => t.median, num(2)), b = heatColumn(list, t => t.best, num(2)), c = signedColumn(list, t => t.vs_field); return list.map((t, i) => [s.teamCell(t.team), a[i], b[i], c[i], `<span class="mu">${t.stops}</span>`]); })(season.teams), {row: 27})]] : [])];
  const quick = [
    ...(quickest.length ? [['stop', 'Stationary', () => table([{label: '', w: 22, cls: 'mu'}, {label: 'Driver', w: 86, cls: 'l'}, {label: 'Round', w: 112, cls: 'l'}, {label: 'Lap', w: 40, cls: 'mu'}, {label: 's', w: 56, cls: 'c'}], quickest.map((v, i) => [i + 1, dcell(v), `<span class="who">${flag(event(v.event))}${esc(place(event(v.event)))}</span>`, v.lap, cell(fixed(v.stop_duration, 2), i ? 'h' + Math.max(1, 9 - i) : 'k')]), {row: 27})]] : []),
    ...(season?.fastest?.length ? [['lane', 'Pit lane, season', () => table([{label: '', w: 22, cls: 'mu'}, {label: 'Driver', w: 110, cls: 'l'}, {label: 'Round', w: 120, cls: 'l'}, {label: 'Lap', w: 40, cls: 'mu'}, {label: 's', w: 60, cls: 'c'}], (f => { const t = heatColumn(f, x => x.seconds, num(3)); return f.map((x, i) => { const r = s.rounds.find(y => y.round === x.round); return [i + 1, s.cell(x.driver), `<span class="who">${flag(r)}${esc(place(r))}</span>`, x.lap, t[i]]; }); })(season.fastest), {row: 27})]] : [])];
  if (!views.some(v => v[0] === stopView)) stopView = views[0]?.[0]; if (!quick.some(v => v[0] === quickView)) quickView = quick[0]?.[0];
  const body = (list, key) => list.find(v => v[0] === key)[2](), tabs = (name, list, key) => (list.length > 1 ? segmented(name, list.map(v => [v[0], v[1]]), key) : '');
  const html = `<div class="grid"><div class="col s6 full">${views.length ? card('Pit stops, s', `<div id="stops">${body(views, stopView)}</div>`, {right: tabs('stops', views, stopView)}) : ''}${st.length ? card('Spread of stops, s', '<div id="range"></div>') : ''}</div>
    <div class="col s6 full">${card('<span title="From every dry lap raced under green, fuel, track and traffic taken out">Tyre degradation, s</span>', `<div id="loss">${loss()}</div>`, {right: `<div class="tools">${grades.length > 1 ? segmented('grade', [['OVERALL', 'All'], ...grades.map(g => [g, g])], grade) : ''}${segmented('wear', [['team', 'Teams'], ['driver', 'Drivers']], wearBy)}</div>`})}${quick.length ? card('Fastest pit stops', `<div id="quick">${body(quick, quickView)}</div>`, {right: tabs('quick', quick, quickView)}) : ''}</div></div>`;
  return {title: 'Tyres and stops', heading: 'Tyres and stops', bar: scopeBar(at), right: missing(at, events), html, mount(root) {
    scoped(root, ctx, at); root.addEventListener('choose', e => { if (e.detail.name === 'grade') { grade = e.detail.value; press(e); $('#loss', root).innerHTML = loss(); } if (e.detail.name === 'wear') { wearBy = e.detail.value; press(e); $('#loss', root).innerHTML = loss(); } if (e.detail.name === 'stops') { stopView = e.detail.value; press(e); $('#stops', root).innerHTML = body(views, stopView); } if (e.detail.name === 'quick') { quickView = e.detail.value; press(e); $('#quick', root).innerHTML = body(quick, quickView); } });
    if (st.length) plot($('#range', root), 'Spread of pit stops by team', w => { const h = st.length * 27 + 34, lo = Math.min(...st.map(t => t.stop.fastest)), hi = Math.max(...st.map(t => t.stop.p75)), left = 104, X = v => left + (Math.min(v, hi) - lo) / (hi - lo || 1) * (w - left - 50), foot = st.length * 27 + 6, every = hi - lo > 6 ? 2 : hi - lo > 2.5 ? 1 : .5; let svg = ''; for (let v = Math.ceil(lo / every) * every; v <= hi + 1e-9; v += every) svg += `<path d="M${X(v).toFixed(1)},4V${foot}" stroke="var(--line)"/>` + text(X(v), foot + 17, fixed(v, every < 1 ? 1 : 0), {anchor: 'middle'}); const stops = st.map((t, i) => { const y = i * 27 + 16, c = drawn(t.colour); svg += `<g class="series" data-series="${i}">` + text(0, y + 4, teamShort(t.name), {size: 13, weight: 600, fill: 'var(--ink)'}) + rect(X(t.stop.fastest), y - 1.5, X(t.stop.p75) - X(t.stop.fastest), 3, 'var(--track)') + rect(X(t.stop.p25), y - 3, Math.max(4, X(t.stop.p75) - X(t.stop.p25)), 6, c, 3, 'fill-opacity=".45"') + `<circle cx="${X(t.stop.median).toFixed(1)}" cy="${y}" r="5" fill="${c}" stroke="var(--card)" stroke-width="2"/>` + text(w, y + 4, fixed(t.stop.median, 2), {anchor: 'end', size: 12.5, weight: 600, fill: 'var(--ink)'}) + '</g>'; return {x: X(t.stop.median), y, pick: i, band: [0, y - 13, w, 26], ring: 8, html: tipTable(teamShort(t.name), [['Fastest', fixed(t.stop.fastest, 2)], ['Quarter', fixed(t.stop.p25, 2)], ['Median', fixed(t.stop.median, 2)], ['Three quarters', fixed(t.stop.p75, 2)]])}; }); return {svg, w, h, stops, rows: true}; });
  }};
}

// ---------- starts
let metres = '10', launch = 'seconds', off = 'gap';
const MARKS = ['5', '10', '15', '20', '25', '50', '75', '100'];
/** The season's launches on file, by round: {r, list, lap, late, unsure, pit}. */
export function launches(records, s, year, calendar, only = s.done) {
  const rounds = [], called = new Map(calendar.map(e => [e.round, e.name]));
  // A sprint weekend has two starts on file under one name; the race is the later record's grid match.
  for (const r of only) { const found = records.filter(x => x.year === year && (x.event === r.name || x.event === called.get(r.round)) && x.standing?.length), grid = new Map(r.race.map(x => [s.driver(x.driver).code, x.grid])), right = found.map(x => ({x, n: x.standing.filter(d => grid.get(d.driver) === d.grid).length / x.standing.length})).sort((a, b) => b.n - a.n)[0]; if (right && (found.length === 1 || right.n >= .8)) rounds.push({r, list: right.x.standing, lap: right.x.lap, late: new Map((right.x.late || []).map(q => [q.driver, q.seconds])), unsure: right.x.unsure || [], pit: right.x.pit || []}); }
  return rounds;
}
async function starts(ctx) {
  const {data, year, go, params} = ctx, [records, s, calendar] = await Promise.all([data.startRecords(), loadSeason(ctx), data.events(year).catch(() => [])]), rounds = launches(records, s, year, calendar);
  if (!rounds.length) return {title: 'Starts', html: `<section class="card">${nothing('No start data for this season')}</section>`};
  const drivers = Object.values(s.drivers).map(d => ({...s.driver(d.id), at: new Map(rounds.map(({r, list}) => [r.round, list.find(x => x.driver === d.code)]))})).filter(d => [...d.at.values()].some(Boolean)), order = new Map(s.table.map((d, i) => [d.id, i])); drivers.sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99));
  const at = rounds.find(x => x.r.round === Number(params.round)) || rounds.at(-1), known = code => drivers.find(d => d.code === code), at0 = x => at.r.race.find(y => s.driver(y.driver).code === x.driver);
  // Every car on the grid is listed; one without a figure says why.
  const inPit = '<span class="none said" title="Started from the pit lane">PIT</span>', ended = own => { const last = own?.marks && MARKS.filter(k => own.marks[k]).at(-1); return !last ? '' : own.said ? `<span class="none said" title="${own.said === 'stall' ? 'Stalled on the grid' : 'Bogged down off the line'}: ${fixed(own.marks[last].kmh, 0)} km/h after ${last} m">${own.said === 'stall' ? 'STALL' : 'SLOW'}</span>` : `<span class="none" title="The car stopped sending its speed, or braked, after ${last} m">–</span>`; }, why = ({r, list, late, unsure, pit}) => d => { const cut = ended(list?.find(x => x.driver === d.code)); if (cut) return cut; if (pit.includes(d.code)) return inPit; if (unsure.includes(d.code)) return '<span class="none" title="The moment it moved fell between two readings, too far off to time">–</span>'; if (late.has(d.code)) return `<span class="none said" title="Left ${fixed(late.get(d.code), 1)} s after the field">+${fixed(late.get(d.code), 0)}s</span>`; const x = r.race.find(y => y.driver === d.id), text = whyNot(s, r.round, [d.code]); return !x || /DNS|Not entered/.test(text) ? text : x.grid ? '<span class="none" title="The launch is missing from this car’s telemetry">–</span>' : inPit; };
  const list = [...at.list].sort((a, b) => a.grid - b.grid), field = [...list, ...at.r.race.map(x => ({driver: s.driver(x.driver).code, id: x.driver, grid: x.grid})).filter(x => x.grid && !list.some(y => y.driver === x.driver))].sort((a, b) => a.grid - b.grid), marks = MARKS.filter(k => at.list.filter(x => x.marks?.[k]).length * 2 >= at.list.length);
  const grid = () => { const cols = rounds.map(x => heatColumn(drivers, d => d.at.get(x.r.round)?.marks?.[metres]?.seconds, num(2), {blank: why(x)})), mids = drivers.map(d => middle(rounds.map(({r}) => d.at.get(r.round)?.marks?.[metres]?.seconds).filter(finite))), total = heatColumn(drivers.map((d, i) => ({v: mids[i], n: rounds.filter(({r}) => finite(d.at.get(r.round)?.marks?.[metres]?.seconds)).length})), x => (x.n * 2 >= rounds.length ? x.v : null), num(2), {blank: x => (finite(x.v) ? `<span class="q">${fixed(x.v, 2)}</span>` : '')}); return table([{label: 'Driver', w: 126, cls: 'l'}, ...rounds.map(({r}) => ({...roundHead(r), w: 42})), {label: 'Median', w: 54, cls: 'c'}], drivers.map((d, i) => [driverCell(d.number, d.colour, d.family), ...cols.map(c => c[i]), total[i]]), {row: 25, cls: 'starts'}); };
  // The lap the field raced first: lap 1, or the one after a launch from the grid later on.
  const first = (at.lap || 0) + 1; let lap1 = null;
  const one = () => { const speed = launch === 'kmh', made = marks.map((k, i) => heatColumn(field, x => x.marks?.[k]?.[launch], num(speed ? 0 : 3), {high: speed, blank: x => (x.marks || !i ? why(at)({id: x.id, code: x.driver}) : '')})), gain = x => (lap1?.has(x.driver) ? x.grid - lap1.get(x.driver) : null); return table([{label: 'Driver', w: 80, cls: 'l'}, {label: 'Grid', w: 36, cls: 'mu'}, ...marks.map(k => ({label: k + ' m', w: 50, cls: 'c'})), ...(lap1?.size ? [{label: `After lap ${first}`, w: 62, cls: 'mu'}, {label: 'Gained', w: 48, cls: 'c'}] : [])], field.map((x, i) => { const d = known(x.driver), g = gain(x); return [driverCell(d?.number ?? '', d?.colour ?? '#8b8b93', x.driver), 'P' + x.grid, ...made.map(c => c[i]), ...(lap1?.size ? [lap1.has(x.driver) ? 'P' + lap1.get(x.driver) : /^DNF/.test(finishText(at0(x))) ? 'Out' : '', finite(g) ? cell(g ? signed(g, 0) : '0', g > 0 ? 'g' : g < 0 ? 'r' : 'n') : '']  : [])]; }), {row: 24, cls: 'launch'}); };
  const html = `<div class="grid">${card(`<span>Time to <span id="to">${metres}</span> m, s</span>`, grid(), {right: segmented('metres', MARKS.filter(k => rounds.filter(x => x.list.some(d => d.marks?.[k])).length * 2 >= rounds.length).map(k => [k, k + ' m']), metres)})}
    ${card(`${flag(at.r, 20)}${esc(place(at.r))}${at.lap ? `<small class="mu"> Start at the end of lap ${at.lap}</small>` : ''}`, one(), {cls: 's7 full', right: `<div style="display:flex;gap:8px;flex-wrap:wrap">${segmented('launch', [['seconds', 'Time, s'], ['kmh', 'Speed, km/h']], launch)}${picker('round', rounds.map(({r}) => [r.round, place(r), flag(r)]), at.r.round, 'Round')}</div>`})}${card('Off the line', '<div id="off"></div>', {cls: 's5 full', right: `<div class="tools">${segmented('off', [['gap', 'Behind, s'], ['speed', 'Speed, km/h']], off)}${manyControl(at.list.length)}</div>`})}</div>`;
  return {title: 'Starts', heading: 'Starts', round: at.r.round, race: false, html, mount(root) {
    const redraw = () => { $('.launch', root).closest('.scroll').outerHTML = one(); }, steps = ['0', ...MARKS].filter(k => k === '0' || list.some(x => x.marks?.[k]));
    const chart = () => { const old = $('#off', root), box = old.cloneNode(false); box.className = ''; old.replaceWith(box); const cars = few(list);
      // Speeds of six cars lie within a line's width of each other. The time behind the quickest car away shows who lost what, and where.
      if (off === 'gap') { const at = steps.filter(k => k !== '0'), first = new Map(at.map(k => [k, Math.min(...list.map(x => x.marks?.[k]?.seconds).filter(finite))])); plot(box, 'Time behind the quickest car off the line', lines(cars.map((x, i) => { const d = known(x.driver); return {name: x.driver, tag: x.driver, colour: d?.colour ?? '#8b8b93', dash: cars.slice(0, i).some(y => known(y.driver)?.team === d?.team), values: at.map(k => (finite(x.marks?.[k]?.seconds) ? x.marks[k].seconds - first.get(k) : null))}; }), at.map(k => k + ' m'), {height: Math.max(420, list.length * 24 + 34), invert: true, lo: 0, dots: true, format: v => fixed(v, 2), detail: v => '+' + fixed(v, 3), titles: at.map(k => k + ' m'), at: at.map(Number), join: true})); return; }
      plot(box, 'Speed off the line', lines(cars.map((x, i) => { const d = known(x.driver); return {name: x.driver, tag: x.driver, colour: d?.colour ?? '#8b8b93', dash: cars.slice(0, i).some(y => known(y.driver)?.team === d?.team), values: steps.map(k => (k === '0' ? 0 : x.marks?.[k]?.kmh ?? null))}; }), steps.map(k => k + ' m'), {height: Math.max(420, list.length * 24 + 34), lo: 0, format: v => fixed(v, 0), titles: steps.map(k => k + ' m'), at: steps.map(Number), join: true})); };
    root.addEventListener('choose', e => { const {name, value} = e.detail; if (name === 'off') { off = value; press(e); chart(); } if (name === 'metres') { metres = value; press(e); $('#to', root).textContent = value; $('.starts', root).closest('.scroll').outerHTML = grid(); } if (name === 'launch') { launch = value; press(e); redraw(); } if (name === 'many') { setMany(value); press(e); chart(); } if (name === 'round') void go({round: value}, {replace: true}); });
    chart();
    // Where each car was at the end of that lap, from the laps' own finish times.
    const event = calendar.find(e => e.round === at.r.round); if (event) void data.raceLaps(year, event).then(raw => { if (!raw || !root.isConnected) return; const done = readSession(raw).drivers.map(d => [d.code, d.laps.find(l => l.lap === first)?.lap_end_seconds]).filter(x => finite(x[1])).sort((a, b) => a[1] - b[1]); if (done.length < list.length * .7) return; lap1 = new Map(done.map(([code], i) => [code, i + 1])); redraw(); }).catch(() => {});
  }};
}

// ---------- upgrades
/** The declarations mix capitals: ordinary words go to sentence case, abbreviations stay. */
const sentence = words => { const w = String(words || '').trim(); return esc(w.replace(/(\s)([A-Z])(?=[a-z])/g, (_, gap, c) => gap + c.toLowerCase()).replace(/^[a-z]/, c => c.toUpperCase())); };
let running = 'each', teamPick = 'all', shown = 15;
async function upgrades(ctx) {
  const {data, year} = ctx, [u, s] = await Promise.all([data.upgrades(year).catch(() => null), loadSeason(ctx)]); if (!u?.items?.length) return {title: 'Upgrades', html: `<section class="card">${nothing('No declarations for this season', year < 2022 ? 'The FIA publishes them from 2022.' : '')}</section>`};
  const items = u.items, rounds = (u.events || []).map(e => s.rounds.find(r => r.round === e.round)).filter(Boolean), count = (list, key) => { const m = new Map(); for (const x of list) m.set(x[key], (m.get(x[key]) || 0) + 1); return m; }, total = count(items, 'team'), teams = [...total].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const part = x => String(x.component || 'Other').trim().replace(/\s+/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase()), parts = new Map(); for (const x of items) parts.set(part(x), (parts.get(part(x)) || 0) + 1);
  const common = [...parts].sort((a, b) => b[1] - a[1]).slice(0, 16).map(x => x[0]), at = (t, f) => items.filter(x => x.team === t && f(x)).length, reasons = new Map(); for (const x of items) { const k = x.reason_type || 'Unspecified'; reasons.set(k, (reasons.get(k) || 0) + 1); }
  const kinds = [...reasons].sort((a, b) => b[1] - a[1]).map(x => x[0]), tone = ['var(--a)', 'var(--s)', 'var(--yellow)', 'var(--c5)', 'var(--coast)', 'var(--b)', 'var(--muted)'];
  const byRound = () => { const v = teams.map(t => { let n = 0; return rounds.map(r => { const k = at(t, x => x.round === r.round); return running === 'total' ? (n += k) : k; }); }), most = rounds.map((_, i) => Math.max(...v.map(x => x[i]), 1)); return table([{label: 'Team', w: 118, cls: 'l'}, ...rounds.map(r => ({...roundHead(r), w: 46})), {label: 'Total', w: 50, cls: 'b'}], [...teams.map((t, i) => [s.teamCell(t), ...v[i].map((n, j) => (n ? cell(n, n === most[j] ? 'k' : 'h' + Math.max(1, heatStep(n, 0, most[j], true))) : '')), total.get(t)]), ['<span class="mu">All teams</span>', ...rounds.map((r, i) => `<span class="mu">${running === 'total' ? sum(v.map(x => x[i])) : items.filter(x => x.round === r.round).length}</span>`), items.length]], {row: 26, cls: 'by-round', gaps: false}); };
  const list = () => { const f = items.filter(x => teamPick === 'all' || x.team === teamPick).sort((a, b) => b.round - a.round), some = f.slice(0, shown); return table([{label: 'Round', w: 116, cls: 'l'}, {label: 'Team', w: 116, cls: 'l'}, {label: 'Part', w: 146, cls: 'l b'}, {label: 'Reason', w: 108, cls: 'l'}, {label: 'For', w: 120, cls: 'l mu'}, {label: 'Change', w: 420, cls: 'l mu'}], some.map(x => { const r = s.rounds.find(y => y.round === x.round); return [`<span class="who">${r ? flag(r) : ''}${esc(r ? place(r) : x.event)}</span>`, s.teamCell(x.team), esc(part(x)), esc(x.reason_type || ''), sentence(x.reason_detail), `<span title="${esc([x.geometry, x.description].filter(Boolean).join(' '))}">${sentence(x.geometry || x.description)}</span>`]; }), {row: 26, cls: 'words'}) + (f.length > shown ? `<div style="padding-top:12px"><button class="btn" data-all>All ${f.length}</button></div>` : ''); };
  const events = count(items, 'round'), busy = [...events].sort((a, b) => b[1] - a[1])[0], perf = items.filter(x => /perform/i.test(x.reason_type || '')).length;
  const byPart = () => table([{label: 'Team', w: 118, cls: 'l'}, ...common.map(p => ({label: esc(p.replace('/', ' / ').replace('suspension', 'susp.')), w: 58, cls: 'c'})), {label: 'Other', w: 50, cls: 'c'}], [...teams.map(t => [s.teamCell(t), ...common.map(p => { const n = at(t, x => part(x) === p), m = Math.max(...teams.map(q => at(q, x => part(x) === p))); return n ? cell(n, n === m ? 'k' : 'h' + Math.max(1, heatStep(n, 0, m, true))) : ''; }), `<span class="mu">${at(t, x => !common.includes(part(x))) || ''}</span>`]), ['<span class="mu">All teams</span>', ...common.map(p => `<b>${parts.get(p)}</b>`), `<b>${sum([...parts].filter(([p]) => !common.includes(p)).map(x => x[1]))}</b>`]], {row: 26, cls: 'wrap', gaps: false});
  const byReason = () => `<div style="display:flex;justify-content:flex-end;margin-bottom:8px">${legend(kinds.map((k, i) => [k, tone[i % tone.length]]))}</div>${table([{label: 'Team', w: 118, cls: 'l'}, {label: '<span class="sr">Share</span>', w: 460, cls: 'l'}, ...kinds.map(k => ({label: esc(k), w: 80, cls: 'mu'})), {label: 'Total', w: 46, cls: 'b'}], teams.map(t => { const v = kinds.map(k => at(t, x => (x.reason_type || 'Unspecified') === k)); return [s.teamCell(t), `<span style="display:flex;gap:2px;height:8px;width:${total.get(t) / total.get(teams[0]) * 100}%">${v.map((n, i) => (n ? `<i style="flex:${n};border-radius:3px;background:${tone[i % tone.length]}"></i>` : '')).join('')}</span>`, ...v.map(n => n || ''), total.get(t)]; }), {row: 26})}`;
  const views = [['each', 'Each round', 'Upgrades by round', byRound], ['total', 'Running total', 'Upgrades so far', byRound], ['part', 'By part', 'Upgrades by part', byPart], ['reason', 'By reason', 'Upgrades by reason', byReason]];
  const html = `<div class="grid">${card('', stats([['Upgrades', String(items.length)], ['Per round', fixed(items.length / rounds.length, 1), `${rounds.length} rounds`], ['Most upgraded', esc(s.team(teams[0]).name), String(total.get(teams[0]))], busy && ['Busiest weekend', esc(place(s.rounds.find(r => r.round === busy[0]) || {name: ''})), String(busy[1])], ['For performance', Math.round(perf / items.length * 100) + '%', String(perf)]]))}
    ${card('<span id="up-title"></span>', '<div id="up"></div>', {right: segmented('running', views.map(v => [v[0], v[1]]), running)})}
    ${card('Declared upgrades', `<div id="list">${list()}</div>`, {right: picker('team', [['all', 'All teams'], ...teams.map(t => [t, s.team(t).name, swatch(s.team(t).colour)])], teamPick, 'Team')})}</div>`;
  return {title: 'Upgrades', heading: 'Upgrades', html, mount(root) { const show = () => { const v = views.find(x => x[0] === running); $('#up-title', root).textContent = v[2]; $('#up', root).innerHTML = v[3](); }; show(); root.addEventListener('choose', e => { if (e.detail.name === 'running') { running = e.detail.value; press(e); show(); } if (e.detail.name === 'team') { teamPick = e.detail.value; shown = 15; $('#list', root).innerHTML = list(); } }); root.addEventListener('click', e => { if (e.target.closest('[data-all]')) { shown = 1e4; $('#list', root).innerHTML = list(); } }); }};
}

// ---------- reliability
let unitView = 'driver';
const MAKERS = [[/RBPT/, 'Honda RBPT'], [/RB Ford|\bFord\b/, 'Red Bull Ford'], [/Honda/, 'Honda'], [/Mercedes/, 'Mercedes'], [/Ferrari/, 'Ferrari'], [/Audi/, 'Audi'], [/Renault/, 'Renault']];
async function reliability(base) {
  const ctx = await withDialog(base), {data, year} = ctx, [s, pu, at] = await Promise.all([loadSeason(ctx), data.powerUnits(year).catch(() => null), scopeOf(ctx, 'season')]), events = await load(ctx, at.rounds, {laps: false}), causes = events.flatMap(e => (e.R?.teams || []).flatMap(t => (t.retirements || []).map(x => ({...x, team: t.team, colour: dataHex(t.color), e}))));
  const out = x => /^[RWDENF]/.test(x.position_text || ''), teams = s.constructors.map(t => t.id), gone = (t, r) => r.race.filter(x => x.team === t && out(x)), total = t => sum(s.done.map(r => gone(t, r).filter(x => x.position_text !== 'W').length));
  const rows = [...teams].sort((a, b) => total(b) - total(a)), field = teams.map(t => { const all = s.done.flatMap(r => r.race.filter(x => x.team === t)), dns = all.filter(x => x.position_text === 'W').length, retired = all.filter(x => out(x) && x.position_text !== 'W').length, name = causes.filter(c => matches(c.team, s.team(t).name)); const starts = all.length - dns; return {t, starts, done: lapsCompleted(s.done, x => x.team === t), rate: starts ? (starts - retired) / starts * 100 : null, retired, failures: name.filter(broke).length, dns}; }).sort((a, b) => b.rate - a.rate);
  const made = [['Laps done, %', f => f.done, num(1), true], ['Finished, %', f => f.rate, num(0), true], ['DNFs', f => f.retired, num(0)], ['Mechanical', f => f.failures, num(0)], ['Not started', f => f.dns, num(0)]].map(([l, get, f, high]) => ({l, v: heatColumn(field, get, f, {high})}));
  const el = pu?.elements || [], used = r => sum(el.map(k => r.elements[k] || 0)), prow = (pu?.rows || []).map(r => ({...r, team: s.drivers[r.driver]?.team || r.team})).sort((a, b) => used(b) - used(a)), units = (list, get, row, label, w = 134) => { const cols = el.map(k => heatColumn(list, r => r.elements[k], v => String(v), {high: true})); return table([{label, w, cls: 'l'}, ...el.map(k => ({label: k.replace('PU-', ''), title: k, w: 47, cls: 'c'})), {label: 'Total', w: 46, cls: 'b'}], list.map((r, i) => [get(r), ...cols.map(c => c[i]), used(r)]), {row}); };
  const byTeam = [...new Set(prow.map(r => r.team))].map(t => { const list = prow.filter(r => r.team === t); return {team: t, maker: MAKERS.find(([re]) => re.test(list[0].label))?.[1] || '', elements: Object.fromEntries(el.map(k => [k, sum(list.map(r => r.elements[k] || 0))]))}; }).sort((a, b) => used(b) - used(a)), fresh = (pu?.history || []).filter(h => Object.keys(h.new || {}).length);
  const views = [['driver', 'Drivers'], ['team', 'Teams'], ...(fresh.length ? [['round', 'New by round']] : [])], few = prow.length ? 6 : 20; if (!views.some(v => v[0] === unitView)) unitView = 'driver';
  const elements = () => (unitView === 'team' ? units(byTeam, r => `<span class="who">${s.teamCell(r.team)}<span class="mu">${esc(r.maker)}</span></span>`, 32, 'Team', 204)
    : unitView === 'round' ? table([{label: 'Driver', w: 112, cls: 'l'}, ...fresh.map(h => { const r = s.rounds.find(x => x.round === h.round); return r ? {...roundHead(r), w: 38} : {label: String(h.round), w: 38, cls: 'c'}; })], prow.map(r => [r.driver ? s.cell(r.driver) : '#' + r.number, ...fresh.map(h => { const n = h.new[r.driver] ?? h.new[r.number]; return n ? cell(n, 'h' + Math.min(9, n + 1)) : ''; })]), {row: 25, gaps: false})
      : units(prow, r => (r.driver ? s.cell(r.driver) : esc('#' + r.number)), 25, 'Driver'));
  const html = `<div class="grid">${card('DNFs by round', table([{label: 'Team', w: 122, cls: 'l'}, ...s.heads.map(h => ({...h, w: 46})), {label: 'Total', w: 46, cls: 'b'}], rows.map(t => [s.teamCell(t), ...s.done.map(r => { const g = gone(t, r); return g.length ? `<span class="q ${g.every(x => x.position_text === 'W') ? 'y' : 'r'}" style="font-size:var(${g.length > 1 ? '--t1);line-height:11px;letter-spacing:.02em' : '--t3)'}" title="${esc(g.map(x => s.driver(x.driver).name).join(', '))}">${g.map(x => s.driver(x.driver).code).join('<br>')}</span>` : ''; }), total(t)]), {row: 30, gaps: false}), {right: legend([['DNFs', 'var(--b)'], ['DNS', 'var(--yellow)']])})}
    ${prow.length ? card('Power unit elements', `<div id="units">${elements()}</div>`, {cls: 's7 full', right: `<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap"><span class="mu">After ${esc(place(s.rounds.find(r => r.round === pu.round) || {name: pu.round_name}))}</span>${segmented('units', views, unitView)}</div>`}) : ''}<div class="col ${prow.length ? 's5 ' : ''}full">
    ${card('Race classification', table([{label: 'Team', w: 116, cls: 'l'}, {label: 'Starts', w: 50, cls: 'mu'}, ...made.map(m => ({label: m.l, w: 70, cls: 'c'}))], field.map((f, i) => [s.teamCell(f.t), f.starts, ...made.map(m => m.v[i])]), {row: 25, cls: 'wrap'}))}
    ${causes.length ? card('Causes', `<div id="causes">${table([{label: 'Round', w: 122, cls: 'l'}, {label: 'Driver', w: 76, cls: 'l'}, {label: 'Type', w: 96, cls: 'l mu multiline'}, {label: 'Cause', w: 130, cls: 'l multiline'}], causes.sort((a, b) => b.e.round - a.e.round).map(c => { const d = Object.values(s.drivers).find(x => x.code === c.driver); return [`<span class="who">${flag(c.e)}${esc(place(c.e))}</span>`, driverCell(d?.number ?? '', c.colour, c.driver), esc(String(c.category || '').replace('PU-related', 'Power unit').replace(/^Chassis.*/, 'Chassis').replace(/^Incident.*/, 'Incident')), esc(String(c.cause || 'Unknown').replace(/^nowrap \| */, '').replace(/\/(?=\S)/g, ', '))]; }), {row: 25, attrs: causes.map((c, i) => `title="${esc(teamShort(c.team))}"${i >= few ? ' hidden' : ''}`)})}${causes.length > few ? `<div style="padding-top:12px"><button class="btn" data-all>All ${causes.length}</button></div>` : ''}</div>`) : ''}</div></div>`;
  return {title: 'Reliability', heading: 'Reliability', html, mount(root) { root.addEventListener('choose', e => { if (e.detail.name === 'units') { unitView = e.detail.value; press(e); $('#units', root).innerHTML = elements(); } }); root.addEventListener('click', e => { const b = e.target.closest('[data-all]'); if (b) { root.querySelectorAll('#causes tr[hidden]').forEach(r => { r.hidden = false; }); b.remove(); } }); }};
}
const matches = (a, b) => teamShort(a).toLowerCase() === teamShort(b).toLowerCase();
