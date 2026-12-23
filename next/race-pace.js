// Race pace from every representative lap of a race, so a driver held in traffic still gets a figure.
//
// log(lap time) = driver + race lap (fuel, track, weather) + compound + tyre age + car ahead.
// Tyre wear is each driver's own on each compound in that race, and each stint has its own level (a set nursed or pushed). Both are pulled toward the
// field's by as much as predicts unseen laps best: over 45 races, .417% to .408% off in mid-stint and .501% to .48% at a stint's end.
// Pace is at the race's average tyre age, so a driver who stopped more often gains nothing from fresher tyres.
// A lap on wet tyres is only compared with wet tyres, and slicks with slicks. Robust least squares. A lap within 2.5 s of the car ahead counts for less, and its usual cost is fitted, not assumed.
// Left out: the first two laps, laps into and out of the pits, safety car, VSC and red flag laps, and the lap after them.
// pace is % off the quickest driver; margin is one standard error in the same unit.
const finite = Number.isFinite, DRY = /^(HYPERSOFT|ULTRASOFT|SUPERSOFT|SOFT|MEDIUM|HARD|SUPERHARD)$/, WET = /^(INTERMEDIATE|WET)$/;
export const MIN_LAPS = 8, WIDEST = .8;
const TRAFFIC = .35, CLEAR = 2.5, AGE_PULL = 6, OWN_PULL = 10, STINT_PULL = 12;
const median = v => { const s = [...v].sort((a, b) => a - b), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : NaN; };

/** Laps that can be compared, each with its gap to the car ahead at the line (null where the start times are unknown). */
export function raceLaps(session, track = 'dry') {
  const crossings = [], rows = [], dated = (session.drivers || []).some(d => (d.laps || []).some(l => l.date_start)), began = l => (dated ? Date.parse(l.date_start) / 1000 : l.lap_start_seconds ?? NaN);
  for (const d of session.drivers || []) for (const l of d.laps || []) { const t = began(l); if (finite(t)) { crossings.push([t, d.code]); if (l.time > 0 && l === d.laps.at(-1)) crossings.push([t + l.time, d.code]); } }
  crossings.sort((a, b) => a[0] - b[0]);
  const ahead = (time, code) => {
    let lo = 0, hi = crossings.length; while (lo < hi) { const m = (lo + hi) >> 1; if (crossings[m][0] < time - .0005) lo = m + 1; else hi = m; }
    for (let i = lo - 1; i >= 0; i--) if (crossings[i][1] !== code) return time - crossings[i][0];
    return 99;
  };
  for (const d of session.drivers || []) {
    let settled = 0;
    for (const l of d.laps || []) {
      const slow = l.neutralised || l.red_flag || /[4567]/.test(l.track_status || '');
      if (slow) { settled = 1; continue; }
      if (settled) { settled--; continue; }
      const kind = DRY.test(l.compound) ? 'dry' : WET.test(l.compound) ? 'wet' : '';
      if (!kind || (track !== 'all' && kind !== track) || l.lap < 3 || l.in_lap || l.out_lap || !(l.time > 0) || l.display_time_estimated || !finite(l.tyre_life)) continue;
      const start = began(l), gap = finite(start) ? Math.min(ahead(start, d.code), ahead(start + l.time, d.code)) : null;
      rows.push({driver: d.code, team: d.team, lap: l.lap, kind, time: l.time, compound: l.compound, age: l.tyre_life, stint: l.stint, gap});
    }
  }
  const byLap = new Map(), same = r => r.kind + r.lap; for (const r of rows) byLap.set(same(r), [...(byLap.get(same(r)) || []), r.time]);
  const middle = new Map([...byLap].map(([lap, v]) => [lap, v.length >= 4 ? median(v) : NaN]));
  return rows.filter(r => r.time < middle.get(same(r)) * 1.08);
}

/** Solves a symmetric positive system in place; returns [solution, inverse]. */
function solve(A, b) {
  const n = b.length, L = Array.from({length: n}, () => new Float64Array(n));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) { let s = A[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k]; L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-9)) : s / L[j][j]; }
  const run = v => { const y = new Float64Array(n); for (let i = 0; i < n; i++) { let s = v[i]; for (let k = 0; k < i; k++) s -= L[i][k] * y[k]; y[i] = s / L[i][i]; } for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * y[k]; y[i] = s / L[i][i]; } return y; };
  return {x: run(b), run};
}

