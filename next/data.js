// Data access. Published files are read first; anything that is not
// published is asked of this PC's compute service once the person has switched it on.
import {withShape, withShapes, shapeName} from '../lib/track-shape.mjs';
import {SERVED, opened} from '../lib/served.mjs';
import {lapAt} from '../lib/one-lap.mjs';
import {likeLaps} from '../lib/fill-gaps.mjs';
const read = async response => {
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  }
  return JSON.parse(new TextDecoder().decode(bytes));
};
const json = async response => opened(await read(response));
const files = new Map(), HASHED = /(^|\/)[a-f0-9]{24}\.json\.gz(\?as=\d+(&(lap|time)=[\d.]+)?)?$/;
const INDEX_LIFE = 60000;
/** One file under assets/data. Index files are read again after a minute, so a new publication shows up. */
/** A request that failed on the way (no answer, or an error of the server's own) is made twice more. A file that is not there is not: that is an answer. */
const lost = new Set(), pause = ms => new Promise(done => setTimeout(done, ms));
async function fetched(path, options, first) {
  for (let turn = 0; ; turn++) {
    let r = null, wrong; try { r = await ((turn === 0 && first) || fetch('assets/data/' + path, options)); } catch (error) { wrong = error; }
    if (r && (r.ok || (r.status < 500 && r.status !== 429))) { lost.delete(path); return r; }
    if (turn === 2) { lost.add(path); if (wrong) throw wrong; return r; }
    await pause(turn ? 1500 : 400);
  }
}
function file(path, {index = false} = {}) {
  const held = files.get(path);
  if (held?.pending) return held.promise;
  if (held && (held.retryAt ? Date.now() < held.retryAt : !index || Date.now() - held.at < INDEX_LIFE)) {
    // A season can touch more than 160 files. Keep its hot indexes without extending their expiry.
    files.delete(path);
    files.set(path, held);
    return held.promise;
  }
  // The page's head may have asked already (index.html). A file named by its content never changes, so a held copy is used as it is.
  const early = window.apexEarly?.[path]; if (early) delete window.apexEarly[path];
  const promise = fetched(path, {cache: HASHED.test(path) ? 'force-cache' : 'default'}, early).then(r => (r.ok ? json(r) : null));
  // Share a miss across the rounds of a season, then let a later visit retry.
  const entry = {promise, pending:true, at: Date.now()};
  promise.then(result => { entry.pending=false; entry.at=Date.now(); trimFiles(); if (result == null) entry.retryAt = Date.now() + 15000; }, () => {
    if (files.get(path) === entry) files.delete(path);
  });
  files.set(path, entry);
  function trimFiles(){
    if(files.size<=160)return;
    for(const [key,item] of files){
      if(item.pending || item===entry)continue;
      files.delete(key);
      if(files.size<=160)break;
    }
  }
  trimFiles();
  return promise;
}
/** A folder's list of published files: with a year, that season's part of it where the server cuts it (lib/index-slice.mjs); with an event's name, that event's lap telemetry. */
const index = (folder, year, part, gp) => file(folder + '/index.json' + (year ? '?year=' + year + (part ? '&part=' + part : '') + (gp ? '&gp=' + encodeURIComponent(gp) : '') : ''), {index: true}).catch(() => null);
/** A published file in the form the server makes for reading (lib/served.mjs), where it makes one; the whole file otherwise. */
const form = (name, ask = '') => name + (GZIP_NAME.test(name.split('/').at(-1)) ? '?as=' + SERVED + ask : '');
const compatible = (family, revision) => {
  const expected = {sourceRevision: window.APEX_SOURCE_VERSION, backendRevision: window.APEX_BACKEND_VERSION, measurementRevision: window.APEX_MEASUREMENT_VERSION}[family];
  return Boolean(revision) && (revision === expected || (window.APEX_SNAPSHOT_COMPATIBILITY?.[family] || []).includes(revision));
};
const RENDERED = /^\/api\/(performance(\/(trace-batch|pits|sprint))?|session)$/;
const GZIP_NAME = /^[a-f0-9]{24}\.json\.gz$/;

function keyOf(url) {
  const query = new URLSearchParams(url.search);
  for (const key of ['fresh', 'refresh', '_t', 't']) query.delete(key);
  if (url.pathname === '/api/session') for (const key of ['status', 'data_schema']) query.delete(key);
  query.sort();
  return url.pathname + '?' + query;
}

