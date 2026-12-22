// What each lap was: an out-lap, a push lap, a slow lap between attempts, and so on. The same rules as the classic site's lap chooser.
// A run starts at a pit exit and ends with the lap into the pits. The feed's pit-entry flag can be a lap or two off, so runs are
// built from pit exits; between them a qualifying lap is judged against the driver's own best in that part.
import {rules} from './sessions.js';

const PUSH_PACE = 1.04, PUSH_SECTOR = 1.02;
const LAP_ROLES = {
  out: ['Out lap', 'Out lap, from the pit exit'], in: ['In lap', 'In lap, into the pits'], inOut: ['In/out', 'Left the pits and came straight back'],
  push: ['Push lap', 'Within 4% of the driver’s best in this part'], abort: ['Aborted', 'Started at push pace, then lost the time'], warm: ['Warm-up', 'Slow lap before the first attempt'],
  prep: ['Prep lap', 'Slow lap between two attempts on the same tyres'], cool: ['Cooldown', 'Slow lap after the last attempt'], flag: ['Flag', 'Slow lap under a flag'],
  deleted: ['Deleted', 'Time deleted by the stewards'], red: ['Red flag', 'A red flag stopped the session on this lap'],
};
export function lapRoles(laps, sessionName) {
  const roles = new Map();
  const ordered = [...(laps || [])].sort((a, b) => a.lap - b.lap);
  const qualifying = /qualifying|shootout/i.test(sessionName || ''), race = /^(race|sprint)$/i.test(sessionName || '');
  const set = (lap, kind) => roles.set(lap.lap, {kind, label: LAP_ROLES[kind][0], reason: LAP_ROLES[kind][1]});
  const flagged = rules.flagged; // any flag, yellow included: not a push lap
  const finite = value => Number.isFinite(value) && value > 0;
  // Best time and first sector per phase, from laps that were not out-laps, under a flag or deleted.
  const bests = new Map();
  for (const lap of ordered) {
    if (lap.out_lap || lap.deleted || flagged(lap)) continue;
    const best = bests.get(lap.phase || '') || {time: Infinity, s1: Infinity};
    if (finite(lap.time)) best.time = Math.min(best.time, lap.time);
    if (finite(lap.s1)) best.s1 = Math.min(best.s1, lap.s1);
    bests.set(lap.phase || '', best);
  }
  const runs = [];
  for (const lap of ordered) {
    if (lap.out_lap || !runs.length) runs.push([]);
    runs.at(-1).push(lap);
  }
  runs.forEach((run, index) => {
    const followed = index < runs.length - 1;
    const pace = lap => {
      const best = bests.get(lap.phase || '');
      if (!best) return 'slow';
      if (finite(lap.time) && lap.time <= best.time * PUSH_PACE) return 'push';
      return finite(lap.s1) && lap.s1 <= best.s1 * PUSH_SECTOR ? 'abort' : 'slow';
    };
    const middle = run.filter(lap => !lap.out_lap);
    const attempts = qualifying ? middle.map((lap, at) => pace(lap) === 'slow' ? -1 : at).filter(at => at >= 0) : [];
    const first = attempts[0], last = attempts.at(-1);
    middle.forEach((lap, at) => {
      const final = lap === run.at(-1);
      const kind = qualifying ? pace(lap) : 'slow';
      if ((lap.red_flag || lap.neutralised === 'RED' || /5/.test(String(lap.track_status || ''))) && (kind !== 'push' || !finite(lap.time))) return set(lap, 'red');
      if (qualifying && lap.deleted && finite(lap.time) && kind !== 'slow') return set(lap, 'deleted');
      if (kind !== 'slow') return set(lap, kind);
      // A race ends on the line, not in the pits, so its last lap is an in-lap only if the timing says so.
      if (final && (followed || (race ? lap.in_lap : true))) return set(lap, 'in');
      if (!qualifying) return;
      if (flagged(lap)) return set(lap, 'flag');
      set(lap, first === undefined || at < first ? 'warm' : at > last ? 'cool' : 'prep');
    });
    const out = run[0];
    if (out?.out_lap) set(out, run.length === 1 && followed ? 'inOut' : 'out');
  });
  return roles;
}
