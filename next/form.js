// Driver pace through a season: a rolling view of race and qualifying pace.
import {partsGap} from '../lib/driving-style.mjs';
import {rules} from './rules.js';
import {finite, sum} from './core.js';
import {raceRound, pool} from './race-laps.js';
import {qualifyingPace, steady, marginOf, MATES} from './estimates.js';

export const median = v => { const k = v.filter(finite).sort((a, b) => a - b); return k.length ? (k[(k.length - 1) >> 1] + k[k.length >> 1]) / 2 : null; };
const poleSeconds = r => { const v = (r.qualifying || []).flatMap(q => [q.q1, q.q2, q.q3]).filter(finite); return v.length ? Math.min(...v) : 90; };
/** Rounds far outside a driver's usual gap (over 2% and four scaled deviations beyond their median) are left out. */
function kept(points) {
  if (points.length < 4) return points;
  const middle = median(points.map(p => p[1])), spread = median(points.map(p => Math.abs(p[1] - middle))), limit = middle + Math.max(2, 4 * 1.4826 * spread);
  return points.filter(p => p[1] <= limit);
}
/** Weighted mean of a driver's gaps; each earlier round counts .7 of the next, or all alike with decay 1. */
export function rolling(points, weights, decay = .7) {
  let top = 0, under = 0;
  points.forEach(([round, v], i) => { const w = (weights?.[round] ?? 1) * decay ** (points.length - 1 - i); top += w * v; under += w; });
  return under ? top / under : null;
}
/** Each driver's qualifying pace by round, % off the fastest, the track's improvement taken out; over 107% left out. */
export function qualifyingGaps(done) {
  const out = {}; for (const r of done) { const own = qualifyingPace((r.qualifying || []).flatMap(q => ['q1', 'q2', 'q3'].filter(k => finite(q[k])).map(k => ({driver: q.driver, part: k, time: q[k]})))); if (own.size) out[r.round] = Object.fromEntries(own); }
  return out;
}
/** Two drivers in one qualifying: how much slower the second was, %, over every part both ran. Null when they shared none. */
export const sharedGap = (x, y) => { const v = x && y ? ['q1', 'q2', 'q3'].filter(k => finite(x[k]) && finite(y[k])).map(k => (y[k] / x[k] - 1) * 100) : []; return v.length ? partsGap(v) : null; };
/** Teammates in the sprint qualifyings of a season, first against second: [[round, %], …], the same way round as sharedGap. */
export const sprintGap = (list, a, b, rounds) => (list || []).filter(([n, x, y]) => ((x === a && y === b) || (x === b && y === a)) && (!rounds || rounds.has(n))).map(([n, x, , gap]) => [n, x === a ? gap : -gap]);
/** The qualifying gap of two teammates over a season, %, above zero when the first was quicker: every qualifying and sprint qualifying both ran, a steady mean. One weekend counts for 1% at most, so a broken car does not decide it. The ratings read the same gaps. */
export const mateGap = (done, sprints, a, b) => mateRead(done, sprints, a, b)?.gap ?? null;
/** The same with its margin: {gap, margin}. */
export const mateRead = (done, sprints, a, b) => { const of = (r, id) => r.qualifying?.find(q => q.driver === id), v = [...done.map(r => sharedGap(of(r, a), of(r, b))), ...sprintGap(sprints, a, b, new Set(done.map(r => r.round))).map(x => x[1])].filter(finite).map(x => Math.max(-1, Math.min(1, x))); return v.length ? {gap: steady(v), margin: marginOf(v, MATES)} : null; };
const eventsOf = async (data, year) => new Map((await data.events(year).catch(() => [])).map(e => [e.round, e]));
/** Race pace, % off the quickest, by round and driver id, from the race's own laps; a race whose laps are not published uses the season file. */
export async function racePace(data, s) {
  const ids = Object.fromEntries(Object.entries(s.drivers).filter(([, d]) => d.code).map(([id, d]) => [d.code, id])), race = {}, [events, saved] = await Promise.all([eventsOf(data, s.year), data.seasonPace(s.year)]);
  await pool(s.done.map(r => async () => {
    const fit = events.get(r.round) && (await raceRound(data, s.year, events.get(r.round)))?.all, values = fit ? Object.entries(fit.drivers).map(([c, d]) => [ids[c], d.pace]) : Object.entries(saved?.race?.[r.round] || {}).map(([c, v]) => [ids[c], v]), known = values.filter(([id, v]) => id && finite(v)), low = Math.min(...known.map(x => x[1]));
    if (known.length) race[r.round] = Object.fromEntries(known.map(([id, v]) => [id, v - low]));
  }));
  return {race, weights: {}};
}
/** One driver's gaps in seconds on each weekend's pole lap: [[round, seconds], …], outliers left out. */
export const series = (gaps, done, id) => { const pole = new Map(done.map(r => [r.round, poleSeconds(r)])); return kept(done.filter(r => finite(gaps[r.round]?.[id])).map(r => [r.round, gaps[r.round][id]])).map(([n, v]) => [n, v / 100 * pole.get(n)]); };
/** Best timed lap of every driver in every practice session: [{r, name, best: {code: seconds}}]. */
export async function practice(data, s) {
  const [events, saved] = await Promise.all([eventsOf(data, s.year), data.seasonPace(s.year)]), jobs = [];
  for (const r of s.done) for (const name of ['Practice 1', 'Practice 2', 'Practice 3']) { const event = events.get(r.round); if (event && (event.sessions || []).some(x => (x.name || x) === name)) jobs.push({r, name, event}); }
  return Promise.all(jobs.map(async ({r, name, event}) => {
    const known = saved?.practice?.[r.round]?.[name]; if (known) return {r, name, best: known};
    const session = await data.publishedOnly('/api/session?' + new URLSearchParams({year: s.year, gp: event.name, session: name, round: r.round})), best = {};
    for (const d of session?.drivers || []) { const t = (d.laps || []).filter(rules.timed).map(l => l.time); if (t.length) best[d.code] = Math.min(...t); }
    return {r, name, best};
  }));
}
/** Sprint qualifying order with each part's best lap: [{code, position, q1, q2, q3, best}]. */
export async function sprintQualifying(data, year, r) {
  const saved = (await data.seasonPace(year))?.sprintQualifying?.[r.round]; if (saved?.length) return saved;
  const event = (await eventsOf(data, year)).get(r.round); if (!event) return [];
  return rules.partBests(await data.api('/api/session?' + new URLSearchParams({year, gp: event.name, session: 'Sprint Qualifying', round: r.round})).catch(() => null));
}
const FIRST_YEAR = 2018;
/** How races go at each circuit since 2018: won from pole and the front row, places changed per finisher, starters not classified. */
export async function circuitHistory(data, s, round) {
  const years = Array.from({length: s.year - FIRST_YEAR + 1}, (_, i) => FIRST_YEAR + i), seasons = (await Promise.all(years.map(y => (y === s.year ? s : data.season(y).catch(() => null))))).filter(Boolean), at = new Map();
  for (const season of seasons) for (const r of season.rounds) if (r.race?.length) at.set(r.circuit_id, [...(at.get(r.circuit_id) || []), {year: season.year, r, drivers: season.drivers, teams: season.teams}]);
  const measure = list => {
    const wins = list.map(x => x.r.race.find(y => y.position === 1)), ran = list.flatMap(x => x.r.race.filter(y => y.status !== 'Did not start')), home = ran.filter(y => y.position);
    return {pole: wins.filter(w => w?.grid === 1).length / list.length * 100, front: wins.filter(w => w && w.grid >= 1 && w.grid <= 2).length / list.length * 100, gained: home.length ? sum(home.filter(y => y.grid > 0).map(y => Math.abs(y.grid - y.position))) / home.length : null, out: ran.length ? (ran.length - home.length) / ran.length * 100 : null};
  };
  const here = at.get(round.circuit_id) || []; if (!here.length) return null;
  const all = [...at.values()].filter(l => l.length > 1).map(measure), mine = measure(here);
  const rank = key => { const v = all.map(m => m[key]).filter(finite); return here.length > 1 && finite(mine[key]) ? [1 + v.filter(x => x > mine[key] + 1e-9).length, v.length] : null; };
  /** Every circuit raced at more than once, with what `key` came to there: [[its latest round, value, whether it is this one]]. */
  const every = key => [...at].filter(([, l]) => l.length > 1).map(([id, l]) => [l.at(-1).r, measure(l)[key], id === round.circuit_id]);
  return {races: [...here].reverse(), mine, rank, every};
}
let circuits;
/** What the circuit file says (altitude, opened, firstgp; cut from the outlines by scripts/sync-static.mjs) of the circuit nearest the round, within 30 km. */
export async function circuitFacts(round) {
  circuits ||= fetch('assets/circuits/facts.json').then(r => (r.ok ? r.json() : [])).catch(() => []);
  if (!finite(round.lat) || (!round.lat && !round.lon)) return null;
  let near = null, best = 30;
  for (const f of await circuits) { const km = Math.hypot((f.lat - round.lat) * 111, (f.lon - round.lon) * 111 * Math.cos(f.lat * Math.PI / 180)); if (km < best) { near = f; best = km; } }
  return near;
}