/** Where a request's published answer is, under assets/data, or null. */
async function locate(path) {
  const url = new URL(path, 'http://local'), key = keyOf(url), year = Number(url.searchParams.get('year'));
  if (url.pathname.startsWith('/api/season')) {
    const entry = (await index('season'))?.entries?.[url.pathname + '?year=' + year];
    const name = typeof entry === 'string' ? entry : entry?.file;
    return name ? 'season/' + name : null;
  }
  const part = url.pathname.endsWith('/trace-batch') ? 'speeds' : '', captures = await index('local-captures', year, part);
  const family = /^\/api\/(events|session)$/.test(url.pathname) ? 'sourceRevision' : /-corners$/.test(url.pathname) ? 'measurementRevision' : 'backendRevision';
  const capture = captures?.entries?.[key];
  if (capture && GZIP_NAME.test(capture.file || '') && compatible(family, capture[family] || captures[family])) return 'local-captures/' + capture.file;
  if (RENDERED.test(url.pathname)) {
    const rendered = await index('prerendered', year, part);
    const revision = url.pathname === '/api/session' ? rendered?.sourceRevision : rendered?.revision;
    const name = rendered?.entries?.[key];
    if (name && compatible(url.pathname === '/api/session' ? 'sourceRevision' : 'backendRevision', revision)) return 'prerendered/' + name;
  }
  // Race figures of the weekends never captured (scripts/build-past-performance.py).
  if (year === 2018 && url.pathname.startsWith('/api/performance') && !part) { const past = (await index('past-sessions'))?.[key]; if (past) return 'past-sessions/' + past; }
  if (url.pathname === '/api/events' && year >= 2014) return `events/${year}.json`;
  if (url.pathname === '/api/session') {
    const name = (await index('sessions'))?.[`${year}:${url.searchParams.get('gp')}:${url.searchParams.get('session')}`];
    if (name) return 'sessions/' + name;
    // Weekends never captured, from the public archive (scripts/build-past-sessions.mjs): these ship with the site, so anything published goes first.
    const asked = url.searchParams.get('session'), past = (await index('past-sessions'))?.[`${year}:${url.searchParams.get('gp')}:${{Q: 'Qualifying', R: 'Race'}[asked] || asked}`];
    if (past) return 'past-sessions/' + past;
  }
  return null;
}
/** The same request's answer among the other published files, for when the one listed first cannot be had. */
const elsewhere = async (path, at) => { const url = new URL(path, 'http://local'), year = Number(url.searchParams.get('year')); if (!at.startsWith('local-captures/') || !RENDERED.test(url.pathname)) return null; const rendered = await index('prerendered', year, url.pathname.endsWith('/trace-batch') ? 'speeds' : ''), name = rendered?.entries?.[keyOf(url)], session = url.pathname === '/api/session'; return name && compatible(session ? 'sourceRevision' : 'backendRevision', session ? rendered.sourceRevision : rendered.revision) ? file(form('prerendered/' + name)) : null; };
const published = async path => { const at = await locate(path); if (!at) return null; const own = await file(form(at)).catch(() => null); return own || elsewhere(path, at); };

export class NotPublished extends Error {}
const range = (a, b) => Array.from({length: b - a + 1}, (_, i) => a + i);
const pending = new Map();
export function api(path) {
  if (!pending.has(path)) {
    const request = (async () => {
      const saved = await published(path).catch(() => null);
      if (saved && saved.availability !== 'unavailable') return saved;
      await window.apexComputeReady;
      const origin = window.APEX_COMPUTE_ORIGIN;
      if (!origin) throw new NotPublished('Not published yet');
      const batch = path.length > 12000;
      const response = await fetch(origin + '/api/data' + (batch ? '' : '?' + new URLSearchParams({path})), batch
        ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({path})} : {signal: AbortSignal.timeout(180000)});
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : `Data unavailable (${response.status})`);
      return data;
    })();
    pending.set(path, request);
    request.catch(() => pending.delete(path));
    if (pending.size > 200) pending.delete(pending.keys().next().value);
  }
  return pending.get(path);
}
const query = values => new URLSearchParams(Object.entries(values).filter(([, v]) => v !== undefined && v !== null)).toString();

