import {test, expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {isolate} from './helpers.mjs';

// Live Compare shows Time gain/loss, as Session analysis does, from the two compared laps.
const race = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/live-race.json.gz', import.meta.url))));

function traces() {
  const base = race.trace;
  // Corners at the deepest speed dips; the second lap is 6% slower through the third of them.
  const dips = base.speed.map((v, i) => i > 2 && i < base.speed.length - 3 && v < base.speed[i - 2] && v <= base.speed[i + 2] && v < 200 ? i : -1).filter(i => i >= 0);
  const corners = dips.filter((i, k) => k === 0 || base.x[i] - base.x[dips[k - 1]] > 150).map((i, k) => ({number: k + 1, distance: base.x[i]}));
  const slow = corners[2].distance;
  const speed = base.speed.map((v, i) => Math.abs(base.x[i] - slow) < 140 ? v * .94 : v);
  const t = [0];
  for (let i = 1; i < base.x.length; i++) t.push(t[i - 1] + (base.x[i] - base.x[i - 1]) / (((speed[i] + speed[i - 1]) / 2) / 3.6));
  return {fast: {...base, corners}, slow: {...base, speed, t: t.map(v => +v.toFixed(3)), corners}, corner: corners[2].number, seconds: [base.t.at(-1), t.at(-1)]};
}

test('Live Compare explains where the time went between the compared laps', async ({page}, testInfo) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({width: 1440, height: 1000});
  await isolate(page);
  await page.addInitScript(() => { window.APEX_LOCAL_MODE = true; });
  const {fast, slow, corner, seconds} = traces();
  const lapFor = (number, s) => ({lap: 20, seconds: s, time: `1:${(s - 60).toFixed(3).padStart(6, '0')}`, push: true, fastest: true, distance: 5450,
    sectors: [{seconds: s / 3}, {seconds: s / 3}, {seconds: s / 3}]});
  const laps = {1: [lapFor('1', seconds[0])], 81: [lapFor('81', seconds[1])]};
  const source = {kind: 'replay', running: true, connected: true, path: '/static/x/', speed: 1, position: 3000, duration: 7000, laps: [[20, 2900]]};
  const state = {...race.state, drivers: race.state.drivers.map(d => d.number === '1' ? {...d, best: laps[1][0].time} : d.number === '81' ? {...d, best: laps[81][0].time} : {...d, best: null})};
  await page.addInitScript(p => { window.EventSource = class { constructor() { setTimeout(() => this.onmessage?.({data: p}), 20); } close() {} addEventListener() {} }; },
    JSON.stringify({state, source}));
  await page.route('**/api/live/status*', r => r.fulfill({json: {source, auth: {available: true}, replays: []}}));
  await page.route('**/api/live/laps', r => r.fulfill({json: laps}));
  await page.route('**/api/live/outline', r => r.fulfill({json: race.outline}));
  await page.route('**/api/live/backfill', r => r.fulfill({json: {running: false}}));
  await page.route('**/api/live/lap?*', r => {
    const driver = new URL(r.request().url()).searchParams.get('driver');
    return r.fulfill({json: {...(driver === '1' ? fast : slow), driver, ...laps[driver][0]}});
  });
  await page.goto('/apex/classic/');
  await page.locator('#liveViewButton').click();
  await page.getByRole('button', {name: 'Compare', exact: true}).click();
  for (const code of ['NOR', 'PIA']) await page.locator('[data-live="chartDrivers"] button', {hasText: code}).click();
  const frame = page.frameLocator('iframe.live-telemetry-frame');
  const summary = frame.locator('#timeSummary');
  await expect(summary.locator('.time-summary-disclosure > summary')).toHaveText(/^Time gain\/loss.*Corners [^·]+· Straights /, {timeout: 20000});
  const worst = summary.locator('.is-loss [data-inspect-zone]').first();
  await expect(worst).toContainText(`T${corner}`);
  await expect(summary.locator('.is-loss .time-summary-why').first()).toContainText('slower at the slowest point');
  await worst.click();
  await expect(frame.locator('#traceZoomReadout')).not.toHaveText('Full lap');
  await page.locator('[data-live="compareCharts"]').screenshot({path: testInfo.outputPath('live-where-time-went.png')});
  expect(errors).toEqual([]);
});

