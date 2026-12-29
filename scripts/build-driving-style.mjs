#!/usr/bin/env node
// Every driver's season in two parts, worked out once and shipped with the site (assets/data/driving-style/<year>.json), like race pace.
//
// ratings: qualifying and race pace with the car taken out. Teammates share a car, so only their gaps are used: every pairing since 2007 is
//   read together, each driver-season being a career level plus that season's own difference (method in lib/driving-style.mjs). On pairings it had not
//   seen it was right to .17% in qualifying (.74 correlation), .19% in race pace (.66). His early seasons and the teams that chose him count too (careers, below). Places gained,
//   lap-to-lap consistency and tyre care were tried and left out: .05, .13 and .16 between halves of a season.
// style: how a driver takes a corner in qualifying, from the lap telemetry of his ten best laps within 3%, with the car taken out the same way: teammates' gaps in every
//   trait since 2018 are read together. What was tested for each, kept and left out: docs/season-figures.md.
//   Lap telemetry of 2018 to 2025 is the public archive of TracingInsights (github.com/TracingInsights/<year>, Apache-2.0), F1's own live timing feed.
//
// Usage: node scripts/build-driving-style.mjs [--data <folder with telemetry, season>] [--archive <folder with a clone a year>] 2026 [2025 ...]
//   --check writes nothing: it says whether the ratings shipped are of the race pace and results shipped, and stops with an error if not.
//   --fewer allows a season or its sprints to come out with fewer rounds, or a driver with fewer, than the file already there. Otherwise nothing is written then.
//   --pace-only makes the ratings again and keeps every style as its file has it. A year not named, or without its telemetry at hand, is read from the file already made for it, so a new season needs only its own.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {BANDS, BY_CORNER, carFree, carFreeTrait, pairings, partsGap, readLap, sessionStyle, TRAITS, traitPairs, goesWith} from '../lib/driving-style.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2), check = args.includes('--check'), paceOnly = check || args.includes('--pace-only'), fewer = args.includes('--fewer'), option = name => { const i = args.indexOf(name); return i < 0 ? null : path.resolve(args.splice(i, 2)[1]); }, own = path.join(root, 'assets/data'), data = option('--data') || own, archive = option('--archive'), bases = [...new Set([data, own])];
const read = file => JSON.parse(file.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(file)) : fs.readFileSync(file, 'utf8')), attempt = file => { try { return read(file); } catch { return null; } };
const listed = new Map(), indexes = folder => { if (!listed.has(folder)) listed.set(folder, bases.flatMap(base => { const list = attempt(path.join(base, folder, 'index.json')); return list ? [{dir: path.join(base, folder), entries: list.entries || {}}] : []; })); return listed.get(folder); };
const found = (folder, key) => { for (const {dir, entries} of indexes(folder)) { const e = entries[key], got = e && attempt(path.join(dir, typeof e === 'string' ? e : e.file)); if (got) return got; } return null; };
/** A round's names in the published files: the calendar can call a race one thing and the timing feed another. */
const named = new Map(); for (const {entries} of ['local-captures', 'prerendered'].flatMap(indexes)) for (const key of Object.keys(entries)) if (key.startsWith('/api/session?')) { const q = new URLSearchParams(key.slice(13)), k = q.get('year') + ':' + q.get('round'); if (q.get('gp')) named.set(k, (named.get(k) || new Set()).add(q.get('gp'))); }
/** Files are written together at the very end, so a run that stops half way changes nothing. */
const saved = [], lost = [], save = (name, value) => saved.push([name, JSON.stringify(value) + '\n']);
const years = args.map(Number).filter(Boolean), cut = (v, d) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);