/** A season. The published file calls the 2024 team by its later name; that year it raced, and its sessions list it, as RB. */
/** A season before its first results: its calendar, line-ups and tests (assets/data/preseason/<year>.json, made by scripts/build-preseason.py), in the shape of a season file. */
const preseason = async year => {
  const s = year > 2026 ? await file(`preseason/${year}.json`).catch(() => null) : null; if (s?.year !== Number(year)) return null; let next = null;
  const rounds = s.rounds.map(r => { const ahead = Date.parse(r.sessions.at(-1).end || r.sessions.at(-1).start) > Date.now(); return {...r, status: ahead && !next ? (next = 'next') : 'upcoming'}; }); return {...s, rounds, preseason: true};
};
/** The season as it is published now, in one request where the server answers with it; elsewhere the index answers, and it is read the long way. */
async function current(year) {
  const value = await file(`season/index.json?year=${year}&as=${SERVED}`, {index: true}).catch(() => null);
  if (Array.isArray(value?.rounds)) return value;
  // The server returns the full manifest if this season has not been published.
  // Don't ask for that same manifest again on a public preseason visit.
  if (year > 2026 && value?.entries && !value.entries['/api/season?year=' + year]) {
    await window.apexComputeReady;
    if (!window.APEX_COMPUTE_ORIGIN && !window.APEX_LOCAL_MODE) return preseason(year);
  }
  return null;
}
export const season = async year => {
  const s = await current(year) || await api('/api/season?year=' + year).catch(async error => { const own = await preseason(year); if (!own) throw error; return own; });
  // The first weekend is published from its Friday on. Until its race there is no order, no average and no teammate tally: the season still has not begun, but what was run is known.
  if (year > 2026 && !s.preseason && !s.rounds.some(r => r.race?.length)) { const own = await preseason(year); if (own) return {...own, drivers: {...own.drivers, ...s.drivers}, rounds: own.rounds.map(r => { const x = s.rounds.find(q => q.round === r.round); return x ? {...r, sprint: x.sprint || [], qualifying: x.qualifying || []} : r; })}; }
  return Number(year) === 2024 && s?.teams?.rb ? {...s, teams: {...s.teams, rb: {...s.teams.rb, name: 'RB'}}} : s;
};
/** Whether a season not begun has had a session yet, of a test or of its first weekend: Telemetry and Laps have something to show from then on. */
export const running = async year => (await testing(year)).length > 0 || Boolean((await season(year).catch(() => null))?.rounds.some(r => Date.parse(r.sessions?.[0]?.end || r.sessions?.[0]?.start) < Date.now()));
/** Whether a season has a calendar and no results yet. */
export const notBegun = async year => year > 2026 && Boolean((await season(year).catch(() => null))?.preseason);
/** The next race weekend still to come, this season's or the next one's: {year, round, session}, session the next one to start. */
export async function comingUp(year) {
  for (const y of [year, year + 1]) { const s = await season(y).catch(() => null), r = s?.rounds.find(r => r.status !== 'done' && r.sessions?.some(x => Date.parse(x.start) > Date.now())); if (r) return {year: y, round: r, session: r.sessions.find(x => Date.parse(x.start) > Date.now()), season: s}; } return null;
}
/** Declared upgrades. The FIA has listed one race's document under another race as well (2024, 2026): the same words for the same round count once. */
export const upgrades = async year => {
  const listed = await api('/api/season/upgrades?year=' + year), seen = new Set(), same = x => JSON.stringify([x.round, x.team, x.component, x.reason, x.geometry, x.description].map(v => String(v ?? '').trim().toLowerCase()));
  return listed?.items ? {...listed, items: listed.items.filter(x => { const k = same(x); return !seen.has(k) && seen.add(k); })} : listed;
};
export const powerUnits = year => api('/api/season/power-units?year=' + year);
/** The calendar. Every page starts from it, so where the published one does not arrive the copy that ships with the site stands in. */
export const events = async year => (await api('/api/events?year=' + year).catch(async error => { const own = (year >= 2014 && await file(`events/${year}.json`).catch(() => null)) || (await preseason(year))?.rounds.map(r => ({round: r.round, name: r.name, location: r.locality, country: r.country, date: r.date, sessions: r.sessions.map(x => x.name), session_dates: Object.fromEntries(r.sessions.map(x => [x.name, x.start])), session_end_dates: Object.fromEntries(r.sessions.map(x => [x.name, x.end]))})); if (!own) throw error; return own; })).filter(event => !event.testing);
/** Where a circuit's profile and the calendars spell its place differently. */
const PLACES = [['Sakhir', 'Bahrain'], ['Catalunya', 'Barcelona', 'Montmeló'], ['Interlagos', 'São Paulo'], ['Hungaroring', 'Budapest'], ['Paul Ricard', 'Le Castellet'], ['Yas Marina Circuit', 'Yas Marina', 'Yas Island', 'Abu Dhabi'], ['Losail', 'Lusail'], ['Monte Carlo', 'Monaco'], ['Singapore', 'Marina Bay'], ['Miami', 'Miami Gardens'], ['Montreal', 'Montréal'], ['Spa-Francorchamps', 'Spa'], ['Algarve International Circuit', 'Portimão'], ['Nürburgring', 'Nürburg']];
const samePlace = (a, b) => a === b || PLACES.some(p => p.includes(a) && p.includes(b));
const trackList = async year => { const [list, shapes] = await Promise.all([file(`track-profiles/${year}.json?part=list`).catch(() => null), file(`circuit-shapes/${year}.json`).catch(() => null)]); return withShapes(list?.tracks, shapes?.tracks); };
/** Where a round's profile is: {year, name}. A round not profiled yet borrows the last one made at the same circuit: a race can keep its name and move, so
 *  from another season the place decides, not the name. */
