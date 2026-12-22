// Live laid out with a 22-car race (e2e/fixtures/live-race.json.gz): every column fits and lines up, primary actions
// look like the rest of the site, and the page asks the PC for the replay list only where it shows it.
import {test, expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {isolate} from './helpers.mjs';

const race = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/live-race.json.gz', import.meta.url))));

async function openLive(page, theme, requests = [], {state = race.state, status = {}, calendar = null} = {}) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await isolate(page);
  if (calendar) await page.route('**/assets/data/events/*.json', route => route.fulfill({json: calendar}));
  await page.addInitScript(colours => { localStorage.setItem('apex-theme', colours); window.APEX_LOCAL_MODE = true; }, theme);
  const source = {kind: 'replay', running: true, connected: true, path: '/static/' + race.state.session.path, speed: 10,
    position: 3120, duration: 7400, laps: [[1, 300], [2, 396]]};
  // The PC service keeps its stream open; one that closed would show the page reconnecting.
  await page.addInitScript(payload => {
    window.EventSource = class {
      constructor() { this.timer = setInterval(() => this.onmessage?.({data: payload}), 1000); setTimeout(() => this.onmessage?.({data: payload}), 20); }
      close() { clearInterval(this.timer); }
      addEventListener() {}
    };
  }, JSON.stringify({state, source, telemetry: race.telemetry, current: race.current}));
  await page.route('**/api/live/status*', route => {
    requests.push(new URL(route.request().url()).search);
    return route.fulfill({json: {source, auth: {available: false}, replays: [], replay_archive: 'sign-in-required', ...status}});
  });
  await page.route('**/api/live/laps', route => route.fulfill({json: race.laps}));
  await page.route('**/api/live/outline', route => route.fulfill({json: race.outline}));
  await page.route('**/api/live/backfill', route => route.fulfill({json: {running: false}}));
  await page.goto('/apex/classic/');
  await page.locator('#liveViewButton').click();
  await expect(page.locator('#liveTiming tr[data-number="1"]')).toBeVisible();
  return errors;
}

