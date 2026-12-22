// Race pace for a round, worked out once from its published laps and kept for every page that shows it.
import {racePaceOf} from './race-pace.js';
const kept = new Map();
/** {all, dry, wet, compounds, wetLaps}: each view is made when first asked for. Null when the race's laps are not published. */
export function raceRound(data, year, event) {
  const key = year + ':' + event.round;
  if (!kept.has(key)) kept.set(key, data.raceLaps(year, event).then(session => {
    if (!session?.drivers?.length) { kept.delete(key); return null; }
    const made = {}, view = track => (made[track] === undefined ? (made[track] = racePaceOf(session, track)) : made[track]), c = session.compounds || [];
    return {get all() { return view('all'); }, get dry() { return view('dry'); }, get wet() { return view('wet'); }, compounds: c.length === 3 ? {HARD: c[0], MEDIUM: c[1], SOFT: c[2]} : {}, wetLaps: session.drivers.some(d => d.laps.some(l => /^(INTERMEDIATE|WET)$/.test(l.compound)))};
  }).catch(() => { kept.delete(key); return null; }));
  return kept.get(key);
}
/** Runs jobs a few at a time. */
export async function pool(jobs, size = 12) { const queue = [...jobs]; await Promise.all(Array.from({length: size}, async () => { while (queue.length) await queue.shift()(); })); }
