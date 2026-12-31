// The site at /apex/: every page loads with real published data, without errors, at desktop and phone width.
import {test, expect} from '@playwright/test';
import {readFileSync} from 'node:fs';

const pages = ['', 'season/history', 'telemetry?round=18', 'telemetry?round=18&laps=ANT,LEC,RUS', 'laps?round=18', 'live', 'cars', 'cars/pace', 'cars/corners', 'cars/tyres', 'cars/starts', 'cars/upgrades', 'cars/reliability', 'season', 'season/results', 'season/weekend', 'season/weekend?year=2018&round=21',
  'drivers', 'drivers/head-to-head?a=antonelli&b=russell', 'drivers/head-to-head', 'drivers/head-to-head?a=antonelli', 'drivers/style?a=antonelli', 'season/weekend', 'season/results', 'drivers/all', 'tracks', 'tracks?round=18'];
const open = async (page, path) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/apex/' + path); await expect(page.locator('header.top h1')).toBeVisible({timeout: 20000}); return errors;
};
for (const [name, width] of [['desktop', 1440], ['phone', 390]]) {
  test(`every page loads at ${name} width`, async ({context}) => {
    test.setTimeout(120000);
    // A Live visit may opt this browser into the developer's running PC service.
    // Exercise the public-only paths consistently. Compute is covered separately.
    await context.route('**/api/local-status', route => route.abort());
    for (const path of pages) {
      // Isolate direct loads. A Live stream can remain open indefinitely and
      // WebKit reports a cancelled read from the last document on the next one.
      const page = await context.newPage();
      await page.setViewportSize({width, height: 900});
      const errors = await open(page, path);
      // A heading can appear before the remaining performance batches finish.
      // Check the completed view before navigating away and cancelling those requests.
      await expect(page.locator('#busy')).toBeHidden({timeout: 20000});
      expect(errors, path).toEqual([]);
      await expect(page.getByText('This page did not load'), path).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path + ' does not scroll sideways').toBe(true);
      await page.close();
    }
  });
}
test('changing the trait layout preserves the other charts and the active scale', async ({page}) => {
  await open(page, 'drivers/style');
  const plane = await page.locator('#plane svg').first().elementHandle();
  const scale = page.locator('[data-seg=layout] [data-value=scale]');
  await scale.click();
  const labels = await page.locator('#traits svg').first().elementHandle();
  await scale.click();
  expect(await labels.evaluate(el => el.isConnected)).toBe(true);
  await page.locator('[data-seg=layout] [data-value=table]').click();
  await expect(page.locator('#traits table')).toBeVisible();
  expect(await plane.evaluate(el => el.isConnected)).toBe(true);
});

test('a chart readout at the same stop keeps its contents', async ({page}) => {
  await open(page, 'season');
  const chart = page.locator('.plot[role=application]').first();
  await chart.press('Home');
  await expect(chart.locator('.tip')).toBeVisible();
  const tip = await chart.locator('.tip').evaluate(el => {
    const child = el.firstChild;
    el.parentElement.dispatchEvent(new KeyboardEvent('keydown', {key: 'Home', bubbles: true}));
    return Boolean(child && child === el.firstChild);
  });
  expect(tip).toBe(true);
  await chart.press('Escape');
  await expect(chart.locator('.tip')).toBeHidden();
});

test('map shading does not redraw pedal inputs or the lap traces', async ({page}) => {
  await open(page, 'telemetry?round=18&laps=ANT,LEC');
  const main = await page.locator('#map svg').first().elementHandle();
  const pedals = await page.locator('#pedals svg').first().elementHandle();
  const traces = await page.locator('#traces .trace-plot svg').first().elementHandle();
  const level = page.locator('[data-pref=level]');
  await level.evaluate(el => { el.closest('details').open = true; el.click(); });
  expect(await main.evaluate(el => el.isConnected)).toBe(false);
  expect(await pedals.evaluate(el => el.isConnected)).toBe(true);
  expect(await traces.evaluate(el => el.isConnected)).toBe(true);
});