const seasons = new Map(); for (let y = 2018; y <= Math.max(new Date().getFullYear(), ...years); y++) { const s = found('season', `/api/season?year=${y}`); if (s) seasons.set(y, s); }
const gaps = {quali: [], race: []}, clip = (v, m) => Math.max(-m, Math.min(m, v)), MOST = 1;
// A round's gap counts for 1% at most: more than that is a damaged car or a lap gone wrong, not the driver.
for (const [year, s] of seasons) {
  const byCode = Object.fromEntries(Object.entries(s.drivers).map(([id, d]) => [d.code, id])), pairs = (list, limit, into, round) => { const t = new Map(); for (const x of list) t.set(x.team, [...(t.get(x.team) || []), x]); for (const v of t.values()) if (v.length === 2) into.push({year, round, a: v[0].id, b: v[1].id, gap: clip(v[1].v - v[0].v, limit), sd: Math.hypot(v[0].sd, v[1].sd)}); };
  for (const r of s.rounds) {
    const teamOf = id => r.race?.find(x => x.driver === id)?.team || s.drivers[id]?.team, t = new Map(); for (const q of r.qualifying || []) t.set(teamOf(q.driver), [...(t.get(teamOf(q.driver)) || []), q]);
    for (const v of t.values()) if (v.length === 2) { const g = ['q1', 'q2', 'q3'].filter(k => v[0][k] > 0 && v[1][k] > 0).map(k => (v[1][k] / v[0][k] - 1) * 100); if (g.length) gaps.quali.push({year, round: r.round, a: v[0].driver, b: v[1].driver, gap: clip(partsGap(g), MOST)}); }
  }
  const pace = attempt(path.join(own, 'race-pace', year + '.json'))?.rounds || {};
  for (const [round, r] of Object.entries(pace)) {
    const fit = r.dry || r.all; if (!fit) continue;
    pairs(Object.entries(fit.drivers).map(([code, d]) => ({id: byCode[code] || code, team: d[0], v: d[1], sd: d[2]})), MOST, gaps.race, Number(round));
  }
}
/**
 * Sprint qualifying, 2023 on, counts as a qualifying of its own: sprint.json, {year: [[round, a, b, gap %]]}. A year is read again when its sessions are at hand (published,
 * or in the archive), and otherwise kept as it is. A part's best lap is left out when deleted or over 107% of the quickest: a lap driven to the pits says nothing.
 */
