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