/** Fits one race. Returns {drivers: {code: {team, pace, margin, laps, clear}}, lapTime} or null. */
export function fitRace(rows, {minimum = MIN_LAPS} = {}) {
  const count = new Map(); for (const r of rows) count.set(r.driver, (count.get(r.driver) || 0) + 1);
  rows = rows.filter(r => count.get(r.driver) >= minimum);
  const names = [...new Set(rows.map(r => r.driver))], laps = [...new Set(rows.map(r => r.kind + r.lap))], compounds = [...new Set(rows.map(r => r.compound))];
  if (names.length < 4 || rows.length < 60) return null;
  const sets = [...new Set(rows.map(r => r.driver + ':' + r.compound))], runsOf = [...new Set(rows.map(r => r.driver + ':' + r.stint))], own = new Map(sets.map((k, i) => [k, i])), level = new Map(runsOf.map((k, i) => [k, i]));
  const D = names.length, L = laps.length, C = compounds.length, Q = D + L + C + C + 1 + 2, S = Q + sets.length, P = S + runsOf.length, at = {lap: new Map(laps.map((l, i) => [l, D + i])), driver: new Map(names.map((d, i) => [d, i]))};
  const age0 = rows.reduce((s, r) => s + r.age, 0) / rows.length, y = rows.map(r => Math.log(r.time) * 100), centre = median(y);
  const X = rows.map(r => {
    const c = compounds.indexOf(r.compound), a = (r.age - age0) / 10, near = r.gap === null ? 0 : Math.max(0, 1 - r.gap / CLEAR);
    return [[at.driver.get(r.driver), 1], [at.lap.get(r.kind + r.lap), 1], [D + L + c, 1], [D + L + C + c, a], [D + L + 2 * C, a], ...(near ? [[Q - 2, near], ...(r.gap < 1 ? [[Q - 1, 1]] : [])] : []), [Q + own.get(r.driver + ':' + r.compound), a], [S + level.get(r.driver + ':' + r.stint), 1]];
  });
  const base = rows.map(r => (r.gap !== null && r.gap < CLEAR ? TRAFFIC : 1)); let w = base.slice(), x, run, residual, scale = .3;
  for (let turn = 0; turn < 25; turn++) {
    const A = Array.from({length: P}, () => new Float64Array(P)), b = new Float64Array(P);
    X.forEach((terms, i) => { for (const [p, v] of terms) { b[p] += w[i] * v * (y[i] - centre); for (const [q, u] of terms) A[p][q] += w[i] * v * u; } });
    // Level terms share one free constant; a light pull settles it. Each compound's wear is pulled toward the shared wear.
    for (let i = 0; i < P; i++) A[i][i] += i < D ? 1e-4 : i < D + L ? .02 : i < D + L + C ? .05 : i < D + L + 2 * C ? AGE_PULL : i === D + L + 2 * C ? .5 : i < Q ? 1 : i < S ? OWN_PULL : STINT_PULL;
    ({x, run} = solve(A, b)); residual = X.map((terms, i) => y[i] - centre - terms.reduce((s, [p, v]) => s + v * x[p], 0));
    const next = Math.max(.05, 1.4826 * median(residual.map(Math.abs))), settled = Math.abs(next - scale) < 1e-4; scale = next;
    w = residual.map((r, i) => base[i] * Math.min(1, 1.5 * scale / Math.max(Math.abs(r), 1e-9)));
    if (settled && turn > 4) break;
  }
  const lead = names.reduce((m, _, i) => (x[i] < x[m] ? i : m), 0), drivers = {};
  // Neighbouring laps still move together, which makes the error 1.5 times that of independent laps (measured on 2024 to 2026).
  names.forEach((code, i) => { const v = new Float64Array(P); v[i] += 1; if (i !== lead) v[lead] -= 1; const inv = run(v), own = rows.filter(r => r.driver === code); drivers[code] = {team: own[0].team, pace: (Math.exp((x[i] - x[lead]) / 100) - 1) * 100, margin: i === lead ? 0 : Math.sqrt(Math.max(0, inv[i] - inv[lead])) * scale * 1.5, laps: own.length, clear: own.filter(r => r.gap === null || r.gap >= CLEAR).length}; });
  return {drivers, lapTime: median(rows.map(r => r.time)), scale, traffic: [x[Q - 2], x[Q - 1]]};
}
// Tyre degradation: seconds a lap lost for every lap on the set, by driver and compound.
//
// log(lap time) = driver + race lap (fuel, track, weather) + compound + the field's degradation on it + the driver's own + stint + car ahead.
// The race lap term takes out fuel without assuming its size: at any lap, cars are on sets of different ages. The stint term is loose, so a set that was
// nursed from the start does not pass for one that lasted. The last five laps are left out: cars coast home or push for the fastest lap.
// Tried on 2019 to 2026 against clear-air degradation in races the figure had not seen: .51, where the mean slope of the stints gave .40. Corner times from
// the race's speed traces gave nothing (two halves of a season agree at .08: a sample every quarter of a second is too coarse).
const WEAR_TRAFFIC = .7, LAST = 5, WEAR_LAPS = 12;
/** {lapTime, field: {compound: s per lap}, own: [{driver, team, compound, slope, margin, laps}]}, slope against the field on that compound; or null. */
export function fitWear(rows, length) {
  rows = rows.filter(r => r.kind === 'dry' && r.lap <= length - LAST); const count = new Map(); for (const r of rows) count.set(r.driver, (count.get(r.driver) || 0) + 1); rows = rows.filter(r => count.get(r.driver) >= WEAR_LAPS);
  const index = f => { const keys = [...new Set(rows.map(f))]; return {keys, at: new Map(keys.map((k, i) => [k, i])), n: keys.length}; };
  const drivers = index(r => r.driver), laps = index(r => r.lap), compounds = index(r => r.compound), sets = index(r => r.driver + ':' + r.compound), runs = index(r => r.driver + ':' + r.stint);
  if (drivers.n < 6 || rows.length < 150) return null;
  const L = drivers.n, C = L + laps.n, G = C + compounds.n, O = G + compounds.n, S = O + sets.n, T = S + runs.n, P = T + 2, age0 = rows.reduce((s, r) => s + r.age, 0) / rows.length, y = rows.map(r => Math.log(r.time) * 100), centre = median(y);
  const X = rows.map(r => { const a = (r.age - age0) / 10, c = compounds.at.get(r.compound), near = r.gap === null ? 0 : Math.max(0, 1 - r.gap / CLEAR); return [[drivers.at.get(r.driver), 1], [L + laps.at.get(r.lap), 1], [C + c, 1], [G + c, a], [O + sets.at.get(r.driver + ':' + r.compound), a], [S + runs.at.get(r.driver + ':' + r.stint), 1], ...(near ? [[T, near], ...(r.gap < 1 ? [[T + 1, 1]] : [])] : [])]; });
  const base = rows.map(r => (r.gap !== null && r.gap < CLEAR ? WEAR_TRAFFIC : 1)); let w = base.slice(), x, run, scale = .3;
  for (let turn = 0; turn < 15; turn++) {
    const A = Array.from({length: P}, () => new Float64Array(P)), b = new Float64Array(P);
    X.forEach((terms, i) => { for (const [p, v] of terms) { b[p] += w[i] * v * (y[i] - centre); for (const [q, u] of terms) A[p][q] += w[i] * v * u; } });
    for (let i = 0; i < P; i++) A[i][i] += i < L ? 1e-4 : i < C ? 2e-4 : i < G ? .05 : i < O ? .3 : i < S ? .02 : i < T ? 3 : 1;
    ({x, run} = solve(A, b)); const residual = X.map((terms, i) => y[i] - centre - terms.reduce((s, [p, v]) => s + v * x[p], 0)), next = Math.max(.05, 1.4826 * median(residual.map(Math.abs))), settled = Math.abs(next - scale) < 1e-4;
    scale = next; w = residual.map((r, i) => base[i] * Math.min(1, 1.5 * scale / Math.max(Math.abs(r), 1e-9))); if (settled && turn > 4) break;
  }
  const lapTime = median(rows.map(r => r.time)), unit = lapTime / 1000, field = {}, own = [];
  compounds.keys.forEach((compound, c) => {
    const list = sets.keys.map((k, i) => ({i, k})).filter(q => q.k.endsWith(':' + compound)).map(q => ({...q, laps: rows.filter(r => r.driver + ':' + r.compound === q.k).length})), all = list.reduce((s, q) => s + q.laps, 0), mean = list.reduce((s, q) => s + q.laps * x[O + q.i], 0) / all;
    field[compound] = (x[G + c] + mean) * unit;
    for (const q of list) { const v = new Float64Array(P); for (const o of list) v[O + o.i] = (o === q ? 1 : 0) - o.laps / all; const inv = run(v), r = rows.find(z => z.driver + ':' + z.compound === q.k); own.push({driver: r.driver, team: r.team, compound, slope: (x[O + q.i] - mean) * unit, margin: Math.sqrt(Math.max(1e-9, v.reduce((s, z, j) => s + z * inv[j], 0))) * scale * 1.5 * unit, laps: q.laps}); }
  });
  return {lapTime, field, own};
}
/**
 * Race time and strategy: {code: {time, stops, tyres}}. time is the average loss per lap, %, to the quickest car over the green laps, pit stops included and
 * nothing corrected; only for cars that ran 90% of the race. A stop under the safety car counts for what it cost against the cars that stayed out.
 */