test('phone navigation stays anchored through scrolling and browser height changes', async ({page}) => {
  await page.setViewportSize({width: 390, height: 800});
  await open(page, 'season');
  const tabs = page.locator('#tabs');
  await expect(tabs.locator('a,button')).toHaveCount(5);
  for (const [width, height, y] of [[390, 800, 0], [390, 855, 400], [390, 855, 800], [390, 800, 140], [360, 720, 0]]) {
    await page.setViewportSize({width, height});
    const state = await tabs.evaluate(async (nav, top) => {
      scrollTo({top, behavior: 'instant'});
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const r = nav.getBoundingClientRect();
      return [innerHeight - r.bottom, r.height, r.left, nav.parentElement.getBoundingClientRect().right - r.right, scrollY > 0];
    }, y);
    expect(state).toEqual([10, 62, 10, 10, y > 0]);
  }
  await tabs.getByRole('button', {name: 'More'}).click();
  await expect(page.locator('.more-list')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.setViewportSize({width: 1280, height: 800});
  await expect(tabs).toBeHidden();
  await expect(page.locator('#side')).toBeVisible();
});

test('each lap keeps its own weather, apart from the comparison', async ({page}) => {
  await open(page, 'telemetry?round=18&laps=ANT,LEC');
  await expect(page.locator('.lap .weather')).toHaveCount(2); await expect(page.locator('#traces [data-corner]')).toHaveCount(20);
  await expect(page.locator('.card', {hasText: 'In corners'}).filter({hasText: 'Humidity'})).toHaveCount(0);
});
test('head to head shows only the two drivers', async ({page}) => {
  await open(page, 'drivers/head-to-head?a=antonelli&b=russell');
  await expect(page.locator('#main .pill:visible').filter({hasNotText: /^(12|63)$/})).toHaveCount(0);
});
test('the cars table shows places too, and mechanical failures are counted', async ({page}) => {
  await open(page, 'cars?races=16,18'); await page.locator('[data-seg=by] button', {hasText: 'Rank'}).click(); await expect(page.locator('.main-table th').last()).toHaveText('Best at'); await expect(page.locator('.main-table tbody tr').first().locator('.q').first()).toHaveText(/^\d+$/);
  await open(page, 'cars/reliability'); const failures = await page.locator('.card', {has: page.getByText('Race classification')}).locator('tbody tr').evaluateAll(rows => rows.map(r => Number(r.children[4].textContent))); expect(Math.max(...failures)).toBeGreaterThan(0);
});
test('the difference in corner speed is between the numbers shown', async ({page}) => {
  await open(page, 'telemetry?round=18&laps=VER,ANT'); await expect(page.locator('.corner-speeds tbody tr').nth(2)).toBeVisible(); const rows = await page.locator('.corner-speeds tbody tr').evaluateAll(list => list.slice(0, 3).map(r => [...r.cells].slice(1).map(c => c.innerText.trim().replace('−', '-'))));
  rows[2].forEach((v, i) => { if (/^[+-]?\d+$/.test(v)) expect(Number(v)).toBe(Number(rows[1][i]) - Number(rows[0][i])); });
});
test('every car has a visible dot, and no name covers one', async ({page}) => {
  await open(page, 'cars?races=16,18');
  for (const view of ['#trade', '#qr']) {
    await expect(page.locator(view + ' circle').first()).toBeVisible(); const hit = await page.locator(view).evaluate(node => {
      const dots = [...node.querySelectorAll('circle')].map(c => [+c.getAttribute('cx'), +c.getAttribute('cy')]), tags = [...node.querySelectorAll('rect')].map(r => ['x', 'y', 'width', 'height'].map(k => +r.getAttribute(k)));
      return {dots: dots.length, tags: tags.length, covered: dots.filter(([x, y]) => tags.some(([a, b, w, h]) => x > a - 4 && x < a + w + 4 && y > b - 4 && y < b + h + 4)).length};
    });
    expect(hit).toEqual({dots: 11, tags: 11, covered: 0});
  }
});
test('the trace reads from the keyboard, and there is no way to the old site', async ({page}) => {
  await open(page, 'telemetry?round=18&laps=ANT,LEC');
  await page.locator('.trace-plot').focus(); await page.keyboard.press('End'); await expect(page.locator('#traces .tip')).toBeVisible();
  await page.keyboard.press('+'); await expect(page.locator('.trace-view')).toBeEnabled(); await page.keyboard.press('0'); await expect(page.locator('.trace-view')).toBeDisabled(); await page.keyboard.press('Home');
  await page.keyboard.press('Escape'); await expect(page.locator('#traces .tip')).toBeHidden();
  await expect(page.locator('a[href*=classic]')).toHaveCount(0); await open(page, 'session?round=18&session=Qualifying'); await expect(page).toHaveURL(/\/apex\/telemetry/);
});
test('a lapped finisher reads as laps down, and standings can be read after an earlier round', async ({page}) => {
  await open(page, 'season/results?round=9');
  await expect(page.locator('#one tbody tr').filter({hasText: 'Sainz'})).toContainText('+1 lap');
  await open(page, 'season?after=10');
  await expect(page.locator('#drivers tbody tr').first()).toContainText('204');
});
test('race pace covers every team that ran, and a circuit opens from the list', async ({page}) => {
  await open(page, 'cars/pace');
  // Seen gaps only: McLaren did not start in China, Cadillac in Austria; Aston Martin stopped after five laps in Mexico.
  await expect(page.locator('.pace .none')).toHaveCount(3);
  await open(page, 'tracks'); await page.getByRole('link', {name: /Silverstone/}).last().click();
  await expect(page.locator('header.top h1')).toHaveText('Silverstone');
});
test('a wide monitor is filled, with the maps beside the traces', async ({page}) => {
  await page.setViewportSize({width: 2560, height: 1300}); await open(page, 'telemetry?round=18&laps=ANT,LEC');
  const box = await page.locator('main').boundingBox(); expect(box.x + box.width).toBeGreaterThan(2520);
  await expect(page.locator('.trace-area.beside')).toBeVisible();
  await page.setViewportSize({width: 1500, height: 1000}); await expect(page.locator('.trace-area.beside')).toHaveCount(0);
});
test('laps take their team colours, a teammate a different one, and the full-lap strip waits for a zoom', async ({page}) => {
  const lap = i => page.evaluate(n => document.documentElement.style.getPropertyValue('--lap' + n), i);
  await open(page, 'telemetry?round=18&laps=ANT,NOR'); await expect(page.locator('.trace-over')).toBeHidden(); const [first, second] = [await lap(1), await lap(2)]; expect(first).not.toBe(second);
  await page.locator('[data-act=in]').click(); await expect(page.locator('.trace-over')).toBeVisible();
  await open(page, 'telemetry?round=18&laps=ANT,RUS'); expect(await lap(1)).toBe(first); expect([first, second]).not.toContain(await lap(2));
});
test('telemetry starts blank, laps are chosen by hand, and each has a remove button', async ({page}) => {
  await open(page, 'telemetry?round=18'); await expect(page.locator('#traces')).toHaveCount(0); await expect(page.locator('[data-apply]')).toBeDisabled(); await expect(page.locator('.picked button')).toHaveCount(0); await expect(page.locator('[data-source]')).toHaveCount(0);
  // In order of pace, the fastest first, with his laps open.
  const times = await page.locator('.pace-row [data-see]').evaluateAll(l => l.map(b => b.querySelectorAll('b')[1].textContent).filter(t => /^\d/.test(t)).map(t => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1]))); expect(times.length).toBeGreaterThan(18); expect(times).toEqual([...times].sort((a, b) => a - b)); await expect(page.locator('.his-laps')).toHaveCount(1);
  await page.locator('[data-add=VER]').click(); await expect(page.locator('.his-laps h4').first()).toHaveText('Q1'); await expect(page.locator('.lap-cell[aria-pressed=true]')).toHaveCount(1);
  await expect(page.locator('.lap-cell', {hasText: 'Out'})).toHaveCount(await page.locator('.run').count()); await expect(page.locator('.lap-cell.is-deleted')).toHaveCount(1); await expect(page.locator('.on-tyre svg')).toHaveCount(await page.locator('.run').count()); await page.locator('[data-add=ANT]').click(); await expect(page.locator('[data-apply]')).toHaveText('Compare fastest laps'); await page.locator('[data-apply]').click();
  await expect(page.locator('.lap-chip')).toHaveCount(2); await expect(page.locator('.trace-plot svg')).toBeVisible();
  await page.getByRole('button', {name: /^Remove Verstappen/}).click(); await expect(page.locator('.lap-chip')).toHaveCount(1);
  await page.getByRole('button', {name: /^Remove Antonelli/}).click(); await expect(page.locator('.by-pace')).toBeVisible();
});
test('the quicker map has no grey unless asked, and three lap cards stay inside their columns', async ({page}) => {
  await page.setViewportSize({width: 1210, height: 1000}); await open(page, 'telemetry?round=18&laps=VER,ANT,RUS');
  const greys = () => page.locator('#map path[stroke*="color-mix"]').count(); await expect(page.locator('#map path').first()).toBeVisible(); expect(await greys()).toBe(0);
  expect(await page.locator('.lap').evaluateAll(list => list.filter(l => [...l.querySelectorAll('*')].some(x => x.getBoundingClientRect().right > l.getBoundingClientRect().right + 1)).length)).toBe(0);
  await open(page, 'telemetry?round=18&laps=ANT,RUS'); await expect(page.locator('#map path').first()).toBeVisible();
  await page.locator('summary', {hasText: 'Display'}).click(); await page.locator('[data-pref=level]').check(); await expect.poll(greys).toBeGreaterThan(0);
});
test('mini sectors are drawn one by one in their own colours, and the gap chart has its reference line', async ({page}) => {
  // This checkout's session files are older than the mini sectors; these are Austin's, from the published site.
  const minis = JSON.parse(readFileSync(new URL('./fixtures/austin-minis.json', import.meta.url), 'utf8'));
  await page.addInitScript(minis => { const add = o => { for (const d of Array.isArray(o?.drivers) ? o.drivers : []) for (const l of d.laps || []) if (minis[`${d.code}.${l.lap}`]) l.minis = minis[`${d.code}.${l.lap}`]; return o; }, parse = JSON.parse, json = Response.prototype.json; JSON.parse = (...a) => add(parse(...a)); Response.prototype.json = async function () { return add(await json.call(this)); }; }, minis);
  await open(page, 'telemetry?round=18&laps=VER,ANT');
  await expect(page.locator('.lap').first().locator('.minis-row i')).toHaveCount(22); const colours = await page.locator('.lap').nth(1).locator('.minis-row i').evaluateAll(list => new Set(list.map(i => getComputedStyle(i).backgroundColor)).size); expect(colours).toBe(3);
  await expect(page.locator('#traces [data-reference]')).toHaveAttribute('stroke', 'var(--lap1)');
});
test('numbers sit in the middle of their pills', async ({page}) => {
  await page.setViewportSize({width: 1700, height: 1000}); await open(page, 'season'); await page.waitForTimeout(900); // The page has slid in.
  const off = await page.locator('table .pill').evaluateAll(list => list.map(p => { const r = document.createRange(); r.selectNodeContents(p); return Math.round(p.getBoundingClientRect().top * 100) % 100; })); expect(new Set(off)).toEqual(new Set([0]));
});
test('a driver with no name beside it is a coloured box with three letters', async ({page}) => {
  await page.setViewportSize({width: 1500, height: 1000}); await open(page, '');
  await expect(page.locator('.strip .pill').first()).toHaveText(/^[A-Z]{3}$/);
  for (const path of ['', 'tracks', 'laps?round=18']) { await open(page, path); const bare = await page.locator('.pill').evaluateAll(list => list.filter(p => /^\d+$/.test(p.textContent) && !p.nextElementSibling?.textContent.trim() && !p.parentElement.textContent.replace(p.textContent, '').trim()).length); expect(bare).toBe(0); }
});
test('gaps are red when slower and green when faster than the reference, and any lap can be the reference', async ({page}) => {
  await open(page, 'telemetry?round=18&laps=VER,ANT'); await expect(page.locator('.lap .to').first()).toHaveText('Reference');
  await expect(page.locator('.lap .to .gain')).toHaveText('−0.179'); await page.getByRole('button', {name: /^Use Antonelli/}).click();
  await expect(page.locator('.lap .to .loss')).toHaveText('+0.179'); await expect(page.locator('.lap .name').first()).toContainText('Antonelli');
});
test('the Display panel stays on a phone screen, and the picture is saved with its lap cards', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844}); await open(page, 'telemetry?round=18&laps=VER,ANT'); await page.locator('summary', {hasText: 'Display'}).click();
  const box = await page.locator('.pop.display').boundingBox(); expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.locator('[data-pref=corners]').uncheck(); await expect(page.locator('[data-corner]')).toHaveCount(0); await page.getByRole('button', {name: 'Reset display'}).click(); await expect(page.locator('[data-corner]')).not.toHaveCount(0);
  await page.locator('summary', {hasText: 'Screenshot'}).click(); const saved = page.waitForEvent('download'); await page.locator('[data-shot=cards]').click();
  const file = readFileSync(await (await saved).path()); expect(file.subarray(1, 4).toString()).toBe('PNG'); expect(file.readUInt32BE(16)).toBeGreaterThan(2000);
});
test('every corner has its speed on the chart, the same as in the corner table where the car slows for it', async ({page}) => {
  await page.setViewportSize({width: 1700, height: 1000}); await open(page, 'telemetry?round=18&laps=VER,ANT'); await expect(page.locator('.trace-plot svg')).toBeVisible();
  const corners = await page.locator('[data-corner]').count(), labels = await page.locator('.trace-plot [font-size="11"][font-weight="600"]').evaluateAll(list => list.map(t => t.textContent).filter(t => /^\d{2,3}$/.test(t) && Number(t) > 40));
  expect(corners).toBe(20); expect(labels.length).toBeGreaterThanOrEqual(corners * 2);
  const table = page.locator('.card', {has: page.getByText('Slowest speed in each corner')}).locator('tbody tr'); for (const row of [0, 1]) for (const turn of [1, 8, 13, 20]) expect(labels).toContain((await table.nth(row).locator('td').nth(turn).innerText()).trim());
  await page.getByRole('button', {name: '11', exact: true}).first().click(); await expect(page.locator('.trace-view')).toHaveText('Reset'); await page.locator('.trace-view').click(); await expect(page.locator('.trace-view')).toBeDisabled(); await expect(page.getByRole('button', {name: 'Measure'})).toHaveCount(0);
});
test('a sector is purple, green or yellow, as in F1 timing', async ({page}) => {
  await open(page, 'telemetry?round=18&laps=VER,ANT'); await expect(page.locator('.sector')).toHaveCount(6); await expect(page.locator('.sector:is(.purple,.green,.yellow)')).toHaveCount(6);
  const fills = await page.locator('.sector').evaluateAll(list => new Set(list.map(s => getComputedStyle(s).backgroundColor)).size); expect(fills).toBe(3);
});
test('results show every name in full, a part-season driver is never marked best, and corner numbers keep off the track', async ({page}) => {
  await page.setViewportSize({width: 1500, height: 1000}); await open(page, 'season/results');
  expect(await page.locator('#rounds-table td').evaluateAll(list => list.filter(c => c.scrollWidth > c.clientWidth + 1).map(c => c.textContent))).toEqual([]);
  await open(page, 'drivers/all'); const camara = page.locator('tr', {hasText: 'Camara'}); await expect(camara).toBeVisible(); await expect(camara.locator('.q.k')).toHaveCount(0);
  await open(page, 'tracks?round=23'); const near = await page.locator('svg[aria-label^="Speed around"]').evaluate(svg => { const inside = []; for (const t of svg.querySelectorAll('text')) { const b = t.getBBox(), x = b.x + b.width / 2, y = b.y + b.height / 2; for (const p of svg.querySelectorAll('path')) { const n = p.getTotalLength(); for (let q = 0; q <= n; q += 4) { const s = p.getPointAtLength(q); if (Math.hypot(s.x - x, s.y - y) < 9) { inside.push(t.textContent); q = n + 1; } } } } return [...new Set(inside)]; });
  expect(near).toEqual([]);
});
test('Live has no section for where the time went', async () => { expect(readFileSync(new URL('../next/live/screen.js', import.meta.url), 'utf8')).not.toContain('Where the time went'); });
test('the trap view is coloured by speed, qualifying marks the best lap, and table rows are whole pixels', async ({page}) => {
  await page.setViewportSize({width: 1500, height: 1000}); await open(page, 'laps?year=2026&round=1&session=Qualifying'); await expect(page.locator('.card', {hasText: 'Best sectors'})).toBeVisible(); await expect(page.locator('.card', {hasText: 'Push laps'})).toHaveCount(0);
  await page.locator('[data-seg=laps] [data-value=trap]').click(); const speeds = await page.locator('.every button.q').evaluateAll(list => list.map(b => [Number(b.textContent), b.classList.contains('p')])), top = Math.max(...speeds.map(s => s[0]));
  expect(speeds.length).toBeGreaterThan(0);
  expect(speeds.every(([v, purple]) => purple === (v === top))).toBe(true);
  expect(await page.locator('.every tbody tr').first().evaluate(r => Math.abs(r.getBoundingClientRect().height - Math.round(r.getBoundingClientRect().height)))).toBeLessThan(.02);
});
test('every round has its winner on Home, and every long pairing has a card', async ({page}) => {
  await page.setViewportSize({width: 1500, height: 1000}); await open(page, ''); await expect(page.locator('.strip a')).toHaveCount(23); await expect(page.locator('.strip a').last()).toHaveAttribute('href', /season\/weekend\?round=23/);
  await open(page, 'drivers/head-to-head'); expect(await page.locator('.duel-card').count()).toBeGreaterThan(10); expect(await page.locator('.mate b').evaluateAll(l => l.filter(b => b.scrollWidth > b.clientWidth + 1).length)).toBe(0);
});
test('one figure has one place: a race has one page, and nothing stands on two', async ({page}) => {
  await open(page, 'season/results?round=9'); await expect(page).toHaveURL(/season\/weekend\?round=9/); await open(page, ''); for (const gone of ['Standings', 'Points']) await expect(page.locator('#main .card h2', {hasText: new RegExp(`^${gone}$`)})).toHaveCount(0);
  await open(page, 'cars/pace'); await expect(page.locator('#main .card')).toHaveCount(1); await open(page, 'telemetry?round=18&laps=ANT,LEC'); await expect(page.locator('#turn tbody tr')).toHaveCount(2); await expect(page.locator('#main .cls, #times, #ledger')).toHaveCount(0);
});
test('one driver is against everyone until a second is added, and the second can be taken away', async ({page}) => {
  await open(page, 'drivers/teammates'); await expect(page).toHaveURL(/drivers\/head-to-head$/); await expect(page.locator('[data-pick="b"]')).toHaveCount(0); await page.locator('[data-pick="a"]').selectOption('antonelli'); await expect(page).toHaveURL(/a=antonelli$/);
  await expect(page.locator('.select:has([data-pick="b"]) .face')).toHaveText('Compare with'); const rows = page.locator('#main table tbody tr'); await expect(rows).toHaveCount(24); await rows.filter({hasText: 'Russell'}).click(); await expect(page.locator('.versus .stand')).toHaveCount(2);
  await page.locator('[data-pick="b"]').selectOption(''); await expect(rows).toHaveCount(24); await open(page, 'drivers/style?year=2026&a=antonelli'); await expect(page.locator(':is(.style-head,.style-one) .person')).toHaveCount(1); await expect(page.locator('#cornering svg').first()).toBeVisible();
});
test('reading the lap chart moves the dot on the circuit map', async ({page}) => {
  await page.setViewportSize({width: 1500, height: 1000}); await open(page, 'tracks?round=20'); const chart = page.locator('#lap [role=application], #lap[role=application]'); await expect(chart).toBeVisible(); await chart.focus(); await page.keyboard.press('End'); await expect(page.locator('#spot')).toHaveAttribute('visibility', 'visible'); await page.keyboard.press('Escape'); await expect(page.locator('#spot')).toHaveAttribute('visibility', 'hidden');
});
test('Live lists sessions that arrive late, says why a replay failed, and starts at the session start', async ({page}) => {
  await page.addInitScript(() => { localStorage.setItem('apex-compute', 'local'); window.feeds = []; window.EventSource = class { constructor(u) { if (/live\/stream/.test(u)) window.feeds.push(this); } close() {} addEventListener() {} }; });
  let asked = 0; const posted = [], reply = (path, body) => page.route(path, r => r.fulfill({json: typeof body === 'function' ? body(r) : body})), race = {path: '/static/a/', year: 2026, event: 'Mexico City Grand Prix', session: 'Race', date: '2026-11-01'};
  await reply('**/api/local-status', {mode: 'local'}); await reply('**/api/local-tab', {}); await reply('**/api/live/laps', {}); await reply('**/api/live/outline', {points: []});
  await reply('**/api/live/status*', () => ({source: null, auth: {available: true}, replays: asked++ ? [race] : [], replay_archive: asked > 1 ? 'ready' : 'loading'}));
  await reply('**/api/live/start', {source: {kind: 'replay', running: true, seeking: true}}); await reply('**/api/live/replay', r => { posted.push(r.request().postDataJSON()); return {}; });
  await open(page, 'live'); await expect(page.locator('[data-replay]')).toHaveCount(1, {timeout: 8000}); await page.locator('[data-replay]').click();
  const send = source => page.evaluate(s => window.feeds.at(-1).onmessage({data: JSON.stringify({state: {drivers: []}, source: s})}), source);
  await page.waitForTimeout(200); await send({kind: 'replay', running: false, error: 'No timing stream.'}); await expect(page.getByRole('alert')).toContainText('No timing stream.');
  await page.locator('[data-replay]').click(); await page.waitForTimeout(200); await send({kind: 'replay', running: true, duration: 7000, position: 0, speed: 10, markers: [[3360, 'Session started', null]]}); await expect.poll(() => posted[0]?.position).toBe(3355);
});
test('no upgrade text is cut, the better driver never has the shorter bar, and one stop has no spread', async ({page}) => {
  await page.setViewportSize({width: 1500, height: 1000}); await open(page, 'cars/upgrades'); expect(await page.locator('.words td').evaluateAll(l => l.filter(c => c.scrollWidth > c.clientWidth + 1).length)).toBe(0);
  await open(page, 'drivers/head-to-head?a=antonelli&b=russell'); const wrong = await page.locator('.duel > div').evaluateAll(l => l.filter(d => { const [x, y] = [...d.querySelectorAll('.bar i')].map(i => parseFloat(i.style.width)), won = [...d.children].findIndex(c => c.classList.contains('win')); return won === 0 ? x < y : won === 4 ? y < x : false; }).map(d => d.textContent)); expect(wrong).toEqual([]);
  await open(page, 'cars/tyres'); const single = await page.locator('.card', {hasText: 'Pit stops, s'}).locator('tbody tr').evaluateAll(l => l.filter(r => r.lastElementChild.textContent.trim() === '1').map(r => r.children[4].textContent.trim())); expect(single.every(v => v === '–')).toBe(true);
  await open(page, 'drivers/teammates'); await expect(page.locator('.rounds-won')).toHaveCount(0);
});
test('results use F1 terms in full, and Cars opens on the whole season', async ({page}) => {
  await page.setViewportSize({width: 1500, height: 1000}); await open(page, 'season/weekend'); const place = page.locator('td', {hasText: /^DNF$/}).first(); await expect(place).toBeVisible();
  expect(await page.locator('td').evaluateAll(l => l.filter(c => /^(DNF|DNS|DSQ|DNQ|NC|WD)$/.test(c.textContent.trim()) && c.scrollWidth > c.clientWidth + 1).length)).toBe(0);
  await open(page, 'season'); expect(await page.locator('td').evaluateAll(l => l.filter(c => /^[RWDENF]$/.test(c.textContent.trim())).length)).toBe(0);
  await open(page, 'cars'); await expect(page.locator('[data-seg=scope] [data-value=season]')).toHaveAttribute('aria-pressed', 'true');
});
test('the page being left stays until the next is ready, with a line along the top', async ({page}) => {
  await open(page, ''); let free; const held = new Promise(done => { free = done; }); await page.route(/assets\/data\/(cars-season|prerendered)\/.+gz/, async r => { await held; await r.continue(); });
  await page.locator('#side').getByRole('link', {name: 'Cars'}).click(); await expect(page.locator('#busy')).toBeVisible(); await expect(page.locator('h1')).toContainText('Season'); free(); await expect(page.locator('h1')).toHaveText('Cars', {timeout: 20000}); await expect(page.locator('#busy')).toBeHidden({timeout: 20000});
});
test('the podium cards are one size, and no name runs out of its card', async ({page}) => {
  for (const width of [390, 1180, 1500]) { await page.setViewportSize({width, height: 1000}); for (const path of ['', 'drivers/head-to-head?a=hulkenberg&b=bortoleto']) { await open(page, path); const cards = page.locator('.podium .stand, .versus .stand'); expect(new Set(await cards.evaluateAll(l => l.map(p => Math.round(p.getBoundingClientRect().width)))).size).toBe(1); expect(await cards.evaluateAll(l => l.filter(c => [...c.querySelectorAll('strong,h2,span')].some(x => { const a = x.getBoundingClientRect(), b = c.getBoundingClientRect(); return a.right > b.right + 1 || a.left < b.left - 1; })).length)).toBe(0); } }
});
test('Live finds the PC by itself, shows a session that is on, and asks only for the F1 TV sign-in', async ({page}) => {
  await page.setViewportSize({width: 2000, height: 1000}); await page.addInitScript(() => { window.feeds = []; window.EventSource = class { constructor(u) { if (/live\/stream/.test(u)) window.feeds.push(this); } close() {} addEventListener() {} }; });
  const started = [], reply = (path, body) => page.route(path, r => r.fulfill({json: typeof body === 'function' ? body(r) : body})), on = {event: 'Mexico City Grand Prix', session: 'Race', start: 1, ends: 9e9};
  await reply('**/api/local-status', {mode: 'local'}); await reply('**/api/local-tab', {}); await reply('**/api/live/laps', {}); await reply('**/api/live/outline', {points: []}); await reply('**/api/live/backfill', {});
  await reply('**/api/live/status*', {source: null, auth: {available: false, reason: 'Not signed in.'}, recording: {current: on}, keep: {supported: true}, replays: [], replay_archive: 'ready'}); await reply('**/api/live/start', r => { started.push(r.request().postDataJSON()); return {source: {kind: 'live', running: true}}; });
  await open(page, 'live'); await expect.poll(() => started[0]?.mode).toBe('live');
  await page.evaluate(() => window.feeds.at(-1).onmessage({data: JSON.stringify({state: {drivers: [{number: '1', code: 'NOR', name: 'NOR', position: 1}], session: {path: 'x', name: 'Race', type: 'Race'}, weather: {air: 21, track: 30, humidity: 50, wind_speed: 1, wind_direction: 90}, track_status: {code: '1', label: 'Track clear'}}, source: {kind: 'live', running: true, connected: true, authenticated: false}})}));
  await expect(page.locator('#tower')).toContainText('NOR'); await expect(page.getByRole('button', {name: 'Sign in to F1 TV'})).toBeVisible(); expect((await page.locator('.a-line').boundingBox()).height).toBeLessThan(50);
  await expect.poll(async () => (await page.locator('.a-traces').boundingBox()).y - (await page.locator('.a-tower').boundingBox()).y).toBe(0); await expect(page.getByRole('button', {name: /^(Connect|Disconnect)$/})).toHaveCount(0);
});
test('Live without its recorder offers to start it, and goes on when it answers', async ({page}) => {
  let up = false; await page.route('**/api/local-status', r => (up ? r.fulfill({json: {mode: 'local'}}) : r.abort())); await page.route('**/api/local-tab', r => r.fulfill({json: {}})); await page.route('**/api/live/status*', r => r.fulfill({json: {source: null, auth: {}, replays: [], replay_archive: 'ready'}}));
  await open(page, 'live'); await expect(page.getByRole('link', {name: 'Start live timing'})).toHaveAttribute('href', 'apex-local://start'); up = true; await expect(page.getByRole('heading', {name: 'Next session'})).toBeVisible({timeout: 12000});
});
// Every option of every control is pressed: none may leave a table without rows or a chart without marks.
for (const path of ['', 'cars', 'cars/pace', 'cars/corners', 'cars/tyres', 'cars/starts', 'cars/upgrades', 'cars/reliability', 'season', 'season/results', 'drivers/head-to-head', 'laps?round=18&session=Qualifying']) test(`no option leaves an empty table or chart: ${path || 'home'}`, async ({page}) => {
  test.setTimeout(120000); await page.setViewportSize({width: 1900, height: 1000}); await open(page, path); await page.waitForLoadState('networkidle');
  const empty = () => page.evaluate(() => [...document.querySelectorAll('section.card')].flatMap(c => { const name = c.querySelector('h2')?.textContent || 'untitled'; return [...[...c.querySelectorAll('table')].filter(t => !t.querySelector('tbody tr')).map(() => name + ': table'), ...[...c.querySelectorAll('.plot')].filter(p => p.querySelectorAll('svg path, svg circle, svg rect').length < 2).map(() => name + ': chart')]; }));
  const names = await page.locator('main [data-seg]').evaluateAll(l => l.map(x => x.dataset.seg).filter(n => n !== 'scope' && n !== 'session'));
  for (const outer of names) for (const a of await page.locator(`main [data-seg="${outer}"] button`).allTextContents()) {
    // Teams and drivers can have different choices: one that has gone with the last press is passed over.
    const button = page.locator(`main [data-seg="${outer}"] button`, {hasText: a}).first(); await expect(page.locator('#busy')).toBeHidden(); if (!await button.count()) continue; await button.click(); await page.waitForTimeout(200); await page.waitForLoadState('networkidle'); await expect.poll(empty, {message: a}).toEqual([]);
    // Two controls on one card act together.
    const partner = {kind: 'subject'}[outer]; if (partner) for (const b of await page.locator(`main [data-seg="${partner}"] button`).allTextContents()) { await page.locator(`main [data-seg="${partner}"] button`, {hasText: b}).click(); await expect.poll(empty, {message: a + ', ' + b}).toEqual([]); }
  }
});
test('a missing race pace says why, starts cover the season, and standings share one table', async ({page}) => {
  await page.setViewportSize({width: 1900, height: 1000}); await open(page, 'cars/pace'); await page.locator('[data-seg=kind] [data-value=race]').click(); await page.locator('[data-seg=subject] button', {hasText: 'Teams'}).click();
  await expect(page.locator('.pace tbody tr', {hasText: 'McLaren'}).locator('td').nth(2)).toHaveText('DNS'); expect(await page.locator('.pace .none:not(.said)').count()).toBe(0);
  await open(page, 'cars/starts?round=6'); await page.locator('[data-seg=metres] button', {hasText: '20 m'}).click(); for (const column of [4, 6]) expect(await page.locator(`.starts tbody tr td:nth-child(${column + 1}) .q`).count()).toBeGreaterThan(17);
  // The line runs from the grid to 100 m, over any distance that has no figure.
  expect(await page.locator('#off .series path').first().getAttribute('d')).toMatch(/^M[^M]*(L[^M]*){4,}$/);
  await open(page, 'season'); await expect(page.locator('table.matrix')).toHaveCount(1); await page.locator('[data-seg=subject] button', {hasText: 'Constructors'}).click(); await expect(page.locator('table.matrix tbody tr')).toHaveCount(11); await page.locator('[data-seg=what] button', {hasText: 'Finish'}).click(); await expect(page.locator('table.matrix tbody tr').first().locator('td').nth(2)).toHaveText('1 · 2');
});
test('pointing at a tag or line lights exactly that one, and pressing keeps the ones chosen', async ({page}) => {
  await page.setViewportSize({width: 1900, height: 1000}); await open(page, 'season'); await page.locator('[data-seg=many] button', {hasText: 'All'}).click(); const plot = page.locator('#points'), lit = () => plot.locator('.series.tag.on text').allTextContents(), tag = name => {
    // Use the centre of the painted badge. A group's bounds include its leader.
    const point = () => plot.locator('.series.tag', {hasText: name}).locator('rect').last().evaluate(r => {
      const box = r.getBoundingClientRect();
      return [box.left + box.width / 2, box.top + box.height / 2];
    });
    return {hover: async () => page.mouse.move(...await point()), click: async () => page.mouse.click(...await point())};
  }; await page.waitForTimeout(900);
  await plot.scrollIntoViewIfNeeded(); for (const name of ['ANT', 'RUS', 'PIA', 'GAS']) { await tag(name).hover(); expect(await lit()).toEqual([name]); }
  await tag('ANT').click(); await tag('PIA').click(); await page.mouse.move(5, 5); expect((await lit()).sort()).toEqual(['ANT', 'PIA']); await tag('ANT').click(); await page.mouse.move(5, 5); expect(await lit()).toEqual(['PIA']); await tag('PIA').click(); await page.mouse.move(5, 5); expect(await lit()).toEqual([]); await expect(plot).not.toHaveClass(/picking/);
  // On a line: a point of it, read from the drawing itself. Away from every line: all of them, each with its dot.
  const at = await plot.locator('g.series:not(.tag)[data-series="0"] path').evaluate(p => { const q = p.getPointAtLength(p.getTotalLength() * .6), m = p.getScreenCTM(); return [q.x * m.a + m.e, q.y * m.d + m.f]; }); await page.mouse.move(...at); expect(await lit()).toEqual(['ANT']); await expect(plot.locator('.reader circle')).toHaveCount(1);
  const box = await plot.boundingBox(); await page.mouse.move(box.x + box.width * .3, box.y + 12); expect(await lit()).toEqual([]); expect(await plot.locator('.reader circle').count()).toBeGreaterThan(15); await expect(plot.locator('.reader path')).toHaveCount(1);
  await open(page, 'cars'); await page.waitForLoadState('networkidle'); await expect(page.locator('#busy')).toBeHidden(); const spots = page.locator('#qr'); await expect(spots.locator('.tag').first()).toBeVisible(); await spots.scrollIntoViewIfNeeded(); await page.waitForTimeout(400); await spots.locator('.tag', {hasText: 'ALP'}).click(); await page.mouse.move(5, 5); expect(await spots.locator('.tag.on text').allTextContents()).toEqual(['ALP']);
});
test('the two track maps are one size, and reading one moves the traces and the other', async ({page}) => {
  for (const width of [2300, 1440, 390]) { await page.setViewportSize({width, height: 1100}); await open(page, 'telemetry?round=18&laps=VER,ANT'); await page.waitForTimeout(700); const [a, b] = [await page.locator('#map svg').boundingBox(), await page.locator('#pedals svg').boundingBox()]; expect([a.width, a.height].map(Math.round)).toEqual([b.width, b.height].map(Math.round)); }
  await page.setViewportSize({width: 2300, height: 1100}); await open(page, 'telemetry?round=18&laps=VER,ANT'); await page.waitForTimeout(700); const at = await page.locator('#map svg path').first().evaluate(p => { const q = p.getPointAtLength(p.getTotalLength() * .4), m = p.getScreenCTM(); return [q.x * m.a + m.e, q.y * m.d + m.f]; });
  await page.mouse.move(...at); await expect(page.locator('#pedals circle')).toHaveAttribute('visibility', 'visible'); await expect(page.locator('#traces .cursor')).toHaveAttribute('visibility', 'visible'); await expect(page.locator('#traces .tip')).toContainText('km');
  // Every dot sits on its own line: the drawn point nearest it is no more than a pixel or two away.
  const off = await page.locator('#traces svg:has(.cursor)').evaluate(svg => { const x = Number(svg.querySelector('.cursor').getAttribute('transform').match(/\(([\d.]+)/)[1]); return [...svg.querySelectorAll('.cursor circle')].filter(c => c.getAttribute('visibility') !== 'hidden').map(c => Math.min(...[...svg.querySelectorAll(`path[stroke="${c.getAttribute('fill')}"]`)].map(p => { const n = p.getTotalLength(); let d = 1e9; for (let i = 0; i <= 3000; i++) { const q = p.getPointAtLength(n * i / 3000); d = Math.min(d, Math.hypot(q.x - x, q.y - Number(c.getAttribute('cy')))); } return d; }))); });
  expect(off.length).toBeGreaterThan(5); expect(Math.max(...off)).toBeLessThan(2.5);
});
test('every chart of drivers can show all of them, and the choice holds from page to page', async ({page}) => {
  await page.setViewportSize({width: 1900, height: 1000}); await open(page, 'cars/pace'); await page.locator('[data-seg=paceview] button', {hasText: 'Chart'}).click(); await expect(page.locator('#pace .tag')).toHaveCount(11);
  await page.locator('[data-seg=subject] button', {hasText: 'Drivers'}).click(); await expect(page.locator('#pace .tag')).toHaveCount(6); await page.locator('[data-seg=many] button', {hasText: 'All'}).click(); expect(await page.locator('#pace .tag').count()).toBeGreaterThan(20);
  const clash = box => page.locator(box + ' .tag').evaluateAll(l => { const y = l.map(g => g.querySelector('text').getBoundingClientRect().top).sort((a, b) => a - b); return y.some((v, i) => i && v - y[i - 1] < 15); }); expect(await clash('#pace')).toBe(false);
  await page.locator('#pace').hover({position: {x: 500, y: 20}}); expect(await page.locator('#pace .tip tr').count()).toBeGreaterThan(20);
  for (const [path, box] of [['season', '#points'], ['cars/starts', '#off']]) { await open(page, path); await expect(page.locator('[data-seg=many] [aria-pressed=true]')).toHaveText('All'); expect(await page.locator(box + ' .tag').count()).toBeGreaterThan(19); expect(await clash(box)).toBe(false); }
});
test('sessions are listed in the order they run, and pace opens on the table of the latest', async ({page}) => {
  await open(page, 'cars/pace'); await expect(page.locator('[data-seg=kind] button')).toHaveText(['Qualifying', 'Race pace', 'Race with stops']); await expect(page.locator('[data-seg=kind] [aria-pressed=true]')).toHaveText('Race pace'); await expect(page.locator('#pace table')).toBeVisible();
  await page.locator('[data-seg=paceview] button', {hasText: 'Chart'}).click(); await expect(page.locator('#pace svg').first()).toBeVisible(); await open(page, 'season/weekend'); await expect(page.locator('[data-seg=list] [aria-pressed=true]')).toHaveText('Race'); await expect(page.locator('[data-seg=list] button').last()).toHaveText('Race');
});
test('the title race lists every driver while it is open, and how it was won once it is settled', async ({page}) => {
  await open(page, 'season'); await expect(page.getByText('How the title was won')).toBeVisible(); await expect(page.locator('.settled .contention li')).toHaveCount(7); await expect(page.locator('.settled dd').first()).toContainText('Mexico City');
  await open(page, 'season?after=10'); await expect(page.getByText('Title race')).toBeVisible(); await expect(page.locator('.contention li')).toHaveCount(await page.locator('.matrix tbody tr').count());
});
test('no text in a table is cut off', async ({page}) => {
  for (const width of [2300, 1440]) for (const path of ['season', 'season/results', 'season/history', 'season/calendar?year=2027', '?year=2027', 'drivers?year=career', 'drivers/head-to-head?year=career', 'drivers/teammates?year=career', 'drivers/all?year=career', 'drivers/style?year=career&a=perez', 'cars', 'cars/pace', 'drivers/all', 'tracks?round=18']) {
    await page.setViewportSize({width, height: 1000}); await open(page, path);
    expect(await page.locator('main .t td, main .t th').evaluateAll(l => l.filter(c => c.clientWidth && c.scrollWidth > c.clientWidth + 1).map(c => c.textContent.trim())), `${path} at ${width}`).toEqual([]);
  }
});
test('laps of two sessions compare, named by session, and the biggest losses open on the chart', async ({page}) => {
  await page.setViewportSize({width: 2000, height: 1100}); await open(page, 'telemetry?round=18&laps=ANT,ANT@2026-18-FP1'); await expect(page.locator('.trace-laps button')).toHaveText(['ANT', 'ANT FP1']);
  const biggest = page.locator('.corner-speeds .q.r').first(); await expect(biggest).toBeVisible(); await expect(page.locator('.trace-over')).toBeHidden(); await biggest.click(); await expect(page.locator('.trace-over')).toBeVisible();
  await page.locator('.chips .add').click(); const sources = page.locator('[data-source] option');
  await expect(sources.first()).toHaveText('Add from another session');
  await expect(sources.last()).toHaveText('Earlier years');
  await expect(sources.filter({hasText: /^Practice 1$/})).toHaveCount(1);
  await expect(sources.filter({hasText: /^Qualifying$/})).toHaveCount(0);
   await expect(page.locator('.picked button').nth(1)).toHaveText(/Antonelli\s*FP1/); await expect(page.locator('.lap-cell[aria-pressed=true]')).toHaveCount(1);
});
test('race pace comes ready made, without the laps of every race', async ({page}) => {
  const asked = []; page.on('request', r => asked.push(r.url())); await open(page, 'cars/pace'); expect(asked.some(u => /race-pace\/2026\.json/.test(u))).toBe(true); expect(await page.locator('.pace tbody tr').count()).toBeGreaterThan(9);
});

test('a start counts from the moment the field launches, and signed figures are green or red', async ({page}) => {
  await open(page, 'cars/starts?year=2026&round=16'); const card = page.locator('section', {has: page.locator('.launch')});
  await expect(card.locator('h2')).toContainText('end of lap 2'); await expect(card.locator('th', {hasText: 'After lap 3'})).toBeVisible();
  // Bearman left the pit lane long after the field in Madrid: no launch time, and the cell says so.
  await expect(page.locator('.starts tbody tr', {hasText: 'Bearman'}).locator('.none.said', {hasText: '+19s'})).toHaveAttribute('title', /after the field/);
  // Austria is whole, and cars that began in the pit lane say so.
  expect(await page.locator('.starts tbody tr td:nth-child(9) .q').count()).toBeGreaterThan(21); await expect(page.locator('.starts tbody tr', {hasText: 'Piastri'}).locator('.none.said', {hasText: 'PIT'})).toHaveCount(1);
  await open(page, 'cars?year=2026'); await expect(page.locator('th', {hasText: /^Change/}).first()).toBeVisible(); await expect(page.locator('td .q.g', {hasText: '−'}).first()).toBeVisible(); await expect(page.locator('td .q.r', {hasText: '+'}).first()).toBeVisible();
});

test('no point of a lap time chart sits on its frame', async ({page}) => {
  await open(page, 'laps?round=18&session=Qualifying'); await expect(page.locator('#story svg').first()).toBeVisible();
  const room = await page.locator('#story svg').first().evaluate(svg => { const y = [...svg.querySelectorAll('.series:not(.tag) > path')].map(p => p.getBBox()).filter(b => b.width); return svg.viewBox.baseVal.height - 28 - Math.max(...y.map(b => b.y + b.height)); });
  expect(room).toBeGreaterThan(12);
});

test('race time is for drivers, and leaving it goes back to teams', async ({page}) => {
  await open(page, 'cars/pace?year=2026'); await expect(page.locator('#pace tbody tr')).toHaveCount(11);
  await page.locator('[data-seg=kind] [data-value=time]').click(); await expect(page.locator('#pace thead')).toContainText('Driver'); await expect(page.locator('[data-seg=subject]')).toHaveCount(0); expect(await page.locator('#pace tbody tr').count()).toBeGreaterThan(20);
  await page.locator('[data-seg=kind] [data-value=race]').click(); await expect(page.locator('#pace tbody tr')).toHaveCount(11); await expect(page.locator('[data-seg=subject] [aria-pressed=true]')).toHaveText('Teams');
});
test('the race chosen in the title goes along to every page about one race, and the season to all of them', async ({page}) => {
  await page.setViewportSize({width: 1500, height: 1000}); await open(page, 'telemetry?round=18'); const nav = name => page.locator('#side nav a', {hasText: name}).first(), title = page.locator('.where h1');
  await page.locator('.pick summary').click(); await expect(page.locator('.races [aria-current]')).toHaveText(/Austin/); await page.locator('.races a', {hasText: 'Kuala Lumpur'}).click(); await expect(title).toHaveText('Kuala Lumpur');
  await nav('Laps').click(); await expect(page).toHaveURL(/laps\?round=16/); await expect(title).toHaveText('Kuala Lumpur');
  await nav('Cars').click(); await expect(page.locator('.top h1')).toHaveText('Cars'); await nav('Tracks').click(); await expect(page).toHaveURL(/tracks\?round=16/); await expect(title).toHaveText('Kuala Lumpur');
  await nav('Tracks').click(); await expect(page.locator('.top h1')).toHaveText('Circuits'); await nav('Season').click(); await page.locator('#side .sub a', {hasText: 'Race weekend'}).click(); await expect(title).toHaveText('Kuala Lumpur');
  await page.locator('.where .next').click(); await expect(title).toHaveText('Singapore'); await nav('Telemetry').click(); await expect(title).toHaveText('Singapore');
  await page.locator('.pick summary').click(); await page.keyboard.press('Escape'); await expect(page.locator('.pick .pop')).toBeHidden();
  await nav('Cars').click(); await expect(page.locator('.top h1')).toHaveText('Cars'); await page.locator('[data-pick=year]').selectOption('2025'); await expect(page).toHaveURL(/year=2025/); await nav('Season').click(); await expect(page).toHaveURL(/season\?year=2025/);
  await page.locator('[data-pick=year]').selectOption('2026'); await expect(page).not.toHaveURL(/year=/); await expect(page.locator('[data-pick=year]')).toHaveValue('2026');
});
test('a race lap left out of the lap times is bridged by dots, and the reader says why', async ({page}) => {
  await page.setViewportSize({width: 1500, height: 1000}); await open(page, 'laps?round=18&session=Race'); await page.locator('[data-seg=story] button', {hasText: 'Lap times'}).click(); const chart = page.locator('#story');
  await expect(chart.locator('[data-bridge]').first()).toBeAttached(); await chart.scrollIntoViewIfNeeded(); await chart.focus(); await page.keyboard.press('End'); const seen = [];
  for (let i = 0; i < 40; i++) { seen.push(await chart.locator('.tip').innerText()); await page.keyboard.press('ArrowLeft'); } expect(seen.join(' ')).toMatch(/VSC, 2:\d\d\.\d{3}/); expect(seen.join(' ')).toMatch(/Pit out, /);
});

test('a chart of places marks the last place, with room beyond it', async ({page}) => {
  await open(page, 'season'); await page.locator('[data-name="course"], .seg').getByRole('button', {name: 'Position', exact: true}).first().click();
  const last = await page.locator('#points svg').first().evaluate(svg => { const lines = [...svg.querySelectorAll('.series:not(.tag) > path')].map(p => p.getBBox()).filter(b => b.width), ticks = [...svg.querySelectorAll('text')].filter(t => /^\d+$/.test(t.textContent)).map(t => Number(t.getAttribute('y')) - 4); return {low: Math.max(...lines.map(b => b.y + b.height)), tick: Math.max(...ticks), frame: svg.viewBox.baseVal.height - 28}; });
  expect(Math.abs(last.low - last.tick)).toBeLessThan(2); expect(last.frame - last.low).toBeGreaterThan(5);
});

test('the lap speed of a circuit is a line without steps', async ({page}) => {
  await open(page, 'tracks?round=1'); await page.locator('#lap').scrollIntoViewIfNeeded(); await expect(page.locator('#lap .plot svg').first()).toBeVisible();
  const steep = await page.locator('#lap .plot svg').first().evaluate(svg => { const d = [...svg.querySelectorAll('g[clip-path*="speed"] > path')].map(p => p.getAttribute('d')).filter(d => d.length > 1500); let worst = 0; for (const line of d) { const q = [...line.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])]); for (let i = 1; i < q.length; i++) if (q[i][0] - q[i - 1][0] < .2) worst = Math.max(worst, Math.abs(q[i][1] - q[i - 1][1])); } return {lines: d.length, worst}; });
  expect(steep.lines).toBeGreaterThan(0); expect(steep.worst).toBeLessThan(8);
});