async function profileAt(year, name, place, list = trackList) {
  // The results call one round the Brazilian Grand Prix, the calendar the São Paulo Grand Prix.
  const other = {'Brazilian Grand Prix': 'São Paulo Grand Prix', 'São Paulo Grand Prix': 'Brazilian Grand Prix'}[name];
  // A season that has not begun has no profiles of its own.
  for (let y = await notBegun(year) ? year - 1 : year; y >= 2018; y--) {
    const all = await list(y), own = [name, other].find(n => n && all[n] && (y === year || !place || samePlace(all[n].circuit, place))), at = own || (place && Object.keys(all).find(n => samePlace(all[n].circuit, place)));
    if (at) return {y, at, p: all[at]}; if (!place && y < year - 1) break;
  }
  return null;
}
const marked = (p, y, year) => (y === year ? p : {...p, borrowed: y});
/** One round's profile as the lists have it: its figures and its outline. From an earlier season it is marked with the year (borrowed). */
const previews = async y => (await file('circuit-previews/' + y + '.json').catch(() => null))?.tracks || trackList(y);
export async function trackProfile(year, name, place, preview = false) { const found = await profileAt(year, name, place, preview ? previews : trackList); return found && marked(found.p, found.y, year); }
/** The same with everything there is: every corner and straight, and the lap's speed and pedals along the outline. */
// The year's static profile already includes the full map, corners and pedal traces.
export async function trackDetail(year, name, place) {
  const found = await profileAt(year, name, place);
  if (!found) return null;
  const {p, y, at} = found;
  const [one, shape] = await Promise.all([p.map?.pedals || p.corners?.list ? {tracks: {[at]: p}} : file(`track-profiles/${y}.json?gp=${encodeURIComponent(at)}`).catch(() => null), file(`circuit-shapes/${y}/${shapeName(at)}.json`).catch(() => null)]);
  return one?.tracks?.[at] ? marked(withShape(one.tracks[at], shape), y, year) : null;
}
/** Every driver's style and car-free ratings in a season (scripts/build-driving-style.mjs). */
/** Teammates' qualifying and race pace gaps by season from 2007 on, {quali, race: [[year, a, b, gap %, margin]], codes}. */
export const teammatesBefore = () => file('driving-style/mates.json').catch(() => null);
/** Drivers' and teams' seasons of 1991 to 2017 (scripts/build-seasons-before.mjs). */
export const seasonsBefore = () => file('seasons-before.json').catch(() => null);
/** Every driver's career scores: over all seasons, or as they stood after the season `last`. */
export const careers = last => file(`driving-style/career${last ? '-' + last : ''}.json`).catch(() => null);
/** Teammates in every sprint qualifying since 2023: {year: [[round, a, b, how much slower b was, %]]}. */
export const sprintGaps = () => file('driving-style/sprint.json').catch(() => ({}));
/** null for a season without one. One that did not come through is an error: a chart must not show it as a season without figures. */
export const drivingStyle = async year => { const path = `driving-style/${year}.json`, got = await file(path); if (got == null && lost.has(path)) throw new TypeError('fetch failed'); return got; };
/** The same traits in slow and in fast corners apart. */
export const cornerStyle = year => file(`driving-style/corners-${year}.json`).catch(() => null);
export const seasonPace = year => file(`season-pace/${year}.json`).catch(() => null);
/** 10 m in under 1.1 s would take 1.7 g from rest: the first reading came too long after the car moved. */
const tooQuick = x => (x.marks?.['10'] ? x.marks['10'].seconds < 1.1 : x.marks?.['5']?.seconds < .75);
/** Start records, with the cars whose first packets were too far apart for the main file filled in from their telemetry. A race whose field launched later than
 *  lap 1 counts only that launch (whole), and a car that left well after the field is listed under late, without figures. */