test('a new fastest lap is offered for comparison, and Follow top two keeps the two fastest compared', async ({page}, testInfo) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({width: 1440, height: 1000});
  await isolate(page);
  await page.addInitScript(() => { window.APEX_LOCAL_MODE = true; });
  const lap = (s, n = 20) => ({lap: n, seconds: s, time: `1:${(s - 60).toFixed(3).padStart(6, '0')}`, push: true, fastest: true, distance: 5450, sectors: [{seconds: s / 3}, {seconds: s / 3}, {seconds: s / 3}]});
  let laps = {1: [lap(94.2)], 81: [lap(94.5)], 3: [lap(95.1)]};
  const source = {kind: 'replay', running: true, connected: true, path: '/static/x/', speed: 1, position: 3000, duration: 7000, laps: [[20, 2900]]};
  // The stream keeps sending, as F1's does; the lap lists are fetched again every few seconds.
  await page.addInitScript(p => { window.EventSource = class { constructor() { this.timer = setInterval(() => this.onmessage?.({data: p}), 400); } close() { clearInterval(this.timer); } addEventListener() {} }; },
    JSON.stringify({state: race.state, source}));
  await page.route('**/api/live/status*', r => r.fulfill({json: {source, auth: {available: true}, replays: []}}));
  await page.route('**/api/live/laps', r => r.fulfill({json: laps}));
  await page.route('**/api/live/outline', r => r.fulfill({json: race.outline}));
  await page.route('**/api/live/backfill', r => r.fulfill({json: {running: false}}));
  await page.route('**/api/live/lap?*', r => r.fulfill({json: {...race.trace, driver: new URL(r.request().url()).searchParams.get('driver')}}));
  await page.goto('/apex/classic/');
  await page.locator('#liveViewButton').click();
  await page.getByRole('button', {name: 'Compare', exact: true}).click();
  const chips = page.locator('[data-live="chartDrivers"] [aria-pressed="true"]');
  const compared = () => chips.locator('strong').allTextContents().then(names => names.sort());
  await expect(chips).toHaveCount(0);   // nothing picked by itself
  for (const code of ['NOR', 'PIA']) await page.locator('[data-live="chartDrivers"] button', {hasText: code}).click();
  await expect.poll(compared).toEqual(['NOR', 'PIA']);
  // VER goes fastest: offered, not forced.
  laps = {...laps, 3: [{...lap(95.1), fastest: false}, lap(93.9, 21)]};
  const offer = page.locator('[data-live="newBest"]');
  await expect(offer).toContainText('VER set the fastest lap', {timeout: 15000});
  await page.locator('.live-compare').screenshot({path: testInfo.outputPath('new-best.png'), clip: undefined});
  await offer.getByRole('button', {name: 'Compare VER'}).click();
  await expect(offer).toBeHidden();
  await expect(chips.locator('strong')).toContainText(['VER']);
  // Follow top two: the comparison becomes the two fastest and stays that way.
  const follow = page.getByRole('button', {name: 'Follow top two'});
  await follow.click();
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await expect(chips).toHaveCount(2);
  await expect.poll(compared).toEqual(['NOR', 'VER']);
  laps = {...laps, 81: [{...lap(94.5), fastest: false}, lap(93.8, 22)]};
  await expect.poll(compared, {timeout: 15000}).toEqual(['PIA', 'VER']);
  await expect(offer).toBeHidden();
  // Choosing by hand stops following.
  await page.locator('[data-live="chartDrivers"] button', {hasText: 'NOR'}).click();
  await expect(follow).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});

test('laps recorded live get their corners from the circuit guide, placed along the learned outline', async ({page}) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({width: 1440, height: 1000});
  await isolate(page);
  await page.addInitScript(() => { window.APEX_LOCAL_MODE = true; });
  // The recorded trace as the PC sends it: distance along the outline, no corners and no position track.
  const {corners, posX, posY, ...bare} = race.trace;
  const lap = (s, n) => ({lap: n, seconds: s, time: `1:${(s - 60).toFixed(3).padStart(6, '0')}`, push: true, fastest: true, distance: 5450, sectors: [{seconds: s / 3}, {seconds: s / 3}, {seconds: s / 3}]});
  const laps = {1: [lap(94.2, 20)], 81: [lap(94.5, 21)]};
  const source = {kind: 'replay', running: true, connected: true, path: '/static/x/', speed: 1, position: 3000, duration: 7000, laps: [[20, 2900]]};
  // Guide corners at outline points (a few metres off the line, as real corner positions are).
  const points = race.outline.points;
  const guide = {corners: [20, 45, 70, 100, 130, 160].map((index, k) => ({number: k + 1, trackPosition: {x: points[index][0] + 30, y: points[index][1] - 20}}))};
  await page.addInitScript(p => { window.EventSource = class { constructor() { this.timer = setInterval(() => this.onmessage?.({data: p}), 400); } close() { clearInterval(this.timer); } addEventListener() {} }; },
    JSON.stringify({state: race.state, source}));
  await page.route('**/api/live/status*', r => r.fulfill({json: {source, auth: {available: true}, replays: []}}));
  await page.route('**/api/live/laps', r => r.fulfill({json: laps}));
  await page.route('**/api/live/outline', r => r.fulfill({json: race.outline}));
  await page.route('**/api/live/backfill', r => r.fulfill({json: {running: false}}));
  await page.route('**/api/circuit-guide*', r => r.fulfill({json: guide}));
  await page.route('**/api/live/lap?*', r => r.fulfill({json: {...bare, driver: new URL(r.request().url()).searchParams.get('driver')}}));
  await page.goto('/apex/classic/');
  await page.locator('#liveViewButton').click();
  await page.getByRole('button', {name: 'Compare', exact: true}).click();
  await page.locator('[data-live="chartDrivers"] button', {hasText: 'NOR'}).click();
  await page.locator('[data-live="chartDrivers"] button', {hasText: 'PIA'}).click();
  const frame = page.frameLocator('iframe.live-telemetry-frame');
  await expect(frame.locator('canvas[data-chart="Speed trace"]')).toBeVisible({timeout: 20000});
  await expect.poll(() => frame.locator('body').evaluate(() => {
    const lap = loaded[0];
    return (lap?.cornerMarkers || []).filter(marker => Number.isFinite(marker.fraction)).length;
  }), {timeout: 15000}).toBe(6);
  await expect(frame.locator('body')).not.toContainText('Corner coordinates are unavailable');
  expect(errors).toEqual([]);
});
