// Race pace for a round, for every page that shows it: from the season's prepared file (scripts/build-race-pace.mjs), or worked out
// here from the race's laps when that file does not have the race as it is published now.
const kept = new Map();
export const compoundsOf = session => { const c = String(session.date).startsWith('2018') ? [] : session.compounds || []; return c.length === 3 ? {HARD: c[0], MEDIUM: c[1], SOFT: c[2]} : {}; };
export const hasWetLaps = session => session.drivers.some(d => d.laps.some(l => /^(INTERMEDIATE|WET)$/.test(l.compound)));
const unpack = (fit, times = {}) => fit && {drivers: Object.fromEntries(Object.entries(fit.drivers).map(([code, [team, pace, margin, laps, clear]]) => [code, {team, pace, margin, laps, clear, ...(times[code] ? {time: times[code][0], stops: times[code][1], tyres: times[code][2]} : {})}])), wear: fit.wear ? {field: fit.wear.field, own: fit.wear.own.map(([driver, team, compound, slope, margin, laps]) => ({driver, team, compound, slope, margin, laps}))} : null};
/** A prepared round as the pages use it. */
export const unpackRound = r => ({all: unpack(r.all, r.times), dry: unpack(r.wetLaps ? r.dry : r.all, r.times), wet: r.wetLaps ? unpack(r.wet, r.times) : null, compounds: r.compounds, wetLaps: r.wetLaps});
async function prepared(data, year, event) {
  const round = (await data.racePaceFile(year))?.rounds?.[event.round]; if (!round) return null;
  return round.file === await data.raceSource(year, event) ? unpackRound(round) : null;
}
async function worked(data, year, event) {
  const [session, {racePaceOf}] = await Promise.all([data.raceLaps(year, event), import('./race-pace.js')]); if (!session?.drivers?.length) return null;
  const made = {}, view = track => (made[track] === undefined ? (made[track] = racePaceOf(session, track)) : made[track]);
  return {get all() { return view('all'); }, get dry() { return view('dry'); }, get wet() { return view('wet'); }, compounds: compoundsOf(session), wetLaps: hasWetLaps(session)};
}
/** {all, dry, wet, compounds, wetLaps}. Null when the race's laps are not published. */
export function raceRound(data, year, event) {
  const key = year + ':' + event.round;
  if (!kept.has(key)) kept.set(key, prepared(data, year, event).catch(() => null).then(ready => ready || worked(data, year, event)).then(r => { if (!r) kept.delete(key); return r; }).catch(() => { kept.delete(key); return null; }));
  return kept.get(key);
}
/** Runs jobs a few at a time. */
export async function pool(jobs, size = 12) { const queue = [...jobs]; await Promise.all(Array.from({length: size}, async () => { while (queue.length) await queue.shift()(); })); }
