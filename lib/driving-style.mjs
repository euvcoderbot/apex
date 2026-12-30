// The two methods behind scripts/build-driving-style.mjs.
const finite = Number.isFinite, sum = v => v.reduce((a, b) => a + b, 0);
const middle = v => { const s = [...v].sort((a, b) => a - b), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : NaN; }, mean = v => sum(v) / v.length;
const steady = (v, weights = v.map(() => 1)) => { let at = middle(v); const s = 1.4826 * middle(v.map(x => Math.abs(x - at))); if (!(s > 1e-9)) return at; for (let i = 0; i < 30; i++) { const w = v.map((x, j) => weights[j] * Math.min(1, 1.3 * s / Math.max(Math.abs(x - at), 1e-12))); at = sum(v.map((x, j) => x * w[j])) / sum(w); } return at; };

/**
 * One qualifying between teammates from the gaps in % in the parts both set a time in, in order: three parts the middle one, so a part gone wrong does not decide it, and
 * one part the last they shared, the one driven flat out.
 */
export const partsGap = gaps => { const v = gaps.filter(finite); return v.length ? middle(v) * .75 + v.at(-1) * .25 : NaN; };
/** Every pairing's season from its rounds: gaps: [{year, a, b, gap, sd}] → [{year, a, b, gap, margin}]. A round counts by how sure its own gap is (sd), beside the .3% rounds differ by anyway. */
export function pairings(gaps) {
  const pairs = new Map(), sure = new Map(); for (const {year, a, b, gap, sd = 0} of gaps) { const flip = a > b, k = `${year}|${flip ? b : a}|${flip ? a : b}`; pairs.set(k, [...(pairs.get(k) || []), flip ? -gap : gap]); sure.set(k, [...(sure.get(k) || []), .09 / (sd ** 2 + .09)]); }
  const list = [...pairs].filter(([, v]) => v.length >= 3).map(([k, v]) => { const [year, a, b] = k.split('|'), m = middle(v), s = 1.4826 * middle(v.map(x => Math.abs(x - m))) + .1; return {year: Number(year), a, b, gap: steady(v, sure.get(k)), margin: Math.max(.05, 1.1 * s / Math.sqrt(v.length))}; }); return list;
}
/**
 * list: from pairings, gap = how much worse b was than a in the same car. Returns [{driver, year, value, margin}]: higher is better, 0 a season's average driver, same unit. career is the driver himself
 * over every season, sure its margin; level the season on the career's scale, for seasons beside each other. known(driver, year) gives what is known of him besides the gaps, as numbers whose worth is found from the same gaps; with year null, those that hold for his career.
 */
export function carFree(list, {career = .4, season = .25, known = () => []} = {}) {
  const names = [...new Set(list.flatMap(p => [p.a, p.b]))], own = [...new Set(list.flatMap(p => [p.a + '|' + p.year, p.b + '|' + p.year]))], at = new Map([...names.map((n, i) => [n, i]), ...own.map((n, i) => [n, names.length + i])]), base = at.size;
  const facts = new Map(); for (const k of own) { const [d, y] = k.split('|'); facts.set(k, known(d, Number(y))); if (!facts.has(d)) facts.set(d, known(d, null)); }
  const more = Math.max(0, ...[...facts.values()].map(v => v.length)), P = base + more, A = Array.from({length: P}, () => new Float64Array(P * 2)), y = new Float64Array(P);
  for (let i = 0; i < P; i++) { A[i][i] = 1 / (i < names.length ? career : i < base ? season : 1) ** 2; A[i][P + i] = 1; }
  const told = k => facts.get(k).map((v, i) => [base + i, v]).filter(q => q[1]), of = (d, year) => [[at.get(d), 1], [at.get(d + '|' + year), 1], ...told(d + '|' + year)];
  for (const p of list) { const w = 1 / p.margin ** 2, x = [...of(p.a, p.year), ...of(p.b, p.year).map(([i, u]) => [i, -u])]; for (const [i, u] of x) { y[i] += w * p.gap * u; for (const [j, v] of x) A[i][j] += w * u * v; } }
  for (let i = 0; i < P; i++) { let k = i; for (let r = i + 1; r < P; r++) if (Math.abs(A[r][i]) > Math.abs(A[k][i])) k = r; [A[i], A[k]] = [A[k], A[i]]; const d = A[i][i]; for (let j = 0; j < 2 * P; j++) A[i][j] /= d; for (let r = 0; r < P; r++) if (r !== i && A[r][i]) { const f = A[r][i]; for (let j = i; j < 2 * P; j++) A[r][j] -= f * A[i][j]; } }
  const V = (i, j) => A[i][P + j], x = Array.from({length: P}, (_, i) => { let s = 0; for (let j = 0; j < P; j++) s += V(i, j) * y[j]; return s; });
  const total = v => v.reduce((t, [i, u]) => t + u * x[i], 0), margin = v => { let t = 0; for (const [i, u] of v) for (const [j, w] of v) t += u * w * V(i, j); return Math.sqrt(t); };
  const out = own.map(k => { const [driver, year] = k.split('|'), now = of(driver, year), all = [[at.get(driver), 1], ...told(driver)]; return {driver, year: Number(year), value: total(now), level: total(now), margin: margin(now), career: total(all), sure: margin(all)}; });
  for (const year of new Set(out.map(o => o.year))) { const here = out.filter(o => o.year === year), zero = mean(here.map(o => o.value)); for (const o of here) o.value -= zero; }
  return out;
}

