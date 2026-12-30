// Where the car sent no speed for a while, how it most likely went: the driver's own other laps of the session through the same place, moved to meet his readings on both sides.
//
// Tried on stretches cut out of good laps where the car brakes (2026 qualifying, 1,283 of them): a straight line is typically 11, 14 and 23 km/h off over 1, 2 and 3 seconds, a smooth curve
// 8, 12 and 21, speed worked out from the car's positions 11, 11 and 10, his other laps 5, 6 and 6. It is an estimate all the same: drawn dashed, never counted as a reading, and no
// figure of a corner is taken from it.
const finite = Number.isFinite, middle = v => { const s = [...v].sort((a, b) => a - b), n = s.length; return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const LONG = .6, LONGEST = 10, STEP = .2;
/** The laps near enough in time to tell how this one went, the nearest first: [{lap, time}] → [lap numbers]. */
export const likeLaps = (laps, own, time, most = 4) => (time > 0 ? laps.filter(l => l.lap !== own && l.time > 0 && Math.abs(l.time / time - 1) < .05).sort((a, b) => Math.abs(a.time - time) - Math.abs(b.time - time)).slice(0, most).map(l => l.lap) : []);
/** Stretches without a speed: [[last reading before, first after]] as places in the list. */
export function silences(samples, long = LONG, field = 'Speed') { const out = []; let was = null; samples.forEach((p, i) => { if (!finite(p[field])) return; if (was !== null && p.ElapsedSeconds - samples[was].ElapsedSeconds > long) out.push([was, i]); was = i; }); return out; }
const at = (list, t, field) => { let a = 1, b = list.length - 1; while (a < b) { const m = (a + b) >> 1; if (list[m].ElapsedSeconds < t) a = m + 1; else b = m; } const [p, q] = [list[a - 1], list[a]]; return p[field] + (q[field] - p[field]) * (t - p.ElapsedSeconds) / (q.ElapsedSeconds - p.ElapsedSeconds || 1); };
/** How far his other laps may be from his own readings at the ends to tell anything, and the most a value can be. Throttle and revs, 890 stretches of 1 to 3 s: 13.5 points off with a straight line and 5.4 with his laps, 495 and 307 rpm. */
const FAR = {Speed: 60, Throttle: 60, RPM: 3000}, MOST = {Speed: Infinity, Throttle: 100, RPM: Infinity};
/**
 * samples and others: laps with their wrong readings already left out. Returns [{from, to, points: [[seconds, km/h]]}], from and to being places in samples; the first and last point
 * are his own readings. A stretch none of his other laps can tell about is not in it.
 */
export function fillGaps(samples, others, field = 'Speed') {
  const laps = (others || []).map(o => ({read: o.filter(p => finite(p[field])), placed: o.filter(p => finite(p.X) && finite(p.Y))})).filter(l => l.read.length > 50 && l.placed.length > 50); if (!laps.length) return [];
  /** When another lap was at this place, within 40 m: between two of its readings, at the point of the path nearest to it. Near in time as well, as a circuit can pass one place twice. */
  const when = (lap, p) => {
    let best = null, least = Infinity; const list = lap.placed;
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i], t = b.ElapsedSeconds - a.ElapsedSeconds; if (!(t > 0 && t < 1) || Math.abs(a.ElapsedSeconds - p.ElapsedSeconds) > 20) continue; const dx = b.X - a.X, dy = b.Y - a.Y, k = Math.max(0, Math.min(1, ((p.X - a.X) * dx + (p.Y - a.Y) * dy) / (dx * dx + dy * dy || 1)));
      const s = a.ElapsedSeconds + t * k, off = ((a.X + dx * k - p.X) / 10) ** 2 + ((a.Y + dy * k - p.Y) / 10) ** 2, all = off + ((s - p.ElapsedSeconds) * 3) ** 2; if (all < least) { least = all; best = off < 1600 ? s : null; }
    } return best;
  };
  // The position feed can stand still in a dropout too and catch up after it, so one place at its edge can be 50 m off: the middle of what up to 2 s of readings on that side say.
  const edge = (lap, i, way) => { const at0 = samples[i].ElapsedSeconds, said = []; for (let j = i; samples[j] && Math.abs(samples[j].ElapsedSeconds - at0) <= 2; j += way) { const p = samples[j]; if (!finite(p.X) || !finite(p.Y)) continue; const t = when(lap, p); if (t !== null) said.push(t - (p.ElapsedSeconds - at0)); } return said.length ? middle(said) : null; };
  // A feed that never came back before the line leaves a stretch with one end.
  const known = samples.findLastIndex(p => finite(p[field])), end = samples.length - 1, open = known > 0 && samples[end].ElapsedSeconds - samples[known].ElapsedSeconds > 1 ? [[known, end]] : [];
  return [...silences(samples, LONG, field), ...open].flatMap(([from, to]) => {
    const [a, b] = [samples[from], samples[to]], time = b.ElapsedSeconds - a.ElapsedSeconds, ends = finite(b[field]);
    // Over 10 s, or with one end, his two laps drift apart in between: the places his car went on sending say when the other lap was where he was, every second or so.
    if (time > LONGEST || !ends) {
      const n = Math.round(time / STEP), shapes = laps.flatMap(lap => {
        const ties = []; for (let i = from; i <= to; i++) { const p = samples[i]; if (!finite(p.X) || !finite(p.Y) || (ties.length && i < to && p.ElapsedSeconds - ties.at(-1)[0] < 1)) continue; const s = when(lap, p); if (s !== null && !(s <= (ties.at(-1)?.[1] ?? -1))) ties.push([p.ElapsedSeconds, s]); }
        if (ties.length < 3 || ties[0][0] - a.ElapsedSeconds > 2 || b.ElapsedSeconds - ties.at(-1)[0] > 2 || ties.some((q, i) => i && q[0] - ties[i - 1][0] > 4)) return [];
        const then = t => { let i = 1; while (i < ties.length - 1 && ties[i][0] < t) i++; const [p, q] = [ties[i - 1], ties[i]]; return p[1] + (q[1] - p[1]) * (t - p[0]) / (q[0] - p[0]); }, inside = lap.read.filter(p => p.ElapsedSeconds > then(a.ElapsedSeconds) - LONG && p.ElapsedSeconds < then(b.ElapsedSeconds) + LONG); if (inside.length < 4 || inside.some((p, i) => i && p.ElapsedSeconds - inside[i - 1].ElapsedSeconds > 1.2)) return [];
        const v = Array.from({length: n + 1}, (_, i) => at(lap.read, then(a.ElapsedSeconds + time * i / n), field)), first = a[field] - v[0], last = ends ? b[field] - v[n] : 0; if (Math.abs(first) > FAR[field] || Math.abs(last) > FAR[field]) return [];
        // What sets him apart at an end says nothing 3 s on.
        return [v.map((x, i) => Math.min(MOST[field], Math.max(0, x + first * Math.max(0, 1 - time * i / n / 3) + last * Math.max(0, 1 - time * (1 - i / n) / 3))))];
      });
      return shapes.length ? [{from, to, ...(ends ? {} : {open: true}), points: Array.from({length: n + 1}, (_, i) => [a.ElapsedSeconds + time * i / n, middle(shapes.map(s => s[i]))])}] : [];
    } // An end without a place of its own is placed by the readings beside it (edge).
    const n = Math.max(3, Math.round(time / STEP));
    const shapes = laps.flatMap(lap => {
      const [s, e] = [edge(lap, from, -1), edge(lap, to, 1)]; if (s === null || e === null || Math.abs((e - s) / time - 1) > .35) return [];
      const inside = lap.read.filter(p => p.ElapsedSeconds > s - LONG && p.ElapsedSeconds < e + LONG); if (inside.length < 4 || inside.some((p, i) => i && p.ElapsedSeconds - inside[i - 1].ElapsedSeconds > LONG + .1)) return [];
      const v = Array.from({length: n + 1}, (_, i) => at(lap.read, s + (e - s) * i / n, field)), first = a[field] - v[0], last = b[field] - v[n]; if (Math.abs(first) > FAR[field] || Math.abs(last) > FAR[field]) return []; return [v.map((x, i) => Math.min(MOST[field], Math.max(0, x + first + (last - first) * i / n)))];
    });
    return shapes.length ? [{from, to, points: Array.from({length: n + 1}, (_, i) => [a.ElapsedSeconds + time * i / n, middle(shapes.map(s => s[i]))])}] : [];
  });
}
/** Leaves the estimates with the lap: filled, what stands in for the speeds missing, and the distance, which is counted from the speed, over them and after. */
export function putIn(samples, filled) {
  const between = (list, t) => { let i = 1; while (i < list.length - 1 && list[i][0] < t) i++; const [p, q] = [list[i - 1], list[i]]; return p[1] + (q[1] - p[1]) * (t - p[0]) / (q[0] - p[0] || 1); };
  for (const {from, to, points, open} of filled) {
    const a = samples[from], b = samples[to], run = [0]; for (let i = 1; i < points.length; i++) run.push(run[i - 1] + (points[i][1] + points[i - 1][1]) / 7.2 * (points[i][0] - points[i - 1][0]));
    const shift = a.Distance + run.at(-1) - b.Distance, way = points.map((p, i) => [p[0], run[i]]);
    for (let i = from + 1; i < to; i++) { samples[i].SpeedInstead = between(points, samples[i].ElapsedSeconds); samples[i].Distance = a.Distance + between(way, samples[i].ElapsedSeconds); } if (open) b.SpeedInstead = points.at(-1)[1]; for (let i = to; i < samples.length; i++) samples[i].Distance += shift;
  }
  samples.filled = filled; return samples;
}
/** The estimates as places on the lap: [[place, km/h, …]] for each stretch, his own readings at both ends. at: a reading's place. */
export const filledLines = (samples, at) => (samples.filled || []).map(({from, to, points}) => {
  const f0 = at(samples[from]), f1 = at(samples[to]), run = [0]; for (let i = 1; i < points.length; i++) run.push(run[i - 1] + (points[i][1] + points[i - 1][1]) * (points[i][0] - points[i - 1][0])); return points.map((p, i) => [f0 + (f1 - f0) * run[i] / (run.at(-1) || 1), p[1]]);
});
/** The same for a pedal or the revs, [[place, value]]: their moments put where the lap was then, by the speed. place: seconds → place on the lap. */
export const laterLines = (list, place) => (list || []).map(({points}) => points.map(([t, v]) => [place(t), v]));
/** Whether his other laps are worth asking for: over a second without a speed, a shorter stretch over which the speed changes by 15 km/h, or one where a wrong reading was left out. */
export const worthFilling = samples => samples.at(-1)?.ElapsedSeconds - samples.findLast(p => finite(p.Speed))?.ElapsedSeconds > 1 || silences(samples).some(([a, b]) => samples[b].ElapsedSeconds - samples[a].ElapsedSeconds > 1 || Math.abs(samples[b].Speed - samples[a].Speed) > 15 || samples.slice(a + 1, b).some(p => finite(p.SpeedInstead)));