export const startRecords = async () => {
  const [main, lap1] = await Promise.all([file('start-execution.json'), file('start-lap1.json').catch(() => null)]), races = (main?.races || []).map(r => ({...r}));
  for (const extra of lap1?.races || []) {
    const own = races.find(r => r.year === extra.year && r.event === extra.event && (r.session || 'Race') === extra.session); if (!own) { races.push({...extra}); continue; }
    if (extra.whole) { Object.assign(own, {standing: extra.standing, late: extra.late, pit: extra.pit, lap: extra.lap}); continue; } Object.assign(own, {late: extra.late, pit: extra.pit});
    const have = new Map((own.standing || []).map(x => [x.driver, x])); own.standing = [...new Set([...have.keys(), ...extra.standing.map(x => x.driver)])].map(code => { const a = have.get(code), b = extra.standing.find(x => x.driver === code); return a && b ? tooQuick(a) ? b : {...a, ...(b.said ? {said: b.said} : {}), marks: {...b.marks, ...a.marks}} : a || b; }).filter(x => !own.late?.some(y => y.driver === x.driver));
  }
  for (const r of races) { const quick = (r.standing || []).filter(tooQuick); if (quick.length) Object.assign(r, {unsure: quick.map(x => x.driver), standing: r.standing.filter(x => !quick.includes(x))}); }
  return races;
};
const racePath = (year, event) => '/api/session?' + query({year, gp: event.name, session: 'Race', round: event.round});
/** The season's prepared race pace, and the name of the laps file a race is published as now. */
export const racePaceFile = year => file(`race-pace/${year}.json`).catch(() => null);
export const raceSource = async (year, event) => (await locate(racePath(year, event)))?.split('/').at(-1) || null;
/** A race's laps as published (no compute service needed for past races). */
export const raceLaps = async (year, event) => { const path = racePath(year, event); return (await publishedOnly(path)) || (window.APEX_COMPUTE_ORIGIN ? api(path) : null); };
const ROUND = {
  Q: (year, e) => '/api/performance?' + query({year, gp: e.name, session: 'Q'}), R: (year, e) => '/api/performance?' + query({year, gp: e.name, session: 'R'}),
  S: (year, e) => '/api/performance/sprint?' + query({year, gp: e.name, session: 'S', round: e.round}), pits: (year, e) => '/api/performance/pits?' + query({year, gp: e.name, source: year >= 2027 ? 'openf1' : 'dhl-fallback-v2'}) + '&schema=3'
};
const nameOf = async path => (await locate(path))?.split('/').at(-1), aheadOf = (year, subject) => file(`cars-season/${year}${subject ? '-' + subject : ''}.json.gz`).catch(() => null);
/** A round's qualifying (Q), race (R), sprint (S) or pit stops (pits), whole as published. */
export const result = (year, event, kind) => api(ROUND[kind](year, event));
/** The same from the season's file made ahead (scripts/build-cars-season.mjs) while that is made from what is published now, or as published. */
export async function seasonResult(year, event, kind) { const held = (await aheadOf(year))?.rounds?.[event.round]?.[kind]; return held && held.file === await nameOf(ROUND[kind](year, event)) ? held.data : result(year, event, kind); }
/** A round's corner and straight speeds from the season's file, {domain, drivers}, or null where it does not have them for the qualifying published now. */
export async function seasonSpeeds(year, event, subject) { const held = (await aheadOf(year, subject))?.rounds?.[event.round]; return held && compatible('backendRevision', held.revision) && held.q === await nameOf(ROUND.Q(year, event)) ? held : null; }
export const publishedOnly = path => published(path).catch(() => null);

const SHORT = {'Qualifying': 'Q', 'Race': 'R'};
const TEST = /^Day \d+$/;
/** Pre-season tests, listed beside the race weekends. */
export async function testing(year) {
  if (year < 2018) return []; const s = await preseason(year); if (s) return (s.testing || []).filter(t => t.packs).map((t, i) => ({...t, round: 90 + i, testing: true}));
  return (await file('testing/index.json').catch(() => null))?.[year] || [];
}
async function testFile(name) {
  const renamed = (await file('testing/index.json'))?.files?.[name];
  return file(renamed ? 'local-telemetry/' + renamed : `testing/${encodeURIComponent(name)}.json.gz`);
}
// Speculation may only read published assets. Never start PC work or fetch
// the external telemetry archive for a link the reader may not follow.
export async function warmView(page, view, year, params) {
  if (page === 'how-it-works' || year > 2026) return;
  const jobs = [current(year)];
  if (page === 'drivers') {
    if (view === 'head-to-head') jobs.push(seasonPace(year), racePaceFile(year));
    if (!view || view === 'style') jobs.push(careers());
  }
  if (page === 'tracks') jobs.push(trackList(year));
  if (page === 'season' && view === 'weekend') jobs.push(aheadOf(year), racePaceFile(year), publishedOnly('/api/events?year=' + year));
  if (page === 'cars' && !['starts', 'upgrades'].includes(view)) {
    jobs.push(aheadOf(year), publishedOnly('/api/events?year=' + year), sessionIndexes(year));
    if (!view || view === 'corners') jobs.push(aheadOf(year, 'team'));
    if (!view || ['pace', 'tyres'].includes(view)) jobs.push(racePaceFile(year));
  }
  if (page === 'telemetry' || page === 'laps') {
    jobs.push(warmSession(year, params, page === 'laps'));
  }
  await Promise.allSettled(jobs);
}

export async function warmSession(year, params, latest) {
  const calendar = file('events/' + year + '.json');
  const [sessions, races] = await Promise.all([import('./sessions.js'), calendar, sessionIndexes(year), testing(year)]);
  if (!Array.isArray(races)) return;
  const data = {availability, testing, events: async () => races.filter(r => !r.testing)};
  const {event, name, open} = await sessions.pickSession({data, year, params}, {latest});
  if (!event.testing && open?.has(name)) await session(year, event, name, true);
}

