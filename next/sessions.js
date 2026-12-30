// Which session a page shows, and what every session page works out from its laps.
import {rules} from './rules.js';
import {finite, place, dataHex, plain, range, lapTime, nothing, know} from './core.js';
import {NotPublished} from './data.js';
import {knownPC} from './compute.js';

export {rules};
export const SHORT = {'Practice 1': 'FP1', 'Practice 2': 'FP2', 'Practice 3': 'FP3', Qualifying: 'Qualifying', Race: 'Race', Sprint: 'Sprint', 'Sprint Qualifying': 'Sprint quali', 'Sprint Shootout': 'Shootout'};
const ALIAS = {q: 'Qualifying', r: 'Race', fp1: 'Practice 1', fp2: 'Practice 2', fp3: 'Practice 3', sq: 'Sprint Qualifying', s: 'Sprint'};
const start = (event, name) => Date.parse(event.session_dates?.[name] || '') || 0;
export const ordered = event => [...(event.sessions || [])].sort((a, b) => start(event, a) - start(event, b));
const PREFERRED = ['Qualifying', 'Race', 'Sprint Qualifying', 'Sprint', 'Practice 3', 'Practice 2', 'Practice 1'];

/** From the weekend's first session until three days after its last: when its laps are what everyone comes for. */
export function raceWeek(event, now = Date.now()) {
  const list = event.testing ? [] : ordered(event), first = start(event, list[0]), last = Date.parse(event.session_end_dates?.[list.at(-1)] || '') || start(event, list.at(-1)); return first > 0 && now >= first && now < last + 3 * 864e5;
}