test('a switch stays under the pointer, and a table keeps its place sideways', async ({page}) => {
  await open(page, 'cars/pace'); const kind = page.locator('[data-seg="kind"] button', {hasText: 'Qualifying'}); await kind.evaluate(b => b.scrollIntoView({block: 'center'})); const at = async b => { const {x, y} = await b.boundingBox(); return [Math.round(x), Math.round(y)]; };
  for (const [seg, text] of [['paceview', 'Chart'], ['paceview', 'Table'], ['kind', 'Qualifying'], ['kind', 'Race pace']]) { const b = page.locator(`[data-seg="${seg}"] button`, {hasText: new RegExp(`^${text}$`)}), before = await at(b); await b.click(); await page.waitForTimeout(400); const after = await at(b); expect(Math.abs(after[0] - before[0]), text).toBeLessThan(3); expect(Math.abs(after[1] - before[1]), text).toBeLessThan(3); }
  await open(page, 'laps?round=18&session=Race'); const table = page.locator('.scroll:has(.every)').first(); await table.evaluate(t => { t.scrollLeft = 80; }); await page.locator('[data-seg="laps"] button', {hasText: 'Gap'}).click(); await page.waitForTimeout(300); expect(await table.evaluate(t => t.scrollLeft)).toBe(80);
});

