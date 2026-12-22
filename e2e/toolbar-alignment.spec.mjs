import {test, expect} from '@playwright/test';
import {isolate, replayFixture} from './helpers.mjs';

test('ranked charts pair up while their bars keep room, and stack before labels squeeze them', async ({page}) => {
  await isolate(page); await replayFixture(page);
  await page.goto('/apex/classic/cars/pace?year=2026&scope=tracks&races=16,17,18&run=1');
  await page.locator('#performanceMetricPanel:not([aria-busy="true"])').waitFor();
  const grid = page.locator('.performance-visual-grid').first();
  // A 1024 px window pairs them (the panel is 958 px wide): each bar track keeps at least 160 px.
  for (const [width, columns] of [[1440, 2], [1024, 2], [390, 1]]) {
    await page.setViewportSize({width, height: 1000});
    await expect.poll(() => grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(columns);
    const cards = grid.locator('.performance-chart-card');
    await expect.poll(async () => {
      const [first, second] = await Promise.all([cards.nth(0).boundingBox(), cards.nth(1).boundingBox()]);
      if (!first || !second) return false;
      return columns === 1 ? second.y >= first.y + first.height : Math.abs(first.y - second.y) <= 1;
    }).toBe(true);
    await expect.poll(() => grid.locator('.performance-bar-track').first().evaluate(el => el.getBoundingClientRect().width))
      .toBeGreaterThanOrEqual(columns === 2 ? 160 : 100);
  }
});

// The view bar's primary action (Load session, Analyse) must share the filter chips' top edge. Their rows can be taller
// than a chip, and an old rule pinned Analyse to the bottom of its box, offsetting it by 7 px (docs/linear-design-spec.md §6).
for (const [name, path, action, fixture] of [
  ['Session analysis', '/apex/classic/?year=2026', '#loadSession', 'session-view.json.gz'],
  ['Car performance before an analysis', '/apex/classic/cars?year=2026', '#performanceLoad', undefined],
]) {
  test(`${name}: the primary action lines up with the filter chips`, async ({page}) => {
    await isolate(page); await replayFixture(page, fixture);
    await page.goto(path);
    const chip = page.locator('.app-sidebar:visible .control-field:visible').first();   // the season is chosen in the top bar
    const button = page.locator(action);
    // Car performance builds its view after the calendar arrives: under a busy parallel run that took over 5 s.
    await expect(button).toBeVisible({timeout: 20000});
    await expect(chip).toBeVisible();
    const [a, b] = await Promise.all([chip.boundingBox(), button.boundingBox()]);
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(a.height - b.height)).toBeLessThanOrEqual(0.5);
  });
}