/** The round and session asked for, or the latest round that can be opened: its qualifying, or with latest the last session that has run. */
export async function pickSession({data, year, params}, {latest = false} = {}) {
  const [races, tests] = await Promise.all([data.events(year), data.testing(year)]);
  const all = [...tests, ...races], now = Date.now();
  let event = all.find(e => e.round === Number(params.round)), open = event ? await data.availability(year, event) : null;
  if (!event) {
    const past = races.filter(e => Date.parse(e.session_dates?.[ordered(e)[0]] || e.date) < now).reverse();
    for (const e of past) { const s = await data.availability(year, e); if (['Qualifying', 'Race'].some(n => s.has(n))) { event = e; open = s; break; } }
    event ||= past[0] || races[0]; open ||= await data.availability(year, event);
  }
  if (!event) throw new NotPublished('No calendar');
  const sessions = event.testing ? event.sessions : ordered(event);
  const wanted = ALIAS[String(params.session || '').toLowerCase()] || params.session;
  const name = sessions.includes(wanted) ? wanted : (latest && !event.testing ? [...sessions].reverse() : PREFERRED).find(n => sessions.includes(n) && open.has(n)) || (event.testing ? sessions.at(-1) : sessions.find(n => /quali/i.test(n)) || sessions[0]);
  return {event, name, sessions, open, all};
}
const BRIEF = {...SHORT, Qualifying: 'Q', 'Sprint Qualifying': 'SQ', 'Sprint Shootout': 'SQ'}, CODE = {'Day 1':'D1','Day 2':'D2','Day 3':'D3','Day 4':'D4','Day 5':'D5','Practice 1': 'FP1', 'Practice 2': 'FP2', 'Practice 3': 'FP3', Qualifying: 'Q', Race: 'R', Sprint: 'S', 'Sprint Qualifying': 'SQ', 'Sprint Shootout': 'SS'}, NAMED = Object.fromEntries(Object.entries(CODE).map(([k, v]) => [v, k]));
/** A session in an address: "2025-18-Q". A lap from another session than the page's own is written "VER.12@2025-18-Q". */
export const sessionKey = (year, round, name) => `${year}-${round}-${CODE[name] || name}`;
export function readKey(key) { const [year, round, code] = String(key).split('-'); return Number(year) >= 2018 && Number(round) > 0 && NAMED[code] ? {year: Number(year), round: Number(round), name: NAMED[code]} : null; }
/** How a lap from another session is told apart: "FP3" in the same weekend, "2025 Q" in another year. */
export const whereFrom = (year, name, home) => (year === home.year ? '' : year + ' ') + (BRIEF[name] || name);
/** Every session at this circuit whose laps can be drawn: this weekend's, or with `before` those of the years before it: [[heading, [[key, name], …]], …]. */
function layout(year,event) {
  if (/sakhir|bahrain/i.test(event.location) && !/Sakhir Grand Prix/i.test(event.name)) return 'bahrain';
  if (/barcelona|montmel/i.test(event.location)) return year >= 2023 ? 'cat23' : year >= 2021 ? 'cat21' : 'cat18';
  return null;
}
export function compatible(year,event,y,other) {
  if (year===y && event.round===other.round) return true;
  if (event.testing || other.testing) return Boolean(layout(year,event) && layout(year,event)===layout(y,other));
  return plain(place(event))===plain(place(other));
}
export async function sameCircuit(data, year, event, before = false) {
  const here = plain(place(event)), drawn = before && !layout(year,event) && await data.drawnYears(year, event), years = before ? range(year - 2018).map(i => year - 1 - i).filter(y => !drawn || drawn.has(y)) : [year];
  const found = await Promise.all(years.map(async y => { const e = y === year && !event.testing ? event : (await data.events(y).catch(() => [])).find(x => plain(place(x)) === here); if (!e || !compatible(year,event,y,e)) return null; const [open, traced] = await Promise.all([data.availability(y, e), data.drawable(y, e)]); return [y === year ? (event.testing ? e.name : 'This weekend') : String(y), ordered(e).filter(n => CODE[n] && open.has(n) && traced.has(n)).map(n => [sessionKey(y, e.round, n), n])]; }));
  if (layout(year,event)) for(const y of years) {
    for (const t of await data.testing(y).catch(()=>[])) {
      if (compatible(year,event,y,t)) found.push([y+' · '+t.name,ordered(t).filter(n=>CODE[n]&&t.packs?.[n]).map(n=>[sessionKey(y,t.round,n),n+' · '+t.session_dates[n]])]);
    }
  }
  return found.filter(g => g?.[1].length);
}
/** The session's drivers, cleaned, in classification order, with each driver's bests. */
export function readSession(raw) {
  const drivers = (raw.drivers || []).map(d => {
    const dated = (d.laps || []).some(l => l.date_start && !finite(l.lap_end_seconds)); if (dated) for (const l of d.laps) { const t = Date.parse(l.date_start) / 1000; if (finite(t)) { l.lap_start_seconds ??= t; if (l.time > 0) l.lap_end_seconds ??= t + l.time; } }
    const code = String(d.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4), laps = d.laps || [], timed = laps.filter(rules.timed);
    const fastest = timed.reduce((a, b) => (!a || b.time < a.time ? b : a), null);
    const sector = k => { const v = timed.map(l => l[k]).filter(x => finite(x) && x > 0); return v.length ? Math.min(...v) : null; };
    const best = ['s1', 's2', 's3'].map(sector), trap = laps.map(l => l.speed_st).filter(finite);
    const names = String(d.name || code).split(' '), family = names.slice(1).join(' ') || names[0];
    know(code, nice(family), names.map(nice).join(' ')); return {code, number: d.number, name: names.map(nice).join(' '), family: nice(family), team: d.team, colour: dataHex(d.team_color), position: d.position, result: d.result, laps, timed, fastest, best,
      ideal: best.every(finite) ? best.reduce((a, b) => a + b, 0) : null, trap: trap.length || d.trap ? Math.max(...trap, d.trap || 0) : null};
  }).filter(d => d.code);
  drivers.sort((a, b) => (a.position ?? 99) - (b.position ?? 99) || (a.fastest?.time ?? 1e9) - (b.fastest?.time ?? 1e9));
  const low = get => { const v = drivers.map(get).filter(finite); return v.length ? Math.min(...v) : null; };
  const phases = [...new Set(drivers.flatMap(d => d.laps.map(l => l.phase)))].filter(Boolean).sort();
  return {...raw, drivers, phases, record: low(d => d.fastest?.time), sectors: [0, 1, 2].map(i => low(d => d.best[i]))};
}
/** "Max VERSTAPPEN" to "Max Verstappen"; mixed-case names stay as they are. */
/** The feed writes names in capitals without their accents. */
const ACCENTS = {Hulkenberg: 'Hülkenberg', Perez: 'Pérez', Raikkonen: 'Räikkönen'};
const nice = word => word.split(/(\s|-)/).map(w => (w.length > 2 && w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w)).map(w => ACCENTS[w] || w).join('');
export const phaseBest = (driver, phase) => rules.bestTimed(driver.laps, phase);
/** Laps within 7% of the driver's own best: the push laps every pace chart uses. */
export const pushLaps = driver => driver.timed.filter(l => driver.fastest && l.time <= driver.fastest.time * 1.07);
/** Why a race lap is not on a lap time chart, with its time: it would squash every other lap. */
const leftOut = l => { const time = l.time > 0 ? l.time : l.display_time, state = String(l.track_status || ''), why = l.in_lap ? 'Pit in' : l.out_lap ? 'Pit out' : l.neutralised === 'VSC' || /[67]/.test(state) ? 'VSC' : l.neutralised === 'SC' || state.includes('4') ? 'SC' : l.red_flag || l.neutralised === 'RED' ? 'Red flag' : l.deleted ? 'Deleted' : 'Slow'; return finite(time) ? `${why}, ${lapTime(time)}` : why; };
/**
 * Lap times for a line chart. A race goes by lap number; anywhere else drivers run at different times, so it goes by attempt:
 * each driver's first push lap, second, and so on (within 4% of the driver's best).
 */