for (const theme of ['dark', 'light']) test(`Live columns fit and line up at desktop width (${theme})`, async ({page}) => {
  await page.setViewportSize({width: 1440, height: 900});
  const errors = await openLive(page, theme);
  const live = page.locator('#liveTiming');

  // Connect is the site's primary button, filled with the action colour as Load session is, in both appearances.
  const connect = live.getByRole('button', {name: 'Connect', exact: true});
  await expect(connect).toHaveAttribute('data-ui-kind', 'primary');
  const fill = await connect.evaluate(node => [getComputedStyle(node).backgroundColor, getComputedStyle(node).color]);
  expect(fill[0]).not.toBe('rgba(0, 0, 0, 0)');
  expect(fill[0]).not.toBe(fill[1]);

  // The timing tower fits its card: no column, the pit states included, is cut off.
  const tower = live.locator('.live-tower .live-table-wrap');
  const overflow = await tower.evaluate(node => node.scrollWidth - node.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await expect(tower.locator('tr[data-number="18"] .live-pit')).toHaveText('Retired');
  await expect(tower.locator('tr[data-number="31"] .live-pit')).toHaveText('In pit');

  // The map is as tall as the circuit needs, and the wind arrow sits above the track.
  const map = live.locator('canvas[data-live="map"]');
  await expect.poll(() => map.evaluate(node => node.getBoundingClientRect().height)).toBeLessThan(400);

  // Strategy: tyres and stops beside the pace columns, every number aligned under its heading.
  await live.getByRole('button', {name: 'Race', exact: true}).click();
  const strategy = live.locator('.live-engineer-table');
  await expect(strategy.locator('thead th')).toHaveText(['P', 'Driver', 'Tyre', 'Stops', 'Recent pace', 'Gap per lap', 'Rejoin']);
  const misaligned = await strategy.evaluate(table => {
    const heads = [...table.tHead.rows[0].cells], row = table.tBodies[0].rows[0];
    return heads.map((th, i) => {
      const cell = row.cells[i], text = range => { const r = document.createRange(); r.selectNodeContents(range); return r.getBoundingClientRect(); };
      const [a, b] = [text(th), text(cell)];
      return th.classList.contains('num') ? Math.abs(a.right - b.right) : Math.abs(a.left - b.left);
    }).map((gap, i) => [i, Math.round(gap)]).filter(([i, gap]) => i > 1 && gap > 2);
  });
  expect(misaligned).toEqual([]);
  expect(errors).toEqual([]);
});

test('Live views share one row on a phone', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  const errors = await openLive(page, 'light');
  const views = page.locator('#liveTiming .live-workspace-nav > button');
  await expect(views).toHaveText(['Timing', 'Compare', 'Race']);
  const tops = await views.evaluateAll(buttons => buttons.map(button => Math.round(button.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  const fits = await views.evaluateAll(buttons => buttons.every(button => button.scrollWidth <= button.clientWidth + 1));
  expect(fits).toBe(true);
  const tower = page.locator('.live-tower .live-table-wrap');
  const driver = tower.locator('tr[data-number="1"] td:nth-child(2)');
  await expect(driver).toBeVisible();
  const start = await driver.evaluate(cell => cell.getBoundingClientRect().x);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await tower.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  await expect.poll(() => tower.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await expect.poll(() => driver.evaluate(cell => cell.getBoundingClientRect().x)).toBeCloseTo(start, 0);
  expect(errors).toEqual([]);
});

test('other pages poll the PC for the Live dot without the replay catalogue', async ({page}) => {
  test.setTimeout(60_000);
  await page.clock.install();
  const requests = [];
  await openLive(page, 'dark', requests);
  expect(requests.some(search => !search.includes('replays=0'))).toBe(true);
  await page.locator('[data-analysis-view]').first().click();
  requests.length = 0;
  await page.clock.runFor(31_000);
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.every(search => search.includes('replays=0'))).toBe(true);
});

test('the compute pop-up keeps its actions apart', async ({page}) => {
  await page.setViewportSize({width: 1024, height: 700});
  await page.route('**/config.js*', route => route.fulfill({contentType: 'text/javascript',
    body: 'window.APEX_API_ORIGIN="";window.APEX_SNAPSHOT_MODE=true;window.APEX_LOCAL_MODE=false;'}));
  await page.route('http://127.0.0.1:54123/**', route => route.abort());
  await page.goto('/apex/classic/session');
  await page.locator('#liveSetupButton').click();
  await page.locator('[data-compute-use]').click();
  const actions = page.locator('#computeSettings .compute-actions > :is(button, a):visible');
  await expect.poll(() => actions.count()).toBeGreaterThan(1);
  const boxes = await actions.evaluateAll(nodes => nodes.map(node => {
    const r = node.getBoundingClientRect();
    return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, clipped: node.scrollWidth > node.clientWidth + 1};
  }));
  expect(boxes.filter(box => box.clipped)).toEqual([]);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [a, b] = [boxes[i], boxes[j]];
    expect(a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1).toBe(true);
  }
});

test('qualifying shows the cut line and what a lap in progress would give', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 900});
  // Q2 of a 22-car field: six out, sixteen running, the top ten go through. P12 is on a lap: two sectors done, 0.4 s up.
  const drivers = race.state.drivers.map((d, i) => ({...d, knocked_out: i >= 16, in_pit: false,
    best: `1:${String(30 + Math.floor(i / 2)).padStart(2, '0')}.${String(100 + i * 37).slice(-3)}`,
    best_sectors: ['30.000', '34.000', '31.000'],
    sectors: i === 11 ? [{time: '29.800'}, {time: '33.900'}, {}] : d.sectors}));
  const state = {...race.state, session: {...race.state.session, name: 'Qualifying', type: 'Qualifying'}, drivers};
  const errors = await openLive(page, 'dark', [], {state});
  const live = page.locator('#liveTiming');
  // The tower draws the line under P10, the last car through.
  await expect(live.locator('.live-tower tr.is-below-cut')).toHaveAttribute('data-number', drivers[10].number);
  await live.getByRole('button', {name: 'Qualifying', exact: true}).click();
  const table = live.getByRole('region', {name: 'Qualifying'});
  await expect(table.locator('thead th')).toHaveText(['P', 'Driver', 'Best', 'Gap', 'Projected', 'Now']);
  const projecting = table.locator('tbody tr').nth(11);
  await expect(projecting.locator('td').nth(4)).toHaveText(/^1:34\.700 · P\d+$/);
  await expect(projecting.locator('td').nth(5)).toHaveText('On a lap');
  await expect(table.locator('tbody tr.is-out')).toHaveCount(6);
  await expect(live.locator('.live-engineer-tile').first()).toContainText('Q2');
  expect(errors).toEqual([]);
});

