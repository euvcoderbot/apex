import {test, expect} from '@playwright/test';
import {isolate} from './helpers.mjs';

for (const theme of ['dark', 'light']) test(`Live uses official fastest times when the lap history is incomplete (${theme})`, async ({page}, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({width: theme === 'dark' ? 1440 : 390, height: 1000});
  await page.emulateMedia({reducedMotion: 'reduce'});
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.clock.install();
  await isolate(page);
  await page.addInitScript(colours => {
    localStorage.setItem('apex-theme', colours);
    window.APEX_LOCAL_MODE = true;
  }, theme);

  const source = {kind: 'live', running: true, connected: true};
  const state = {
    session: {meeting: 'Las Vegas Grand Prix', name: 'Practice 3', type: 'Practice', year: 2026},
    weather: {air: 18, track: 24, wind_speed: 0, humidity: 46, rain: '0'},
    race_control: [{message: 'Pit lane open', utc: '2026-11-21T00:00:00Z'}],
    drivers: [
      {number: '3', code: 'VER', color: '#3671c6', position: 1, best: '1:35.675', best_sectors: ['30.000', '34.000', '30.850'], sectors: [{}, {}, {previous_time: '31.000', segments: [2049, 2048]}]},
      {number: '63', code: 'RUS', color: '#27f4d2', position: 2, best: '1:36.000'},
      {number: '1', code: 'NOR', color: '#ff8000', position: 3, best: '1:36.403'},
    ],
  };
  const sectors = offset => [30, 34, 31].map(time => ({seconds: time + offset, time: (time + offset).toFixed(3)}));
  const lap = {sectors: sectors(0.5), lap: 11, time: '1:37.893', seconds: 97.893, fastest: true, push: true};
  const archive = Object.fromEntries(state.drivers.map((driver, index) => [driver.number, {
    sectors: sectors(index / 10), lap: 7 + index, time: driver.best, seconds: Number(driver.best.slice(2)) + 60, fastest: true, push: true, distance: 6000,
  }]));
  let archiveRequests = 0;
  state.session.path = '/2026/las-vegas/practice-3/';
  await page.route('**/api/live/backfill', route => { archiveRequests++; return route.fulfill({json: {running:true}}); });
  let archiveAvailable = false, archiveTraceReady = false;
  let streamRequests = 0;
  const tracesRequested = new Set();
  const channels = {x: [0, 3000, 6000], t: [0, 46, 95], speed: [170, 300, 170], throttle: [100, 100, 100], brake: [0, 0, 0], gear: [4, 8, 4], rpm: [11000, 12000, 11000]};
  await page.route('**/api/live/status', route => route.fulfill({json: {
    source, auth: {available: true},
    replays: [{year:2026, event:'Las Vegas Grand Prix', session:'Practice 3', path:state.session.path}],
    backfill: archiveRequests ? {running:false, path:state.session.path, finished_at:Date.now()/1000} : null,
  }}));
  await page.route(/\/api\/live\/stream(?:\?|$)/, route => {
    streamRequests++;
    const numbers = new URL(route.request().url()).searchParams.get('drivers')?.split(',') || [];
    const current = {length: 6000, laps: Object.fromEntries(numbers.map(number => [number, {
      lap: 30, x: [0, 900, 3000], t: [0, 14, 46], speed: [170, 300, 170], gear: [4, 8, 4],
    }]))};
    return route.fulfill({contentType: 'text/event-stream', body: `data: ${JSON.stringify({state, source, current})}\n\n`});
  });
  await page.route('**/api/live/laps', route => route.fulfill({json: archiveAvailable
    ? {...Object.fromEntries(Object.entries(archive).map(([driver, record]) => [driver, [record]])), 63: [archive[63], lap]}
    : {63: [lap]}}));
  await page.route('**/api/live/lap?*', async route => {
    const query = new URL(route.request().url()).searchParams;
    const driver = query.get('driver'), number = Number(query.get('lap'));
    const record = number === lap.lap && driver === '63' ? lap : archive[driver];
    if (query.get('lap') !== 'fastest') expect(number).toBe(record.lap);
    if (!archiveAvailable && !(archiveTraceReady && driver === '3')) return route.fulfill({status: 404, json: {detail: 'Telemetry is unavailable'}});
    tracesRequested.add(driver);
    await route.fulfill({json: {...record, ...channels, driver, t: [0, 46, record.seconds]}});
  });

  await page.goto('/apex/');
  await page.locator('#liveViewButton').click();
  const replay = page.getByRole('button', {name: 'Replay', exact: true});
  const replaySettings = page.getByRole('group', {name: 'Replay settings', includeHidden: true});
  await expect(replaySettings).toBeHidden();
  await replay.click();
  await expect(replaySettings).toBeVisible();
  await expect(replaySettings.getByRole('combobox', {name:'Season'})).toHaveText('2026');
  await expect(replaySettings.getByRole('combobox', {name:'Grand Prix'})).toHaveText('Las Vegas Grand Prix');
  await expect(replaySettings.getByRole('combobox', {name:'Session'})).toHaveText('Practice 3');
  expect(await replaySettings.getByRole('combobox').evaluateAll(controls =>
    controls.every(control => {
      const {left, right} = control.getBoundingClientRect();
      return left >= 0 && right <= innerWidth + 1;
    })
  )).toBe(true);
  await replaySettings.screenshot({path: testInfo.outputPath('replay-picker.png')});
  await replay.click();
  await expect(replaySettings).toBeHidden();
  const tower = page.getByRole('region', {name: 'Timing tower'});
  // History is requested while Timing is still selected.
  await expect.poll(() => archiveRequests).toBe(1);
  await expect(tower.locator('tr[data-number="3"]')).toContainText('1:35.675');
  for (const name of ['Best sectors', 'Current sectors']) {
    const mode = tower.getByRole('button', {name});
    await mode.click();
    await expect(mode).toHaveAttribute('aria-pressed', 'true');
    const thirdSector = tower.locator('tr[data-number="3"] td').nth(8);
    await expect(thirdSector).toContainText(name === 'Best sectors' ? '30.850' : '31.000');
  }
  await expect(page.getByText('Pit lane open', {exact:true})).toBeVisible();
  const retryConnection = page.getByRole('button', {name:'Retry connection'});
  await expect(retryConnection).toBeVisible();
  const previousStreams = streamRequests;
  await retryConnection.click();
  await expect.poll(() => streamRequests).toBeGreaterThan(previousStreams);
  await expect(tower.locator('tr[data-number="3"]')).toContainText('1:35.675');
  await page.locator('#liveTiming').screenshot({path: testInfo.outputPath('live-timing.png')});
  if (theme === 'light') {
    const pinned = await tower.locator('.live-table-wrap').evaluate(node => {
      const driver = node.querySelector('tr[data-number="3"] .live-driver');
      const before = driver.getBoundingClientRect().left;
      node.scrollLeft = 120;
      const result = {distance: node.scrollLeft, shift: driver.getBoundingClientRect().left - before};
      node.scrollLeft = 0;
      return result;
    });
    expect(pinned.distance).toBeGreaterThan(0);
    expect(Math.abs(pinned.shift)).toBeLessThanOrEqual(1);
  }
  await expect(async () => {
    const completedTab = page.getByRole('button', {name: 'Laps', exact: true});
    await completedTab.click();
    await expect(completedTab).toHaveAttribute('aria-pressed', 'true', {timeout: 1500});
  }).toPass({timeout: 10000});
  await expect.poll(() => archiveRequests).toBe(1);
  await expect(page.getByRole('button', {name: 'Load earlier laps'})).toHaveCount(0);
  await expect(page.locator('[data-live=lapCount]')).toHaveText('1 recorded');
  await page.getByRole('button', {name: 'Strategy', exact: true}).click();
  await expect(page.getByText('Race strategy is available during races and sprints.')).toBeVisible();
  await expect(tower).toBeHidden();
  await page.getByRole('button', {name: 'Laps', exact: true}).click();
  const compare = page.getByRole('region', {name: 'Compare completed laps'});
  const drivers = compare.getByRole('group', {name: 'Drivers to compare'});
  const compareFastest = compare.getByRole('button', {name: 'Compare selected fastest laps'});
  await expect(drivers.getByRole('button')).toHaveCount(3);
  await expect(drivers.locator('button[aria-pressed="true"]')).toHaveCount(0);
  await expect(compare.getByRole('listitem')).toHaveCount(0);
  await expect(compareFastest).toBeDisabled();
  for (const driver of ['VER', 'RUS', 'NOR']) await drivers.getByRole('button', {name: new RegExp(driver)}).click();
  await expect(compare.getByRole('listitem')).toHaveCount(0);
  await compareFastest.click();
  await expect(compare.getByRole('listitem')).toHaveCount(3);
  await expect(compare.getByRole('list')).toContainText('NORTime only1:36.403');
  await drivers.getByRole('button', {name: /NOR/}).click();
  await compareFastest.click();
  await expect(compare.getByRole('listitem')).toHaveCount(2);
  await expect(compare.getByRole('list', {name: 'Laps being compared'})).toContainText('VERTime only1:35.675');
  await expect(compare.getByRole('list', {name: 'Laps being compared'})).toContainText('RUSTime only1:36.000');
  await expect(compare.getByRole('table')).toContainText('+0.325');
  await expect(compare.locator('[data-live=traceStatus]')).toContainText('Waiting for telemetry for VER, RUS.');
  await compare.locator('summary').click();
  const slowLaps = compare.getByRole('button', {name: /(?:Show|Hide) slow laps/});
  await slowLaps.click();
  await expect(slowLaps).toHaveAttribute('aria-pressed', 'true');
  await compare.getByRole('button', {name: 'Show lap list'}).click();
  await expect(compare.locator('[data-live="lapList"]')).toBeVisible();
  await compare.locator('summary').click();
  const changeSecond = compare.getByRole('button', {name: /Change lap 2/});
  await changeSecond.click();
  await page.locator('#liveLapPicker').getByRole('button', {name: 'Close'}).click();
  await expect(changeSecond).toBeFocused();
  await changeSecond.click();
  await expect(page.getByRole('button', {name: /Fastest lap.*1:36.000.*time only/})).toBeVisible();
  await expect(page.getByRole('button', {name: /Lap 11.*1:37.893/})).toBeVisible();
  await page.getByRole('button', {name: /Lap 11.*1:37.893/}).click();
  await expect(compare.getByRole('list', {name: 'Laps being compared'})).toContainText('RUSL111:37.893');

  await compare.getByRole('button', {name: 'Add driver or lap'}).click();
  await page.getByRole('group', {name: 'Driver', exact: true}).getByRole('button', {name: /NOR/}).click();
  await page.getByRole('button', {name: /Fastest lap.*1:36.403.*time only/}).click();
  await expect(compare.getByRole('listitem')).toHaveCount(3);
  await expect(compare.getByRole('button', {name: /Change lap 3.*NOR Time only 1:36.403/})).toBeVisible();

  await page.getByRole('button', {name: 'Timing', exact: true}).click();
  await tower.getByRole('button', {name: /1:36.403, compare NOR's best lap/}).press('Enter');
  await expect(compare.getByRole('listitem')).toHaveCount(3);
  await expect(compare.getByRole('button', {name: /Change lap 3.*NOR/})).toBeFocused();
  await expect(compare.getByRole('table')).toContainText('1:36.403');

  await expect(compare.locator('[data-live=traceStatus]')).toContainText('Apex will retry automatically.');
  archiveTraceReady = true;
  await page.clock.fastForward(16_000);
  await expect(compare.getByRole('button', {name: /Change lap 1.*VER L7/})).toBeVisible();
  const charts = compare.frameLocator('iframe[title="Completed lap telemetry charts"]');
  await expect(charts.getByRole('heading', {name: 'Speed trace km/h'})).toBeVisible();

  archiveAvailable = true;
  await expect(compare.getByRole('button', {name: /Change lap 1.*VER L7/})).toBeVisible({timeout: 8000});
  await expect.poll(() => [...tracesRequested].sort(), {timeout: 18000}).toEqual(['1', '3', '63']);
  await expect(charts.locator('canvas[data-chart="Timing delta"]')).toBeVisible();
  const splits = compare.getByRole('table', {name: 'Sector times of the compared laps'});
  const firstRow = splits.getByRole('row').nth(1);
  const cellBackground = await splits.getByRole('cell').first().evaluate(cell => getComputedStyle(cell).backgroundColor);
  const panelBackground = await compare.evaluate(panel => getComputedStyle(panel.closest('.dashboard-card')).backgroundColor);
  expect(cellBackground).not.toBe(panelBackground);
  await expect(splits.locator('.live-sector-ref')).toHaveCount(1);
  await expect(firstRow.getByRole('rowheader')).toContainText('Ref');
  await expect(firstRow.getByRole('cell').filter({hasText: 'Ref'})).toHaveCount(0);
  await expect(splits.getByRole('row').nth(2).getByRole('cell').first()).toContainText('+0.500');
  expect(await splits.locator('.live-sectors-cell:has(small)').evaluateAll(cells =>
    cells.every(cell => {
      const time = cell.querySelector('b').getBoundingClientRect();
      const gap = cell.querySelector('small').getBoundingClientRect();
      return time.left < gap.left && time.top < gap.bottom && gap.top < time.bottom;
    })
  )).toBe(true);
  const setReference = compare.getByRole('button', {name: 'Set NOR as reference'});
  expect(await setReference.evaluate(button =>
    button.offsetHeight < button.closest('.loaded-lap-pill').offsetHeight
  )).toBe(true);
  await compare.getByRole('region', {name: 'Compared lap splits'}).screenshot({path: testInfo.outputPath('live-splits.png')});
  await setReference.click();
  await expect(firstRow.getByRole('rowheader')).toContainText('NOR');
  await expect(compare.getByRole('button', {name: /Change lap 1.*NOR/})).toBeFocused();
  await expect(charts.locator('#traceDriverToggles b').first()).toHaveText('NOR');
  await charts.getByRole('button', {name: 'Zoom in', exact: true}).click();
  await expect(charts.locator('#traceZoomReadout')).toHaveText('1.35–4.65 km');
  await charts.getByText('Inspect telemetry values', {exact: true}).click();
  await charts.getByRole('slider', {name: 'Lap distance'}).press('End');
  await expect(charts.getByRole('slider', {name: 'Lap distance'})).toHaveAttribute('aria-valuetext', '6.000 km');
  await expect(charts.getByRole('table', {name: 'Values at selected lap distance'})).toContainText('NOR L9 (reference)');
  const verTrace = charts.locator('#traceDriverToggles input[data-trace-key="VER:7"]');
  await verTrace.press('Space');
  await expect(verTrace).not.toBeChecked();
  await expect(charts.getByRole('table', {name: 'Values at selected lap distance'})).not.toContainText('VER L7');

  await charts.getByRole('button', {name: 'Expand charts'}).click();
  await expect(charts.getByRole('dialog', {name: 'Expanded lap telemetry'})).toBeVisible();
  await charts.getByRole('button', {name: 'Close view'}).press('Escape');
  await expect(charts.getByRole('dialog')).toHaveCount(0);
  await expect(charts.locator('#traceZoomReadout')).toHaveText('1.35–4.65 km');
  await expect.poll(() => charts.locator('.speed-chart').evaluate(chart => {
    const {left, right} = chart.getBoundingClientRect();
    return left >= 0 && right <= window.innerWidth + 1;
  })).toBe(true);
  if (!process.env.CI && testInfo.project.name === 'chromium') {
    await charts.locator('.speed-chart').screenshot({path: testInfo.outputPath('speed.png')});
  }
  await page.getByRole('button', {name: 'Telemetry', exact: true}).press('Enter');
  const currentDrivers = page.getByRole('group', {name: 'Current telemetry drivers'});
  await expect(currentDrivers.locator('button[aria-pressed="true"]')).toHaveCount(0);
  for (const driver of ['VER', 'RUS', 'NOR']) {
    const button = currentDrivers.getByRole('button', {name: driver});
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(currentDrivers.locator('button[aria-pressed="true"]')).toHaveCount(3);
  const current = page.frameLocator('iframe[title="Current lap telemetry charts"]');
  await expect(current.locator('canvas[data-chart="Gear"]')).toBeVisible();
  await expect(current.locator('#alignmentCorrectionToggle')).toBeDisabled();
  await expect(current.locator('#traceZoomReadout')).toHaveText('Full lap');
  await current.getByText('Inspect telemetry values', {exact: true}).click();
  await current.getByRole('slider', {name: 'Lap distance'}).press('End');
  await expect(current.getByRole('row', {name: /^VER L30/}).getByRole('cell').first()).toHaveText('—');
  await expect(pageErrors.filter(message => !message.startsWith('ResizeObserver loop'))).toEqual([]);

  await expect(async () => {
    const completedTab = page.getByRole('button', {name: 'Laps', exact: true});
    await completedTab.click();
    await expect(completedTab).toHaveAttribute('aria-pressed', 'true', {timeout: 1500});
  }).toPass({timeout: 10000});
  await page.route('**/assets/data/events/2026.json', route => route.fulfill({json: [
    {round: 21, name: 'Las Vegas Grand Prix', date: '2026-11-21', sessions: ['Practice 3']},
  ]}));
  await compare.getByRole('button', {name: 'Open in Session analysis'}).click();
  await page.waitForURL(url => url.pathname.endsWith('/session') &&
    url.searchParams.get('round') === '21' && url.searchParams.get('session') === 'Practice 3' &&
    url.searchParams.get('laps') === 'NOR.9,VER.7,RUS.11');
});

test('published Live entry explains setup without probing this PC', async ({page}) => {
  let probes = 0;
  await page.route('**/config.js*', route => route.fulfill({
    contentType: 'text/javascript',
    body: 'window.APEX_API_ORIGIN="";window.APEX_SNAPSHOT_MODE=true;window.APEX_LOCAL_MODE=false;',
  }));
  await page.route('http://127.0.0.1:54123/**', route => { probes++; return route.abort(); });
  await page.goto('/apex/session');
  const setup = page.locator('#liveSetupButton');
  await expect(setup).toBeVisible();
  await setup.click();
  await expect(page.locator('#computeSettings')).toBeVisible();
  await expect(page.locator('[data-compute-use]')).toBeVisible();
  expect(probes).toBe(0);
});


test('replay seeks respect the timeline and a failed start leaves timing in place', async ({page}) => {
  await isolate(page);
  await page.addInitScript(() => { window.APEX_LOCAL_MODE = true; });
  const source = {kind:'replay', running:true, path:'fixture', speed:10, duration:360, position:125, laps:[[3,125]]};
  const state = {session:{meeting:'Fixture Grand Prix',name:'Race',type:'Race'},drivers:[{number:'63',code:'RUS',position:1,best:'1:35.500'}]};
  await page.route('**/api/live/status', route => route.fulfill({json:{
    source, auth:{available:true}, replays:[{year:2026,event:'Fixture Grand Prix',session:'Race',path:'fixture'}],
  }}));
  await page.route('**/api/live/stream*', route => route.fulfill({
    contentType:'text/event-stream', body:'data: ' + JSON.stringify({state,source}) + '\n\n',
  }));
  const starts = [];
  await page.route('**/api/live/start', async route => {
    const requested = route.request().postDataJSON();
    starts.push(requested);
    if (requested.speed === 5) {
      source.speed = requested.speed;
      source.position = requested.start;
      return route.fulfill({json:{source}});
    }
    await route.fulfill({status:503,json:{detail:'Replay unavailable in this fixture'}});
  });
  await page.goto('/apex/');
  await page.locator('#liveViewButton').click();
  const progress = page.getByRole('slider',{name:'Replay position'});
  await expect(progress).toHaveAttribute('aria-valuetext','2 min 5 s elapsed');
  await page.getByRole('button',{name:'Strategy',exact:true}).click();
  const strategy = page.getByRole('region',{name:'Race strategy'});
  await expect(strategy.getByRole('columnheader',{name:'Rejoin',exact:true})).toBeVisible();
  // Tyre age sits beside the pit call it decides.
  await expect(strategy.getByRole('columnheader',{name:'Tyre',exact:true})).toHaveCount(1);
  await page.getByRole('button',{name:'Timing',exact:true}).click();
  await progress.press('End');
  await expect(page.getByText('Replay unavailable in this fixture')).toBeVisible();
  await expect(page.getByRole('region',{name:'Timing tower'})).toContainText('1:35.500');
  await progress.press('Home');
  await expect.poll(() => starts.map(item => item.start)).toEqual([360, 0]);
  await page.locator('#liveSpeed').evaluate(el => {
    el.value = '5';
    el.dispatchEvent(new Event('change', {bubbles:true}));
  });
  await expect.poll(() => starts.at(-1)).toMatchObject({start:125, speed:5});
  await expect(page.locator('#liveSpeed')).toHaveValue('5');
  await expect(page.getByRole('region',{name:'Timing tower'})).toContainText('1:35.500');
  await page.getByRole('button',{name:'Forward 30 seconds'}).click();
  await expect.poll(() => starts.at(-1)).toMatchObject({start:155, speed:5});
  await expect(progress).toHaveAttribute('aria-valuetext','2 min 35 s elapsed');
  await page.getByRole('button', {name: 'Back 30 seconds'}).click();
  await expect.poll(() => starts.at(-1)).toMatchObject({start:125, speed:5});
  await page.locator('[data-live="jumpLap"]').evaluate(select => {
    select.value = '125';
    select.dispatchEvent(new Event('change', {bubbles:true}));
  });
  await expect.poll(() => starts.at(-1)).toMatchObject({start:120, speed:5});
  await progress.click({position: {x: 25, y: 8}});
  await expect.poll(() => starts.at(-1).start).toBeLessThan(120);
});


test('Live setup connects, disconnects, opens browser sign-in and starts a selected replay', async ({page}) => {
  await isolate(page);
  await page.addInitScript(() => { window.APEX_LOCAL_MODE = true; });
  let source = {kind:'replay', running:false, path:'bahrain'};
  let authenticated = false, waiting = false;
  const starts = [];
  const replays = [
    {year:2026, event:'Fixture Grand Prix', session:'Race', path:'fixture', recorded:true},
    {year:2025, event:'Bahrain Grand Prix', session:'Race', path:'bahrain'},
  ];
  const status = () => ({source, auth:{available:authenticated}, browser_signin:{waiting}, replays});
  const state = {session:{meeting:'Fixture Grand Prix', name:'Race', type:'Race'}, drivers:[]};
  await page.route('**/api/live/status', route => route.fulfill({json:status()}));
  await page.route('**/api/live/stream*', route => route.fulfill({
    contentType:'text/event-stream', body:'data: ' + JSON.stringify({source, state}) + '\n\n',
  }));
  await page.route('**/api/live/start', route => {
    const request = route.request().postDataJSON();
    starts.push(request);
    source = {kind:request.mode, running:true, connected:true, path:request.path, speed:request.speed,
      position:request.start, duration:360};
    return route.fulfill({json:status()});
  });
  await page.route('**/api/live/stop', route => {
    source = {running:false};
    return route.fulfill({json:status()});
  });
  await page.route('**/api/live/signin-browser', route => {
    waiting = true;
    return route.fulfill({json:{url:'about:blank'}});
  });
  await page.route('**/api/live/signout', route => {
    authenticated = false;
    return route.fulfill({json:status()});
  });

  await page.goto('/apex/');
  await page.locator('#liveViewButton').click();
  await expect(page.locator('#liveReplay')).toHaveValue('fixture');
  const connect = page.getByRole('button', {name:'Connect', exact:true});
  await connect.click();
  await expect.poll(() => starts.at(-1)).toEqual({mode:'live'});
  await page.getByRole('button', {name:'Disconnect'}).click();
  await expect(connect).toBeVisible();

  const account = page.locator('[data-live="account"]');
  await account.click();
  const signin = page.getByRole('button', {name:'Sign in to F1 TV'});
  await signin.click();
  await page.getByRole('button', {name:'Cancel', exact:true}).click();
  await expect(signin).toHaveAttribute('aria-expanded', 'false');
  await signin.click();
  const opened = page.waitForEvent('popup');
  await page.getByRole('button', {name:'Sign in with browser'}).click();
  await (await opened).close();
  await expect(page.getByText('Waiting for the browser sign-in', {exact:false})).toBeVisible();
  authenticated = true;
  waiting = false;
  await page.getByRole('button', {name:'Sign out'}).click();
  await expect(signin).toBeVisible();
  await account.click();

  const replayButton = page.getByRole('button', {name:'Replay', exact:true});
  await replayButton.click();
  const picker = page.getByRole('group', {name:'Replay settings'});
  await expect(picker.getByRole('combobox', {name:'Session'})).toHaveText('Race · Saved recording');
  await picker.getByRole('combobox', {name:'Season'}).click();
  await page.getByRole('listbox', {name:'Season'}).getByRole('option', {name:'2025'}).click();
  await expect(picker.getByRole('combobox', {name:'Grand Prix'})).toHaveText('Bahrain Grand Prix');
  await expect(page.locator('#liveReplay')).toHaveValue('bahrain');
  await replayButton.click();
  await replayButton.click();
  await expect(page.locator('#liveReplay')).toHaveValue('bahrain');
  await page.locator('#liveStartSpeed').evaluate(select => {
    select.value = '5';
    select.dispatchEvent(new Event('change', {bubbles:true}));
  });
  await page.getByRole('spinbutton', {name:'Start minutes into the session'}).fill('2');
  await page.getByRole('button', {name:'Play replay'}).click();
  await expect.poll(() => starts.at(-1)).toEqual({mode:'replay', path:'bahrain', start:120, speed:5});
  await expect(page.getByRole('slider', {name:'Replay position'})).toHaveAttribute('aria-valuetext', '2 min 0 s elapsed');
  await page.getByRole('button', {name:'Stop replay'}).click();
  await expect(page.getByRole('slider', {name:'Replay position'})).toBeHidden();
  await expect(page.locator('#liveReplay')).toHaveValue('fixture');
});
