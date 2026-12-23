#!/usr/bin/env node
// Every driver's and team's season from 1991 to 2017, for Season, By season: assets/data/seasons-before.json. Made once; those seasons do not change.
// Source: F1DB (github.com/f1db/f1db, CC BY 4.0). Driver ids are those of the site, matched by date of birth and surname with TracingInsights/RaceData's list.
// From 1991 every race counts towards the title, so points are the sum of what was scored. A figure means the same as in next/pages/seasons.js for 2018 on.
// Usage: node scripts/build-seasons-before.mjs <F1DB clone> <RaceData clone>
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const FIRST = 1991, LAST = 2017, [db, rd] = process.argv.slice(2), base = path.join(db, 'src/data'), out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../assets/data/seasons-before.json');
/** These files are plain lists of flat records, or one flat record. */
const value = t => { const v = t.trim().replace(/^"(.*)"$/, '$1'); return v === '' ? null : /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v; };
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }, list = file => read(file).split(/^- /m).slice(1).map(r => Object.fromEntries(r.split('\n').map(l => /^\s*(\w+):(.*)$/.exec(l)).filter(Boolean).map(m => [m[1], value(m[2])])));
const record = file => Object.fromEntries(read(file).split('\n').map(l => /^(\w+):(.*)$/.exec(l)).filter(Boolean).map(m => [m[1], value(m[2])]));
const seconds = t => (typeof t === 'number' ? t : /^[\d:.]+$/.test(t || '') ? String(t).split(':').reduce((a, b) => a * 60 + Number(b), 0) : NaN), finite = Number.isFinite, sum = v => v.reduce((a, b) => a + b, 0), mean = v => (v.length ? sum(v) / v.length : null), middle = v => { const s = v.filter(finite).sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null; };
const plain = t => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const cells = line => { const out = []; let cell = '', quoted = false; for (const c of line) { if (c === '"') quoted = !quoted; else if (c === ',' && !quoted) { out.push(cell); cell = ''; } else cell += c; } out.push(cell); return out; };
const [head, ...rows] = read(path.join(rd, 'data/drivers.csv')).trim().split(/\r?\n/).map(cells), at = k => head.indexOf(k), known = new Map(rows.map(r => [r[at('dob')] + plain(r[at('surname')]), r[at('driverRef')]]));
const people = new Map(), person = id => { if (!people.has(id)) { const d = record(path.join(base, 'drivers', id + '.yml')); people.set(id, {id: known.get(d.dateOfBirth + plain(d.lastName)) || id.replaceAll('-', '_'), name: d.name, family: d.lastName, code: d.abbreviation}); } return people.get(id); };
const teams = new Map(), team = id => { if (!teams.has(id)) teams.set(id, record(path.join(base, 'constructors', id + '.yml')).name || id); return teams.get(id); };
/** Teams that carried on under another name, by their latest. The rest stand alone. */
const LINE = {'toro-rosso': 'rb', minardi: 'rb', 'force-india': 'aston_martin', spyker: 'aston_martin', midland: 'aston_martin', jordan: 'aston_martin', renault: 'alpine', 'lotus-f1': 'alpine', benetton: 'alpine', sauber: 'audi', 'bmw-sauber': 'audi', brawn: 'mercedes', honda: 'mercedes', bar: 'mercedes', tyrrell: 'mercedes', jaguar: 'red_bull', stewart: 'red_bull', 'red-bull': 'red_bull', ligier: 'prost', footwork: 'arrows', 'lotus-racing': 'caterham', virgin: 'manor', marussia: 'manor'};
const COLOUR = {ferrari: '#dc0000', mclaren: '#ff8700', williams: '#1c5fc4', 'red-bull': '#1e41ff', mercedes: '#00d2be', sauber: '#9b0000', 'toro-rosso': '#469bff', renault: '#fff500', 'force-india': '#f596c8', haas: '#b6babd', 'lotus-f1': '#c9a44c', brawn: '#d6f04a', honda: '#cc1e1e', bar: '#c8102e', toyota: '#d8232a', 'bmw-sauber': '#4a7fd6', jordan: '#ffd800', benetton: '#2f8fd8', jaguar: '#0b7a4b', stewart: '#e8eef5', minardi: '#6f7681', tyrrell: '#2c55c9', arrows: '#ff6a13', footwork: '#e0e0e0', prost: '#2a4fb8', ligier: '#3b7de0', lotus: '#1f7a3f', caterham: '#1f7a3f', 'lotus-racing': '#1f7a3f', marussia: '#c8323c', virgin: '#c8323c', manor: '#2f6fe0', hrt: '#a5915f', midland: '#b0322b', spyker: '#ff7a1a', 'super-aguri': '#d9383a'};
const digits = (v, n) => (v === null || !finite(v) ? null : Number(v.toFixed(n))), drivers = {}, sides = {}, seasons = [];
for (let year = FIRST; year <= LAST; year++) {
  const folder = path.join(base, 'seasons', String(year)), races = fs.readdirSync(path.join(folder, 'races')).sort().map(r => { const f = n => list(path.join(folder, 'races', r, n + '.yml')); return {race: f('race-results'), quali: f('qualifying-results'), fast: f('fastest-laps')}; }).filter(r => r.race.length), table = list(path.join(folder, 'driver-standings.yml')), tops = list(path.join(folder, 'constructor-standings.yml')), started = x => !/^(DNS|DNQ|DNP|DNPQ|EX)$/.test(x.position), classified = x => finite(x.position);
  const offPole = (r, own) => { const mine = r.quali.filter(own); for (const k of ['q3', 'q2', 'q1', 'time']) { const v = mine.map(q => seconds(q[k])).filter(finite); if (v.length) return (Math.min(...v) / Math.min(...r.quali.map(q => seconds(q[k])).filter(finite)) - 1) * 100; } return null; };
  // The pole is the first place on the grid, as F1 counts it: a penalty after qualifying passes it on, and a car that then did not start keeps it.
  const row = (place, points, best, cars, quali, gaps, races, quick, poles) => ({races, place, points, share: best ? digits(points / best * 100, 1) : null, wins: cars.filter(x => x.position === 1).length, podiums: cars.filter(x => classified(x) && x.position < 4).length, poles, fastest: quick, quali: digits(mean(quali.filter(finite)), 2), gap: digits(middle(gaps), 3), finish: digits(mean(cars.filter(classified).map(x => x.position)), 2), out: cars.filter(x => /^(DNF|DSQ|NC)$/.test(x.position)).length});
  // Where the pole's car did not start at all, the grid has no first place: qualifying says whose it was.
  const pole = r => (r.race.find(x => x.gridPosition === 1) || r.race.find(x => x.driverId === r.quali.find(q => q.position === 1)?.driverId)); const count = races.length; seasons.push([year, count]);
  for (const id of new Set(races.flatMap(r => r.race.filter(started).map(x => x.driverId)))) {
    const own = races.map(r => [r, r.race.find(x => x.driverId === id && started(x))]).filter(x => x[1]), t = own.at(-1)[1].constructorId, st = table.find(x => x.driverId === id), mine = q => q.driverId === id, tally = [0, 0];
    for (const [r, x] of own) { const a = r.quali.find(mine)?.position, m = r.race.find(y => y.constructorId === x.constructorId && y.driverId !== id), b = m && r.quali.find(q => q.driverId === m.driverId)?.position; if (finite(a) && finite(b)) tally[a < b ? 0 : 1]++; }
    const d = person(id), v = row(st && finite(st.position) ? st.position : null, st?.points ?? sum(own.map(([, x]) => x.points || 0)), table[0].points, own.map(x => x[1]), races.map(r => r.quali.find(mine)?.position), races.map(r => offPole(r, mine)), own.length, races.filter(r => r.fast.find(x => x.position === 1)?.driverId === id).length, races.filter(r => pole(r)?.driverId === id).length);
    (drivers[d.id] ||= {name: d.name, family: d.family, code: d.code, seasons: {}}).seasons[year] = {team: t, ...v, tally};
  }
  for (const key of new Set(races.flatMap(r => r.race.filter(started).map(x => x.constructorId)))) {
    const own = x => x.constructorId === key, st = tops.filter(own).sort((a, b) => a.position - b.position)[0], cars = races.flatMap(r => r.race.filter(x => own(x) && started(x)));
    const v = row(st && finite(st.position) ? st.position : null, sum(tops.filter(own).map(x => x.points || 0)), tops[0].points, cars, races.flatMap(r => r.quali.filter(own).map(q => q.position)), races.map(r => offPole(r, own)), races.filter(r => r.race.some(x => own(x) && started(x))).length, races.filter(r => { const f = r.fast.find(x => x.position === 1); return f && own(f); }).length, races.filter(r => pole(r) && own(pole(r))).length);
    const line = LINE[key] || key.replaceAll('-', '_'), had = sides[line]?.[year]; if (!had || had.races < v.races) (sides[line] ||= {})[year] = {team: key, ...v};
  }
}
const FIELDS = ['races', 'place', 'points', 'share', 'wins', 'podiums', 'poles', 'fastest', 'quali', 'gap', 'finish', 'out'], pack = x => [x.team, ...FIELDS.map(k => x[k]), ...(x.tally || [])];
for (const [id, d] of Object.entries(drivers)) { d.seasons = Object.fromEntries(Object.entries(d.seasons).map(([y, x]) => [y, pack(x)])); d.starts = sum(Object.values(d.seasons).map(x => x[1])); if (!d.starts) delete drivers[id]; }
const names = Object.fromEntries([...new Set([...Object.values(drivers).flatMap(d => Object.values(d.seasons).map(x => x[0])), ...Object.values(sides).flatMap(s => Object.values(s).map(x => x.team))])].map(k => [k, [team(k), COLOUR[k] || '#8b8b93']]));
fs.writeFileSync(out, JSON.stringify({first: FIRST, last: LAST, source: 'F1DB, CC BY 4.0', fields: FIELDS, teams: names, drivers, constructors: Object.fromEntries(Object.entries(sides).map(([k, s]) => [k, Object.fromEntries(Object.entries(s).map(([y, x]) => [y, pack(x)]))]))}) + '\n');
const total = (id, k) => sum(Object.values(drivers[id].seasons).map(x => x[1 + FIELDS.indexOf(k)])); console.log(`${Object.keys(drivers).length} drivers, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
for (const id of ['michael_schumacher', 'hamilton', 'alonso', 'raikkonen', 'vettel', 'hakkinen']) console.log(id, 'starts', drivers[id]?.starts, ...['wins', 'podiums', 'poles', 'fastest'].map(k => k + ' ' + total(id, k)), Object.entries(drivers[id].seasons).map(([y, x]) => y.slice(2) + ':P' + x[2]).join(' '));