const sprintFile = path.join(own, 'driving-style', 'sprint.json'), sprints = attempt(sprintFile) || {};
for (const [year, s] of seasons) {
  if (year < 2023) continue; const list = [], byCode = Object.fromEntries(Object.entries(s.drivers).map(([id, d]) => [d.code, id])), top = archive && path.join(archive, String(year));
  for (const r of s.rounds) {
    const names = [...new Set([r.name, ...(named.get(year + ':' + r.round) || [])])], best = new Map(), team = new Map(), take = (id, part, time) => { if (!id || !(time > 0) || !/[123]$/.test(part || '')) return; const at = Number(String(part).at(-1)) - 1, own = best.get(id) || best.set(id, []).get(id); own[at] = Math.min(own[at] ?? Infinity, time); };
    for (const session of ['Sprint Qualifying', 'Sprint Shootout']) for (const n of names) {
      if (best.size || check) break; const got = found('local-captures', '/api/session?' + new URLSearchParams({gp: n, round: r.round, session, year}));
      if (got) for (const d of got.drivers || []) { const id = byCode[d.code]; team.set(id, r.race?.find(x => x.driver === id)?.team || r.sprint?.find(x => x.driver === id)?.team || s.drivers[id]?.team); for (const l of d.laps || []) if (!l.deleted) take(id, l.phase, l.time); }
      const folder = top && path.join(top, n, session); if (!best.size && folder && fs.existsSync(folder)) for (const code of fs.readdirSync(folder)) { const l = attempt(path.join(folder, code, 'laptimes.json')), id = byCode[code]; if (!l || !id) continue; team.set(id, l.team?.[0]); l.time.forEach((t, i) => { if (!l.del?.[i]) take(id, l.qs?.[i], t); }); }
    }
    if (!best.size) continue; const quick = [0, 1, 2].map(i => Math.min(...[...best.values()].map(v => v[i] ?? Infinity)) * 1.07), cars = new Map(); for (const id of best.keys()) cars.set(team.get(id), [...(cars.get(team.get(id)) || []), id]);
    for (const two of cars.values()) if (two.length === 2) { const [a, b] = two.sort(), g = [0, 1, 2].filter(i => best.get(a)[i] <= quick[i] && best.get(b)[i] <= quick[i]).map(i => (best.get(b)[i] / best.get(a)[i] - 1) * 100); if (g.length) list.push([r.round, a, b, cut(clip(partsGap(g), 3), 4)]); }
  }
  const had = sprints[year]?.length || 0; if (list.length < had && list.length) lost.push(`${year}: sprint qualifying of ${list.length} pairings, was ${had}`); if (list.length) sprints[year] = list; for (const [round, a, b, gap] of sprints[year] || []) gaps.quali.push({year, round, a, b, gap: clip(gap, MOST)});
}
save(sprintFile, sprints);
/** Teammates of 2007 to 2017 (scripts/build-teammate-history.mjs) tie together drivers who have not shared a team since. */
const before = attempt(path.join(own, 'driving-style', 'before.json')), paired = Object.fromEntries(Object.entries(gaps).map(([k, list]) => [k, [...pairings(list), ...(before?.[k] || []).map(([year, a, b, gap, margin]) => ({year, a, b, gap, margin}))]])), ratedTo = last => { const {enough, known} = careers(last); return Object.fromEntries(Object.entries(paired).map(([k, list]) => [k, carFree(list.filter(p => p.year <= last && enough(p)), {career: .3, known})])); }, rated = ratedTo(Infinity);
/**
 * What the ratings know of a driver besides his gaps to teammates. His first and second seasons, which cost about .15% and .08%; and how strong the teams were that chose him, as their share of the best
 * team's points over his races, from 1991. known: [team, first season, second season], for his career without the last two. enough: a pairing of six race weekends, or of over half of those run so far.
 */
function careers(last) {
  const past = attempt(path.join(own, 'seasons-before.json')) || {drivers: {}, constructors: {}}, strong = new Map(), raced = new Map(), together = new Map(), run = new Map(), START = 15, USUAL = .35;
  const add = (id, year, team, starts) => (raced.get(id) || raced.set(id, []).get(id)).push({year, team, starts});
  const share = (year, points) => { const most = Math.max(...Object.values(points)); for (const [t, v] of Object.entries(points)) strong.set(year + '|' + t, most > 0 ? v / most : 0); };
  const old = {}; for (const v of Object.values(past.constructors)) for (const [y, x] of Object.entries(v)) (old[y] ||= {})[x[0]] = x[3]; for (const [y, points] of Object.entries(old)) share(Number(y), points);
  for (const [id, d] of Object.entries(past.drivers)) for (const [y, x] of Object.entries(d.seasons)) add(id, Number(y), x[0], x[1]);
  for (const [year, s] of seasons) {
    if (year > last) break; const points = {}, starts = new Map(); let races = 0; for (const r of s.rounds) {
      for (const x of [...(r.race || []), ...(r.sprint || [])]) points[x.team] = (points[x.team] || 0) + (x.points || 0); if (!r.race?.length) continue; races++; const cars = new Map();
      for (const x of r.race) { const k = x.driver + '|' + x.team; starts.set(k, (starts.get(k) || 0) + 1); cars.set(x.team, [...(cars.get(x.team) || []), x.driver]); }
      for (const v of cars.values()) if (v.length === 2) { const k = year + '|' + v.sort().join('|'); together.set(k, (together.get(k) || 0) + 1); }
    } share(year, points); run.set(year, races); for (const [k, n] of starts) { const [id, team] = k.split('|'); add(id, year, team, n); }
  }
  const team = id => { let t = START * USUAL, n = START; for (const r of raced.get(id) || []) { t += r.starts * (strong.get(r.year + '|' + r.team) || 0); n += r.starts; } return t / n; };
  const before = (id, year) => (raced.get(id) || []).reduce((t, r) => t + (r.year < year ? r.starts : 0), 0);
  return {known: (id, year) => { const n = year ? before(id, year) : 99; return [team(id), Number(n < 3), Number(n >= 3 && n < 30)]; },
    enough: p => { if (!seasons.has(p.year)) return true; const n = together.get(p.year + '|' + [p.a, p.b].sort().join('|')) || 0; return n >= 6 || n > run.get(p.year) / 2; }};
}
/** The same pairings for the page's table of a driver's teammates. */
{ const codes = {...before?.codes}; for (const s of seasons.values()) for (const [id, d] of Object.entries(s.drivers)) codes[id] = d.code; save(path.join(own, 'driving-style', 'mates.json'), {codes, ...Object.fromEntries(['quali', 'race'].map(k => [k, paired[k].map(p => [p.year, p.a, p.b, cut(p.gap, 4), cut(p.margin, 4)]).sort((x, y) => x[0] - y[0])]))}); }
if (check) {
  const stale = saved.filter(([name, text]) => !fs.existsSync(name) || fs.readFileSync(name, 'utf8').replace(/\r\n/g, '\n') !== text).map(([name]) => path.basename(name));
  console.log(stale.length ? `Not of the race pace and results at hand: ${stale.join(', ')}. Run node scripts/build-driving-style.mjs --pace-only ${[...seasons.keys()].join(' ')}` : 'Ratings are of the race pace and results at hand.'); process.exit(stale.length ? 1 : 0);
}