export function lapTimeSeries(drivers, race, use = pushLaps) {
  const lists = drivers.map(d => (race ? use(d) : d.timed.filter(l => d.fastest && l.time <= d.fastest.time * 1.04)));
  // Every lap of a race keeps its place, also one nobody has a time to compare on.
  const known = lists.flat().map(l => l.lap), numbers = race ? (known.length ? range(Math.max(...known) - Math.min(...known) + 1).map(i => i + Math.min(...known)) : []) : [...Array(Math.max(0, ...lists.map(l => l.length))).keys()].map(i => i + 1);
  return {numbers, titles: numbers.map(n => (race ? 'Lap ' : 'Attempt ') + n), values: lists.map(list => { const at = new Map(list.map((l, i) => [race ? l.lap : i + 1, l.time])); return numbers.map(n => at.get(n) ?? null); }), why: race ? drivers.map(d => { const at = new Map(d.laps.map(l => [l.lap, leftOut(l)])); return numbers.map(n => at.get(n) || ''); }) : []};
}
/** Pirelli's own names, C1 to C5: from 2019 on. */
export const compoundNames = raw => { const c = String(raw.date).startsWith('2018') ? [] : raw.compounds || []; return c.length === 3 ? {HARD: c[0], MEDIUM: c[1], SOFT: c[2]} : {}; };
export const sessionBar = (picked, segmented) => segmented('session', picked.sessions.map(n => [n, SHORT[n] || n, !picked.event.testing && !picked.open.has(n)]), picked.name);
export const title = (event, flag) => `${flag(event, 30)}${event.testing ? event.name : place(event)}`;
/** A session that cannot be opened: the weekend's other sessions stay one press away. */
export function failed({heading, bar, event, name, go, error, data}) {
  const missing = error instanceof data.NotPublished, ahead = Date.parse(event.session_dates?.[name]) > Date.now();
  if (!missing) console.error(error);
  return {title: event.location || event.name, heading, round: event.round, session: name, bar, html: `<section class="card">${ahead ? nothing('Not run yet', new Intl.DateTimeFormat('en-GB', {weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'}).format(new Date(event.session_dates[name]))) : nothing(missing ? 'Not published yet' : 'This session did not load', missing ? (knownPC() ? 'This PC can work it out.' : '') : error.message, missing ? (knownPC() ? '<button class="btn main" data-do="compute">Use this PC</button>' : '') : '<button class="btn" data-do="retry">Try again</button>')}</section>`,
    mount(root) { root.addEventListener('choose', e => { if (e.detail.name === 'session') void go({session: e.detail.value, round: event.round, laps: ''}); }); }};
}
