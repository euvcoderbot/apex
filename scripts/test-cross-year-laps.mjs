// Session analysis keeps the laps on screen when the next session is the same circuit in another session or year.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const slice = (source, from, to) => source.slice(source.indexOf(from), source.indexOf(to));
const state = read('session-state.js'), loader = read('session-loader.js');

function sandbox() {
  const notes = [];
  const box = {
    loaded: [], telemetryCache: new Map(), lapColorOverrides: new Map(), hiddenTraceKeys: new Set(), realDrivers: new Map(),
    drivers: [], sessionYear: 2024, sessionCircuitKey: 39, sessionEventName: 'Italian Grand Prix', loadedSessionName: 'Qualifying',
    notify: (message, tone) => notes.push([message, tone]), notes,
  };
  vm.createContext(box);
  vm.runInContext(slice(state, 'function telemetryKey', 'function teamLogoMarkup'), box);
  vm.runInContext(slice(state, 'function getDriverColor', 'function shadeColour'), box);
  vm.runInContext(slice(loader, 'function carriedLaps', '// Main Session API Loader'), box);
  const ver = {code: 'VER', number: 1, name: 'Max Verstappen', team: 'Red Bull Racing', team_color: '#3671C6',
    laps: [{lap: 12, time: 80.1, s1: 26, s2: 27, s3: 27.1}, {lap: 14, time: 80.4, s1: 25.9, s2: 27.2, s3: 27.3}]};
  box.realDrivers.set('VER', ver);
  const lap = {code: 'VER', lap: 12, time: 80.1, real: ver.laps[0]};
  const pending = {code: 'VER', lap: 14, time: 80.4, real: ver.laps[1]};
  box.loaded.push(lap, pending);
  box.telemetryCache.set('VER:12', [{Distance: 0}, {Distance: 5793}]);  // lap 14's telemetry has not arrived
  box.lapColorOverrides.set('VER:12', '#ff0000');
  return box;
}

test('laps with telemetry carry into another year at the same circuit, keyed and named by their year', () => {
  const box = sandbox();
  const carried = box.carriedLaps({circuit_key: 39, event: 'Italian Grand Prix'}, 2025, 'Qualifying');
  assert.equal(carried.length, 1, 'a lap still loading is not kept: its session is about to go');
  const [{lap}] = carried;
  assert.equal(lap.origin.year, 2024);
  assert.equal(lap.origin.driver.team, 'Red Bull Racing');
  assert.deepEqual([...lap.origin.sectorBests.personal], [25.9, 27, 27.1]);
  assert.equal(box.telemetryKey(lap), '2024 Qualifying/VER:12');
  assert.equal(box.lapName(lap), 'VER 2024');

  // The new session loads: everything is cleared, then the kept lap is restored beside this year's VER lap 12.
  box.loaded = []; box.telemetryCache.clear(); box.lapColorOverrides.clear(); box.realDrivers.clear();
  box.restoreCarriedLaps(carried);
  box.loaded.push({code: 'VER', lap: 12, time: 79.8, real: {}});
  assert.deepEqual([...box.loaded.map(box.telemetryKey)], ['2024 Qualifying/VER:12', 'VER:12']);
  assert.equal(box.telemetryCache.get('2024 Qualifying/VER:12').length, 2);
  assert.equal(box.lapColorOverrides.get('2024 Qualifying/VER:12'), '#ff0000', 'a chosen colour stays with its lap');
  assert.equal(box.lapDriver(box.loaded[0]).name, 'Max Verstappen', "a kept lap keeps its own session's driver");
  assert.match(box.notes[0][0], /Kept 1 lap from 2024 Q/);
});

test('nothing carries to a different circuit, and a lap from the year being loaded is left to that session', () => {
  const box = sandbox();
  assert.equal(box.carriedLaps({circuit_key: 14, event: 'Italian Grand Prix'}, 2025, 'Qualifying').length, 0, 'circuit keys decide when both exist');
  assert.equal(box.carriedLaps({event: 'Belgian Grand Prix'}, 2025, 'Qualifying').length, 0);
  assert.equal(box.carriedLaps({event: 'Italian Grand Prix'}, 2025, 'Qualifying').length, 1, 'event name when a key is missing');
  assert.equal(box.carriedLaps({circuit_key: 39}, 2024, 'Qualifying').length, 0, 'the same session: its own laps are in it');

  // A kept 2023 lap stays when the next 2024 session loads; it is only dropped when 2023 itself is loaded.
  const old = {code: 'LEC', lap: 9, time: 80.9, real: {}, origin: {year: 2023, driver: {team_color: '#E8002D'}, sectorBests: {}}};
  box.loaded = [old]; box.telemetryCache.set('2023/LEC:9', [{Distance: 0}]);
  assert.equal(box.carriedLaps({circuit_key: 39}, 2024, 'Qualifying')[0].lap.origin, old.origin, 'its original year and driver are kept');
  assert.equal(box.carriedLaps({circuit_key: 39}, 2023, undefined).length, 0);
});

test('laps carry into another session of the same weekend, named by that session', () => {
  const box = sandbox();
  const carried = box.carriedLaps({circuit_key: 39, event: 'Italian Grand Prix'}, 2024, 'Practice 2');
  assert.equal(carried.length, 1);
  const [{lap}] = carried;
  assert.equal(lap.origin.session, 'Qualifying');
  box.loaded = []; box.telemetryCache.clear(); box.lapColorOverrides.clear();
  box.restoreCarriedLaps(carried);
  box.loadedSessionName = 'Practice 2';
  box.loaded.push({code: 'VER', lap: 12, time: 81.5, real: {}});
  assert.deepEqual([...box.loaded.map(box.telemetryKey)], ['2024 Qualifying/VER:12', 'VER:12'], 'the same lap number in two sessions stays apart');
  assert.equal(box.lapName(box.loaded[0]), 'VER Q');
  box.sessionYear = 2025;
  assert.equal(box.lapName(box.loaded[0]), 'VER 2024 Q', 'another year and another session: both are named');
  assert.match(box.notes[0][0], /Kept 1 lap from 2024 Q/);
});

test('a kept lap stays out of the shareable link and out of the current session\'s lap controls', () => {
  const corners = read('session-corners.js'), laps = read('session-laps.js');
  assert.match(corners, /loaded\.filter\(lap => !lap\.origin\)\.map\(lap => `\$\{lap\.code\}\.\$\{lap\.lap\}`\)/);
  assert.match(laps, /loaded\.filter\(x => x\.origin \|\| x\.code !== code\)/, 'deselecting a driver keeps their other-year laps');
  assert.equal((laps.match(/!item\.origin && item\.code === code/g) || []).length, 4);
});