test('the driving style page opens on every driver, and one of them against his teammate', async ({page}) => {
  await open(page, 'drivers/style?year=2026'); await expect(page.locator('.style-card').nth(18)).toBeVisible(); await expect(page.locator('.style-card').first().locator('.style-like .pill')).toHaveCount(6); expect(await page.locator('.style-card').evaluateAll(v => v.every(c => c.querySelectorAll('li').length >= 4))).toBe(true);
  const season = await page.locator('.style-card').count(); await page.locator('[data-seg="crowd"] button').nth(1).click(); expect(await page.locator('.style-card').count()).toBeGreaterThan(season + 10); await page.locator('[data-seg="crowd"] button').first().click();
  await page.locator('.style-card', {hasText: 'Norris'}).click(); await expect(page.locator(':is(.style-head,.style-one) h2').first()).toHaveText('Norris'); await expect(page.locator(':is(.style-head,.style-one) h2')).toHaveCount(1); await expect(page.locator('#braking svg').first()).toBeVisible();
  await page.locator('[data-seg="against"] button', {hasText: 'teammate'}).click(); await expect(page.locator('#everyone td .q b').first()).toBeVisible();
  await open(page, 'drivers/style?year=2021&a=hamilton&b=bottas'); await expect(page.locator('#cornering svg').first()).toBeVisible(); await expect(page.locator('#everyone thead th')).toHaveCount(15); await page.locator('[data-seg="history"] button').nth(1).click(); await expect(page.locator('#history tbody tr').first()).toBeVisible();
});
test('two traits place every driver, a trait runs through the seasons, and corners split into slow and fast', async ({page}) => {
  await open(page, 'drivers/style?year=2026'); const axis = () => page.locator('#plane svg text').allTextContents(); await expect(page.locator('#plane svg g.tag')).toHaveCount(await page.locator('.style-card').count());
  await page.locator('[data-pick="across"]').selectOption('brake'); expect((await axis()).join(' ')).toContain('Late braking');
  await open(page, 'drivers/style?year=2026&a=hamilton&b=leclerc'); await expect(page.locator('#seasons svg g.tag')).toHaveCount(2); const line = () => page.locator('#seasons svg .series path').first().getAttribute('d'), had = await line();
  await page.locator('[data-pick="followed"]').selectOption('quali'); expect(await line()).not.toBe(had); await expect(page.locator('.card', {hasText: 'Slow and fast corners'}).locator('tbody tr')).toHaveCount(8);
});
test('the three closest and the three least alike are named, and careers can be read without 2026', async ({page}) => {
  await open(page, 'drivers/style?year=2026'); const card = name => page.locator('.style-card', {hasText: name}); await expect(card('Hadjar').locator('.style-like > .kin')).toHaveCount(6); await expect(card('Hadjar')).toContainText('Most unlike'); await expect(card('Lindblad')).toHaveCount(1); const had = await card('Hadjar').innerText();
  await page.locator('[data-seg="until"] button', {hasText: 'Before 2026'}).click(); await expect(page).toHaveURL(/until=2025/); await expect(card('Lindblad')).toHaveCount(0); expect(await card('Hadjar').innerText()).not.toBe(had); await expect(page.locator('[data-seg="until"] [aria-pressed="true"]')).toHaveText('Before 2026');
  await card('Hadjar').click(); await expect(page).toHaveURL(/until=2025/); await expect(page.locator(':is(.style-head,.style-one) h2').first()).toHaveText('Hadjar'); await expect(page.locator(':is(.style-head,.style-one) .person').first().locator('.likes').first().locator('.kin')).toHaveCount(3); await expect(page.locator(':is(.style-head,.style-one) .person').first()).toContainText('Most unlike');
  await page.locator('[data-seg="until"] button', {hasText: 'All seasons'}).click(); await expect(page).not.toHaveURL(/until/); await expect(page.locator(':is(.style-head,.style-one) h2').first()).toHaveText('Hadjar');
});
test('similarity says how close two drivers are in words, the same whichever comes first', async ({page}) => {
  const read = async (a, b) => { await open(page, `drivers/style?year=career&a=${a}&b=${b}`); await expect(page.locator('.likeness section').first().locator('dd')).toHaveCount(4); return page.locator('.likeness section').first().locator('dd').allInnerTexts(); }, WORDS = ['Alike', 'Unlike'];
  const far = await read('hamilton', 'russell'), near = await read('norris', 'hadjar'); expect([...far, ...near].every(w => WORDS.includes(w.trim()))).toBe(true); expect(WORDS.indexOf(far[0].trim())).toBeGreaterThan(WORDS.indexOf(near[0].trim())); expect(await read('russell', 'hamilton')).toEqual(far); await expect(page.locator('.likeness section').nth(2).locator('dd')).toHaveCount(5);
  await open(page, 'drivers/style?year=career&a=antonelli&b=russell'); await expect(page.locator(':is(.style-head,.style-one) h2').first()).toHaveText('Antonelli');
  await open(page, 'drivers/style?year=2026'); const pays = page.locator('.card', {hasText: 'Lap time by trait'}).locator('tbody tr'); await expect(pays).toHaveCount(12); await expect(pays.first()).toContainText('High minimum speed'); await expect(page.locator('#main')).not.toContainText('High-rev');
  await expect(page.locator('#main')).not.toContainText(/very alike|usual|much/i);
});
test('the style cards can go by distinctiveness, and a table row shows its trait over the seasons', async ({page}) => {
  await open(page, 'drivers/style?year=2026'); const names = () => page.locator('.style-card h2').allTextContents(), had = await names(); await page.locator('[data-value="distinct"]').click(); const now = await names(); expect(now).not.toEqual(had); expect([...now].sort()).toEqual([...had].sort());
  await open(page, 'drivers/style?year=2026&a=hamilton&b=leclerc'); await expect(page.locator('.likeness dt')).toHaveCount(14); await page.locator('tr[data-trait="throttle"]').click(); await expect(page.locator('[data-pick="followed"]')).toHaveValue('throttle'); await expect(page.locator('tr[data-trait="throttle"]')).toHaveClass(/on/); await page.locator('#throttle g[data-trait="part"]').click({position: {x: 20, y: 12}}); await expect(page.locator('[data-pick="followed"]')).toHaveValue('part');
});
test('every style score is out of 99, and a card gives the number for the side its words name', async ({page}) => {
  await open(page, 'drivers/style?year=2026'); const on = await page.locator('.style-card li b').allTextContents(); expect(on.length).toBeGreaterThan(70); expect(on.every(t => Number(t) >= 50 && Number(t) <= 99)).toBe(true);
  const row = page.locator('.t.styles tbody tr', {hasText: 'Hamilton'}), heads = await page.locator('.t.styles thead th').allInnerTexts(), at = heads.findIndex(h => /Late\s+braking/.test(h)); expect(Number(await row.locator('td').nth(at).innerText())).toBeGreaterThan(85);
});
test('Cars opens without the season file made ahead, and without the published calendar', async ({page}) => {
  await page.route(/cars-season/, r => r.fulfill({status: 404})); await open(page, 'cars'); await expect(page.locator('#main tbody tr')).toHaveCount(11);
  const source = /APEX_SOURCE_VERSION = "(\w+)"/.exec(await (await page.request.get('/apex/config.js')).text())[1]; let asked = 0; await page.route(/local-captures\/0{24}/, r => { asked++; return r.fulfill({status: 404}); });
  // Simulate a missing calendar without removing the performance data the page needs.
  await page.route(/assets\/data\/local-captures\/index/, async r => {
    const index = await (await r.fetch()).json();
    index.entries['/api/events?year=2026'] = {sourceRevision: source, file: '0'.repeat(24) + '.json.gz'};
    await r.fulfill({json: index});
  });
  await open(page, 'cars'); await expect(page.locator('#main tbody tr')).toHaveCount(11); expect(asked).toBeGreaterThan(0);
});
test('a phone shows one part of the corner at a time', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844}); await open(page, 'drivers/style?year=2026&a=hamilton&b=leclerc'); await expect(page.locator('#braking')).toBeVisible(); await expect(page.locator('#rating')).toBeHidden();
  await page.locator('[data-seg="part"] button', {hasText: 'Pace'}).click(); await expect(page.locator('#rating svg').first()).toBeVisible(); await expect(page.locator('#braking')).toBeHidden();
});
test('the next season can be opened before it starts: Home, Calendar, line-ups, and every other page says when', async ({page}) => {
  expect(await open(page, '?year=2027')).toEqual([]); await expect(page.locator('.seat')).toHaveCount(22); await expect(page.locator('.weekend li')).toHaveCount(5);
  expect(await open(page, 'season/calendar?year=2027')).toEqual([]); await expect(page.locator('#main table').first().locator('tbody tr')).toHaveCount(24); expect(await open(page, 'drivers?year=2027')).toEqual([]); await expect(page.locator('.seat')).toHaveCount(22);
  for (const path of ['season', 'cars', 'telemetry', 'laps']) { expect(await open(page, path + '?year=2027'), path).toEqual([]); await expect(page.locator('.wait-links a')).toHaveCount(2); }
  expect(await open(page, 'tracks?year=2027&round=1')).toEqual([]); await expect(page.locator('#map svg')).toBeVisible();
  await page.locator('#lap').scrollIntoViewIfNeeded(); await expect(page.locator('#lap [role=application], #lap[role=application]')).toBeVisible({timeout: 20000});
  expect(await open(page, 'season/calendar')).toEqual([]); await expect(page).toHaveURL(/season\/results$/); await expect(page.locator('#rounds-table tbody tr')).toHaveCount(23); await expect(page.locator('#ahead')).toHaveCount(0); expect(await open(page, 'season/results?show=calendar')).toEqual([]); await expect(page).toHaveURL(/season\/results$/); await page.locator('#rounds-table tbody tr').nth(2).click(); await expect(page).toHaveURL(/weekend\?round=3$/); await expect(page.locator('#one tbody tr')).toHaveCount(22);
});
test('Career adds every season up: profile, head to head, teammates, all drivers and driving style', async ({page}) => {
  expect(await open(page, 'drivers?year=career&driver=michael_schumacher')).toEqual([]); const facts = page.locator('.card').first(); for (const t of ['19', '91', '155', '68', '77']) await expect(facts).toContainText(t); await expect(page.locator('#main table').first().locator('tbody tr')).toHaveCount(19);
  expect(await open(page, 'drivers/head-to-head?year=career&a=hamilton&b=alonso')).toEqual([]); await expect(page.locator('.score')).toContainText('109–109'); await expect(page.locator('#duel')).toContainText('Titles');
  expect(await open(page, 'drivers/head-to-head?year=career&a=max_verstappen&b=michael_schumacher')).toEqual([]); await expect(page.locator('.score')).toContainText('Titles'); await expect(page.getByText('As teammates')).toHaveCount(0);
  expect(await open(page, 'drivers/teammates?year=career&driver=alonso')).toEqual([]); await expect(page.locator('#main table').first().locator('tbody tr')).toHaveCount(14);
  // Two sources, one driver: his first seasons are his too.
  expect(await open(page, 'drivers/head-to-head?year=career&a=sainz&b=max_verstappen')).toEqual([]); await expect(page.getByText('As teammates')).toHaveCount(1); await expect(page.locator('.person').first()).toContainText('2015–26');
  expect(await open(page, 'drivers/all?year=career')).toEqual([]); const now = await page.locator('.all tbody tr').count(); await page.getByRole('button', {name: 'Since 1991'}).click(); expect(await page.locator('.all tbody tr').count()).toBeGreaterThan(now + 50);
  expect(await open(page, 'drivers/style?year=career&a=perez&b=max_verstappen')).toEqual([]); await expect(page.locator('.likeness dt')).toHaveCount(14); await expect(page.locator('#rating svg').first()).toBeVisible();
  // The choice goes along between the Drivers pages, and not beyond them.
  await page.locator('#side a', {hasText: 'Head to head'}).click(); await expect(page).toHaveURL(/head-to-head\?.*year=career/); await expect(page.locator('#side a', {hasText: 'Cars'})).toHaveAttribute('href', /cars$/); await page.locator('[data-pick="year"]').selectOption('2024'); await expect(page).toHaveURL(/year=2024/);
});
test('drivers of different teams are set beside each other by career, teammates by season, and a chosen season holds', async ({page}) => {
  await open(page, 'drivers/style?year=2026&a=leclerc&b=hamilton'); await page.locator('[data-pick="b"]').selectOption('norris'); await expect(page).toHaveURL(/year=career/); await expect(page.locator(':is(.style-head,.style-one) h2').nth(1)).toHaveText('Norris'); await page.locator('[data-pick="year"]').selectOption('2026'); await expect(page.locator('[data-pick="year"]')).toHaveValue('2026'); await expect(page.locator(':is(.style-head,.style-one) h2').nth(1)).toHaveText('Norris');
  // Only what is less sure than the season's others is faint, not the season.
  const cells = page.locator('#everyone tbody td .q'), faint = page.locator('#everyone tbody td .loose'); await expect(faint.first()).toBeAttached(); expect(await faint.count()).toBeLessThan(await cells.count() * .35);
});
test('who drives like whom, and what is the same and different in words', async ({page}) => {
  await open(page, 'drivers/style?year=2026&a=hamilton&b=norris'); const card = page.locator('#relatives'), rows = card.locator('> div').first().locator('tbody tr'); await expect(rows).toHaveCount(12); expect(await rows.first().locator('td').allInnerTexts()).not.toContain('');
  await expect(card).toContainText('Most unlike'); const match = () => rows.locator('td:first-child').allTextContents(), whole = await match();
  await page.getByRole('button', {name: 'Into corners', exact: true}).click(); await expect.poll(match).not.toEqual(whole);
});
test('careers go back to 1991 and add up to the known totals', async ({page}) => {
  for (const [id, titles, dsq, more] of [['michael_schumacher', 7, 1, [['Wins', 91], ['Podiums', 155], ['Poles', 68], ['Fastest laps', 77]]], ['hamilton', 7, 0, []]]) { await open(page, 'season/history?a=' + id); await expect(page).toHaveURL(new RegExp('drivers\\?.*driver=' + id)); await expect(page.locator('.profile-facts div:has(> dt)', {hasText: 'Titles'}).locator('dd').first()).toContainText(new RegExp(`^${titles}\\b`)); const drawn = (await page.locator('.kinds svg').first().locator('text').allTextContents()).join(' '); for (const [name, n] of more) expect(drawn).toMatch(new RegExp(`${name} ${n}\\b`)); await expect(page.locator('#main table').getByText('DSQ')).toHaveCount(dsq); }
  await expect(page.locator('.stand img')).toHaveCount(1); await open(page, 'drivers?year=career&driver=michael_schumacher'); await expect(page.locator('.stand img')).toHaveCount(0);
});
test('a season is set beside the others, for a driver and a team', async ({page}) => {
  await open(page, 'season/history'); await expect(page.locator('#main table')).toHaveCount(1); await page.locator('#field tr[data-subject=norris]').click(); await expect(page).toHaveURL(/drivers\?.*driver=norris/); await open(page, 'season/history');
  await page.locator('[data-seg="kind"] button').nth(1).click(); await expect(page.locator('#main table')).toHaveCount(2); await expect(page.locator('#main table td', {hasText: 'Toro Rosso'})).toHaveCount(0);
});
test('the session goes along between Telemetry and Laps, and the compared laps are there on the way back', async ({page}) => {
  await open(page, 'telemetry?round=18&session=Qualifying&laps=ANT,LEC'); await expect(page.locator('#turn tbody tr')).toHaveCount(2); const nav = name => page.locator('#side nav > a', {hasText: name});
  await nav('Laps').click(); await expect(page).toHaveURL(/laps\?round=18&session=Qualifying$/); await nav('Season').click(); await nav('Telemetry').click(); await expect(page).toHaveURL(/session=Qualifying&laps=ANT,LEC/);
  for (let i = 0; i < 2; i++) { await page.locator('.lap-chip .x').first().click(); await expect(page.locator('.lap-chip')).toHaveCount(1 - i); } await nav('Laps').click(); await nav('Telemetry').click(); await expect(page.locator('#chooser')).toBeVisible();
  for (const code of ['VER', 'NOR', 'HAM']) await page.locator(`[data-add=${code}]`).click(); await page.locator('.lap-cell[aria-pressed=false]:not(.short)').first().click(); await expect(page.locator('[data-apply]')).toHaveText('Compare laps');
  await page.getByRole('button', {name: 'Fastest laps', exact: true}).click(); await page.getByRole('button', {name: 'Compare fastest laps'}).click(); await expect(page.locator('.lap-chip')).toHaveCount(3);
});
test('a drop-down shows a driver\'s number and a race\'s flag, and is worked from the keyboard', async ({page}) => {
  await open(page, 'drivers/head-to-head'); const face = page.locator('.select:has([data-pick="a"]) .face'); await face.press('ArrowDown'); await expect(page.locator('.menu-options [role=option] .pill')).toHaveCount(25); await page.keyboard.type('lew'); await expect(page.locator('.menu-options [role=option]')).toHaveCount(1); await page.keyboard.press('Enter'); await expect(page).toHaveURL(/a=hamilton/); await expect(face.locator('.pill')).toHaveText('44'); await face.click(); await page.keyboard.press('Escape'); await expect(page.locator('.menu-list')).toHaveCount(0); await expect(face).toBeFocused();
  await open(page, 'cars/starts'); await expect.poll(()=>page.locator('[data-pick="round"] option[data-mark*=flag]').count()).toBeGreaterThan(5); await page.locator('[data-seg="metres"] button', {hasText: /^100 m/}).click(); await expect(page.locator('.starts')).toContainText('STALL');
});
test('a corner pressed on the lap chart is the one looked at closely', async ({page}) => {
  await open(page, 'telemetry?round=18&laps=ANT,LEC'); await expect(page.locator('#turn tbody tr')).toHaveCount(2); await page.locator('#traces [data-corner]').first().click(); await expect(page.locator('[data-pick="turn"]')).toHaveValue('0'); expect(Number(await page.locator('#turn tbody tr').first().locator('td').nth(3).innerText())).toBeLessThan(120);
});
test('a phone sees the latest round and the total of a table, and one driver of a race at a time', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844}); await open(page, 'season'); await page.waitForTimeout(300); const inside = async l => { const b = await l.boundingBox(); return b.x >= 0 && b.x + b.width <= 391; };
  const heads = page.locator('.matrix thead th'); expect(await inside(heads.last())).toBe(true); expect(await inside(page.locator('.matrix thead th:has(.round)').last())).toBe(true);
  await open(page, 'laps?round=18&session=Race'); await expect(page.locator('[data-pick="reading"]')).toBeVisible(); const lap = () => page.locator('#laps-table tbody tr').nth(3).innerText(), had = await lap(); await page.locator('[data-pick="reading"]').selectOption({index: 5}); expect(await lap()).not.toBe(had);
});
test('before March the site opens on the season that has been run', async ({page}) => {
  await page.clock.setFixedTime(new Date('2027-01-10T12:00:00Z')); await open(page, 'season'); await expect(page.locator('[data-pick="year"]')).toHaveValue('2026'); await expect(page.locator('#main tbody tr').first()).toContainText('Antonelli');
  await page.clock.setFixedTime(new Date('2027-03-20T12:00:00Z')); await open(page, 'season'); await expect(page.locator('[data-pick="year"]')).toHaveValue('2027');
});
test('every dot on the style charts names its driver, wherever it stands on the row', async ({page}) => {
  await open(page, 'drivers/style?year=2026&a=max_verstappen'); for (const id of ['rating', 'cornering']) {
    const chart = page.locator('#' + id); await chart.scrollIntoViewIfNeeded(); await page.waitForTimeout(900); const dots = await chart.evaluate(e => [...e.querySelectorAll('svg circle')].filter(c => !c.closest('.reader')).map(c => { const r = c.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })); expect(dots.length).toBeGreaterThan(50);
    const silent = []; for (const [x, y] of dots) { await page.mouse.move(5, 5); await page.mouse.move(x, y); if (!await chart.locator('.tip').isVisible() || !/From average|\d{1,2}/.test(await chart.locator('.tip').innerText())) silent.push([x, y]); } expect(silent, id).toEqual([]); expect(await chart.locator('.reader circle').first().getAttribute('fill')).toMatch(/^var/);
  }
});
test('two drivers are a circle and a diamond, in their team colour and white between teammates', async ({page}) => {
  await open(page, 'drivers/head-to-head?a=hamilton&b=leclerc'); await expect(page.locator('.versus .mk')).toHaveCount(2); await page.locator('[data-seg="versus"] button', {hasText: 'To leader'}).click(); await expect(page.locator('#versus svg .series path[stroke-linejoin="round"]').first()).toBeAttached(); const pair = () => page.evaluate(() => ['--pair1', '--pair2'].map(k => document.documentElement.style.getPropertyValue(k)));
  const [first, second] = await pair(); expect(first).not.toBe(second); expect(['#ffffff', '#15171c']).toContain(second); await open(page, 'drivers/head-to-head?a=hamilton&b=norris'); expect(['#ffffff', '#15171c']).not.toContain((await pair())[1]);
  // The names and the score never run into each other, whatever the width.
  for (const width of [1440, 1250, 1100, 1000, 920, 390]) { await page.setViewportSize({width, height: 900}); await page.waitForTimeout(150); const over = await page.evaluate(() => { const box = q => [...document.querySelectorAll(q)].map(e => e.getBoundingClientRect()), out = document.querySelector('.versus').closest('.card').getBoundingClientRect(), parts = [...box('.versus .person>div'), ...box('.score>div')]; return parts.some(p => p.right > out.right || p.left < out.left) || parts.some((p, i) => parts.slice(i + 1).some(q => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1)); }); expect(over, `at ${width}`).toBe(false); }
});
test('a season before 2026 draws its laps from the public archive', async ({page}) => {
  const asked = [], n = 600, tel = {time: [], distance: [], speed: [], throttle: [], brake: [], rpm: [], gear: [], drs: [], x: [], y: []}; for (let i = 0; i <= n; i++) { const a = i / n * 2 * Math.PI; tel.time.push(i / n * 79.327); tel.distance.push(i / n * 5760); tel.speed.push(260 + 40 * Math.sin(a * 6)); tel.throttle.push(100); tel.brake.push(0); tel.rpm.push(11000); tel.gear.push(8); tel.drs.push(0); tel.x.push(9000 * Math.cos(a)); tel.y.push(9000 * Math.sin(a)); }
  await page.route('https://raw.githubusercontent.com/**', r => { asked.push(decodeURIComponent(r.request().url())); const json = /laptimes/.test(r.request().url()) ? {lap: [1, 2], time: ['None', 79.327]} : {tel}; return r.fulfill({json, headers: {'access-control-allow-origin': '*'}}); });
  await open(page, 'tracks?year=2024&round=16'); await page.locator('#lap').scrollIntoViewIfNeeded(); await expect(page.locator('#lap-title')).toHaveText('Lap by distance'); expect(asked.some(u => /TracingInsights\/2024\/main\/Italian Grand Prix\/Qualifying\/NOR\/2_tel\.json$/.test(u)), asked.join()).toBe(true);
});

