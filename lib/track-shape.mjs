// The shape of a circuit from every quick lap of a session.
// One car's place is read about four times a second, 15 to 20 m apart and more at speed, so one lap alone is a polygon. Fifty laps
// read the same track at different places, and the feed puts every car on one line around it: in order along it they give that line itself.
const {hypot, min, max, floor, round, abs, ceil} = Math;
const lengths = q => { const d = [0]; for (let i = 1; i <= q.length; i++) { const a = q[i - 1], b = q[i % q.length]; d.push(d[i - 1] + hypot(b[0] - a[0], b[1] - a[1])); } return d; };
/** Where each point of a lap stands along a closed line, 0 to 1, and how far off it. The lap's own progress says roughly where to look, so a track that crosses itself stays in order. */
export function placeOn(line, points, reach = .04) {
  const d = lengths(line), all = d.at(-1), n = line.length, own = [0]; for (let i = 1; i < points.length; i++) own.push(own[i - 1] + hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const total = own.at(-1) + hypot(points[0][0] - points.at(-1)[0], points[0][1] - points.at(-1)[1]);
  return points.map(([x, y], k) => {
    const want = own[k] / total; let best = [Infinity, want];
    for (let i = 0; i < n; i++) {
      const mid = (d[i] + d[i + 1]) / 2 / all, off = abs(mid - want); if (min(off, 1 - off) > reach) continue;
      const a = line[i], b = line[(i + 1) % n], ux = b[0] - a[0], uy = b[1] - a[1], l = ux * ux + uy * uy, t = l ? max(0, min(1, ((x - a[0]) * ux + (y - a[1]) * uy) / l)) : 0, e = hypot(x - a[0] - ux * t, y - a[1] - uy * t);
      if (e < best[0]) best = [e, (d[i] + t * (d[i + 1] - d[i])) / all];
    }
    return {at: best[1], off: best[0]};
  });
}
const every = (line, n) => { const d = lengths(line), all = d.at(-1); let i = 0; return Array.from({length: n}, (_, k) => { const s = k / n * all; while (d[i + 1] < s) i++; const a = line[i], b = line[(i + 1) % line.length], t = (s - d[i]) / (d[i + 1] - d[i] || 1); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }); };
/** A parabola through the points near one place, the nearer the heavier: its value there. */
function through(near, k) {
  const s = [0, 0, 0, 0, 0], t = [0, 0, 0]; for (const [u, w, p] of near) { let x = 1; for (let j = 0; j < 5; j++) { s[j] += w * x; if (j < 3) t[j] += w * x * p[k]; x *= u; } }
  const [a, b, c, d, e] = s, det = a * (c * e - d * d) - b * (b * e - c * d) + c * (b * d - c * c); return det > 1e-9 ? (t[0] * (c * e - d * d) - b * (t[1] * e - t[2] * d) + c * (t[1] * d - t[2] * c)) / det : t[0] / a;
}
/** laps: [[[x, y], …], …], read places only, each from the line to the line. first: one lap's points, which gives the order and where the lap begins. unit: how many of the feed's units a metre is. Returns the closed line, or null with too little to go on. */
export function trackShape(laps, first, {step = 8, unit = 10} = {}) {
  let line = first.filter((p, i) => !i || hypot(p[0] - first[i - 1][0], p[1] - first[i - 1][1]) > unit); const metres = lengths(line).at(-1) / unit, n = round(metres / step); if (laps.length < 8 || n < 100) return null;
  for (const least of [20, 12, 8, 6]) {
    const bins = Array.from({length: n}, () => []);
    for (const lap of laps) for (const [k, {at, off}] of placeOn(line, lap).entries()) if (off < 14 * unit) bins[floor(at * n) % n].push([at * n, lap[k]]);
    const next = Array.from({length: n}, (_, i) => {
      // As near as the readings allow: further only where they are few.
      let near = [], reach = least; for (; near.length < 8 && reach <= 60; reach *= 1.5) { near = []; const wide = ceil(reach / step); for (let j = -wide - 1; j <= wide + 1; j++) for (const [at, p] of bins[(i + j + 2 * n) % n]) { const u = ((at - i + n * 1.5) % n - n / 2) * step / reach; if (abs(u) < 1) near.push([u, (1 - abs(u) ** 3) ** 3, p]); } }
      if (near.length < 8) return null; let p = [through(near, 0), through(near, 1)];
      // Again without those far from the rest: a car off the track, or a place read late.
      near = near.map(q => [q, hypot(q[2][0] - p[0], q[2][1] - p[1]) - abs(q[0]) * reach * unit]).filter(q => q[1] < 6 * unit).map(q => q[0]); if (near.length >= 8) p = [through(near, 0), through(near, 1)]; return p;
    });
    if (next.filter(Boolean).length < n * .97) return null;
    line = every(next.filter(Boolean), n);
  }
  return line;
}
/** The file name of a Grand Prix: plain letters and dashes. */
export const shapeName = gp => gp.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
const same = (p, of) => Boolean(p?.map && of) && of.driver === p.driver && abs(of.lap_time - p.lap_time) < .35;
/** A profile with its circuit's own file (scripts/build-circuit-shapes.mjs): the exact line, the pole lap along it and the figures counted again. Another lap than the file's keeps what it has. */
export function withShape(p, one) {
  if (!same(p, one?.of) || !one.speed) return p; let x = 0, y = 0; const outline = one.speed.map((v, i) => [x += one.steps[2 * i], y += one.steps[2 * i + 1], v]);
  return {...p, ...one.fixes, map: {...p.map, outline, pedals: one.pedals, filled: one.filled || []}};
}
/** The same for a season's list, which has the figures and a drawing's worth of points. */
export const withShapes = (tracks, shapes) => Object.fromEntries(Object.entries(tracks || {}).map(([gp, p]) => { const s = shapes?.[gp]; return [gp, same(p, s?.of) ? {...p, ...s.fixes, ...(s.fixes ? {corners: {...p.corners, ...s.fixes.corners}} : {}), map: {...p.map, outline: s.outline}} : p]; }));
/** Points between one lap's readings, moved onto the circuit's line. */
export const onto = (line, points) => { const d = lengths(line), all = d.at(-1); return placeOn(line, points, .06).map(({at, off}, k) => { if (off > 300) return points[k]; const s = at * all; let i = min(line.length - 1, floor(at * line.length)); while (i > 0 && d[i] > s) i--; while (i < line.length - 1 && d[i + 1] < s) i++; const a = line[i], b = line[(i + 1) % line.length], t = (s - d[i]) / (d[i + 1] - d[i] || 1); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }); };