/** Everyone's best laps of a session: Map(driver → laps), and who drove for whom. */
const best = laps => { const v = laps.filter(Boolean).sort((a, b) => a.time - b.time); return v.filter(l => l.time <= v[0].time * 1.03).slice(0, 10); }, SESSIONS = ['Qualifying', 'Sprint Qualifying', 'Sprint Shootout'], read_ = {kept: 0, deleted: 0, unknown: 0};
/** A deleted lap is not read: he was off the track. The timing says so from 2019 on. */
const counted = deleted => { read_[deleted ? 'deleted' : 'kept']++; return !deleted; };
function fromArchive(folder, byCode) {
  const laps = new Map(), team = new Map(); for (const code of fs.readdirSync(folder)) {
    const list = attempt(path.join(folder, code, 'laptimes.json')), id = byCode[code]; if (!list || !id) continue; const timed = list.lap.map((n, i) => [n, list.time[i], list.del?.[i] === true]).filter(q => Number.isFinite(q[1]) && counted(q[2])).sort((a, b) => a[1] - b[1]).slice(0, 10); if (!timed.length) continue;
    const got = best(timed.filter(q => q[1] <= timed[0][1] * 1.03).map(([n]) => { let t; try { t = JSON.parse(fs.readFileSync(path.join(folder, code, n + '_tel.json'), 'utf8').replace(/\bNaN\b/g, 'null')).tel; } catch { return null; } return readLap(t.time.map((v, i) => ({ElapsedSeconds: v, Distance: t.distance[i], Speed: t.speed[i], Throttle: t.throttle[i], Brake: t.brake[i] * 100, nGear: t.gear[i], RPM: t.rpm[i], X: t.x[i], Y: t.y[i]}))); }));
    if (got.length) { laps.set(id, got); team.set(id, list.team[0]); }
  } return {laps, team};
}
function fromPublished(year, r, s, session) {
  const names = [...new Set([...(named.get(year + ':' + r.round) || []), r.name])], laps = new Map(), team = new Map(), timing = names.reduce((had, n) => had || found('local-captures', '/api/session?' + new URLSearchParams({gp: n, round: r.round, session, year})), null), gone = new Map((timing?.drivers || []).map(d => [d.code, new Set((d.laps || []).filter(l => l.deleted).map(l => l.lap))]));
  for (const [id, d] of Object.entries(s.drivers)) { const pack = names.reduce((had, n) => had || found('local-telemetry', `${year}:${n}:${session}:${d.code}`) || found('telemetry', `${year}:${n}:${session}:${d.code}`), null), out = gone.get(d.code), got = pack && best(Object.entries(pack.laps || {}).filter(([n]) => counted(Boolean(out?.has(Number(n))))).map(([, l]) => readLap(l.samples))); if (got?.length) { laps.set(id, got); team.set(id, r.race?.find(x => x.driver === id)?.team || d.team); } } if (laps.size && !timing) read_.unknown++; return {laps, team};
}
const MAIN = [...TRAITS, ...BANDS], KEYS = [...MAIN, ...BY_CORNER], corners = year => path.join(own, 'driving-style', 'corners-' + year + '.json'), file = year => path.join(own, 'driving-style', year + '.json'), seen = new Map();
/** A season as its file already has it: for years not asked for, and for years asked for without their telemetry at hand. */
const already = year => { const had = attempt(file(year)), more = attempt(corners(year)); if (!had?.pairs) return; const gaps = (from, k) => { const i = from?.traits.indexOf(k) ?? -1; return i < 0 ? [] : from.pairs.map(p => (p[3][i] ? {year, a: p[0], b: p[1], rounds: p[2], gap: p[3][i][0], margin: p[3][i][1]} : null)).filter(Boolean); }; seen.set(year, {rounds: had.rounds, count: new Map(Object.entries(had.seen || Object.fromEntries(Object.entries(had.drivers).map(([id, d]) => [id, d.rounds || 0])))), pairs: Object.fromEntries(KEYS.map(k => [k, gaps(BY_CORNER.includes(k) ? more : had, k)]))}); };
for (const [year, s] of seasons) {
  if (paceOnly || !years.includes(year)) { already(year); continue; }
  const byCode = Object.fromEntries(Object.entries(s.drivers).map(([id, d]) => [d.code, id])), folder = archive && path.join(archive, String(year)), held = folder && fs.existsSync(folder), events = held ? fs.readdirSync(folder).filter(e => /Grand Prix$/.test(e)) : s.rounds, gapsOf = Object.fromEntries(KEYS.map(k => [k, []])), count = new Map(); let rounds = 0;
  for (const e of events) {
    const round = new Map(), who = new Set(); for (const session of SESSIONS) {
      if (held && !fs.existsSync(path.join(folder, e, session))) continue; const {laps, team} = held ? fromArchive(path.join(folder, e, session), byCode) : fromPublished(year, e, s, session), fastest = [...laps.values()].map(v => v[0].time).sort((a, b) => a - b), middle = fastest[fastest.length >> 1]; for (const [id, v] of laps) if (v[0].time > middle * 1.05) laps.delete(id); if (laps.size < 10) continue;
      const got = sessionStyle(laps); if (!got) continue; const cars = new Map(); for (const id of got.drivers.keys()) { who.add(id); cars.set(team.get(id), [...(cars.get(team.get(id)) || []), id]); }
      for (const two of cars.values()) if (two.length === 2) { const [a, b] = two.sort(), key = a + '|' + b; for (const k of KEYS) { const g = got.drivers.get(a)[k] - got.drivers.get(b)[k]; if (Number.isFinite(g)) { const at = key + '|' + k; round.set(at, [...(round.get(at) || []), g]); } } }
    }
    if (who.size) rounds++; for (const id of who) count.set(id, (count.get(id) || 0) + 1); for (const [key, v] of round) { const [a, b, k] = key.split('|'); gapsOf[k].push({year, a, b, gap: v.reduce((x, y) => x + y, 0) / v.length}); }
  }
  const was = attempt(file(year)); if (rounds && was) { if (rounds < was.rounds) lost.push(`${year}: ${rounds} rounds, was ${was.rounds}`); for (const [id, n] of Object.entries(was.seen || {})) if ((count.get(id) || 0) < n) lost.push(`${year}: ${id} in ${count.get(id) || 0} rounds, was ${n}`); }
  if (!rounds) already(year); else seen.set(year, {rounds, count, pairs: Object.fromEntries(KEYS.map(k => [k, traitPairs(gapsOf[k])]))}); console.log(`${year}: telemetry of ${rounds} rounds, ${read_.kept} timed laps, ${read_.deleted} deleted ones left out${read_.unknown ? `, ${read_.unknown} sessions without timing to say which` : ''}`); read_.kept = read_.deleted = read_.unknown = 0;
}
const styledTo = last => Object.fromEntries(KEYS.map(k => [k, carFreeTrait([...seen].filter(([y]) => y <= last).flatMap(([, q]) => q.pairs[k]))])), styled = styledTo(Infinity);

