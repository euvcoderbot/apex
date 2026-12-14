#!/usr/bin/env node
// Track profiles: each circuit as the fastest qualifying lap of the season drove it, for the season hub's Tracks section.
// Writes assets/data/track-profiles/<year>.json (one file per season; the page loads the chosen season's).
//
// Sources, all published or public:
//   - the qualifying telemetry in assets/data/telemetry (the season's fastest qualifying lap at each Grand Prix, any part);
//     for a season without it, .apex-cache/track-laps/<year>.json from scripts/export-quali-laps.py (OpenF1: the same
//     lap's samples, sector times and weather);
//   - that session's published data (assets/data/prerendered): the lap's sector times, the nominated Pirelli compounds,
//     track conditions at the time of the lap and the circuit key;
//   - MultiViewer's circuit API (the same source the session map uses): the numbered corners, the drawing rotation and
//     the time a pit stop costs (normal, under a virtual safety car and under a safety car). Where it has no corners
//     (Sepang, Madrid in 2026) the session view's documented fallback in corner-geometry.js is used, marked approximate.
//
// Per track: length, lap time, average and top speed, full throttle (share of lap time with throttle >= 98%), braking
// (share of lap time on the brake with the throttle closed; the brake channel also reads 104 with the throttle open,
// which is a flag, not the pedal), braking zones, gear changes; each numbered corner's apex speed (the lowest speed
// within its stretch of track) and gear, classed slow (< 120 km/h), medium (120-200) or fast (> 200, flat-out bends
// included); the three sectors (time, length, average speed); the straights (full throttle for at least 250 m); the FIA's
// own zones from the Race Director's circuit map (Straight Mode and Overtake in 2026, DRS before; see officialZones); and a
// map outline with the speed at each point.
// Usage: node scripts/build-track-profiles.mjs [year]
// Then: .venv/Scripts/python.exe scripts/fit-fia-track-outlines.py (adds the FIA's drawing of each track; this script
// rewrites the file without it, so run the fit after every rebuild).
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {atomicBytes,captureLock} from '../lib/atomic-json.mjs';
import {circuitCornerMarkers} from '../corner-geometry.js';
import {trackPedals} from '../lib/track-pedals.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = path.join(root, 'assets/data');
const captureData = process.env.APEX_TRACK_CAPTURE_DATA || data;
const year = Number(process.argv[2]) || new Date().getUTCFullYear();
const gpIndex = process.argv.indexOf('--gp');
const wanted = gpIndex === -1 ? null : process.argv[gpIndex + 1];
if (gpIndex !== -1 && !wanted) throw new Error('--gp requires a Grand Prix name');
const readGz = file => JSON.parse(zlib.gunzipSync(fs.readFileSync(file)));
// Telemetry from both published stores: assets/data/telemetry (prepared releases) and assets/data/local-telemetry (what the
// session scheduler exports after each weekend), so a track appears as soon as its qualifying is captured.
const folderPath = folder => path.join(folder.startsWith('local-') ? captureData : data, folder);
const readIndex = folder => { try { return JSON.parse(fs.readFileSync(path.join(folderPath(folder), 'index.json'), 'utf8')).entries || {}; } catch { return {}; } };
const fileOf = entry => (typeof entry === 'string' ? entry : entry?.file);
const telemetryFiles = new Map();
for (const folder of ['telemetry', 'local-telemetry']) for (const [key, entry] of Object.entries(readIndex(folder))) if (fileOf(entry)) telemetryFiles.set(key, path.join(folderPath(folder), fileOf(entry)));
const telemetry = {entries: Object.fromEntries(telemetryFiles)};
const prerendered = JSON.parse(fs.readFileSync(path.join(data, 'prerendered/index.json'), 'utf8'));
const captures = readIndex('local-captures');
const packs = new Map();
const pack = file => { if (!packs.has(file)) packs.set(file, readGz(file)); return packs.get(file); };

// The fastest qualifying lap at each Grand Prix.
const best = new Map();
for (const [key, file] of Object.entries(telemetry.entries)) {
  const [y, gp, session, driver] = key.split(':');
  if (Number(y) !== year || session !== 'Qualifying' || (wanted && gp !== wanted)) continue;
  for (const lap of Object.values(pack(file).laps || {})) {
    if (lap.driver !== driver || !(lap.samples?.length > 100) || lap.position_usable === false ||
        lap.samples.filter(p => Number.isFinite(p.X) && Number.isFinite(p.Y)).length < lap.samples.length * .9) continue;
    const t = lap.samples.at(-1).ElapsedSeconds;
    if (Number.isFinite(t) && t > 0 && !(best.get(gp)?.time <= t)) best.set(gp, {driver, lap: lap.lap, time: t, samples: lap.samples});
  }
}