export async function session(year, event, name, publishedOnly = false) {
  if (event.testing) {
    const pack = event.packs?.[name];
    if (!pack) throw new NotPublished('Not recorded');
    return testFile(pack);
  }
  const path = code => '/api/session?' + query({year, gp: event.name, session: code, round: event.round}), code = SHORT[name];
  if (!code) return publishedOnly ? published(path(name)) : api(path(name));
  // Qualifying and race laps are published twice: the long name has the full lap list, the short one the qualifying parts,
  // corner positions and speed traps. Matching laps are joined; neither file's times are changed.
  const [full, extra, result, review] = await Promise.all([published(path(name)).catch(() => null), published(path(code)).catch(() => null),
    published('/api/performance?' + query({year, gp: event.name, session: code})).catch(() => null), code === 'R' ? file('../../tyre-review.json').catch(() => null) : null]);
  if (publishedOnly) return;
  if (!full && !extra) return api(path(name));
  // Only driver and lap properties are enriched. Leave large read-only arrays shared.
  const base = full || extra, session = {...base, drivers: base.drivers.map(d => ({...d, laps: d.laps.map(l => ({...l}))}))}, other = full && extra ? new Map(extra.drivers.map(d => [d.code, new Map(d.laps.map(l => [l.lap, l]))])) : null;
  const traps = new Map();
  for (const team of result?.teams || []) {
    for (const lap of [...(team.laps || []), ...(team.telemetry_candidates || [])]) if (lap.speed_st) traps.set(lap.driver + ':' + lap.lap, lap.speed_st);
    for (const d of team.race_speed_drivers || []) if (d.race_speed_trap_max) traps.set(d.driver, d.race_speed_trap_max);
  }
  for (const d of session.drivers) {
    d.trap = traps.get(d.code);
    for (const lap of d.laps) {
      const twin = other?.get(d.code)?.get(lap.lap);
      if (twin && (twin.time === lap.time || Math.abs(twin.time - lap.time) < .01)) { lap.phase ||= twin.phase; for (const key of ['speed_st', 'track_status', 'accurate', 'lap_start_seconds', 'lap_end_seconds', 'date_start', 'neutralised']) lap[key] ??= twin[key]; }
      lap.speed_st ??= traps.get(d.code + ':' + lap.lap);
    }
  }
  if (!session.corners?.length && extra?.corners?.length) session.corners = extra.corners;
  session.compounds ||= extra?.compounds;
  const checked = review?.[`${year} ${event.name}`];
  if (checked) session.drivers = reviewedTyres(session.drivers, checked);
  return session;
}
/** Tyre sets corrected by the season's review (a few early races only). */
const reviewedTyres = (drivers, review) => drivers.map(driver => {
  const sets = review[driver.code]?.sets; if (!sets) return driver;
  return {...driver, laps: driver.laps.map(lap => {
    const i = sets.findLastIndex(([first]) => first <= lap.lap); if (i < 0) return lap;
    const [first, compound, age] = sets[i];
    return {...lap, stint: i + 1, compound, tyre_life: age === null ? null : age + lap.lap - first};
  })};
});
/** Which of a weekend's sessions are published (so a menu can mark the ones that need this PC). */
// Each resolved index is parsed once. Replacing a publication automatically
// drops its lookup, and a caller cannot mutate another weekend's session set.
const sessionsByIndex = new WeakMap();
function sessionLookup(list, captures) {
  if (!list) return null;
  if (sessionsByIndex.has(list)) return sessionsByIndex.get(list);
  const byEvent = new Map();
  for (const key of Object.keys(captures ? list.entries || {} : list)) {
    let id, name;
    if (captures) {
      if (!key.startsWith('/api/session?')) continue;
      const q = new URLSearchParams(key.slice(13)), code = q.get('session');
      id = Number(q.get('year')) + ':' + q.get('gp');
      name = {Q: 'Qualifying', R: 'Race'}[code] || code;
    } else {
      const sep = key.lastIndexOf(':');
      if (sep < 0) continue;
      id = key.slice(0, sep); name = key.slice(sep + 1);
    }
    if (!byEvent.has(id)) byEvent.set(id, new Set());
    byEvent.get(id).add(name);
  }
  sessionsByIndex.set(list, byEvent);
  return byEvent;
}
const sessionIndexes = year => Promise.all([index('local-captures', year), index('prerendered', year), index('sessions'), index('past-sessions')]);
export async function availability(year, event) {
  const lists = await sessionIndexes(year);
  const id = year + ':' + event.name, open = new Set();
  for (const i of [2, 3, 0, 1]) for (const n of sessionLookup(lists[i], i < 2)?.get(id) || []) open.add(n);
  return open;
}

/*
 * Lap telemetry of 2018 to 2025 is not published with the site: the public archive of TracingInsights (github.com/TracingInsights/<year>, Apache-2.0) has every
 * lap of every session, taken from F1's own timing feed, and lets any page read it.
 */