/*
 * What a lap says of its driver. Every lap of a qualifying is laid on one line of the circuit, made from everybody's positions, so that the same metre means
 * the same place for all of them; each corner is then read against the field in that corner, in that corner's own spread, so none outweighs another.
 */
const STEP = 5, at = (v, n) => ((v % n) + n) % n, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** Gaussian smoothing, round the lap when `ring`. */
const soften = (v, s, ring = true) => { const r = Math.ceil(s * 4), w = Array.from({length: 2 * r + 1}, (_, i) => Math.exp(-((i - r) ** 2) / (2 * s * s))), all = sum(w), n = v.length; return v.map((_, i) => { let t = 0; for (let k = -r; k <= r; k++) t += w[k + r] * v[ring ? at(i + k, n) : clamp(i + k, 0, n - 1)]; return t / all; }); };
const evenly = p => { const q = [...p, p[0]], d = [0]; for (let i = 1; i < q.length; i++) d.push(d[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1])); const length = d.at(-1), n = Math.floor(length / STEP), out = []; let j = 0; for (let i = 0; i < n; i++) { const x = i * length / n; while (d[j + 1] < x) j++; const w = (x - d[j]) / (d[j + 1] - d[j] || 1); out.push([q[j][0] + (q[j + 1][0] - q[j][0]) * w, q[j][1] + (q[j + 1][1] - q[j][1]) * w]); } return {points: out, length}; };
/** Where a position lies on the line: metres round it, metres to its left, and how far off. Looked for within 6% of the lap of where the car should be. */
const place = ({points: p, length}, x, y, part) => {
  const n = p.length, h = length / n, c = Math.round(part * n), r = Math.ceil(n * .06); let best = 0, low = Infinity; for (let k = -r; k <= r; k++) { const q = p[at(c + k, n)], d = (q[0] - x) ** 2 + (q[1] - y) ** 2; if (d < low) { low = d; best = at(c + k, n); } }
  let got = [0, 0, Infinity]; for (const k of [-1, 0]) { const i = at(best + k, n), a = p[i], b = p[(i + 1) % n], ux = b[0] - a[0], uy = b[1] - a[1], w = clamp(((x - a[0]) * ux + (y - a[1]) * uy) / (ux * ux + uy * uy || 1), 0, 1), ex = x - a[0] - ux * w, ey = y - a[1] - uy * w, off = Math.hypot(ex, ey); if (off < got[2]) got = [at((i + w) * h, length), off * Math.sign(ux * ey - uy * ex), off]; }
  return got;
};
/**
 * Where the car's feed has a hole: a throttle or a brake of 104. The speed stands still there too, at the last value that came through, so the readings to either side with that same speed
 * and those same revs belong to the hole.
 */
