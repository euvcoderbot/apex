// Sessions of past weekends that were never captured, made from the public archive of TracingInsights (github.com/TracingInsights/<year>, Apache-2.0), which
// keeps F1's own timing feed as FastF1 reads it. Writes assets/data/past-sessions/ (it ships with the site) in the shape of /api/session in server.py; the
// site reads them only where nothing is published (next/data.js). Results come from the season's file. scripts/test-past-sessions.mjs holds the rules.
// Usage: node scripts/build-past-sessions.mjs <folder with a clone a year> "2018|Italian Grand Prix|Race" ...
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), num = v => (v === 'None' || v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v)), whole = v => (num(v) === null ? null : Math.trunc(num(v)));
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/\bNaN\b/g, 'null')), attempt = file => { try { return read(file); } catch { return null; } };
export const QUALI = ['Qualifying', 'Sprint Qualifying', 'Sprint Shootout'];

/** The weather reading nearest to a moment of the session; the middle of a lap stands for it. */
export function weatherAt(w, moment) {
  if (!w?.wT?.length || moment === null) return null; let i = 0; w.wT.forEach((t, j) => { if (Math.abs(t - moment) < Math.abs(w.wT[i] - moment)) i = j; });
  return {air_temperature: num(w.wAT[i]), track_temperature: num(w.wTT[i]), wind_speed: num(w.wWS[i]), wind_direction: num(w.wWD[i]), rainfall: typeof w.wR[i] === 'boolean' ? w.wR[i] : null};
}
/** The archive's laps of one driver as the site keeps them. `t` is laptimes.json: a list a column. */
export function lapsOf(t, session, weather = null) {
  const laps = (t?.lap || []).map((lap, i) => {
    const at = k => num(t[k]?.[i]), out = at('pout'), end = at('sesT'), parts = ['s1', 's2', 's3'].map(at), sum = parts.every(v => v !== null) ? Number(parts.reduce((a, b) => a + b, 0).toFixed(3)) : null;
    // The three sectors are the lap. Now and then the feed gives a lap somebody else's time beside its own sectors.
    const said = at('time'), time = said !== null && sum !== null && Math.abs(sum - said) > .01 ? sum : said, estimate = out !== null && end !== null && end - out > 0 && end - out < 300 ? Number((end - out).toFixed(3)) : null;
    return {lap: whole(lap), date_start: null, lap_start_seconds: out ?? at('lST'), lap_end_seconds: end, time, track_status: t.status?.[i] && t.status[i] !== 'None' ? String(t.status[i]) : '', deleted: t.del?.[i] === true, accurate: t.iacc?.[i] === true,
      display_time: estimate ?? time, display_time_estimated: estimate !== null, s1: at('s1'), s2: at('s2'), s3: at('s3'), compound: t.compound?.[i] && t.compound[i] !== 'None' ? String(t.compound[i]) : 'nan', tyre_life: at('life'), stint: whole(t.stint?.[i]) ?? 0,
      phase: QUALI.includes(session) && t.qs?.[i] && t.qs[i] !== 'None' ? String(t.qs[i]).replace(/^S/, '') : null, in_lap: at('pin') !== null, out_lap: out !== null, conditions: weatherAt(weather, end !== null && time !== null ? end - time / 2 : end)};
  // A line without a start, an end or a sector is no lap: one of those stands behind a car that had long stopped.
  }).filter(l => l.lap !== null && (l.lap_start_seconds !== null || l.lap_end_seconds !== null || l.s1 !== null || l.s2 !== null || l.s3 !== null)).sort((a, b) => a.lap - b.lap);
  // Opening laps without their tyres ran on the first ones known, unless he stopped in between.
  const first = laps.findIndex(l => l.compound !== 'nan'); if (first > 0 && !laps.slice(0, first).some(l => l.in_lap) && !laps.slice(1, first + 1).some(l => l.out_lap)) laps.slice(0, first).forEach((l, i) => { const {compound, stint, tyre_life: age} = laps[first]; Object.assign(l, {compound, stint, tyre_life: age > first - i ? age - first + i : null}); });
  return laps;
}
const best = laps => Math.min(Infinity, ...laps.filter(l => l.time > 0 && !l.deleted).map(l => l.time));
/** The order of a qualifying nobody's file has the result of: those who set a time in its last part first, by that part, then those of the part before. */
export function qualifyingOrder(drivers) {
  const mark = d => { for (const part of ['Q3', 'Q2', 'Q1']) { const time = best(d.laps.filter(l => l.phase === part)); if (Number.isFinite(time)) return [3 - Number(part[1]), time]; } return [9, Infinity]; };
  return [...drivers].map(d => [d, mark(d)]).sort(([, a], [, b]) => a[0] - b[0] || a[1] - b[1]).map(([d, m], i) => [d.code, m[0] === 9 ? null : i + 1]);
}
const seasonFile = year => { const index = read(path.join(root, 'assets/data/season/index.json')).entries[`/api/season?year=${year}`]; return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(root, 'assets/data/season', index.file || index)))); }, seasons = new Map(), season = year => seasons.get(year) || seasons.set(year, seasonFile(year)).get(year);
const utc = info => { const m = /^(-?)(\d+):(\d+)/.exec(info.GmtOffset || ''), at = Date.parse(info.StartDate + 'Z'); return m && at ? new Date(at - (m[1] ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 6e4).toISOString().slice(0, 19).replace('T', ' ') : null; };
/** Pirelli's three compounds, as get_tire_nominations in server.py gives them to the weekend's other sessions. The names C1 to C5 came in 2019. */
const nominated = (year, gp) => (year < 2019 ? [] : /spanish|qatar/i.test(gp) ? ['C1', 'C2', 'C3'] : /belgian|united states/i.test(gp) ? ['C2', 'C3', 'C4'] : ['C3', 'C4', 'C5']);

/** One session, from its folder in the archive. */
export function sessionOf(folder, year, gp, session) {
  const about = read(path.join(folder, 'session_info.json')), info = about.session_info || {}, listed = read(path.join(folder, 'drivers.json')).drivers, turns = attempt(path.join(folder, 'corners.json')), s = season(year), weather = attempt(path.join(folder, 'weather.json')), round = s.rounds.find(r => r.name === gp);
  if (!round) throw Error(`${year} has no ${gp}`);
  const results = {Race: round.race, Sprint: round.sprint, Qualifying: round.qualifying}[session] || [], byCode = new Map(results.map(r => [s.drivers[r.driver]?.code, r]));
  // The list can lack a driver's name, or one who never left the garage: the season's file has both.
  const known = Object.values(s.drivers), missing = results.filter(x => { const code = s.drivers[x.driver]?.code; return code && !listed.some(d => d.driver === code); }).map(x => ({driver: s.drivers[x.driver].code}));
  const drivers = [...listed, ...missing].map(d => {
    if (!d.ln || !d.dn) { const own = known.find(x => x.code === d.driver), first = attempt(path.join(folder, d.driver, 'laptimes.json')), mate = listed.find(x => x.tc && x.team === (d.team || first?.team?.[0])); if (!own) throw Error(`${gp} ${session}: nobody is ${d.driver}`); d = {...d, fn: own.given_name || own.name.split(' ')[0], ln: own.family_name || own.name.split(' ').slice(1).join(' '), dn: first?.dNum?.[0] ?? own.number, team: d.team || first?.team?.[0] || s.teams[results.find(x => s.drivers[x.driver]?.code === d.driver)?.team]?.name, tc: d.tc || mate?.tc || '777777'}; }
    const r = byCode.get(d.driver), raced = session === 'Race' || session === 'Sprint', leader = results.find(x => x.position === 1);
    return {code: d.driver, number: String(d.dn), name: `${d.fn} ${d.ln}`, team: d.team, team_color: '#' + String(d.tc).replace(/^#/, ''), position: r ? r.position ?? results.indexOf(r) + 1 : null,
      result: {points: raced ? r?.points ?? null : null, status: raced ? r?.status ?? null : '', gap: raced && r ? (r.position === 1 ? 0 : r.time_ms && leader?.time_ms ? (r.time_ms - leader.time_ms) / 1000 : null) : null}, laps: lapsOf(attempt(path.join(folder, d.driver, 'laptimes.json')), session, weather)};
  });
  if (QUALI.includes(session) && !results.length) { const order = new Map(qualifyingOrder(drivers)); for (const d of drivers) d.position = order.get(d.code); }
  // A practice is listed by everyone's best lap.
  if (/^Practice/.test(session)) [...drivers].filter(d => Number.isFinite(best(d.laps))).sort((a, b) => best(a.laps) - best(b.laps)).forEach((d, i) => { d.position = i + 1; });
  drivers.sort((a, b) => (a.position ?? 99) - (b.position ?? 99) || best(a.laps) - best(b.laps) || 0);
  return {event: gp, session, date: utc(info), drivers, corners: (turns?.CornerNumber || []).map((n, i) => ({number: String(n), letter: '', x: num(turns.X[i]), y: num(turns.Y[i]), angle: num(turns.Angle[i]), distance: num(turns.Distance[i]), fraction: null})),
    circuit_rotation: num(turns?.Rotation) ?? 0, location: info.Meeting?.Location || round.locality, circuit_key: info.Meeting?.Circuit?.Key || null, compounds: nominated(year, gp), openf1_session_key: info.Key || null, lap_data_complete: true, source: 'TracingInsights'};
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [archive, ...asked] = process.argv.slice(2), out = path.join(root, 'assets/data/past-sessions'), index = attempt(path.join(out, 'index.json')) || {}; fs.mkdirSync(out, {recursive: true});
  for (const one of asked) {
    const [year, gp, session] = one.split('|'), body = zlib.gzipSync(JSON.stringify(sessionOf(path.join(archive, year, gp, session), Number(year), gp, session)), {level: 9}), name = crypto.createHash('sha256').update(body).digest('hex').slice(0, 24) + '.json.gz', key = `${year}:${gp}:${session}`;
    if (index[key] && index[key] !== name) fs.rmSync(path.join(out, index[key]), {force: true}); fs.writeFileSync(path.join(out, name), body); index[key] = name; console.log(`${key}: ${(body.length / 1024).toFixed(0)} KB`);
  }
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(Object.fromEntries(Object.entries(index).sort(([a], [b]) => (a < b ? -1 : 1))), null, 1) + '\n');
}
