// Code paths retired in the December 2026 audit stay retired, and the shared replacements stay in use.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';

const read = file => readFileSync(file, 'utf8');

test('the smoothed "enhanced interpolation" mode is gone with its toggle and model', () => {
  assert.equal(existsSync('telemetry-model.js'), false);
  for (const file of ['alignment.js', 'session-charts.js', 'session-hover.js', 'index.html', 'telemetry-frame.html', 'scripts/sync-static.mjs'])
    assert.doesNotMatch(read(file), /enhancedInterpolationEnabled|TelemetryReconstruction|telemetry-model\.js|sampledEnhancedTrace|isReconstructedTelemetry/, file);
});

test('qualifying corners are measured once, with the current windows only', () => {
  for (const file of ['lib/qualifying-corner-loader.mjs', 'scripts/prepare-historical-corners.mjs'])
    assert.doesNotMatch(read(file), /cornerWindowMode:'legacy'|legacyTraces/, file);
  assert.doesNotMatch(read('car-performance.js'), /cornerLegacyMeasurements|legacyObservations/);
});

test('no listeners for controls that no longer exist, and no unused helpers', () => {
  const page = read('index.html'), cars = read('car-performance.js');
  for (const id of ['performanceEvent', 'performanceScope', 'performanceEventField']) {
    assert.doesNotMatch(page, new RegExp(`id="${id}"`));
    assert.doesNotMatch(cars, new RegExp(`\\$\\('${id}'\\)`));
  }
  assert.doesNotMatch(read('live.js'), /const tyreBadge/);
  assert.doesNotMatch(read('performance-identity.js'), /function gpFlagMarkup/);
  assert.doesNotMatch(read('season.js'), /function railRow/);
  assert.doesNotMatch(read('session-corners.js'), /function miniSectorBounds/);
  assert.doesNotMatch(read('session-state.js'), /function tyreImageMarkup/);
});

test('Live uses the site tyre colours, and its lap-history chart and current-lap view are retired', () => {
  const live = read('live.js');
  assert.doesNotMatch(live, /SOFT: \['S', '#/);
  assert.match(live, /ApexChartKit\.tyreColour/);
  // Compare (fastest laps) replaced the lap-history chart; the current-lap telemetry view went with the Telemetry tab.
  for (const retired of ['chartPlot', 'live-lap-history', 'traceDrivers', 'renderReadouts', 'data-live-workspace="telemetry"']) {
    assert.ok(!live.includes(retired), retired);
  }
});