const ARCHIVE = 'https://raw.githubusercontent.com/TracingInsights/', archived = year => year >= 2018 && year <= 2025, kept = new Map();
async function fromArchive(year, ...at) {
  const url = ARCHIVE + [year, 'main', ...at].map(encodeURIComponent).join('/'); if (!kept.has(url)) { const asked = fetch(url).then(async r => (r.ok ? JSON.parse((await r.text()).replace(/\bNaN\b/g, 'null')) : null)); asked.catch(() => kept.delete(url)); kept.set(url, asked); if (kept.size > 60) kept.delete(kept.keys().next().value); } return kept.get(url);
}
/** One archived lap as the site reads laps, or null. */
async function archivedLap(year, name, sessionName, code, lap) {
  const t = (await fromArchive(year, name, sessionName, code, lap + '_tel.json').catch(() => null))?.tel; if (!t?.time?.length) return null; let far = 0;
  return t.time.map((v, i) => ({ElapsedSeconds: v, Distance: far = Math.max(far, t.distance[i] ?? far), Speed: t.speed[i], Throttle: t.throttle[i], Brake: t.brake[i] ? 100 : 0, RPM: t.rpm[i], nGear: t.gear[i], DRS: t.drs[i], X: t.x[i], Y: t.y[i]})).filter(p => Number.isFinite(p.ElapsedSeconds) && Number.isFinite(p.Speed));
}
/** The seasons with any lap telemetry published, as far as `year`'s own lists tell; null when this PC can work any of them out. */
export async function drawnYears(year, event) {
  await window.apexComputeReady; if (window.APEX_COMPUTE_ORIGIN) return null;
  const lists = await Promise.all(['local-telemetry', 'telemetry'].map(folder => index(folder, year, '', event?.name)));
  return new Set([...range(2018, 2025), ...lists.flatMap(list => list?.years || Object.keys(list?.entries || {}).map(key => Number(key.slice(0, 4))))]);
}
/** Asks for these laps' telemetry now ('ANT.14'), while the session itself is still on its way. */
export function expectTelemetry(year, event, sessionName, laps) {
  if (event.testing || TEST.test(sessionName)) return; const asked = [...new Set(laps)].map(x => x.split('.')).filter(([code, lap]) => code && /^\d+$/.test(lap || ''));
  if (archived(year)) { for (const [code, lap] of asked) void archivedLap(year, event.name, sessionName, code, Number(lap)).catch(() => null); return; }
  void index('local-telemetry', year, '', event.name).then(list => { for (const [code, lap] of asked) { const id = [year, event.name, sessionName, code].join(':'), name = list?.entries?.[id]; if (name && compatible('sourceRevision', list.entrySourceRevisions?.[id] || list.sourceRevision)) file(form('local-telemetry/' + name, '&lap=' + lap)).catch(() => null); } });
}
/** The weekend's sessions whose laps can be drawn: published lap telemetry, or anything once this PC works it out. */
export async function drawable(year, event) {
  await window.apexComputeReady; if (window.APEX_COMPUTE_ORIGIN || archived(year)) return availability(year, event);
  const start = `${year}:${event.name}:`, open = new Set();
  const lists = await Promise.all(['local-telemetry', 'telemetry'].map(folder => index(folder, year, '', event.name)));
  for (const list of lists) { for (const key of Object.keys(list?.entries || {})) if (key.startsWith(start)) open.add(key.slice(start.length).replace(/:[^:]*$/, '')); }
  return open;
}

