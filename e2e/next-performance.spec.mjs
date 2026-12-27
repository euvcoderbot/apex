import {test, expect} from '@playwright/test';

test('a slow circuit does not block Home and its preview still arrives', async ({page}) => {
  await page.clock.setFixedTime(new Date('2026-12-27T12:00:00Z'));
  const requested = [];
  page.on('request', request => requested.push(request.url()));
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/circuit-previews/*.json', async route => {
    await gate;
    await route.continue();
  });
  try {
    await page.goto('/apex/?year=2026', {waitUntil: 'domcontentloaded'});
    await expect(page.locator('main .next-race')).toBeVisible({timeout: 15000});
    await expect(page.locator('.next-race [data-preview]')).toBeVisible();
    await expect(page.locator('main table').first()).toBeVisible();
    expect(requested.some(url => url.includes('/drivers/credits.json'))).toBe(false);
  } finally { release(); }
  await expect(page.locator('.next-race [data-preview]')).toHaveCount(0, {timeout: 15000});
  await expect(page.locator('.next-race svg').last()).toBeVisible();
});

test('data saving keeps the comparison action idle until requested', async ({page}) => {
  await page.clock.setFixedTime(new Date('2026-12-27T12:00:00Z'));
  const requests = [];
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', {value: {saveData: true}}));
  page.on('request', request => requests.push(request.url()));
  await page.goto('/apex/', {waitUntil: 'domcontentloaded'});
  const compare = page.locator('main a.btn.main[href^="/apex/telemetry"]');
  await compare.focus();
  await page.waitForTimeout(1200);
  const sessions = () => requests.filter(url => url.includes('/local-captures/'));
  expect(sessions()).toEqual([]);
  await compare.press('Enter');
  await expect(page.locator('#chooser, #traces').first()).toBeVisible({timeout: 20000});
  expect(sessions().length).toBeGreaterThan(0);
});