// Seasons without published telemetry: the OpenF1 export (scripts/export-quali-laps.py) gives the lap and the session facts.
const exported = (() => {
  if (best.size || wanted) return null;
  try { return JSON.parse(fs.readFileSync(path.join(root, '.apex-cache/track-laps', `${year}.json`), 'utf8')).events; } catch { return null; }
})();
for (const [gp, e] of Object.entries(exported || {})) best.set(gp, {driver: e.driver, lap: e.lap, time: e.samples.at(-1).ElapsedSeconds, samples: e.samples});
function sessionFor(gp) {
  if (exported) return exported[gp]?.session || null;
  const match = k => k.startsWith('/api/session?') && k.includes(`year=${year}`) && k.includes('session=Qualifying') && new URLSearchParams(k.split('?')[1]).get('gp') === gp;
  const local = Object.keys(captures).find(match);
  if (local) return readGz(path.join(folderPath('local-captures'), fileOf(captures[local])));
  const key = Object.keys(prerendered.entries).find(match);
  return key ? readGz(path.join(data, 'prerendered', fileOf(prerendered.entries[key]))) : null;
}
const circuits = new Map();
async function circuit(key) {
  if (!circuits.has(key)) {
    circuits.set(key, fetch(`https://api.multiviewer.app/api/v1/circuits/${key}/${year}`, {headers: {'User-Agent': 'apex-data-track-build'}, signal: AbortSignal.timeout(12000)})
      .then(r => (r.ok ? r.json() : null)).catch(() => null));
  }
  return circuits.get(key);
}

