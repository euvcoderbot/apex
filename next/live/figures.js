// The sums of the live page that need no page: reading the feed's times, and what a stop costs.
import {finite} from '../core.js';

/** A lap or sector time in seconds, to the thousandth: 60 + 30.734 is 90.73400000000001, which would not be the lap the service calls 90.734. */
export const seconds = value => { const m = String(value || '').match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/); return m ? Math.round((Number(m[1] || 0) * 60 + Number(m[2])) * 1000) / 1000 : null; };
export const median = v => { const s = v.filter(finite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

/** What a stop costs: the two laps it falls in, against what the cars that did not stop took for the same two. A lap everyone drove slowly is left out: behind a
 * safety car the time lost depends on where the car was in the queue. The quicker half says what an ordinary stop costs: the others hold penalties and repairs.
 * `laps`: each car's laps, [{lap, seconds, pit}]. */
export function pitLoss(laps) {
  const all = Object.values(laps), others = new Map();
  for (const l of all.flat()) if (l.seconds && !l.pit) others.set(l.lap, [...(others.get(l.lap) || []), l.seconds]);
  const typical = new Map([...others].filter(([, v]) => v.length > 2).map(([lap, v]) => [lap, median(v)])), best = Math.min(...typical.values());
  const usual = lap => (typical.get(lap) <= best * 1.07 ? typical.get(lap) : null);
  const cost = all.flatMap(l => l.map((x, i) => {
    const n = l[i + 1], a = usual(x.lap), b = usual(n?.lap);
    return x.pit && n?.pit && x.seconds && n.seconds && finite(a) && finite(b) ? x.seconds + n.seconds - a - b : null;
  })).filter(v => v > 5 && v < 60).sort((a, b) => a - b);
  return median(cost.slice(0, Math.ceil(cost.length / 2)));
}