test('Live warns when the F1 TV sign-in will end before the next session', async ({page}) => {
  const start = Date.UTC(2026, 11, 13, 13, 0) / 1000;
  const errors = await openLive(page, 'light', [], {status: {recording: {enabled: true, signed_in: true, expires_before_next: true,
    next: {event: 'Abu Dhabi Grand Prix', session: 'Qualifying', start, ends: start + 5400}, current: null}}});
  const note = page.locator('#liveTiming [data-live="recordingNote"]');
  await expect(note).toContainText('Your F1 TV sign-in ends before Abu Dhabi Grand Prix · Qualifying');
  await expect(note).toHaveAttribute('data-tone', 'warning');
  expect(errors).toEqual([]);
});

test('compute on this PC from an older checkout is reported, not used silently', async ({page}) => {
  await page.route('**/config.js*', route => route.fulfill({contentType: 'text/javascript', body:
    'window.APEX_API_ORIGIN="";window.APEX_SNAPSHOT_MODE=true;window.APEX_LOCAL_MODE=false;' +
    'window.APEX_SOURCE_VERSION="2889b56fddfde3310811";window.APEX_BACKEND_VERSION="e1f462ee48f47237f1a5";' +
    'window.APEX_MEASUREMENT_VERSION="4767ffc5bcf9cfe119a5";window.APEX_SNAPSHOT_COMPATIBILITY={sourceRevision:[],backendRevision:[],measurementRevision:[]};'}));
  // What the PC ran until 11 December: a service from before the 2 December release.
  await page.route('http://127.0.0.1:54123/api/local-status', route => route.fulfill({json: {mode: 'local',
    sourceRevision: 'ee687c9caceb6bed2c0b', backendRevision: 'c18f75bc4ecbc34e05f2', measurementRevision: '267fe2622a3941ad629a'}}));
  await page.route('http://127.0.0.1:54123/**', route => route.fallback());
  await page.addInitScript(() => localStorage.setItem('apex-compute', 'local'));
  await page.goto('/apex/classic/session');
  const trigger = page.locator('[popovertarget="computeSettings"]');
  await expect(trigger).toHaveAttribute('data-compute', 'outdated');
  await trigger.click();
  await expect(page.locator('#computeSettings')).toContainText('Compute on this PC is a different version from this site.');
});

