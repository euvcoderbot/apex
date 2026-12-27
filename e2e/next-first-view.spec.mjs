import {test, expect} from '@playwright/test';
import {existsSync} from 'node:fs';
import {firstViews, initialDocument, shellPath} from '../lib/first-view.mjs';

test('never serve defaults for selected sessions, years, Live or unknown views', () => {
  expect(initialDocument(new URL('https://example.org/apex/'))).toBe('/apex/');
  for (const path of ['live','telemetry?laps=VER','laps?round=1','?year=2024','cars?scope=season','drivers?driver=albon','season/results?round=1','other']) {
    expect(initialDocument(new URL('/apex/' + path, 'https://example.org'))).toBe(shellPath);
  }
});

for (const [width, colorScheme] of [[1440,'dark'],[390,'light'],[1440,'light'],[390,'dark']]) {
  test('first views before and after startup ' + width + ' ' + colorScheme, async ({context}) => {
    test.skip(!existsSync('public/apex/first/shell/index.html'), 'Build with APEX_FIRST_VIEWS=1');
    test.setTimeout(180000);
    // Isolate each document so a pending idle prefetch from Home cannot
    // be reported by WebKit as a load failure on the following page.
    for (const path of firstViews) {
      const page = await context.newPage();
      await page.setViewportSize({width,height:900});
      await page.emulateMedia({colorScheme});
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/apex/**', async route => {
        const req = route.request();
        if (!req.isNavigationRequest()) return route.continue();
        const path = initialDocument(new URL(req.url()));
        return route.fulfill({path:'public' + path + 'index.html'});
      });
      const gate = Promise.withResolvers();
      await page.route('**/next.js*', async route => { await gate.promise; await route.continue(); }, {times:1});
      try {
        await page.goto('/apex/' + path, {waitUntil:'commit'});
        await expect(page.locator('#main [data-first] h1'), path).toBeVisible();
        const title = await page.locator('#main h1').innerText();
        const overflows = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
        expect(await overflows(), path).toBe(false);
        expect((await page.locator('#main').innerText()).length, path).toBeGreaterThan(100);
        gate.resolve();
        await expect(page.locator('[data-first]')).toHaveCount(0,{timeout:30000});
        await expect(page.locator('#main h1'), path).toHaveText(title);
        await expect(page.locator('#busy')).toBeHidden({timeout:20000});
        await expect(page.getByText('This page did not load')).toHaveCount(0);
        expect(await overflows(), path).toBe(false);
        expect(errors, path).toEqual([]);
      } finally { gate.resolve(); await page.close(); }
    }
  });
}
