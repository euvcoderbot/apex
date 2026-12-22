// Driver pace through a season: the same method as the classic site's Form and Head-to-head pages.
import '../lap-rules.js';
import {finite, sum} from './core.js';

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
/** Each driver's lap in the last part of qualifying they ran, as % off the quickest in that part; over 107% left out. */
export function qualifyingGaps(done) {
  const out = {}, parts = ['q3', 'q2', 'q1'];
  for (const r of done) {
    const fastest = Object.fromEntries(parts.map(k => [k, Math.min(...(r.qualifying || []).map(q => q[k]).filter(finite))])), own = {};
    for (const q of r.qualifying || []) { const k = parts.find(p => finite(q[p])), ratio = k && q[k] / fastest[k]; if (ratio && ratio <= 1.07) own[q.driver] = (ratio - 1) * 100; }
    if (Object.keys(own).length) out[r.round] = own;
  }
  return out;
}
const eventsOf = async (data, year) => new Map((await data.events(year).catch(() => [])).map(e => [e.round, e]));
/** Race pace (% off the quickest) and median speed trap by round and driver. A round the season file lacks is read from its race analysis. */
export async function racePace(data, s) {
  const saved = await data.seasonPace(s.year), ids = Object.fromEntries(Object.entries(s.drivers).filter(([, d]) => d.code).map(([id, d]) => [d.code, id])), race = {}, speed = {}, weights = {...saved?.weights};
  const named = values => Object.fromEntries(Object.entries(values || {}).filter(([c, v]) => finite(v) && ids[c]).map(([c, v]) => [ids[c], v]));
  const missing = [];
  for (const r of s.done) {
    const known = saved?.method === 'season-pace-v2' ? named(saved.race?.[r.round]) : {}, low = Math.min(...Object.values(known));
    speed[r.round] = named(saved?.speed?.[r.round]);
    if (Object.keys(known).length) race[r.round] = Object.fromEntries(Object.entries(known).map(([id, v]) => [id, v - low])); else if (weights[r.round] !== 0) missing.push(r);
  }
  if (missing.length) {
    const events = await eventsOf(data, s.year);
    await Promise.all(missing.map(async r => {
      const event = events.get(r.round), result = event && await data.performance(s.year, event.name, 'R').catch(() => null);
      const rows = (result?.teams || []).flatMap(t => t.race_drivers || []).filter(x => finite(x.pace) && ids[x.driver]); if (!rows.length) return;
      const low = Math.min(...rows.map(x => x.pace)); weights[r.round] = result.race_conditions?.weight ?? 1;
      race[r.round] = Object.fromEntries(rows.map(x => [ids[x.driver], x.pace - low]));
      speed[r.round] = Object.fromEntries((result.teams || []).flatMap(t => t.race_speed_drivers || []).filter(x => finite(x.race_speed_trap_median) && ids[x.driver]).map(x => [ids[x.driver], x.race_speed_trap_median]));
    }));
  }
  return {race, speed, weights};
}
/** One driver's gaps in seconds on each weekend's pole lap: [[round, seconds], …], outliers left out. */
export const series = (gaps, done, id) => { const pole = new Map(done.map(r => [r.round, poleSeconds(r)])); return kept(done.filter(r => finite(gaps[r.round]?.[id])).map(r => [r.round, gaps[r.round][id]])).map(([n, v]) => [n, v / 100 * pole.get(n)]); };
/** Drivers ranked by rolling pace. `roll` and `season` read from the quickest; `move` is the change in rank since the round before. */
export function ranking(gaps, done, ids, weights) {
  const rounds = done.map(r => r.round).filter(n => gaps[n]), points = new Map(ids.map(id => [id, series(gaps, done, id)]));
  const order = upTo => ids.map(id => { const own = done.filter(r => r.round <= upTo); return [id, rolling(series(gaps, own, id), weights)]; }).filter(x => x[1] !== null).sort((a, b) => a[1] - b[1]).map(x => x[0]);
  const now = rounds.length ? order(rounds.at(-1)) : [], before = rounds.length > 1 ? order(rounds.at(-2)) : [];
  const rows = now.map(id => ({id, points: points.get(id), roll: rolling(points.get(id), weights), season: rolling(points.get(id), weights, 1), move: before.includes(id) ? before.indexOf(id) - now.indexOf(id) : 0})).filter(r => r.points.length > 1);
  const low = Math.min(...rows.map(r => r.roll)), base = Math.min(...rows.map(r => r.season));
  return rows.map(r => ({...r, roll: r.roll - low, season: r.season - base}));
}
/** Best timed lap of every driver in every practice session: [{r, name, best: {code: seconds}}]. */
export async function practice(data, s) {
  const [events, saved] = await Promise.all([eventsOf(data, s.year), data.seasonPace(s.year)]), jobs = [];
  for (const r of s.done) for (const name of ['Practice 1', 'Practice 2', 'Practice 3']) { const event = events.get(r.round); if (event && (event.sessions || []).some(x => (x.name || x) === name)) jobs.push({r, name, event}); }
  return Promise.all(jobs.map(async ({r, name, event}) => {
    const known = saved?.practice?.[r.round]?.[name]; if (known) return {r, name, best: known};
    const session = await data.publishedOnly('/api/session?' + new URLSearchParams({year: s.year, gp: event.name, session: name, round: r.round})), best = {};
    for (const d of session?.drivers || []) { const t = (d.laps || []).filter(globalThis.ApexLapRules.timed).map(l => l.time); if (t.length) best[d.code] = Math.min(...t); }
    return {r, name, best};
  }));
}
/** Sprint qualifying order with each part's best lap: [{code, position, q1, q2, q3, best}]. */
export async function sprintQualifying(data, year, r) {
  const saved = (await data.seasonPace(year))?.sprintQualifying?.[r.round]; if (saved?.length) return saved;
  const event = (await eventsOf(data, year)).get(r.round); if (!event) return [];
  return globalThis.ApexLapRules.partBests(await data.api('/api/session?' + new URLSearchParams({year, gp: event.name, session: 'Sprint Qualifying', round: r.round})).catch(() => null));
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
  return {races: [...here].reverse(), mine, rank};
}
let circuits;
/** The circuit file's facts (length, altitude, opened, firstgp) for the circuit nearest the round, within 30 km. */
export async function circuitFacts(round) {
  circuits ||= fetch('assets/circuits/f1-circuits.geojson').then(r => (r.ok ? r.json() : null)).then(g => g?.features || []).catch(() => []);
  if (!finite(round.lat) || (!round.lat && !round.lon)) return null;
  let near = null, best = 30;
  for (const f of await circuits) { const p = f.geometry?.coordinates || []; if (p.length < 3) continue; const lon = sum(p.map(x => x[0])) / p.length, lat = sum(p.map(x => x[1])) / p.length, km = Math.hypot((lat - round.lat) * 111, (lon - round.lon) * 111 * Math.cos(lat * Math.PI / 180)); if (km < best) { near = f; best = km; } }
  return near?.properties || null;
}