// The FIA's own zones (data/fia-circuit-maps/<year>.json, scripts/fetch-fia-circuit-maps.py, from the Race Director's
// circuit map published before each event): Straight Mode zones and the Overtake detection / activation points in 2026,
// DRS detection / activation points before. This season's map for each Grand Prix, plus last season's for the same
// circuit where it was published with readable text.
const fiaMaps = Object.fromEntries([year, year - 1].map(y => {
  try { return [y, JSON.parse(fs.readFileSync(path.join(root, 'data/fia-circuit-maps', `${y}.json`), 'utf8'))]; } catch { return [y, null]; }
}));
const ascii = text => String(text || '').normalize('NFKD').replace(/[^\x20-\x7e]/g, '');
const eventKey = name => (ascii(name).toLowerCase().replace('grand prix', ' ').match(/[a-z]+/) || [''])[0];
// The same circuit last season: the same event with a centreline within 1%, else any event with exactly the same centreline
// (Barcelona was the Spanish Grand Prix in 2025). Maps published only as images give no length and are not matched.
function fiaCircuit(gp) {
  const now = fiaMaps[year]?.circuits?.find(c => eventKey(c.event) === eventKey(gp)) || null;
  const last = (fiaMaps[year - 1]?.circuits || []).filter(c => c.centreline_m && now?.centreline_m);
  const before = last.find(c => eventKey(c.event) === eventKey(now.event) && Math.abs(c.centreline_m / now.centreline_m - 1) < .01)
    || last.find(c => c.centreline_m === now.centreline_m) || null;
  return {now, before};
}
// A printed point ("50m after T14", "Exit T18", "12m after finish line") on the lap: the corner's marked position plus
// the offset, scaled from the FIA centreline to the lap's length. Entry, exit and apex points sit at the corner's marker
// (the map gives no corner extents). A point naming no corner on this lap, or worded loosely, stays unplaced (at: null).
function placePoint(p, marks, length, ratio) {
  if (!p) return null;
  let at = null;
  if (p.line) at = p.offset_m * ratio;
  else if (p.turn) { const m = marks.find(x => `${x.number}${x.letter}`.toUpperCase() === p.turn); if (m) at = m.distance + p.offset_m * ratio; }
  if (at != null) at = Math.round(((at % length) + length) % length);
  return {text: p.text, turn: p.turn || null, ...(p.at ? {ref: p.at} : {}), at};
}
function officialZones(gp, s, marks, length) {
  const {now, before} = fiaCircuit(gp);
  // The map gives each zone's start only. On this lap a zone is taken to run from its activation point to where the driver
  // first lifts (throttle under 95%) or brakes once flat out (activation often comes while still accelerating out of the
  // corner), and never past the next zone's activation point.
  // (A lift in the last 40 m is the driver backing off at the end of the run, not part of the lap.) Where the telemetry has a
  // gap (throttle reads over 100, the feed's placeholder, and the speed holds still), the zone stops at the gap: its length
  // is then a minimum ('data gap'), since the lift or braking is somewhere inside it.
  const gap = x => x.Throttle > 100;
  const braking = x => Number(x.Brake) > 0 && Number(x.Brake) !== 104 && !(x.Throttle >= 30);
  const lifts = s.filter(x => !gap(x) && x.Distance < length - 40 && (!(x.Throttle >= 95) || braking(x))).map(x => x.Distance);
  const flats = s.filter(x => !gap(x) && x.Throttle >= 95 && !braking(x)).map(x => x.Distance);
  // Only a gap of 100 m or more can hide a lift; shorter ones (a few lost samples) are stepped over.
  const gaps = [];
  for (let i = 0; i < s.length; i++) {
    if (!gap(s[i]) || (i && gap(s[i - 1]))) continue;
    let j = i; while (j + 1 < s.length && gap(s[j + 1])) j++;
    if ((s[Math.min(j + 1, s.length - 1)].Distance - s[i].Distance) >= 100) gaps.push(s[i].Distance);
  }
  const ahead = (from, d) => (d - from + length) % length;   // metres from `from` forward to `d`, round the lap
  const inside = (d, from, to) => (to >= from ? d >= from && d <= to : d >= from || d <= to);
  const top = (from, to) => { const xs = s.filter(x => !gap(x) && inside(x.Distance, from, to)).map(x => x.Speed).filter(Number.isFinite); return xs.length ? Math.round(Math.max(...xs)) : null; };
  const nearest = (from, ds, floor = 0) => ds.map(d => ahead(from, d)).filter(m => m > floor).reduce((a, b) => Math.min(a, b), Infinity);
  const runs = starts => starts.map(from => {
    if (from == null) return {};
    const flat = nearest(from, flats, -1);
    const lift = nearest(from, lifts, Math.max(50, flat));
    const hole = nearest(from, gaps);
    const next = nearest(from, starts.filter(d => d != null && d !== from));
    const metres = Math.min(lift, next, hole);
    if (!Number.isFinite(metres)) return {};
    const to = Math.round((from + metres) % length);
    return {to, length: Math.round(metres), top_speed: top(from, to), ends: metres === hole ? 'data gap' : metres === next ? 'next zone' : 'lift'};
  });
  const season = (c, y) => {
    if (!c) return null;
    const base = {year: y, event: c.event, source: c.source, centreline_m: c.centreline_m ?? null};
    if (c.image_only) return {...base, kind: null, readable: false, zones: []};
    const ratio = c.centreline_m ? length / c.centreline_m : 1, place = p => placePoint(p, marks, length, ratio);
    if (c.zone_kind === 'straight-mode') {
      const zones = (c.straight_mode || []).map(z => ({zone: z.zone, normal: place(z.normal), low: place(z.low)}));
      const extent = runs(zones.map(z => z.normal?.at ?? null));
      return {...base, kind: 'straight-mode', readable: true, zones: zones.map((z, k) => ({...z, ...extent[k]})),
        overtake: c.overtake ? {detection: place(c.overtake.detection), activation: place(c.overtake.activation)} : null};
    }
    if (c.drs) {
      const zones = c.drs.activation.map(p => ({number: p.number, ...place(p)}));
      const extent = runs(zones.map(z => z.at ?? null));
      return {...base, kind: 'drs', readable: true, zones: zones.map((z, k) => ({...z, ...extent[k]})),
        detection: c.drs.detection.map(p => ({number: p.number, ...place(p)}))};
    }
    return {...base, kind: c.zone_kind || null, readable: true, zones: []};
  };
  const out = season(now, year), previous = season(before, year - 1);
  if (!out && !previous) return null;
  return {...(out || {year, kind: null, readable: false, source: null, zones: []}), previous};
}