test('a visitor’s own computer is never contacted, and Live gives him the next race', async ({page, baseURL}) => {
  const asked = []; page.on('request', r => { if (/:54123\//.test(r.url())) asked.push(r.url()); }); // Keep ES modules on the visitor origin in WebKit as well as Chromium.
  await page.route('http://apex.test/**', async r => {
    const url = r.request().url().replace('http://apex.test', new URL(process.env.APEX_SITE || baseURL).origin);
    await r.fulfill({response: await r.fetch({url})});
  });
  await page.goto('http://apex.test/apex/live'); await expect(page.locator('.weekend')).toBeVisible(); await expect(page.getByText('Start live timing')).toHaveCount(0); expect(asked).toEqual([]);
});
test('telemetry opens on the two fastest laps in a race week, and leaves the choice open the rest of the year', async ({page}) => {
  await page.clock.setFixedTime(new Date('2026-10-26T10:00:00Z')); await open(page, 'telemetry'); await expect(page).toHaveURL(/round=18.*laps=[A-Z]{3}\.\d+,[A-Z]{3}\.\d+/);
  await page.clock.setFixedTime(new Date('2026-12-26T10:00:00Z')); await open(page, 'telemetry'); await expect(page.getByRole('heading', {name: 'Choose laps'})).toBeVisible(); expect(page.url()).not.toContain('laps=');
});
test('a race that moved does not take its old circuit’s name with it', async ({page}) => {
  await open(page, 'tracks?year=2027&round=1'); await expect(page.locator('main')).toContainText('5.366 km'); await expect(page.locator('main')).not.toContainText('5.477 km');
});
test('How it works explains the figures, on a page of its own', async ({page}) => {
  await open(page, 'how-it-works'); await expect(page.getByRole('heading', {name: 'Ratings'})).toBeVisible(); const style = page.locator('.how-style dt'); for (const name of ['Late braking', 'U/V-shaped corners', 'Time on the brake', 'Similarity']) await expect(style.filter({hasText: name}).first()).toBeVisible(); await expect(page.locator('#side a[aria-current]')).toHaveText('How it works');
});
test('every trait can be read on a scale with every driver named, and pressing one follows him down all of them', async ({page}) => {
  for (const [path, at] of [['drivers/style', '#traits'], ['drivers/style?a=antonelli&b=russell', '#everyone']]) {
    await open(page, path); const table = page.locator(at), drivers = await table.locator('tbody tr').count(); await page.locator('[data-seg=layout] [data-value=scale]').click();
    const lines = await table.locator('g.tag').evaluateAll(tags => { const rows = new Map(); for (const t of tags) { const k = t.dataset.series; rows.set(k, (rows.get(k) || 0) + 1); } return [rows.size, tags.filter((t, i) => tags.slice(i + 1).some(o => { const a = t.firstElementChild.getBoundingClientRect(), b = o.firstElementChild.getBoundingClientRect(); return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1; })).length]; });
    expect(lines).toEqual([drivers, 0]); expect(await table.locator('svg').first().evaluate(svg => { const floor = [...svg.querySelectorAll('rect[height="4"]')].map(r => Number(r.getAttribute('y'))); return [...svg.querySelectorAll('g.tag rect')].filter(r => { const y = Number(r.getAttribute('y')); return !floor.some(f => f > y && f - y < 260); }).length; })).toBe(0); await table.locator('g.tag', {hasText: 'LEC'}).first().click(); expect(await table.locator('g.tag.on').count()).toBeGreaterThan(10);
  }
});

test('a scrolled lap row highlights its pinned cells and only that row', async ({page}) => {
  await open(page, 'laps?round=18');
  const table = page.locator('#laps-table .every');
  await table.evaluate(t => { t.parentElement.scrollLeft = 370; });
  await table.locator('tbody tr').nth(2).locator('td').nth(1).hover();
  const state = await table.evaluate(t => {
    const paint = c => getComputedStyle(c).backgroundColor;
    const [position, driver, time] = t.tBodies[0].rows[2].cells;
    return {gap: driver.getBoundingClientRect().left - position.getBoundingClientRect().right,
      same: paint(position) === paint(driver) && paint(driver) === paint(time),
      distinct: paint(driver) !== paint(t.tBodies[0].rows[1].cells[1]),
      tableFill: getComputedStyle(t).backgroundColor};
  });
  expect(Math.abs(state.gap)).toBeLessThan(1);
  expect(state.same && state.distinct).toBe(true);
  expect(state.tableFill).toBe('rgba(0, 0, 0, 0)');
});
test('the teammate numbers fit on a phone and a large screen', async ({page}) => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({width, height: 900});
    await open(page, 'drivers/head-to-head?year=2026');
    const card = page.locator('.duel-card').first();
    await expect(card).toBeVisible();
    expect(await card.evaluate(a => [...a.querySelectorAll('header, .tallies > div, b')].every(e => e.scrollWidth <= e.clientWidth + 1))).toBe(true);
  }
});

test('telemetry readouts stay in view and clear of the pointer', async ({page}) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({width, height: 900});
    await open(page, 'telemetry?round=18&laps=ANT,LEC,RUS');
    const chart = page.locator('#traces .trace-plot').first();
    await chart.evaluate(e => e.scrollIntoView({block: 'center', behavior: 'instant'}));
    const box = await chart.boundingBox();
    for (const fraction of [.13, .5, .92]) {
      const x = box.x + box.width * fraction, y = box.y + box.height * .45;
      await page.mouse.move(x, y);
      const tip = chart.locator('.tip');
      await expect(tip).toBeVisible();
      const r = await tip.boundingBox();
      expect(r.x >= 0 && r.y >= 0 && r.x + r.width <= width && r.y + r.height <= 900).toBe(true);
      expect(x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height).toBe(false);
      expect(await tip.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
    }
  }
});
test('a weekend nobody captured is read from the files made of the public archive, in the tyre colours of its season', async ({page}) => {
  await open(page, 'laps?year=2018&round=14&session=Race'); await expect(page.locator('#main')).toContainText('1:22.497'); await expect(page.locator('#main')).not.toContainText(/Not published|undefined|NaN/);
  // Pit-cycle components are signed, unlike lap times. Still reject negative times elsewhere.
  await expect(page.locator('#main .card:not(.pit-cycles)').filter({hasText:'−'})).toHaveCount(0); await expect(page.locator('html')).toHaveAttribute('data-tyres', '2018');
  await open(page, 'laps?year=2023&round=4&session=Sprint%20Shootout'); await expect(page.locator('#main')).toContainText('1:41.697');
  // Las Vegas, first practice of 2026: a wet track and not one timed lap.
  await open(page, 'laps?year=2026&round=21&session=Practice%201'); await expect(page.locator('#main')).toContainText('Verstappen'); await expect(page.locator('#main .card')).toHaveCount(1);
});
test('a new visit to Telemetry starts with nothing chosen, whatever was compared before', async ({page}) => {
  await page.addInitScript(() => { if (!sessionStorage.length) localStorage.setItem('apex-next-last', JSON.stringify({year: 2026, round: 23, session: 'Qualifying', laps: 'ANT.20,VER.15'})); });
  await open(page, 'telemetry'); await expect(page.locator('#chooser')).toBeVisible(); await expect(page.locator('.lap-chip')).toHaveCount(0); expect(new URL(page.url()).searchParams.get('laps')).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('apex-next-last'))).toBeNull();
});
for (const width of [320, 390, 768, 1024, 1440, 2560]) test(`nothing is cut, too small or wider than the page at ${width} px`, async ({page}) => {
  test.setTimeout(120000); await page.setViewportSize({width, height: 900});
  for (const path of ['', 'telemetry?round=18&laps=VER,ANT', 'laps?round=91', 'season', 'season/history', 'season/weekend?round=9', 'drivers/head-to-head', 'drivers/teammates', 'drivers/style?a=norris&b=piastri', 'tracks?round=22']) {
    await open(page, path); await expect(page.locator('#main .card').first()).toBeVisible({timeout: 20000}); await page.waitForTimeout(500);
    const found = await page.evaluate(() => { const out = [], seen = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
      if (document.documentElement.scrollWidth > innerWidth + 1) out.push('page ' + document.documentElement.scrollWidth);
      for (const svg of document.querySelectorAll('#main .plot svg')) { const box = svg.getBoundingClientRect(); for (const t of svg.querySelectorAll('text')) { if (!seen(t) || !t.textContent.trim()) continue; const r = t.getBoundingClientRect(); if (r.left < box.left - 2 || r.right > box.right + 2) out.push('outside ' + t.textContent); } }
      for (const e of document.querySelectorAll('#main :is(b,strong,h1,h2,h3,td,th,span)')) if (seen(e) && !e.closest('svg,.sr') && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && parseFloat(getComputedStyle(e).fontSize) < 10) out.push('small ' + e.textContent);
      return out; });
    expect(found, path || 'home').toEqual([]);
  }
});
test('the qualifying gap of two teammates counts sprint qualifying, and is one figure on every page', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 1000}); await open(page, 'drivers/teammates?year=2026'); const card = page.locator('.duel-card', {hasText: 'Verstappen'}); await expect(card.locator('.mate-gap b')).toHaveText('0.17%');
  await card.click(); await expect(page.locator('.score small').first()).toHaveText('0.17 ± 0.07% VER'); await expect(page.locator('tr', {hasText: 'Sprint quali, %'})).toHaveCount(1); await expect(page.locator('#versus foreignObject .flag')).toHaveCount(23);
});
test('three laps side by side keep their figures apart', async ({page}) => {
  for (const width of [1024, 1180, 1440]) { await page.setViewportSize({width, height: 900}); await open(page, 'telemetry?round=22&session=Race&laps=NOR,VER,HAM'); await expect(page.locator('.lap')).toHaveCount(3);
    expect(await page.locator('.lap').evaluateAll(laps => laps.flatMap(lap => { const parts = [...lap.querySelectorAll('.meta, .to, .big, .name, .sector b, .sector em, .minis-row')].map(e => e.getBoundingClientRect()).filter(r => r.width); return parts.flatMap((p, i) => parts.slice(i + 1).filter(q => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 2).map(() => 'overlap')); })), String(width)).toEqual([]); }
});
test('a race weekend brings one round together, from every year', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 1000}); await open(page, 'season/weekend?round=9'); const cards = page.locator('#main .card h2');
  await expect(cards).toHaveText(['Race, 5 Jul', 'Classification']); const rows = page.locator('#one tbody tr'); await expect(rows).toHaveCount(22); await expect(rows.first()).toContainText('Leclerc');
  await page.locator('#one th button', {hasText: 'Quali pace'}).click(); await expect(rows.first()).toContainText('Antonelli'); await page.locator('[data-seg=list] button', {hasText: /^Qualifying$/}).click(); await expect(page.locator('#one thead')).toContainText('Q3');
});
test('the 2018 races nobody captured have their qualifying, race and pit figures', async ({page}) => {
  for (const [round, driver] of [[14, 'RIC'], [20, 'HUL'], [21, 'RAI']]) { await open(page, 'season/weekend?year=2018&round=' + round); await expect(page.locator('#one tbody tr', {hasText: {RIC: 'Ricciardo', HUL: 'Hülkenberg', RAI: 'Räikkönen'}[driver]})).toContainText('DNF'); }
});
test('drivers are matched by technique, or by technique and speed', async ({page}) => {
  await open(page, 'drivers/style?year=2026'); await expect(page.locator('.style-card .style-like').first()).toBeVisible(); const kin = () => page.locator('.style-card .style-like').allInnerTexts(), had = await kin(); await page.locator('[data-seg=matched] [data-value=pace]').click(); expect(await kin()).not.toEqual(had);
  await page.locator('[data-seg=matched] [data-value=style]').click(); expect(await kin()).toEqual(had);
});
test('a season whose file fails on the way is asked for again, and never left out in silence', async ({page}) => {
  let failed = 0; const url = '**/driving-style/2019.json'; await page.route(url, route => (failed++ ? route.continue() : route.fulfill({status: 503, body: ''})));
  await open(page, 'drivers/style?year=career&a=max_verstappen&b=perez'); await expect(page.locator('#seasons svg')).toBeVisible(); expect(failed).toBe(2);
  await page.unroute(url); await page.route(url, route => route.abort()); await page.goto('/apex/drivers/style?year=career&a=max_verstappen&b=perez'); await expect(page.locator('#main')).toContainText('This page did not load', {timeout: 15000});
  await page.unroute(url); await page.locator('[data-do=retry]').click(); await expect(page.locator('#seasons svg')).toBeVisible();
});

