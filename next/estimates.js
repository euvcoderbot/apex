// How the season figures are worked out from the races. Each method here was picked by the same two tests on whole seasons: how well random halves of a
// season agree with each other, and how close the figure comes to a round it has not seen.
const finite = Number.isFinite, sum = v => v.reduce((a, b) => a + b, 0);
const middle = v => { const s = Float64Array.from(v).sort(), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : NaN; };

/**
 * How far a season's figure may be off, one standard error, from how much its rounds differ. A few rounds can agree by chance, so until there are many the spread of the usual
 * pairing or car counts as five rounds more. Tested on every season since 2018 (docs/season-figures.md): with 1 to 8 rounds known, the rest of the season fell within it as often as it says.
 */
export function marginOf(values, {usual, factor}) {
  const v = values.filter(finite), n = v.length; if (!n) return null; const at = middle(v), own = 1.4826 * middle(v.map(x => Math.abs(x - at)));
  return factor * Math.sqrt((own ** 2 * (n - 1) + usual ** 2 * 5) / (n + 4) / n);
}
/** The usual spread from round to round, %: teammates in qualifying, read as a steady mean, and a car or driver off the fastest, read as a median. */
export const MATES = {usual: .33, factor: 1.2}, FIELD = {usual: .4, factor: 1.25};
/** A mean that gives values far from the rest less weight. */
export function steady(values, limit = 1.3) {
  let at = middle(values); const spread = 1.4826 * middle(values.map(v => Math.abs(v - at))), reach = limit * spread; if (!(spread > 1e-9)) return at;
  for (let i = 0; i < 30; i++) {
    let top = 0, under = 0; for (const v of values) { const off = Math.abs(v - at), w = off > reach ? reach / off : 1; top += v * w; under += w; }
    const next = top / under, moved = Math.abs(next - at); at = next; if (moved < 1e-12) break;
  }
  return at;
}
/** Each entrant against the field over rounds that not everyone took part in. rounds: [Map(name → value)]; returns Map(name → value), field average 0. */
export function acrossRounds(rounds, least = 1) {
  const names = [...new Set(rounds.flatMap(r => [...r.keys()]))].filter(n => rounds.filter(r => r.has(n)).length >= least); let level = new Map(names.map(n => [n, 0]));
  for (let turn = 0; turn < 25 && names.length; turn++) {
    const base = rounds.map(r => middle(names.filter(n => r.has(n)).map(n => r.get(n) - level.get(n)))), next = names.map(n => steady(rounds.flatMap((r, i) => (r.has(n) ? [r.get(n) - base[i]] : [])))), zero = sum(next) / names.length;
    const moved = Math.max(...next.map((v, i) => Math.abs(v - zero - level.get(names[i])))); level = new Map(names.map((n, i) => [n, next[i] - zero])); if (moved < 1e-7) break;
  }
  return level;
}
/**
 * Qualifying pace of every driver, % off the fastest, with the track's own improvement taken out: a car out in Q1 ran on a slower track than one in Q3.
 * The laps are read as driver + part of qualifying, so every part a driver ran counts. laps: [{driver, part, time}].
 * On a round it had not seen it was .12% off in 2025 and .23% in 2026, where the best lap alone was .27% and .30% off.
 */
export function qualifyingPace(laps) {
  const best = new Map(); for (const l of laps) if (l.driver && l.time > 0) { const k = l.driver + '|' + l.part; if (!(best.get(k)?.time <= l.time)) best.set(k, l); }
  const low = Math.min(...[...best.values()].map(l => l.time)), list = [...best.values()].filter(l => l.time < low * 1.07).map(l => ({driver: l.driver, part: l.part, y: Math.log(l.time) * 100})); if (!list.length) return new Map();
  const by = key => { const m = new Map(); for (const l of list) m.set(l[key], [...(m.get(l[key]) || []), l]); return m; }, drivers = by('driver'), parts = by('part'), step = new Map([...parts.keys()].map(p => [p, 0])), pace = new Map([...drivers].map(([d, v]) => [d, sum(v.map(l => l.y)) / v.length]));
  for (let turn = 0; turn < 60; turn++) {
    let moved = 0; for (const [p, v] of parts) step.set(p, steady(v.map(l => l.y - pace.get(l.driver))));
    for (const [d, v] of drivers) { const next = sum(v.map(l => l.y - step.get(l.part))) / v.length; moved = Math.max(moved, Math.abs(next - pace.get(d))); pace.set(d, next); } if (moved < 1e-10) break;
  }
  const lead = Math.min(...pace.values()); return new Map([...pace].map(([d, v]) => [d, (Math.exp((v - lead) / 100) - 1) * 100]));
}
/**
 * How far each entrant moved against the field from the first round to the last: a line through its rounds, fitted together with each round's own level.
 * rounds: [{round, at: Map(name → value)}]. The average of the field is 0.
 */
