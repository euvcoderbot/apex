// The site at /apex/: every page loads with real published data, without errors, at desktop and phone width.
import {test, expect} from '@playwright/test';

const pages = ['', 'telemetry?round=18', 'laps?round=18', 'live', 'cars', 'cars/pace', 'cars/corners', 'cars/tyres', 'cars/starts', 'cars/upgrades', 'cars/reliability', 'season', 'season/results',
  'drivers', 'drivers/head-to-head?a=antonelli&b=russell', 'drivers/teammates', 'drivers/all', 'tracks', 'tracks?round=18'];
const open = async (page, path) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  // This checkout's car files are from an earlier calculation version; the published site has current ones.
  await page.route('**/config.js*', async r => { const x = await r.fetch(); await r.fulfill({response: x, body: (await x.text()) + ";window.APEX_BACKEND_VERSION='95272b8c86a3b0b51eca';"}); });
  await page.goto('/apex/' + path); await expect(page.locator('header.top h1')).toBeVisible({timeout: 20000}); return errors;
};
for (const [name, width] of [['desktop', 1440], ['phone', 390]]) {
  test(`every page loads at ${name} width`, async ({page}) => {
    test.setTimeout(120000); await page.setViewportSize({width, height: 900});
    for (const path of pages) {
      const errors = await open(page, path); expect(errors, path).toEqual([]);
      await expect(page.getByText('This page did not load'), path).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path + ' does not scroll sideways').toBe(true);
    }
  });
}
test('each lap keeps its own weather, apart from the comparison', async ({page}) => {
  await open(page, 'telemetry?round=18');
  await expect(page.locator('.lap .weather')).toHaveCount(2); await expect(page.locator('#traces [data-corner]')).toHaveCount(20);
  await expect(page.locator('.card', {hasText: 'In corners'}).filter({hasText: 'Humidity'})).toHaveCount(0);
});
test('head to head shows only the two drivers', async ({page}) => {
  await open(page, 'drivers/head-to-head?a=antonelli&b=russell');
  await expect(page.locator('#main .pill').filter({hasNotText: /^(12|63)$/})).toHaveCount(0);
});
test('every car has a visible dot, and no name covers one', async ({page}) => {
  await open(page, 'cars?races=16,18');
  for (const id of ['#trade', '#qr']) {
    const hit = await page.locator(id).evaluate(node => {
      const dots = [...node.querySelectorAll('circle')].map(c => [+c.getAttribute('cx'), +c.getAttribute('cy')]), tags = [...node.querySelectorAll('rect')].map(r => ['x', 'y', 'width', 'height'].map(k => +r.getAttribute(k)));
      return {dots: dots.length, tags: tags.length, covered: dots.filter(([x, y]) => tags.some(([a, b, w, h]) => x > a - 4 && x < a + w + 4 && y > b - 4 && y < b + h + 4)).length};
    });
    expect(hit).toEqual({dots: 11, tags: 11, covered: 0});
  }
});
test('the trace reads from the keyboard, and links go both ways to the classic site', async ({page}) => {
  await open(page, 'telemetry?round=18');
  await page.locator('.trace-plot').focus(); await page.keyboard.press('End'); await expect(page.locator('#traces .tip')).toBeVisible();
  await page.keyboard.press('+'); await expect(page.locator('.trace-view')).not.toHaveText('Whole lap'); await page.keyboard.press('0'); await expect(page.locator('.trace-view')).toHaveText('Whole lap'); await page.keyboard.press('Home');
  await page.keyboard.press('Escape'); await expect(page.locator('#traces .tip')).toBeHidden();
  await page.getByRole('link', {name: 'Classic site'}).click(); await expect(page).toHaveURL(/\/apex\/classic\/session/);
  await page.getByRole('link', {name: 'New site'}).click(); await expect(page).toHaveURL(/\/apex\/$/);
});
test('a lapped finisher reads as laps down, and standings can be read after an earlier round', async ({page}) => {
  await open(page, 'season/results?round=9');
  await expect(page.locator('#one tbody tr').filter({hasText: 'Sainz'})).toContainText('+1 lap');
  await open(page, 'season?after=10');
  await expect(page.locator('#drivers tbody tr').first()).toContainText('204');
});
test('race pace covers every team that ran, and a circuit opens from the list', async ({page}) => {
  await open(page, 'cars/pace');
  // Seen gaps only: McLaren did not start in China, Cadillac in Austria; Aston Martin ran too few laps in Monaco and Mexico.
  await expect(page.locator('.pace .none')).toHaveCount(4);
  await open(page, 'tracks'); await page.getByRole('link', {name: /Silverstone/}).last().click();
  await expect(page.locator('header.top h1')).toHaveText('Silverstone');
});
test('a wide monitor is filled, with the maps beside the traces', async ({page}) => {
  await page.setViewportSize({width: 2560, height: 1300}); await open(page, 'telemetry?round=18');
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
