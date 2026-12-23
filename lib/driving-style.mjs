// The two methods behind scripts/build-driving-style.mjs.
const finite = Number.isFinite, sum = v => v.reduce((a, b) => a + b, 0);
const middle = v => { const s = [...v].sort((a, b) => a - b), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : NaN; }, mean = v => sum(v) / v.length;
const steady = v => { let at = middle(v); const s = 1.4826 * middle(v.map(x => Math.abs(x - at))); if (!(s > 1e-9)) return at; for (let i = 0; i < 30; i++) { const w = v.map(x => Math.min(1, 1.3 * s / Math.max(Math.abs(x - at), 1e-12))); at = sum(v.map((x, j) => x * w[j])) / sum(w); } return at; };

/** gaps: [{year, a, b, gap}], gap = how much worse b was than a in the same car. Returns [{driver, year, value, margin}]: higher is better, 0 a season's average driver, same unit. */
export function carFree(gaps, {career = .4, season = .25} = {}) {
  const pairs = new Map(); for (const {year, a, b, gap} of gaps) { const flip = a > b, k = `${year}|${flip ? b : a}|${flip ? a : b}`; pairs.set(k, [...(pairs.get(k) || []), flip ? -gap : gap]); }
  const list = [...pairs].filter(([, v]) => v.length >= 3).map(([k, v]) => { const [year, a, b] = k.split('|'), m = middle(v), s = 1.4826 * middle(v.map(x => Math.abs(x - m))) + .1; return {year: Number(year), a, b, gap: steady(v), margin: Math.max(.05, 1.1 * s / Math.sqrt(v.length))}; });
  const names = [...new Set(list.flatMap(p => [p.a, p.b]))], own = [...new Set(list.flatMap(p => [p.a + '|' + p.year, p.b + '|' + p.year]))], at = new Map([...names.map((n, i) => [n, i]), ...own.map((n, i) => [n, names.length + i])]), P = at.size, A = Array.from({length: P}, () => new Float64Array(P * 2));
  const y = new Float64Array(P); for (let i = 0; i < P; i++) { A[i][i] = 1 / (i < names.length ? career : season) ** 2; A[i][P + i] = 1; }
  for (const p of list) { const w = 1 / p.margin ** 2, x = [[at.get(p.a), 1], [at.get(p.a + '|' + p.year), 1], [at.get(p.b), -1], [at.get(p.b + '|' + p.year), -1]]; for (const [i, u] of x) { y[i] += w * p.gap * u; for (const [j, v] of x) A[i][j] += w * u * v; } }
  for (let i = 0; i < P; i++) { let k = i; for (let r = i + 1; r < P; r++) if (Math.abs(A[r][i]) > Math.abs(A[k][i])) k = r; [A[i], A[k]] = [A[k], A[i]]; const d = A[i][i]; for (let j = 0; j < 2 * P; j++) A[i][j] /= d; for (let r = 0; r < P; r++) if (r !== i && A[r][i]) { const f = A[r][i]; for (let j = i; j < 2 * P; j++) A[r][j] -= f * A[i][j]; } }
  const V = (i, j) => A[i][P + j], x = Array.from({length: P}, (_, i) => { let s = 0; for (let j = 0; j < P; j++) s += V(i, j) * y[j]; return s; });
  const out = own.map(k => { const [driver, year] = k.split('|'), i = at.get(driver), j = at.get(k); return {driver, year: Number(year), value: x[i] + x[j], margin: Math.sqrt(V(i, i) + V(j, j) + 2 * V(i, j))}; });
  for (const year of new Set(out.map(o => o.year))) { const here = out.filter(o => o.year === year), zero = mean(here.map(o => o.value)); for (const o of here) o.value -= zero; }
  return out;
}