export function holesOf(s) {
  const gone = p => p.Throttle > 100 || p.Brake > 100, hole = s.map(gone); s.forEach((p, i) => { if (!gone(p)) return; for (const way of [-1, 1]) for (let j = i + way; j >= 0 && j < s.length && !hole[j] && s[j].Speed === p.Speed && s[j].RPM === p.RPM; j += way) hole[j] = true; }); return hole;
}
/** Where the car sent the same speed and revs twice running: the first of the two was right, the second is no new reading. */
const stoodStill = (s, own) => { const out = s.map(() => 0); let was = -1; s.forEach((p, i) => { if (!own[i]) return; if (was >= 0 && p.Speed > 30 && s[was].Speed === p.Speed && s[was].RPM === p.RPM) out.fill(1, was, i + 1); was = i; }); return out; };
/**
 * A lap's readings in metres and seconds from its start, or null. A hole is left out of every figure. own: what the car itself sent, some four times a second, in whole
 * numbers; the rows between were worked out from the readings either side when positions were joined to them.
 */
export function readLap(samples) {
  const s = (samples || []).filter(p => finite(p.Speed) && finite(p.X) && finite(p.Y) && finite(p.Distance) && finite(p.ElapsedSeconds)); if (s.length < 200 || s.some((p, i) => i && (p.Distance < s[i - 1].Distance - 2 || p.ElapsedSeconds < s[i - 1].ElapsedSeconds)) || !(s.at(-1).Distance - s[0].Distance > 2500)) return null;
  const d0 = s[0].Distance, t0 = s[0].ElapsedSeconds, hole = holesOf(s), own = s.map(p => [p.Speed, p.RPM, p.Throttle].every(Number.isInteger)); return {own, stood: stoodStill(s, own), time: s.at(-1).ElapsedSeconds - t0, hole, d: s.map((p => v => (p = Math.max(p, v.Distance - d0)))(0)), t: s.map(p => p.ElapsedSeconds - t0), x: s.map(p => p.X / 10), y: s.map(p => p.Y / 10), speed: s.map(p => p.Speed), throttle: s.map(p => p.Throttle || 0), brake: s.map((p, i) => (!hole[i] && p.Brake > 0 && !(p.Throttle >= 30) ? 1 : 0)), gear: s.map(p => p.nGear || 0), revs: s.map(p => p.RPM || 0)};
}
/** The circuit's line from many laps: {points every 5 m, length}; null when the positions do not make one. */
export function circuitLine(laps) {
  const all = laps.flatMap(l => l.x.map((x, i) => [x, l.y[i], l.d[i] / l.d.at(-1)])).sort((a, b) => a[2] - b[2]), n = 350, bins = Array.from({length: n}, () => []); for (const q of all) bins[clamp(Math.floor(q[2] * n), 0, n - 1)].push(q);
  const rough = bins.filter(b => b.length > 3).map(b => [middle(b.map(q => q[0])), middle(b.map(q => q[1]))]); if (rough.length < n * .8) return null;
  const smooth = (p, s) => { const x = soften(p.map(q => q[0]), s), y = soften(p.map(q => q[1]), s); return x.map((v, i) => [v, y[i]]); }; let line = evenly(smooth(rough, 1));
  for (let round = 0; round < 4; round++) { const m = line.points.length, side = Array.from({length: m}, () => []); for (const q of all) { const [s, off, far] = place(line, q[0], q[1], q[2]); if (far < 25) side[Math.min(m - 1, Math.floor(s / line.length * m))].push(off); } const p = line.points, moved = p.map(([x, y], i) => { const near = [...side[at(i - 1, m)], ...side[i], ...side[(i + 1) % m]], off = near.length ? middle(near) : 0, a = p[at(i - 1, m)], b = p[(i + 1) % m], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [x - (b[1] - a[1]) / l * off, y + (b[0] - a[0]) / l * off]; }); line = evenly(smooth(moved, 1.2)); }
  return line;
}
/** A lap's readings at every 5 m of the line, and `sent`, the car's own readings where they fell on it; null when its positions do not follow it. */
export function onLine(lap, line) {
  const n = lap.d.length, end = lap.d.at(-1), base = lap.d.map(d => d / end * line.length), slip = [], ok = []; for (let i = 0; i < n; i++) { const [s, , far] = place(line, lap.x[i], lap.y[i], lap.d[i] / end); slip.push(at(s - base[i] + line.length / 2, line.length) - line.length / 2); ok.push(far < 25); } if (ok.filter(Boolean).length < 150) return null;
  // Distance counted from the speed drifts; the positions put it back, a line fitted through 280 m either side.
  let from = 0, to = 0; const fixedAt = base.map((b, i) => {
    while (base[from] < b - 280) from++; while (to < n && base[to] <= b + 280) to++; const near = []; for (let j = from; j < to; j++) if (ok[j]) near.push(j); if (near.length < 6) return NaN;
    const mid = middle(near.map(j => slip[j])), wide = 2.5 * (1.48 * middle(near.map(j => Math.abs(slip[j] - mid))) + 1); let w = 0, x = 0, y = 0, xx = 0, xy = 0; for (const j of near) { if (Math.abs(slip[j] - mid) >= wide) continue; const u = (base[j] - b) / 280, k = Math.max(1e-6, (1 - Math.abs(u) ** 3) ** 3); w += k; x += k * u; y += k * slip[j]; xx += k * u * u; xy += k * u * slip[j]; } const under = w * xx - x * x; return Math.abs(under) > 1e-9 ? (y * xx - x * xy) / under : mid; }), usual = middle(fixedAt.filter(finite)); let last = -Infinity; const s = base.map((b, i) => (last = Math.max(last + 1e-6, b + (finite(fixedAt[i]) ? fixedAt[i] : usual))));
  const out = {time: lap.time, sent: base.flatMap((_, i) => (lap.own[i] && !lap.hole[i] ? [{s: s[i], t: lap.t[i], throttle: lap.throttle[i], brake: lap.brake[i]}] : []))}, count = line.points.length, h = line.length / count; for (const k of ['speed', 'throttle', 'brake', 'gear', 'revs', 't', 'hole', 'stood']) { const v = lap[k], r = out[k] = new Float64Array(count); let j = 0; for (let i = 0; i < count; i++) { const x = i * h; while (j < n - 2 && s[j + 1] < x) j++; r[i] = Number(v[j]) + (Number(v[j + 1]) - Number(v[j])) * clamp((x - s[j]) / (s[j + 1] - s[j] || 1), 0, 1); } } return out;
}
/** Corners the field slows for by 35 km/h or more: places on the line where the usual speed was highest before, lowest, and highest after. */
export function cornersOf(speed) {
  const n = speed.length, lows = [], out = []; for (let i = 3; i < n - 3; i++) if ((!lows.length || i - lows.at(-1) > 8) && speed[i] === Math.min(...speed.slice(Math.max(0, i - 12), i + 13))) lows.push(i);
  let last = 0; lows.forEach((low, j) => { let top = last; for (let i = last; i <= low; i++) if (speed[i] > speed[top]) top = i; const next = lows[j + 1] ?? n - 1; let after = low; for (let i = low; i <= next; i++) if (speed[i] > speed[after]) after = i; if (speed[top] - speed[low] > 35 && low - top > 4) out.push({top, low, after, next, speed: speed[low], again: speed[after] - speed[next] > 35}); last = low; }); return out;
}
const CORNER = ['brake', 'force', 'down', 'corner', 'balance', 'shape', 'throttle', 'full', 'both'], LAP = ['braking', 'coast', 'part', 'revs'], SENT = ['both'];
/** The time a reading stands for: half way to its neighbours, and a quarter of a second to either side at most. The car sends one every .27 s; beyond that some are missing, and nobody knows what he did. */
const standsFor = (sent, k) => Math.min(.25, (sent[Math.min(sent.length - 1, k + 1)].t - sent[k].t) / 2) + Math.min(.25, (sent[k].t - sent[Math.max(0, k - 1)].t) / 2);
/**
 * Throttle left on while braking, from the car's own readings alone. The brake is only on or off: drawn at every 5 m, a reading with the brake on beside one with the throttle open
 * makes a moment of both that nobody sent.
 */