export function raceTimes(session) {
  const slow = l => l.neutralised || l.red_flag || /[4567]/.test(l.track_status || ''), all = session.drivers || [], length = Math.max(0, ...all.map(d => d.laps?.length || 0)), out = {}, byLap = new Map(), covered = new Set();
  for (const d of all) for (const l of d.laps || []) { if (slow(l)) covered.add(l.lap); if (!(l.time > 0)) continue; if (!byLap.has(l.lap)) byLap.set(l.lap, []); byLap.get(l.lap).push(l.time); }
  const usual = new Map([...byLap].filter(([, v]) => v.length >= 4).map(([lap, v]) => [lap, median(v)])), typical = median([...usual.values()]);
  // The lap after a neutralised one, two after a red flag, and any lap the field was strung out on (a restart, laps behind the safety car) say nothing about time lost.
  const stopped = new Set(all.flatMap(d => (d.laps || []).filter(l => l.red_flag).map(l => l.lap))); for (const lap of [...covered]) { covered.add(lap + 1); if (stopped.has(lap)) covered.add(lap + 2); }
  for (const [lap, mid] of usual) if (mid > typical * 1.25 || median(byLap.get(lap).map(t => Math.abs(t - mid))) > typical * .04) covered.add(lap);
  for (const d of all) {
    const laps = d.laps || []; if (!laps.length) continue; const stints = []; for (const l of laps) { const s = stints.at(-1); if (s && s.stint === l.stint) s.laps++; else stints.push({stint: l.stint, compound: l.compound, laps: 1}); }
    let lost = 0, count = 0; laps.forEach((l, i) => {
      if (l.lap < 2 || !(l.time > 0) || !usual.has(l.lap)) return; const over = l.time - usual.get(l.lap);
      if (!covered.has(l.lap)) { lost += over; count++; } else if (!l.red_flag && !stopped.has(l.lap) && !stopped.has(l.lap - 1) && !stopped.has(l.lap - 2) && ((laps[i + 1] && laps[i + 1].stint !== l.stint) || (i && laps[i - 1].stint !== l.stint))) lost += Math.max(0, Math.min(30, over));
    });
    out[d.code] = {stops: stints.length - 1, tyres: stints.map(s => [s.compound, s.laps]), time: laps.length >= length * .9 && count > length * .5 ? lost / count / typical * 100 : null};
  }
  const low = Math.min(...Object.values(out).map(r => r.time).filter(finite)); for (const r of Object.values(out)) if (finite(r.time)) r.time -= low;
  return out;
}
/** One race: {drivers, teams, tyres}. A driver whose margin is wider than WIDEST is left out. A team is its quicker driver, as in qualifying. */
export function racePaceOf(session, track = 'dry') {
  const rows = raceLaps(session, track), fit = fitRace(rows); if (!fit) return null;
  const kept = Object.entries(fit.drivers).filter(([, d]) => d.margin <= WIDEST); if (kept.length < 4) return null;
  const low = Math.min(...kept.map(([, d]) => d.pace)), drivers = Object.fromEntries(kept.map(([code, d]) => [code, {...d, pace: ((100 + d.pace) / (100 + low) - 1) * 100}])), teams = {}, times = raceTimes(session); for (const [code, d] of Object.entries(drivers)) Object.assign(d, times[code]);
  for (const [code, d] of Object.entries(drivers)) { const most = Math.max(...Object.values(drivers).filter(q => q.team === d.team).map(q => q.laps)); if (d.laps >= most * .4 && !(teams[d.team]?.pace <= d.pace)) teams[d.team] = {...d, driver: code}; }
  const zero = Math.min(...Object.values(teams).map(t => t.pace)); for (const t of Object.values(teams)) t.pace = ((100 + t.pace) / (100 + zero) - 1) * 100;
  return {drivers, teams, wear: track === 'wet' ? null : fitWear(rows, Math.max(...session.drivers.map(d => d.laps?.length || 0))), lapTime: fit.lapTime, traffic: fit.traffic};
}
