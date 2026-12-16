import {test, expect} from '@playwright/test';
import {redesignStates} from '../scripts/redesign/states.mjs';

test('Lap sheet keeps drivers separate and inspector reaches its last row', async ({page,baseURL}) => {
  test.setTimeout(90000);
  await page.setViewportSize({width:1500,height:760});
  await redesignStates(baseURL)['session-loaded'](page);
  await page.evaluate(() => {
    window.scrollTo(0,0);
    document.querySelectorAll('#sessionInspector details').forEach(d => d.open = true);
  });
  const inspector = page.locator('#sessionInspector');
  await expect.poll(() => inspector.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    const row = Array.from(el.querySelectorAll('tr')).filter(r => r.offsetHeight).at(-1);
    return !!row && row.getBoundingClientRect().bottom <= innerHeight && scrollY === 0;
  })).toBe(true);
  await page.evaluate(() => {
    spatialReferenceTelemetry = () => null;
    renderMiniSectorMap();
  });
  await expect.poll(() => page.evaluate(() => dominanceMapHitPoints.length)).toBeGreaterThan(50);
  await expect(page.locator('#sessionInspector')).toContainText('qualifying outline by distance');
  await page.locator('#lapWorkspaceToggle').click();
  for (const width of [1500, 800, 390, 320]) {
    await page.setViewportSize({width,height:760});
    await expect.poll(() => page.evaluate(() => {
      const rect = id => document.getElementById(id).getBoundingClientRect();
      const drivers = rect('driverSidebar'), panels = rect('stintPanels');
      return drivers.width > 0 && panels.width > 0 && (drivers.right <= panels.left || drivers.bottom <= panels.top);
    })).toBe(true);
  }
});

test('Home round changes keep the timeline anchored and results headers opaque', async ({page,baseURL}) => {
  await redesignStates(baseURL)['season-home'](page);
  const strip = page.locator('.home-season-strip').first();
  await strip.evaluate(el => el.scrollIntoView({block:'center'}));
  for (const round of [4,1,9]) {
    const tile = strip.locator('[data-round="' + round + '"]');
    const before = await tile.boundingBox();
    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed','true');
    await expect.poll(async () => Math.abs((await tile.boundingBox()).y - before.y)).toBeLessThan(2);
  }
  const table = page.locator('.home-table-card .season-table-wrap').first();
  await table.evaluate(el => el.scrollTop = 170);
  await expect(table.locator('thead th').first()).not.toHaveCSS('background-color','rgba(0, 0, 0, 0)');
});

test('Single row of driver finishes stays within its card', async ({page,baseURL}) => {
  await redesignStates(baseURL)['season-drivers'](page);
  for (const width of [1800,390]) {
    await page.setViewportSize({width,height:900});
    const strip = page.locator('.season-strip').first();
    await expect(strip).toBeVisible();
    expect(await strip.evaluate(el => new Set(Array.from(el.children, c=>c.offsetTop)).size)).toBe(1);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  }
});