export function overlap(sent, from, to) {
  let a = sent.findIndex(r => r.s >= from), z = a; if (a < 0) return NaN; while (z < sent.length && sent[z].s < to) z++; if (z - a < 4) return NaN;
  let both = 0; for (let k = a; k < z; k++) if (sent[k].brake && sent[k].throttle >= 2) both += standsFor(sent, k); return both;
}
/** What share of the lap is spent on the brake, and on neither pedal (under 5% throttle), %: nothing worked out, only the car's own readings added up. */
export function pedalShares(sent) {
  let all = 0, braking = 0, coast = 0; for (let k = 1; k < sent.length - 1; k++) { const time = standsFor(sent, k); all += time; if (sent[k].brake) braking += time; else if (sent[k].throttle < 5) coast += time; }
  return sent.length > 100 && all > 0 ? {braking: braking / all * 100, coast: coast / all * 100} : {braking: NaN, coast: NaN};
}
/** Metres on which a first throttle must stay on to count: a dab does not. */
const HELD = 25 / STEP;
/** Metres are before (+) the corner's slowest point of the field for `brake`, after it for `full`, and from the lap's own slowest point for the rest; the car is the same clock for all its channels. */
function cornerMarks(q, c, n) {
  const {speed: v, throttle: th, brake: b, t, gear: g} = q, {top, low, after, next} = c, end = Math.min(n, Math.max(after + 1, low + 8)); for (let i = top; i < end; i++) if (q.hole[i] > 0) return null;
  const lo = Math.max(top, low - 10); let i = lo; for (let j = lo; j <= Math.min(n - 1, low + 10); j++) if (v[j] < v[i]) i = j; // No lowest speed, and no shape, where the feed stood still within 60 m of the slowest point.
  let still = false; for (let j = Math.max(0, low - 12); j < Math.min(n, low + 13); j++) if (q.stood[j] > 0) still = true;
  const out = still ? {} : {corner: v[i]}, avg = (a, z) => { let s = 0; for (let j = a; j < z; j++) s += v[j]; return s / (z - a); };
  out.balance = avg(Math.max(top, low - 12), low - 2) - avg(low + 3, Math.min(n, low + 13)); // U or V: metres driven within 10 km/h of the slowest point. In seconds, whoever carries more speed is through it sooner and reads as a V.
  let into = i, away = i; while (into > top && v[into] < v[i] + 10) into--; while (away < Math.min(n - 1, after + 1) && v[away] < v[i] + 10) away++; if (!still) out.shape = (away - into) * STEP;
  // Where he has lost 20 km/h of his highest speed. The feed only says every quarter of a second whether the brake is on, up to 20 m late; the speed runs smoothly in between.
  let fast = top; for (let j = top; j <= i; j++) if (v[j] >= v[fast]) fast = j; let slowed = fast; while (slowed < i && v[slowed + 1] > v[fast] - 20) slowed++; if (slowed < i) out.brake = (low - slowed - (v[slowed] - v[fast] + 20) / (v[slowed] - v[slowed + 1] || 1)) * STEP;
  const told = overlap(q.sent, top * STEP, (i + 5) * STEP); if (finite(told)) out.both = told;
  const on = []; for (let j = top; j < Math.min(i + 6, n); j++) if (b[j] > .5) on.push(j);
  if (on.length > 2) {
    const s = on[0], f = on.at(-1);
    // How hard he hits the brake: the first half of the speed lost, where a corner costs over 100 km/h. The whole time on the brake would read a long trail as a soft foot.
    const lost = v[s] - v[i]; if (lost > 100) { const half = v[s] - lost / 2; let j = s; while (j < i && v[j] > half) j++; if (j > s) out.force = lost / 2 / 3.6 / Math.max(t[j - 1] + (v[j - 1] - half) / (v[j - 1] - v[j] || 1) * (t[j] - t[j - 1]) - t[s], .05) / 9.81; }
    const last = Math.min(n - HELD - 1, i + 60, c.again ? next : n), stays = j => { for (let k = 0; k <= HELD; k++) if (!(th[j + k] >= 10)) return false; return true; }; let first = f; while (first < last && !stays(first)) first++; if (first < last) out.throttle = (first - i) * STEP;
  }
  const hi = Math.min(n, (c.again ? next : after + 30) + 20); let full = i; while (full < hi && th[full] < 95) full++;
  if (full < hi) out.full = (full - low) * STEP;
  // From the brake to the first gear down.
  if (on.length > 2) for (let j = top; j < i; j++) if (Math.round(g[j + 1]) >= 1 && Math.round(g[j + 1]) < Math.round(g[j])) { out.down = t[j] - t[on[0]]; break; } return out;
}
/** Over the lap: the share of it on the brake, on neither pedal and on part throttle, and the revs at an upshift. */
function lapMarks(q, n) {
  let all = 0, part = 0; const revs = []; for (let i = 1; i < n - 1; i++) { if (q.hole[i] > 0) continue; const w = (q.t[i + 1] - q.t[i - 1]) / 2, th = q.throttle[i]; all += w; if (th > 5 && th < 95) part += w; if (th >= 95 && q.gear[i] >= 3 && Math.round(q.gear[i + 1]) - Math.round(q.gear[i]) === 1) revs.push(q.revs[i]); }
  return {...pedalShares(q.sent), part: part / all * 100, revs: revs.length > 4 ? middle(revs) : NaN};
}
export const TRAITS = [...CORNER, ...LAP], BANDS = ['slow', 'medium', 'fast'];
/** The same traits in slow corners (under 120 km/h) and in fast ones apart: 'trail.s', 'trail.f'. */
export const BY_CORNER = CORNER.filter(k => k !== 'corner').flatMap(k => [k + '.s', k + '.f']);
/** One qualifying: laps: Map(driver → his best laps from readLap). Returns Map(driver → {measure: against the field's middle}) or null. slow, medium and fast are the corner speed by type. */
export function sessionStyle(laps, inspect) {
  const line = circuitLine([...laps.values()].flatMap(v => v.slice(0, 3))); if (!line) return null; const n = line.points.length, laid = new Map([...laps].map(([id, v]) => [id, v.map(l => onLine(l, line)).filter(Boolean)]).filter(([, v]) => v.length)), ids = [...laid.keys()]; if (ids.length < 8) return null;
  const usual = Array.from({length: n}, (_, i) => middle(ids.map(id => mean(laid.get(id).map(l => l.speed[i]))))), corners = cornersOf(usual), out = new Map(ids.map(id => [id, {}]));
  const got = new Map(ids.map(id => { const v = laid.get(id); return [id, {corners: corners.map(c => v.map(q => cornerMarks(q, c, n)).filter(Boolean)), lap: v.map(q => lapMarks(q, n))}]; }));
  inspect?.(got, corners, line.length / n);
  const against = (name, k, allowed) => {
    // Over 200 km/h there is hardly a braking point or a downshift: these two read better without (docs/season-figures.md).
    const keep = ['brake', 'down'].includes(k) ? v => v < 200 && allowed(v) : allowed;
    const seen = new Map(ids.map(id => [id, []])), wide = []; corners.forEach((c, i) => { if (!keep(c.speed)) return; const v = ids.map(id => { const x = got.get(id).corners[i].map(m => m[k]).filter(finite); return x.length ? mean(x) : NaN; }), known = v.filter(finite); if (known.length < 8) return; const mid = middle(known), s = 1.4826 * middle(known.map(x => Math.abs(x - mid))); if (s > 1e-9 || !SENT.includes(k)) wide.push(s); if (s > 1e-9) v.forEach((x, j) => { if (finite(x)) seen.get(ids[j]).push(clamp((x - mid) / s, -3, 3)); }); });
    const unit = wide.length ? middle(wide) : 0; for (const [id, v] of seen) if (v.length && v.length >= wide.length / 2) out.get(id)[name] = mean(v) * unit;
  };
  for (const k of CORNER) against(k, k, () => true); for (const k of BY_CORNER) against(k, k.slice(0, -2), k.endsWith('.s') ? v => v < 120 : v => v >= 120); against('slow', 'corner', v => v < 120); against('medium', 'corner', v => v >= 120 && v <= 200); against('fast', 'corner', v => v > 200);
  for (const k of LAP) { const v = ids.map(id => { const x = got.get(id).lap.map(m => m[k]).filter(finite); return x.length ? mean(x) : NaN; }), mid = middle(v.filter(finite)); v.forEach((x, i) => { if (finite(x)) out.get(ids[i])[k] = x - mid; }); }
  return {drivers: out, corners, length: line.length};
}
/** A trait's pairings over a season: rounds: [{year, a, b, gap}] → [{year, a, b, gap, margin, rounds}], from three rounds together. */
export function traitPairs(gaps) {
  const by = new Map(); for (const {year, a, b, gap} of gaps) { const flip = a > b, k = `${year}|${flip ? b : a}|${flip ? a : b}`; by.set(k, [...(by.get(k) || []), flip ? -gap : gap]); }
  return [...by].filter(([, v]) => v.length >= 3).map(([k, v]) => { const [year, a, b] = k.split('|'), m = mean(v); return {year: Number(year), a, b, gap: steady(v), margin: 1.2 * Math.sqrt(sum(v.map(x => (x - m) ** 2)) / (v.length - 1) / v.length), rounds: v.length}; });
}
/** The trait with the car taken out, in its own unit. Same method as the ratings, in units of the usual gap between teammates. */
export function carFreeTrait(pairs) { const unit = middle(pairs.map(p => Math.abs(p.gap))) / .447 || 1; return carFree(pairs.map(p => ({...p, gap: p.gap / unit, margin: Math.max(.1, p.margin / unit)})), {career: .4, season: .27}).map(r => ({...r, value: r.value * unit, margin: r.margin * unit, career: r.career * unit, sure: r.sure * unit})); }

