// Page states for the hybrid redesign: every route the site has, each loaded from repeatable data (replay fixtures, the
// static Season snapshot, the recorded Live race). The inventory, the before/after captures and the parity check all
// load exactly these, so "before" and "after" describe the same pages.
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {isolate, replayFixture} from '../../e2e/helpers.mjs';
import {qaStates} from '../qa-states.mjs';

const race = JSON.parse(gunzipSync(readFileSync(new URL('../../e2e/fixtures/live-race.json.gz', import.meta.url))));

export function redesignStates(origin) {
  const states = qaStates(origin);
  const seasonTab = tab => async page => {
    await page.goto(`${origin}/apex/classic/season/${tab}?year=2026`);
    await page.locator('#seasonHub .season-body > :not(.season-loading)').first().waitFor({timeout: 30000});
    await page.waitForTimeout(1200);
  };
  states['season-home'] = seasonTab('home');
  states['season-tracks'] = seasonTab('tracks');
  states['season-schedule-expanded'] = async page => {
    await seasonTab('schedule')(page);
    await page.locator('.season-round-more').first().click();
    await page.locator('.season-round-detail:not([hidden])').first().waitFor();
  };
  states['session-empty'] = async page => {
    await isolate(page); await replayFixture(page, 'session-view.json.gz');
    await page.goto(origin + '/apex/classic/?year=2026'); await page.waitForSelector('#gp option', {state: 'attached'}); await page.waitForTimeout(800);
  };
  states['cars-empty'] = async page => { await isolate(page); await replayFixture(page); await page.goto(`${origin}/apex/classic/cars?year=2026`); await page.waitForTimeout(2500); };
  const live = workspace => async page => {
    await isolate(page);
    await page.addInitScript(() => { window.APEX_LOCAL_MODE = true; });
    const source = {kind: 'replay', running: true, connected: true, path: '/static/' + race.state.session.path, speed: 10, position: 3120, duration: 7400, laps: [[1, 300], [2, 396]]};
    await page.addInitScript(payload => { window.EventSource = class { constructor() { this.timer = setInterval(() => this.onmessage?.({data: payload}), 1000); setTimeout(() => this.onmessage?.({data: payload}), 20); } close() { clearInterval(this.timer); } addEventListener() {} }; },
      JSON.stringify({state: race.state, source, telemetry: race.telemetry, current: race.current}));
    await page.route('**/api/live/status*', r => r.fulfill({json: {source, auth: {available: false}, replays: [], replay_archive: 'sign-in-required'}}));
    await page.route('**/api/live/laps', r => r.fulfill({json: race.laps}));
    await page.route('**/api/live/outline', r => r.fulfill({json: race.outline}));
    await page.route('**/api/live/backfill', r => r.fulfill({json: {running: false}}));
    await page.route('**/api/live/lap?*', r => r.fulfill({json: {...race.trace, driver: new URL(r.request().url()).searchParams.get('driver')}}));
    await page.goto(origin + '/apex/classic/');
    await page.locator('#liveViewButton').click();
    await page.locator('#liveTiming tr[data-number="1"]').first().waitFor({timeout: 30000});
    if (workspace) await page.locator('#liveTiming').getByRole('button', {name: workspace, exact: true}).click();
    await page.waitForTimeout(1200);
  };
  // Session analysis views, map modes and disclosures, and the shell's popovers (full UI audit).
  const sessionThen = action => async page => { await states['session-loaded'](page); await action(page); await page.waitForTimeout(1500); };
  const view = name => sessionThen(page => page.getByRole('button', {name, exact: true}).first().click());
  states['session-laptimes'] = view('Lap times');
  states['session-distribution'] = view('Distribution');
  states['session-summary'] = view('Driver summary');
  states['session-inputs'] = sessionThen(page => page.getByRole('button', {name: 'Inputs', exact: true}).first().click());
  states['session-corners'] = sessionThen(page => page.locator('summary', {hasText: 'Corners and straights'}).first().click());
  states['session-choose-laps'] = sessionThen(page => page.getByRole('button', {name: /Choose laps/}).first().click());
  states['search-open'] = async page => { await states['session-empty'](page); await page.keyboard.press('Control+k'); await page.waitForTimeout(600); };
  states['compute-settings'] = async page => { await states['session-empty'](page); await page.getByRole('button', {name: 'Compute settings'}).click(); await page.waitForTimeout(500); };
  states['live-timing'] = live('');
  states['live-race'] = live('Race');
  states['live-compare'] = live('Compare');
  // Full pass: the other subjects, circuits, selections, open menus and failure states.
  const then = (base, action, wait = 1200) => async page => { await states[base](page); await action(page); await page.waitForTimeout(wait); };
  const press = (page, scope, name) => page.locator(scope).getByRole('button', {name, exact: true}).first().click();
  for (const m of ['pace', 'corners', 'straight', 'braking', 'pits', 'tyres', 'trend', 'results'])
    states[`cars-${m}-drivers`] = then('cars-' + m, async page => {
      for (let i = 0; i < 6; i++) {   // every Teams/Drivers choice in the report
        const next = page.locator('#performanceMetricPanel button[aria-pressed="false"]:visible').filter({hasText: /^Drivers$/}).first();
        if (!await next.count()) break;
        await next.click(); await page.waitForTimeout(400);
      }
    });
  states['cars-corners-race'] = then('cars-corners', page => press(page, '#performanceMetricPanel', 'Race'), 2500);
  states['cars-corners-race-drivers'] = then('cars-corners-race', page => press(page, '#performanceMetricPanel', 'Drivers'));
  states['cars-pinned'] = then('cars-pace', page => page.locator('.performance-bar-row[data-entrant]').first().click());
  for (const [key, code] of [['abu-dhabi', 'ABU'], ['las-vegas', 'LVG'], ['monaco', 'MON']])
    states['season-tracks-' + key] = then('season-tracks', page => page.locator('#seasonHub button', {hasText: code}).first().click(), 2500);
  states['session-four-laps'] = then('session-loaded', page => page.evaluate(() => {
    const codes = [...document.querySelectorAll('#driverPills button')].map(b => b.textContent.trim().slice(0, 3)).filter(c => !['VER', 'LEC'].includes(c)).slice(0, 2);
    for (const c of codes) { const lap = (window.sessionLaps?.[c] || [])[0]?.lap; toggleLoadedLap(c, lap || 11); }
  }), 3000);
  states['session-expanded'] = then('session-loaded', page => page.getByRole('button', {name: 'Expand charts'}).click());
  states['session-guide'] = then('session-loaded', page => page.getByRole('button', {name: 'Guide', exact: true}).first().click());
  states['session-screenshot-menu'] = then('session-loaded', page => page.locator('summary', {hasText: 'Screenshot'}).first().click());
  states['menu-appearance'] = then('season-home', page => page.getByRole('button', {name: /Appearance/i}).first().click());
  states['menu-round'] = then('season-home', page => page.locator('#seasonHub .select-trigger:visible').first().click());
  states['menu-h2h'] = then('season-h2h', page => page.locator('#seasonHub .select-trigger:visible').last().click());
  states['live-disconnected'] = async page => {
    await isolate(page); await page.addInitScript(() => { window.APEX_LOCAL_MODE = true; });
    await page.goto(origin + '/apex/classic/'); await page.locator('#liveViewButton').click(); await page.waitForTimeout(2500);
  };
  states['season-error'] = async page => {
    await page.route('**/assets/data/season/**', r => r.fulfill({status: 500, body: ''})); await page.route('**/api/**', r => r.fulfill({status: 500, body: ''}));
    await page.goto(origin + '/apex/classic/season/results?year=2026'); await page.waitForTimeout(4000);
  };
  return states;
}