/** What a corner says of a driver. Distances in metres, times in seconds, speeds in km/h; every one read against the field in the same corner. */
export const TRAITS = ['brake', 'release', 'coast', 'corner', 'shape', 'throttle', 'full', 'part'];
/** One lap: {time, part, corners: [null or {brake, release, coast, corner, shape, throttle, full, drop}]}; or null. A corner with a hole in the car's feed is left out. */
export function lapStyle(samples, corners) {
  const s = (samples || []).filter(p => finite(p.Speed) && finite(p.X) && finite(p.Y) && finite(p.Distance) && finite(p.ElapsedSeconds)); if (s.length < 200) return null;
  const hole = s.map(p => p.Throttle > 100), d = s.map(p => p.Distance), t = s.map(p => p.ElapsedSeconds), braked = s.map((p, i) => (!hole[i] && p.Brake > 0 && p.Brake <= 100 && !(p.Throttle >= 30) ? 1 : 0)), length = d.at(-1) - d[0], time = t.at(-1) - t[0];
  let all = 0, part = 0; for (let i = 0; i < s.length - 1; i++) if (!hole[i]) { const w = t[i + 1] - t[i]; all += w; if (s[i].Throttle > 5 && s[i].Throttle < 95) part += w; }
  const spots = corners.map(c => { let at = -1, low = 500 ** 2; s.forEach((p, i) => { const q = (p.X - c.x) ** 2 + (p.Y - c.y) ** 2; if (q < low) { low = q; at = i; } }); return at < 0 ? null : d[at] - d[0]; });
  const line = (v, m, i) => { const w = (m - (d[i] - d[0])) / (d[i + 1] - d[i] || 1); return v[i] + (v[i + 1] - v[i]) * Math.max(0, Math.min(1, w)); }, speed = s.map(p => p.Speed), pedal = s.map(p => p.Throttle);
  const read = spots.map((spot, k) => {
    if (spot === null) return null; const before = spots[k - 1], after = spots[k + 1], lo = Math.max(0, spot - 220, before != null && before < spot ? (before + spot) / 2 : 0), hi = Math.min(length, spot + 260, after != null && after > spot ? (after + spot) / 2 + 20 : length);
    if (s.some((_, i) => hole[i] && d[i] - d[0] > lo - 60 && d[i] - d[0] < hi + 60)) return null;
    const m = [], v = [], th = [], b = [], at = []; let i = 0; for (let x = lo; x < hi; x += 2) { while (i < s.length - 2 && d[i + 1] - d[0] < x) i++; m.push(x); v.push(line(speed, x, i)); th.push(line(pedal, x, i)); b.push(line(braked, x, i) > .5); at.push(line(t, x, i)); }
    let n = 0; v.forEach((q, j) => { if (q < v[n]) n = j; }); if (n < 3 || n > v.length - 7) return null;
    const out = {corner: v[n], drop: Math.max(...v.slice(0, n)) - v[n]}, on = []; for (let j = 0; j <= n; j++) if (b[j]) on.push(j);
    if (on.length > 3) { out.brake = spot - m[on[0]]; out.release = m[n] - m[on.at(-1)]; const go = th.findIndex((q, j) => j >= on.at(-1) && q >= 10); if (go >= 0) { out.throttle = m[go] - spot; out.coast = at[go] - at[on.at(-1)]; } }
    const flat = th.findIndex((q, j) => j >= n && q >= 95); if (flat >= 0) out.full = m[flat] - m[n];
    let a = n, z = n; while (a > Math.max(0, n - 60) && v[a - 1] <= v[n] + 10) a--; while (z < Math.min(v.length - 1, n + 60) && v[z + 1] <= v[n] + 10) z++; out.shape = at[z] - at[a]; return out;
  });
  return {time, part: all ? part / all * 100 : NaN, corners: read};
}
/** One qualifying: laps: Map(driver → laps from lapStyle). Returns Map(driver → {trait: against the field's middle}), over the corners a car slows for by 35 km/h or more. slow, medium and fast are the corner speed by type. */
export function roundStyle(laps) {
  const drivers = [...laps.keys()], count = laps.get(drivers[0])[0].corners.length, own = (id, k, c) => { const v = laps.get(id).map(l => l.corners[c]?.[k]).filter(finite); return v.length ? mean(v) : NaN; };
  const typical = Array.from({length: count}, (_, c) => ({drop: middle(drivers.map(id => own(id, 'drop', c)).filter(finite)), speed: middle(drivers.map(id => own(id, 'corner', c)).filter(finite))})), out = new Map(drivers.map(id => [id, {}]));
  const against = (name, k, keep) => {
    const seen = new Map(drivers.map(id => [id, []])); let used = 0;
    typical.forEach((q, c) => { if (!(q.drop > 35) || !keep(q.speed)) return; const v = drivers.map(id => own(id, k, c)), known = v.filter(finite); if (known.length < 8) return; used++; const mid = middle(known), wide = 4 * 1.4826 * middle(known.map(x => Math.abs(x - mid))) + 1e-9; v.forEach((x, i) => { if (finite(x)) seen.get(drivers[i]).push(Math.max(-wide, Math.min(wide, x - mid))); }); });
    for (const [id, v] of seen) if (v.length && v.length >= used / 2) out.get(id)[name] = mean(v);
  };
  for (const k of TRAITS) if (k !== 'part') against(k, k, () => true);
  against('slow', 'corner', v => v < 120); against('medium', 'corner', v => v >= 120 && v <= 200); against('fast', 'corner', v => v > 200);
  const part = new Map(drivers.map(id => [id, mean(laps.get(id).map(l => l.part))])), mid = middle([...part.values()].filter(finite)); for (const [id, v] of part) if (finite(v)) out.get(id).part = v - mid;
  return out;
}
