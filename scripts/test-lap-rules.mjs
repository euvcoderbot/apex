import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../lap-rules.js';

const R = globalThis.ApexLapRules;
const lap = extra => ({lap: 5, time: 90, in_lap: false, out_lap: false, deleted: false, accurate: true, track_status: '1', compound: 'SOFT',
  lap_start_seconds: 100, lap_end_seconds: 190, ...extra});

test('timed, completed and pit laps', () => {
  assert.equal(R.timed(lap()), true);
  for (const extra of [{in_lap: true}, {out_lap: true}, {deleted: true}, {time: null}, {time: 0}]) assert.equal(R.timed(lap(extra)), false, JSON.stringify(extra));
  assert.equal(R.completed(lap({deleted: true})), true, 'a deleted lap was still driven line to line');
  assert.equal(R.pit(lap({in_lap: true})), true);
});

test('flags: yellow is flagged but not neutralised; SC, VSC and red are both', () => {
  assert.deepEqual(['2', '4', '5', '6', '7', '1', ''].map(status => [R.flagged(lap({track_status: status})), R.neutralised(lap({track_status: status}))]),
    [[true, false], [true, true], [true, true], [true, true], [true, true], [false, false], [false, false]]);
  assert.equal(R.neutralised(lap({track_status: '1', neutralised: 'VSC'})), true);
});

test('comparable laps: accurate, slicks, no rain, exact boundaries; green is added only where a view asks for it', () => {
  assert.equal(R.comparable(lap()), true);
  assert.equal(R.comparable(lap({track_status: '2'})), true, 'a qualifying lap under a local yellow still counts');
  for (const extra of [{accurate: false}, {compound: 'INTERMEDIATE'}, {conditions: {rainfall: true}}, {lap_end_seconds: null}, {deleted: true}])
    assert.equal(R.comparable(lap(extra)), false, JSON.stringify(extra));
  assert.equal(R.dry('ultrasoft'), true);
  assert.deepEqual(R.DRY_COMPOUNDS, ['SOFT', 'MEDIUM', 'HARD', 'HYPERSOFT', 'ULTRASOFT', 'SUPERSOFT', 'SUPERHARD']);
});

test('performance.py records: rain must be known to be dry', () => {
  const record = extra => ({time: 90, start: 10, end: 100, rain: false, compound: 'SOFT', accurate: true, deleted: false, pit: false, ...extra});
  assert.equal(R.telemetryRecord(record()), true);
  for (const extra of [{rain: null}, {rain: true}, {pit: true}, {start: null}, {compound: 'WET'}]) assert.equal(R.telemetryRecord(record(extra)), false, JSON.stringify(extra));
});

test('the dry compounds match lap_rules.py, and views use the named rules instead of their own filters', () => {
  const python = readFileSync('lap_rules.py', 'utf8');
  for (const compound of R.DRY_COMPOUNDS) assert.match(python, new RegExp(`'${compound}'`));
  const handWritten = /Number\.isFinite\(l(?:ap)?\??\.time\) && l(?:ap)?\.time > 0 && !l(?:ap)?\.(?:in_lap|deleted)/;
  for (const file of ['session-laps.js', 'session-overview.js', 'season.js', 'race-cornering.js', 'corner-geometry.js', 'qualifying-telemetry.js'])
    assert.doesNotMatch(readFileSync(file, 'utf8'), handWritten, `${file} filters laps by hand`);
  const page = readFileSync('index.html', 'utf8');
  assert.ok(page.indexOf('lap-rules.js') > 0 && page.indexOf('lap-rules.js') < page.indexOf('session-state.js'), 'loaded before the views');
});

test('sprint qualifying bests: overall and per part, timed laps only, in classification order', () => {
  const session = {drivers: [
    {code: 'BBB', position: 2, laps: [lap({phase: 'Q1', time: 91}), lap({phase: 'Q2', time: 90.5}), lap({phase: 'Q2', time: 89, deleted: true})]},
    {code: 'AAA', position: 1, laps: [lap({phase: 'Q1', time: 90.8}), lap({phase: 'Q3', time: 90.1}), lap({phase: 'Q3', time: 70, out_lap: true})]},
    {code: 'DNS', position: null, laps: []}]};
  assert.deepEqual(R.partBests(session), [{code: 'AAA', position: 1, best: 90.1, q1: 90.8, q2: null, q3: 90.1},
    {code: 'BBB', position: 2, best: 90.5, q1: 91, q2: 90.5, q3: null}]);
  assert.match(readFileSync('season.js', 'utf8'), /summary\?\.sprintQualifying\?\.\[r\.round\]/);
  assert.match(readFileSync('scripts/build-season-pace.mjs', 'utf8'), /sprintQualifying\[e\.round\] = rows/);
});