/** The two halves of a corner a likeness is also given for: on the way in, and on the way out. Whether speed is kept for the entry or the exit belongs to both. */
export const HALVES = {in: ['brake', 'force', 'braking', 'down', 'coast', 'balance', 'both'], out: ['balance', 'shape', 'throttle', 'full', 'part']};
/**
 * How alike two drivers are, 0 to 100: how far apart they stand over all the traits together. 100 is no gap on any trait, 50 the gap between a usual two, 0 twice that or more.
 * `people`: {id: {trait: how far from the average driver, in standard deviations}}. weights: what each trait counts for, 1 where none is given. A trait one of them lacks is left out;
 * under three in four shared there is no score.
 */
export function similarityOf(people, keys, weights = {}) {
  const apart = (a, b) => { const x = people[a], y = people[b], v = x && y ? keys.filter(k => finite(x[k] - y[k])) : [], count = k => weights[k] ?? 1; return v.length >= keys.length * .75 ? Math.sqrt(sum(v.map(k => count(k) * (x[k] - y[k]) ** 2)) / sum(v.map(count))) : NaN; };
  const ids = Object.keys(people), all = ids.flatMap((a, i) => ids.slice(i + 1).map(b => apart(a, b))).filter(finite), usual = all.length < 3 ? NaN : middle(all);
  return (a, b) => { const d = apart(a, b); return finite(d) && usual > 0 ? Math.max(0, 100 - 50 * d / usual) : NaN; };
}
/**
 * What more of a trait goes with in pace, from teammates in one car: list: [{x: gap in the trait, y: gap in pace, a, b: the two drivers}] → [pace a unit of the trait, its standard error], or null
 * under 20 pairings. Two pairings with a driver in common are not two separate cases: what is left over of one counts with the other's in the error, by the side he is on.
 * It says that the two come together, not that one makes the other.
 */
export function goesWith(list) {
  const v = list.filter(p => finite(p.x) && finite(p.y)); if (v.length < 20) return null; const under = sum(v.map(p => p.x * p.x)); if (!(under > 0)) return null;
  const slope = sum(v.map(p => p.x * p.y)) / under, off = v.map(p => (p.y - slope * p.x) * p.x), alone = sum(off.map(e => e * e)); let all = alone;
  for (let i = 0; i < v.length; i++) for (let j = 0; j < v.length; j++) if (i !== j && v[i].a && [v[j].a, v[j].b].some(d => d === v[i].a || d === v[i].b)) all += off[i] * off[j];
  return [slope, Math.sqrt(Math.max(all, alone)) / under];
}