const round1 = v => Math.round(v * 10) / 10;
function profile(gp, lap, session, guide) {
  const s = lap.samples, time = lap.time, length = s.at(-1).Distance;
  let full = 0, brake = 0, zones = 0, changes = 0, onBrake = false;
  const braking = x => Number(x.Brake) > 0 && Number(x.Brake) !== 104 && !(x.Throttle >= 30);
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1], b = s[i], dt = b.ElapsedSeconds - a.ElapsedSeconds;
    if (!(dt > 0)) continue;
    if (a.Throttle >= 98) full += dt;
    if (braking(a)) { brake += dt; if (!onBrake) zones++; }
    onBrake = braking(a);
    if (Number.isFinite(a.nGear) && Number.isFinite(b.nGear) && a.nGear !== b.nGear) changes++;
  }
  const speeds = s.map(x => x.Speed).filter(Number.isFinite);
  // Numbered corners: the telemetry sample nearest each corner's marked position, then the lowest speed between the
  // midpoints to the neighbouring corners (at most 150 m either side).
  const corners = [];
  const nearestDistance = d => s.reduce((bi, p, i) => (Math.abs(p.Distance - d) < Math.abs(s[bi].Distance - d) ? i : bi), 0);
  let approximate = false;
  let marks = (guide?.corners || []).map(c => {
    const {x, y} = c.trackPosition || {};
    let at = 0, bestD = Infinity;
    s.forEach((p, i) => { const d = (p.X - x) ** 2 + (p.Y - y) ** 2; if (d < bestD) { bestD = d; at = i; } });
    return {number: c.number, letter: c.letter || '', at, distance: s[at].Distance};
  });
  if (!marks.length) {
    const origin = s[0].Distance, total = s.at(-1).Distance - origin;
    marks = circuitCornerMarkers({samples: s, corners: []}, {circuit_key: session?.circuit_key, location: session?.location, year, event: gp}).map(c => {
      const at = nearestDistance(origin + c.fraction * total);
      return {number: c.number, letter: c.letter || '', at, distance: s[at].Distance};
    });
    approximate = marks.length > 0;
  }
  marks.sort((m, n) => m.distance - n.distance);
  marks.forEach((m, k) => {
    const prev = marks[k - 1]?.distance ?? -Infinity, next = marks[k + 1]?.distance ?? Infinity;
    const from = Math.max(m.distance - 150, (prev + m.distance) / 2), to = Math.min(m.distance + 150, (m.distance + next) / 2);
    let low = null;
    for (const p of s) if (p.Distance >= from && p.Distance <= to && Number.isFinite(p.Speed) && (!low || p.Speed < low.Speed)) low = p;
    if (!low) return;
    const v = Math.round(low.Speed);
    corners.push({number: `${m.number}${m.letter}`, distance: Math.round(low.Distance), speed: v, gear: low.nGear ?? null,
      type: v < 120 ? 'slow' : v <= 200 ? 'medium' : 'fast'});
  });
  // Sectors from the lap's own sector times.
  const lapRow = session?.drivers?.find(d => d.code === lap.driver)?.laps?.find(l => Math.abs((l.time || 0) - time) < .02);
  const at = t => { const p = s.find(x => x.ElapsedSeconds >= t); return p ? p.Distance : length; };
  let sectors = null;
  if (lapRow?.s1 && lapRow?.s2) {
    const d1 = at(lapRow.s1), d2 = at(lapRow.s1 + lapRow.s2), times = [lapRow.s1, lapRow.s2, lapRow.s3 || time - lapRow.s1 - lapRow.s2];
    sectors = [[0, d1], [d1, d2], [d2, length]].map(([from, to], i) => ({from: Math.round(from), to: Math.round(to), time: Number(times[i].toFixed(3)),
      average_speed: round1((to - from) / times[i] * 3.6)}));
  }
  // Straights: full throttle for at least 250 m.
  const straights = [];
  let start = null;
  s.forEach((p, i) => {
    const flat = p.Throttle >= 98;
    if (flat && start == null) start = i;
    if ((!flat || i === s.length - 1) && start != null) {
      const a = s[start], b = s[flat ? i : i - 1], run = b.Distance - a.Distance;
      if (run >= 250) straights.push({from: Math.round(a.Distance), to: Math.round(b.Distance), length: Math.round(run),
        entry_speed: Math.round(a.Speed), top_speed: Math.round(Math.max(...s.slice(start, i + 1).map(x => x.Speed)))});
      start = null;
    }
  });
  const official = officialZones(gp, s, marks, length);
  // Map: a point about every 6 m (x, y, speed), in the circuit's own units: fine enough that the outline is smooth.
  const outline = [];
  let lastD = -Infinity;
  const outlineAt = [];
  for (const p of s) if (Number.isFinite(p.X) && Number.isFinite(p.Y) && p.Distance - lastD >= 6) { outline.push([Math.round(p.X), Math.round(p.Y), Math.round(p.Speed)]); outlineAt.push(p.Distance); lastD = p.Distance; }
  // Each official point and zone end also carries its index on the outline (i, i_to), so the map draws it where it is.
  const index = d => outlineAt.reduce((bi, x, i) => (Math.abs(x - d) < Math.abs(outlineAt[bi] - d) ? i : bi), 0);
  const indexAll = season => {
    if (!season) return;
    const mark = p => { if (p && p.at != null) p.i = index(p.at); };
    for (const z of season.zones || []) { mark(z.normal); mark(z.low); mark(z); if (z.to != null) z.i_to = index(z.to); }
    for (const p of season.detection || []) mark(p);
    if (season.overtake) { mark(season.overtake.detection); mark(season.overtake.activation); }
  };
  indexAll(official); indexAll(official?.previous);
  const cornerMarks = marks.map(m => ({number: `${m.number}${m.letter}`, x: Math.round(s[m.at].X), y: Math.round(s[m.at].Y)}));
  const count = type => corners.filter(c => c.type === type).length;
  return {
    driver: lap.driver, lap_time: Number(time.toFixed(3)), length: Math.round(length), average_speed: round1(length / time * 3.6),
    top_speed: Math.round(Math.max(...speeds)), minimum_speed: Math.round(Math.min(...speeds)),
    full_throttle: Number((full / time).toFixed(3)), braking: Number((brake / time).toFixed(3)), braking_zones: zones, gear_changes: changes,
    corners: {slow: count('slow'), medium: count('medium'), fast: count('fast'), total: corners.length, approximate, list: corners},
    sectors, straights, official, compounds: session?.compounds || null,
    conditions: lapRow?.conditions ? {air: lapRow.conditions.air_temperature, track: lapRow.conditions.track_temperature, rain: !!lapRow.conditions.rainfall} : null,
    pit_loss: guide?.pitLoss ? {normal: Number(guide.pitLoss.normal) || null, vsc: Number(guide.pitLoss.vsc) || null, sc: Number(guide.pitLoss.sc) || null} : null,
    circuit: guide?.circuitName || session?.location || null, rotation: guide?.rotation ?? session?.circuit_rotation ?? 0,
    map: {outline, corners: cornerMarks, pedals: trackPedals(s, outline)},
  };
}