export function movement(rounds) {
  const names = [...new Set(rounds.flatMap(r => [...r.at.keys()]))].filter(n => rounds.filter(r => r.at.has(n)).length >= Math.max(3, rounds.length / 2)); if (rounds.length < 4 || names.length < 3) return new Map();
  const centre = sum(rounds.map(r => r.round)) / rounds.length; let line = new Map(names.map(n => [n, [0, 0]]));
  for (let turn = 0; turn < 60; turn++) {
    const base = rounds.map(r => middle(names.filter(n => r.at.has(n)).map(n => r.at.get(n) - line.get(n)[0] - line.get(n)[1] * (r.round - centre))));
    const next = names.map(n => {
      const p = rounds.flatMap((r, i) => (r.at.has(n) ? [[r.round - centre, r.at.get(n) - base[i]]] : [])); let w = p.map(() => 1), a = 0, b = 0;
      for (let i = 0; i < 10; i++) { const W = sum(w), mx = sum(p.map((q, j) => w[j] * q[0])) / W, my = sum(p.map((q, j) => w[j] * q[1])) / W, xx = sum(p.map((q, j) => w[j] * (q[0] - mx) ** 2)); b = xx > 1e-9 ? sum(p.map((q, j) => w[j] * (q[0] - mx) * (q[1] - my))) / xx : 0; a = my - b * mx; const off = p.map(q => Math.abs(q[1] - a - b * q[0])), s = Math.max(1.4826 * middle(off), 1e-6); w = off.map(o => Math.min(1, 1.345 * s / Math.max(o, 1e-9))); }
      return [a, b];
    });
    const za = sum(next.map(v => v[0])) / names.length, zb = sum(next.map(v => v[1])) / names.length, moved = Math.max(...next.map((v, i) => Math.abs(v[1] - zb - line.get(names[i])[1]))); line = new Map(names.map((n, i) => [n, [next[i][0] - za, next[i][1] - zb]])); if (moved < 1e-8) break;
  }
  const span = rounds.at(-1).round - rounds[0].round; return new Map([...line].map(([n, [, b]]) => [n, b * span]));
}
/**
 * Places gained says more of where a driver starts than of him: from P20 a finish is 6 places up on average, from P1 1.1 down. This is what is left of a classified finish once the
 * usual gain is taken away: from that slot, for someone who usually starts where he does, with that many cars out. Fitted on every classified finish since 2018. Season
 * totals agree between halves at .44, plain places gained at .30, and the link with the average grid slot goes from .42 to 0.
 * finishes: [{grid, position, usual (his average grid in his other races), out (cars not classified), cars}].
 */
export const placesOverUsual = finishes => sum(finishes.map(f => f.grid - f.position - (.083 + .521 * f.grid - .535 * f.usual + .992 * f.out * f.grid / f.cars - .1 * f.out)));
/** Races differ by more than their measured margins: how much a car's degradation really varies from race to race, in s per lap per lap. */
const VARIES = {team: .025, driver: .031};
/** The only car on a compound has nobody to be compared with: its difference is 0 by definition, with no margin, and says nothing. */
const ALONE = .0005;
export const STINT_LAPS = 20, STINT_SUM = STINT_LAPS * (STINT_LAPS - 1) / 2;
/**
 * Tyre degradation over the races given, from race-pace.js: seconds a lap lost for every lap on the set. races: [{wear, compounds, teamOf(driver, team)}].
 * Returns [{name, team, rate, off (against the field), margin (one standard error), laps, races}], lowest first.
 */
export function degradation(races, {by = 'team', grade = ''} = {}) {
  const found = new Map(), teams = new Map(); let top = 0, under = 0;
  for (const {wear, compounds, teamOf} of races) {
    const here = new Map(); for (const q of wear?.own || []) { if (grade && compounds?.[q.compound] !== grade) continue; top += wear.field[q.compound] * q.laps; under += q.laps; if (q.margin < ALONE) continue; const team = teamOf(q.driver, q.team), name = by === 'team' ? team : q.driver; teams.set(name, team); here.set(name, [...(here.get(name) || []), q]); }
    for (const [name, list] of here) { const w = list.map(q => 1 / q.margin ** 2), W = sum(w); found.set(name, [...(found.get(name) || []), {v: sum(list.map((q, i) => q.slope * w[i])) / W, m2: 1 / W, laps: sum(list.map(q => q.laps))}]); }
  }
  const least = Math.ceil(races.filter(r => r.wear).length / 5), rows = [...found].filter(([, v]) => v.length >= least).map(([name, v]) => {
    const w = v.map(q => 1 / (q.m2 + VARIES[by] ** 2)), W = sum(w); let at = sum(v.map((q, i) => q.v * w[i])) / W;
    for (let i = 0; i < 20; i++) { const k = v.map((q, j) => w[j] * Math.min(1, 1.2 / Math.max(Math.abs(q.v - at) * Math.sqrt(w[j]), 1e-9))); at = sum(v.map((q, j) => q.v * k[j])) / sum(k); }
    return {name, team: teams.get(name), off: at, margin: Math.sqrt(1 / W), laps: sum(v.map(q => q.laps)), races: v.length};
  });
  const all = sum(rows.map(r => r.laps)), zero = sum(rows.map(r => r.off * r.laps)) / all, field = top / under;
  return rows.map(r => ({...r, off: r.off - zero, rate: field + r.off - zero})).sort((a, b) => a.off - b.off);
}
/** Share of the race laps completed, %: a car running at the end counts in full, even lapped; one that stopped counts the laps it did, one that did not start none. */
export function lapsCompleted(rounds, own) {
  let done = 0, all = 0;
  for (const r of rounds) { const race = r.race || [], length = Math.max(0, ...race.map(x => x.laps || 0)); for (const x of race) { if (!length || !own(x)) continue; all += length; done += /^\d+$/.test(x.position_text || '') && !/retired/i.test(x.status || '') ? length : x.laps || 0; } }
  return all ? done / all * 100 : null;
}