test('the replay picker lists every completed session and says why one cannot play', async ({page}) => {
  const calendar = [
    {round: 24, name: 'Abu Dhabi Grand Prix', date: '2026-12-06', sessions: ['Qualifying', 'Race'],
      session_dates: {Qualifying: '2026-12-05T14:00:00+00:00', Race: '2026-12-06T13:00:00+00:00'}},
    {round: 25, name: 'Future Grand Prix', date: '2099-01-01', sessions: ['Race'], session_dates: {Race: '2099-01-01T13:00:00+00:00'}},
  ];
  const errors = await openLive(page, 'dark', [], {calendar, status: {replay_archive: 'sign-in-required', replays: [
    {year: 2026, event: 'Abu Dhabi Grand Prix', session: 'Qualifying', path: '/static/2026/ad/q/', date: '2026-12-05', recorded: true}]}});
  const live = page.locator('#liveTiming');
  // "Replay" when nothing plays, "Change recording" while a replay does (as in this fixture).
  await live.locator('[data-live="replaySettings"]').click();
  const picker = live.getByRole('group', {name: 'Replay settings'});
  await expect(picker.getByRole('combobox', {name: 'Grand Prix'})).toHaveText('Abu Dhabi Grand Prix');
  await expect(picker.locator('#liveReplayEvent option')).toHaveText(['Abu Dhabi Grand Prix']);   // not sessions still to come
  const sessions = picker.locator('#liveReplay option');
  await expect(sessions).toHaveText(['Qualifying · Saved recording', 'Race · not available']);
  await expect(sessions.nth(1)).toHaveJSProperty('disabled', true);
  await expect(live.locator('[data-live="play"]')).toBeEnabled();   // "Play this recording" while another replay plays
  await expect(live.locator('[data-live="replayHelp"]')).toContainText('Greyed-out sessions are not saved on this PC. Sign in to F1 TV');
  expect(errors).toEqual([]);
});

test('the Race view charts the gaps lap by lap and each driver\'s tyre stints, readable from the keyboard', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 900});
  const errors = await openLive(page, 'dark');
  const live = page.locator('#liveTiming');
  await live.getByRole('button', {name: 'Race', exact: true}).click();
  const chart = live.getByRole('group', {name: /^Gap to the leader, laps 1 to 34\./});
  await expect(chart).toBeVisible();
  await expect(chart.locator('path.live-gap-line')).toHaveCount(6);
  const labels = await chart.locator('.live-gap-tag').evaluateAll(tags => tags.map(tag => ({
    y: Number(tag.getAttribute('y')), gap: tag.nextElementSibling.textContent,
  })).sort((a, b) => a.y - b.y));
  expect(labels).toHaveLength(6);
  expect(labels.every(({y, gap}, i) => y <= 200 && (!i || y >= labels[i - 1].y + 11.99) && gap.length)).toBe(true);
  // One tab stop: End jumps to the last lap and reads every gap there exactly; Escape clears it.
  await chart.focus();
  await chart.press('End');
  const readout = live.locator('[data-live="gapReadout"]');
  await expect(readout).toHaveText(/^Lap 34: [A-Z]{3} (leader|\+\d+\.\d s)/);
  await chart.press('ArrowLeft');
  await expect(readout).toHaveText(/^Lap 33: /);
  await chart.press('Escape');
  await expect(readout).toHaveText('');
  const stints = live.getByRole('region', {name: 'Tyre stints'});
  const stintSelect = stints.locator('select[aria-label="Inspect tyre stint"]');
  await stintSelect.selectOption({index:2});
  await expect(stints.locator('.live-stint.is-inspected')).toHaveCount(1);
  await expect(stints.locator('.live-note')).toContainText('laps');
  await expect(stints.getByRole('img', {name: /^NOR: medium laps 1–17, hard laps 18–34$/})).toBeVisible();
  expect(errors).toEqual([]);
});

test('Live indicator never intercepts workspace navigation', async ({page}) => {
  test.setTimeout(90000);
  await page.setViewportSize({width: 2042, height: 900});
  await openLive(page, 'dark');
  const live = page.locator('#liveViewButton');
  // Simulate Live loading before the workspace has moved the original tabs.
  await live.evaluate(button => document.querySelector('.performance-tabs').append(button));
  await expect(page.locator('#linearWorkspace .live-dot')).toHaveCSS('pointer-events', 'none');
  await page.locator('#homeViewButton').click();
  await expect(page.locator('#liveTiming')).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event('apex-navigation-ready')));
  await expect(page.locator('.linear-navigation > #liveViewButton')).toBeVisible();
  for (const id of ['analysis-tab-session', 'analysis-tab-performance', 'seasonViewButton', 'tracksViewButton']) {
    await live.click();
    await expect(page.locator('#liveTiming')).toBeVisible();
    await page.locator('#' + id).click();
    await expect(page.locator('#liveTiming')).toBeHidden();
  }
});