/** 50, in every season and over a career, is the average driver since 2018 by his career level: so a score means the same whichever season it is from. */
const zeroOf = (rated, last) => Object.fromEntries(Object.entries(rated).map(([k, r]) => { const here = new Set([...seen].filter(([y]) => y <= last).flatMap(([, q]) => [...q.count.keys()])), own = new Map(r.filter(x => here.has(x.driver)).map(x => [x.driver, x.career])); return [k, [...own.values()].reduce((t, v) => t + v, 0) / own.size]; })), zero = zeroOf(rated, Infinity);

for (const year of years) {
  const s = seasons.get(year); if (!s) throw Error('No season file for ' + year); const drivers = {}, own = id => (drivers[id] ||= {code: s.drivers[id]?.code, ratings: {}}), had = seen.get(year), digits = k => (k === 'revs' ? 1 : 4);
  for (const [k, r] of Object.entries(rated)) for (const x of r) if (x.year === year) own(x.driver).ratings[k] = [cut(x.level - zero[k], 4), cut(x.margin, 4)];
  const more = {}, styles = (keys, into) => { for (const [i, k] of keys.entries()) for (const x of styled[k]) if (x.year === year) into(x.driver, keys)[i] = [cut(x.value, digits(k)), cut(x.margin, digits(k))]; };
  styles(MAIN, (id, keys) => (own(id).style ||= keys.map(() => null))); styles(BY_CORNER, (id, keys) => (more[id] ||= keys.map(() => null)));
  if (had) for (const [id, n] of had.count) if (drivers[id]) drivers[id].rounds = n;
  const paired = keys => { const pairs = new Map(); if (had) keys.forEach((k, i) => { for (const p of had.pairs[k]) { const at = p.a + '|' + p.b, q = pairs.get(at) || [p.a, p.b, p.rounds, keys.map(() => null)]; q[2] = Math.max(q[2], p.rounds); q[3][i] = [cut(p.gap, digits(k)), cut(p.margin, digits(k))]; pairs.set(at, q); } }); return [...pairs.values()]; };
  // seen: everyone read in a session, also those with too few rounds beside anyone for a figure: careers count them.
  save(file(year), {year, traits: MAIN, rounds: had?.rounds || 0, seen: Object.fromEntries(had?.count || []), drivers, pairs: paired(MAIN)}); save(corners(year), {year, traits: BY_CORNER, drivers: more, pairs: paired(BY_CORNER)});
  console.log(`${year}: ${Object.keys(drivers).length} drivers, style of ${Object.values(drivers).filter(d => d.style).length} from ${had?.rounds || 0} rounds, ${(saved.at(-2)[1].length / 1024).toFixed(0)} KB`);
}
// Every driver over all his seasons, for the page that shows them all: career.json, and career-2025.json without the cars of 2026, as if that season had not been run. Rounds counts qualifyings read; teammates those behind his style.
for (const last of [Infinity, 2025]) {
  const whole = last === Infinity, rated_ = whole ? rated : ratedTo(last), styled_ = whole ? styled : styledTo(last), zero_ = whole ? zero : zeroOf(rated_, last), named = whole ? '' : '-' + last;
  const people = {}, digits = k => (k === 'revs' ? 1 : 4); for (const [year, s] of seasons) { if (year > last) break; const had = seen.get(year); for (const [id, n] of had?.count || []) { const d = (people[id] ||= {seasons: [], rounds: 0, mates: new Set(), ratings: {}, style: MAIN.map(() => null)}); Object.assign(d, {code: s.drivers[id]?.code, name: s.drivers[id]?.name || [s.drivers[id]?.given_name, s.drivers[id]?.family_name].filter(Boolean).join(' '), number: s.drivers[id]?.number, team: s.drivers[id]?.team}); d.seasons.push(year); d.rounds += n; } for (const p of had?.pairs.corner || []) { people[p.a]?.mates.add(p.b); people[p.b]?.mates.add(p.a); } }
  for (const [k, r] of Object.entries(rated_)) { const own = new Map(r.filter(x => people[x.driver]).map(x => [x.driver, x])); for (const [id, x] of own) people[id].ratings[k] = [cut(x.career - zero_[k], 4), cut(x.sure, 4)]; } for (const [i, k] of MAIN.entries()) for (const x of styled_[k]) if (people[x.driver]) people[x.driver].style[i] = [cut(x.career, digits(k)), cut(x.sure, digits(k))];
  const slowFast = {}; for (const [i, k] of BY_CORNER.entries()) for (const x of styled_[k]) if (people[x.driver]) (slowFast[x.driver] ||= BY_CORNER.map(() => null))[i] = [cut(x.career, 4), cut(x.sure, 4)]; save(path.join(own, 'driving-style', `corners-career${named}.json`), {traits: BY_CORNER, drivers: slowFast});
  for (const d of Object.values(people)) { d.mates = d.mates.size; if (!d.mates) d.style = null; }
  // What a standard deviation more of each trait (in its own unit's direction) goes with in qualifying and race pace, % of a lap, + is quicker: teammates of a season, six weekends together or more.
  const pays = {}; for (const [i, k] of MAIN.entries()) {
    const v = Object.values(people).filter(d => d.style?.[i] && d.rounds >= 5).map(d => d.style[i][0]), m = v.reduce((a, b) => a + b, 0) / v.length, sd = Math.sqrt(v.reduce((t, x) => t + (x - m) ** 2, 0) / (v.length - 1));
    const against = kind => goesWith([...seen].filter(([y]) => y <= last).flatMap(([, q]) => q.pairs[k].filter(p => p.rounds >= 6).map(p => { const g = paired[kind].find(x => x.year === p.year && ((x.a === p.a && x.b === p.b) || (x.a === p.b && x.b === p.a))); return {a: p.a, b: p.b, x: p.gap / sd, y: g ? (g.a === p.a ? g.gap : -g.gap) : NaN}; })))?.map(x => cut(x, 4)) || null;
    pays[k] = [against('quali'), against('race')];
  }
  const at = path.join(own, 'driving-style', `career${named}.json`); save(at, {traits: MAIN, pays, first: Math.min(...seen.keys()), last: Math.min(last, Math.max(...seen.keys())), drivers: people}); console.log(`career${named}: ${Object.keys(people).length} drivers, ${(saved.at(-1)[1].length / 1024).toFixed(0)} KB`);
}
if (lost.length && !fewer) { console.error(`Nothing written, as less was read than the files already hold (--fewer allows it):\n  ${lost.join('\n  ')}`); process.exit(1); }
fs.mkdirSync(path.join(own, 'driving-style'), {recursive: true}); for (const [name, text] of saved) fs.writeFileSync(name, text);