test('one way everywhere: Back and a reload keep the place, a menu keeps the wheel, a figure is chosen in sight, and nothing moves under the pointer', async ({page}) => {
  await open(page, 'season'); await page.evaluate(() => scrollTo(0, 300)); await page.waitForTimeout(200); await page.evaluate(() => document.querySelector('#side a[href*="cars"]').click()); await expect(page.locator('.top h1')).toHaveText('Cars'); expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.goBack(); await expect(page.locator('.top h1')).toHaveText('Standings'); await expect.poll(() => page.evaluate(() => scrollY)).toBe(300); await page.reload(); await expect(page.locator('.matrix')).toBeVisible(); await expect.poll(() => page.evaluate(() => scrollY)).toBe(300);
  await open(page, 'drivers/head-to-head?a=norris&b=piastri'); await page.locator('.top .face').nth(1).click(); await page.locator('.menu-options').last().hover(); await page.mouse.wheel(0, 2000); await page.waitForTimeout(300); expect(await page.evaluate(() => scrollY)).toBe(0); await page.keyboard.press('Escape');
  for (const path of ['season/history', 'season/history?kind=teams', 'drivers?year=career&driver=alonso', 'drivers/head-to-head?year=career&a=hamilton&b=alonso']) { await open(page, path); await expect(page.locator('[data-pick=measure]')).toHaveCount(0); await page.locator('.figures [data-value=wins]').click(); await expect(page.locator('.figures [data-value=wins]')).toHaveAttribute('aria-pressed', 'true'); await expect(page.locator('#which, #what').first()).toContainText('Wins'); }
  await open(page, 'season/history'); await expect(page.locator('#field tr[data-subject=hamilton] .title')).toHaveCount(7); await expect(page.locator('#field tr[data-subject=alonso] .title')).toHaveCount(2); expect(await page.locator('#field tr[data-subject=max_verstappen] .q[title*="Red Bull"]').evaluateAll(v => new Set(v.map(q => getComputedStyle(q).backgroundColor)).size), 'one colour for a team over all its years').toBe(1);
  await open(page, 'tracks?round=3'); await expect(page.locator('.kinds svg')).toHaveCount(3); await expect(page.locator('#beside .runs li')).toHaveCount(7); await page.locator('#beside .runs li').first().hover(); await expect(page.locator('#map .lit')).toHaveCount(1); await expect(page.locator('.card', {hasText: 'Races since 2018'}).locator('tbody tr')).toHaveCount(7); const size = () => page.locator('.card').evaluateAll(v => v.map(e => Math.round(e.getBoundingClientRect().height)).join()); await page.waitForTimeout(1500); const before = await size(); for (const row of await page.locator('#main tbody tr').all()) await row.hover(); expect(await size()).toBe(before);
});
test('figures are drawn among the others, a driver is lit in every card, and the last race plays a lap at a time', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 1000}); expect(await open(page, 'drivers?driver=antonelli')).toEqual([]); await expect(page.locator('.profile .kinds svg')).toHaveCount(3); await expect(page.locator('.profile .fact-lists')).toHaveCount(0);
  await open(page, 'cars'); await expect(page.locator('.over th')).toHaveText(['Lap time', 'Corners', 'Straights', 'Tyres and stops', 'Results']); await page.locator('.main-table tbody tr').nth(1).hover(); await expect(page.locator('.plot .series.on').first()).toBeAttached();
  await page.locator('h1').hover(); await expect(page.locator('.plot .series.on')).toHaveCount(0); expect(await open(page, 'live')).toEqual([]);
  const tower = page.locator('[data-tower] tbody tr'), lap = page.locator('#last-race .at b'); await expect(tower).toHaveCount(22); const last = await lap.textContent(); await page.locator('[data-play]').click(); await expect(lap).toHaveText('Lap 3', {timeout: 8000}); await page.locator('[data-play]').click(); await expect(tower).toHaveCount(22); expect(last).not.toBe('Lap 3');
});
test('a phone has two lines above a page and one part of a session at a time', async ({browser}) => {
  const page = await (await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true})).newPage();
  for (const path of ['drivers', 'cars/pace', 'drivers/style', 'drivers/head-to-head?a=antonelli&b=russell', 'telemetry', 'laps']) { await open(page, path); expect((await page.locator('.top').boundingBox()).height, path).toBeLessThan(105); }
  const cards = page.locator('#main .card h2'); await expect(cards).toHaveText(['', 'Every lap'].slice(1)); await page.locator('[data-seg=section] [data-value=tyre]').click(); await expect(cards).toHaveText(['Race laps by tyre']); await page.context().close();
});
test('more than six laps compare, each in a colour of its own, and the arrows go from driver to driver', async ({page}) => {
  await open(page, 'telemetry?round=18&session=Qualifying'); await page.locator('[data-match=top]').click(); await expect(page.locator('.picked button')).toHaveCount(3); await page.locator('[data-match=mates]').click(); const before = await page.locator('.picked button').count(); expect(before).toBeGreaterThan(3);
  while (await page.locator('.picked button').count() < 9) await page.locator('.tick[aria-pressed=false]').first().click();
  await page.locator('[data-see]').first().focus(); await page.keyboard.press('ArrowDown'); await expect(page.locator('[data-see]').nth(1)).toBeFocused(); await expect(page.locator('[data-see]').nth(1)).toHaveAttribute('aria-expanded', 'true');
  await page.locator('[data-apply]').click(); await expect(page.locator('.lap-chip')).toHaveCount(9); await expect(page.locator('.trace-plot svg')).toBeVisible(); const colours = await page.evaluate(() => Array.from({length: 9}, (_, i) => document.documentElement.style.getPropertyValue(`--lap${i + 1}`))); expect(new Set(colours).size).toBe(9);
});
test('the race menu answers the pointer, and the race pressed is shown at once', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 1000}); await open(page, 'telemetry?round=18&session=Qualifying'); await page.locator('.pick summary').click(); const race = page.locator('.races a:not([aria-current])').nth(2), fill = () => race.evaluate(e => getComputedStyle(e).backgroundColor), plain = await fill();
  await race.hover(); await expect.poll(fill).not.toBe(plain); await race.evaluate(e => { window.lit = null; addEventListener('click', () => { window.lit = e.getAttribute('aria-current'); }); }); await race.click(); expect(await page.evaluate(() => window.lit)).toBe('true');
});