/** A driver's published lap of this time: {lap, samples, corners}, or null. For a page that knows the lap by its time alone. */
export async function lapOfTime({year, name, sessionName, code, time}) {
  for (const folder of ['local-telemetry', 'telemetry']) {
    const list = await index(folder, year, '', name), identity = [year, name, sessionName, code].join(':'), at = list?.entries?.[identity];
    if (!at || !compatible('sourceRevision', list.entrySourceRevisions?.[identity] || list.sourceRevision)) continue;
    const pack = await file(form(`${folder}/${at}`, '&time=' + Number(time).toFixed(3))).catch(() => null), found = lapAt(pack, time); if (found) return {...structuredClone(found[1]), lap: Number(found[0]), like: async () => { const {laps = {}} = await file(form(`${folder}/${at}`)), near = likeLaps(Object.entries(laps).map(([n, l]) => ({lap: Number(n), time: l.samples?.at(-1)?.ElapsedSeconds})), Number(found[0]), time); return near.map(n => structuredClone(laps[n].samples)); }};
  }
  if (!archived(year)) return null;
  const list = await fromArchive(year, name, sessionName, code, 'laptimes.json').catch(() => null), i = list?.time?.findIndex(t => Math.abs(t - time) < .002) ?? -1, samples = i < 0 ? null : await archivedLap(year, name, sessionName, code, list.lap[i]); return samples && {source: 'TracingInsights', lap: list.lap[i], samples, like: async () => (await Promise.all(likeLaps(list.lap.map((n, j) => ({lap: n, time: Number(list.time[j])})), list.lap[i], time).map(n => archivedLap(year, name, sessionName, code, n).catch(() => null)))).filter(s => s?.length > 100)};
}
/** His laps of the weekend's other practice and qualifying sessions near this time, the latest session first, from two sessions at most. */
async function practiceLaps(year, event, sessionName, code, time, most) {
  const found = [], others = (event.sessions || []).filter(s => s !== sessionName && /^Practice|Qualifying|Shootout/.test(s)).reverse().slice(0, 2);
  for (const session of others) {
    if (found.length >= most) break; const id = [year, event.name, session, code].join(':'), left = most - found.length;
    if (archived(year)) { const list = await fromArchive(year, event.name, session, code, 'laptimes.json').catch(() => null); if (list) found.push(...await Promise.all(likeLaps(list.lap.map((n, i) => ({lap: n, time: Number(list.time[i])})), null, time, left).map(n => archivedLap(year, event.name, session, code, n).catch(() => null)))); continue; }
    for (const folder of ['local-telemetry', 'telemetry']) {
      const list = await index(folder, year, '', event.name), name = list?.entries?.[id]; if (!name || !compatible('sourceRevision', list.entrySourceRevisions?.[id] || list.sourceRevision)) continue;
      const {laps = {}} = await file(form(`${folder}/${name}`)).catch(() => null) || {}; found.push(...likeLaps(Object.entries(laps).map(([n, l]) => ({lap: Number(n), time: l.samples?.at(-1)?.ElapsedSeconds})), null, time, left).map(n => structuredClone(laps[n].samples))); break;
    }
  }
  return found.filter(s => s?.length > 100);
}
/** One lap's raw samples: {samples, corners, source, like}. like() gives the samples of his laps nearest to it in time, for a stretch where the car sent nothing; asked for only then. */
export async function telemetry({year, event, sessionName, data, driver, lap}) {
  if (event.testing || TEST.test(sessionName)) {
    const name = data.traces?.[driver.code], recorded = name && (await testFile(name))?.[lap.lap];
    if (!recorded) throw new NotPublished('No telemetry for this lap');
    const day = await testFile(name), read = ([start, rows]) => { let distance = 0; return rows.map(([ms, Speed, Throttle, Brake, RPM, nGear, DRS, X, Y], i) => {
      if (i) distance += Speed * (ms - rows[i - 1][0]) / 3600;
      return {ElapsedSeconds: ms / 1000, Timestamp: (start + ms) / 1000, Distance: distance, Speed, Throttle, Brake, RPM, nGear, DRS, X, Y};
    }); };
    return {source: 'FastF1', corners: data.corners, samples: read(recorded), like: async () => likeLaps(driver.laps || [], lap.lap, lap.time).filter(n => day[n]).map(n => read(day[n]))};
  }
  const identity = [year, event.name, sessionName, driver.code].join(':'), key = data.openf1_session_key, own = one => async () => (await Promise.all(likeLaps(driver.laps || [], lap.lap, lap.time).map(n => one(n).catch(() => null)))).filter(s => s?.length > 100);
  // With fewer than three laps like it here, his practice laps of the weekend join in, the latest session first: on 1,338 stretches of eight qualifyings of 2026 one other lap of his
  // comes to 3.20 km/h, with his final practice 2.69, and a full set of qualifying laps 2.67. Nothing waits for more laps: they count as soon as they are there.
  const like = one => async () => { const laps = await own(one)(); return laps.length < 3 ? [...laps, ...(await practiceLaps(year, event, sessionName, driver.code, lap.time, 4 - laps.length).catch(() => []))] : laps; };
  for (const folder of ['local-telemetry', 'telemetry']) {
    const list = await index(folder, year, '', event.name), name = list?.entries?.[identity];
    if (!name || !compatible('sourceRevision', list.entrySourceRevisions?.[identity] || list.sourceRevision)) continue;
    const pack = await file(form(`${folder}/${name}`, '&lap=' + lap.lap)).catch(() => null), found = pack?.laps?.[lap.lap];
    if (!found?.samples?.length || (key && pack.sessionKey && String(pack.sessionKey) !== String(key))) continue;
    if (lap.time > 0 && Math.abs(found.samples.at(-1).ElapsedSeconds - lap.time) > .005) continue;
    return {...structuredClone(found), like: like(async n => structuredClone((await file(form(`${folder}/${name}`, '&lap=' + n)))?.laps?.[n]?.samples))};
  }
  if (archived(year)) { const samples = await archivedLap(year, event.name, sessionName, driver.code, lap.lap); if (samples && !(lap.time > 0 && Math.abs(samples.at(-1).ElapsedSeconds - lap.time) > .005)) return {source: 'TracingInsights', corners: data.corners, samples, like: like(n => archivedLap(year, event.name, sessionName, driver.code, n))}; }
  await window.apexComputeReady;
  const origin = window.APEX_COMPUTE_ORIGIN;
  if (!origin) throw new NotPublished('No telemetry published for this lap');
  const next = driver.laps.find(item => item.lap === lap.lap + 1);
  const path = '/api/telemetry?' + query({year, gp: event.name, session: sessionName, round: event.round, driver: driver.code, lap: lap.lap, alignment: 3,
    driver_number: driver.number || undefined, session_key: key || undefined, lap_start_seconds: lap.lap_start_seconds, lap_end_seconds: lap.lap_end_seconds,
    lap_time: lap.time || undefined, ...(key && lap.date_start && lap.time ? {lap_start: lap.date_start, next_start: next?.date_start} : {}), ...(lap.out_lap ? {pit_out: 'true'} : {})});
  return api(path).then(raw=>({...structuredClone(raw),localOnly:true}));
}