const officialSummary = o => {
  const one = x => (!x ? '' : !x.readable ? `${x.year} FIA map image only` : `${x.year} ${x.kind || 'no'} zones ${x.zones.length} (${x.zones.filter(z => (z.normal || z).at != null).length} placed)`);
  return o ? [one(o), one(o.previous)].filter(Boolean).join(' · ') : 'no FIA map';
};
if (wanted && !best.has(wanted)) throw new Error('No recorded qualifying telemetry for ' + wanted);
const tracks = {};
for (const [gp, lap] of [...best].sort()) {
  const session = sessionFor(gp);
  const guide = session?.circuit_key ? await circuit(session.circuit_key) : null;
  tracks[gp] = profile(gp, lap, session, guide);
}
const file = path.join(data, 'track-profiles', year + '.json');
await captureLock(root, async () => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const previous = wanted && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).tracks : {};
  const out = {year, method: 'track-profile-v3', generated: new Date().toISOString().slice(0, 10), tracks: {...previous, ...tracks}};
  await atomicBytes(file, Buffer.from(JSON.stringify(out) + '\n'));
});
console.log(`${Object.keys(tracks).length} tracks, ${(fs.statSync(file).size / 1024).toFixed(0)} KB, ${exported ? 'from the exported laps (scripts/export-quali-laps.py)' : 'from the published telemetry'}`);
for (const [gp, t] of Object.entries(tracks)) console.log(gp.padEnd(26), t.circuit?.padEnd(28) || '', `${t.corners.total} corners`, JSON.stringify({s: t.corners.slow, m: t.corners.medium, f: t.corners.fast}), t.sectors ? 'sectors' : 'no sectors', `${t.straights.length} straights`, officialSummary(t.official), t.compounds?.join('') || '');
