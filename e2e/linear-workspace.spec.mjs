import {test, expect} from '@playwright/test';
import {isolate, replayFixture} from './helpers.mjs';

for (const theme of ['dark','light']) {
  test('Performance marks its selected category and hides ranking evidence in ' + theme, async ({page}, info) => {
    await isolate(page);
    await replayFixture(page);
    await page.addInitScript(t => localStorage.setItem('apex-theme', t), theme);
    await page.setViewportSize({width:1440,height:900});
    await page.goto('/apex/cars/pace?year=2026&scope=tracks&races=16,17,18&run=1');
    const tabs = page.locator('#performanceResults .performance-mode');
    const pace = tabs.getByRole('tab',{name:'Pace',exact:true});
    const corners = tabs.getByRole('tab',{name:'Cornering',exact:true});
    await expect(pace).toHaveAttribute('aria-selected','true');
    // Data only: no evidence sentences above the rows, with or without explanations.
    const evidence = page.locator('#performanceMetricPanel [data-inline-evidence]:visible');
    await expect(pace).toHaveCSS('font-weight','600');
    await expect(corners).toHaveCSS('font-weight','500');
    await expect(evidence).toHaveCount(0);
    await expect(page.locator('.performance-round-coverage')).toBeHidden();
    const ranked = page.locator('#performanceMetricPanel .performance-bar-row:not(.is-unranked)').first();
    await expect(ranked).not.toHaveAccessibleDescription(/provisional|shared GPs/i);
    await page.screenshot({path:info.outputPath('pace-clean.png')});
    await page.locator('#explanationsToggle').click();
    await expect(evidence).toHaveCount(0);
    // No drop-downs in Car performance: the per-GP coverage list stays out of view with explanations too.
    await expect(page.locator('.performance-round-coverage')).toBeHidden();
    await expect(ranked).toHaveAccessibleDescription(/provisional|shared GPs/i);
  });
}

async function open(page) {
  await isolate(page);
  await replayFixture(page, 'session-view.json.gz');
  await page.addInitScript(() => { localStorage.setItem('apex-theme', 'dark'); });
  await page.goto('/apex?year=2026');
  await expect(page.locator('#linearWorkspace')).toBeVisible();
  await page.waitForLoadState('networkidle');
}

test('Linear navigation reuses controls, with no other look to switch to', async ({page}) => {
  await open(page);
  await expect(page.locator('html')).toHaveAttribute('data-skin', 'linear');
  await expect(page.locator('#skinToggle, #glassToggle, #densityToggle')).toHaveCount(0);
  await expect(page.locator('#linearWorkspace [data-analysis-view]')).toHaveCount(2);
  // The top bar: the sections (Tracks among them) and the display tools moved in from the old location bar.
  await expect(page.locator('#linearWorkspace #tracksViewButton')).toHaveCount(1);
  await expect(page.locator('#linearWorkspace .workspace-tools #themeToggle')).toHaveCount(1);
  // The first click can land before the navigation is wired up (seen in WebKit): click until the view switches.
  await expect(async () => {
    await page.locator('[data-analysis-view="performance"]').click();
    await expect(page.locator('#carPerformance')).toBeVisible({timeout: 1000});
  }).toPass({timeout: 10000});
  await expect(page.locator('#top')).toBeHidden();
  await expect(page.locator('#linearWorkspace')).toHaveAttribute('data-view', 'performance');
});

test('command search supports keyboard filtering, activation and focus restoration', async ({page}) => {
  await open(page);
  const trigger = page.locator('.linear-search');
  await trigger.click();
  await expect(page.getByRole('dialog', {name: 'Search Apex commands'})).toBeVisible();
  await page.locator('#linearCommandSearch').fill('light appearance');
  await expect(page.locator('.linear-command-results button')).toHaveCount(1);
  await page.locator('#linearCommandSearch').press('ArrowDown');
  await expect(page.locator('.linear-command-results button')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(page.locator('#linearCommandMenu')).toBeVisible();
  await page.locator('#linearCommandSearch').fill('not a real command');
  await expect(page.locator('.linear-command-results')).toContainText('No matching commands');
  await page.keyboard.press('Escape');
  await expect(page.locator('#linearCommandMenu')).toBeHidden();
});

test('animated calendar menu stays within a short viewport', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 600});
  await open(page);
  await page.locator('#gp').locator('..').locator('.select-trigger').click();
  await expect(page.locator('#gpOptions')).toBeVisible();
  await expect.poll(() => page.locator('#gpOptions').evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.bottom <= innerHeight - 7 && rect.top >= 7;
  })).toBe(true);
  await page.locator('#gpOptions').press('Escape');
  await expect(page.locator('#gpOptions')).toBeHidden();
});

test('report navigation wraps chart names, transfers focus and clears when leaving Cars', async ({page}) => {
  await isolate(page);
  await replayFixture(page);
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto('/apex/cars/pace?year=2026&scope=tracks&races=16,17,18&run=1');
  const index = page.getByRole('navigation', {name: 'Charts on this page'});
  const links = index.getByRole('button');
  // The index is a menu on the Car performance toolbar.
  const menu = page.getByRole('button', {name: 'On this page'});
  await menu.click();
  await expect(links.nth(2)).toBeVisible();
  expect(await links.evaluateAll(nodes => nodes.every(n =>
    n.scrollHeight <= n.clientHeight + 1 && n.scrollWidth <= n.clientWidth + 1))).toBe(true);
  const bars = page.locator('#performanceMetricPanel .performance-bar-row[data-entrant]');
  await page.keyboard.press('Escape');
  await expect(index).toBeHidden();
  await bars.first().click();
  const selected = page.locator('.performance-bar-row[aria-pressed="true"]');
  await expect(selected).toHaveCount(3);
  await bars.nth(1).hover();
  expect(await selected.evaluateAll(rows => new Set(rows.map(row => row.dataset.entrant)).size)).toBe(1);
  await bars.first().press('Escape');
  await expect(selected).toHaveCount(0);
  await menu.click();
  await links.nth(2).press('Enter');
  await expect(page.locator('#performanceResults .perf-chart-heading:visible').nth(2)).toBeFocused();
  await expect(index).toBeHidden();
  await page.locator('[data-analysis-view="session"]:visible').first().click();
  await expect(menu).toBeHidden();
});

test('both themes fit desktop and mobile', async ({page}) => {
  await open(page);
  for (const width of [1440, 1024, 760, 390]) {
    await page.setViewportSize({width, height: 900});
    for (const theme of ['dark', 'light']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width}px ${theme}`).toBeLessThanOrEqual(1);
      await expect(page.locator('#loadSession')).toBeVisible();
      await expect(page.locator('#themeToggle')).toBeVisible();
      const search = page.locator('.linear-search');
      await expect(search).toBeVisible();
      await expect(search).toHaveCount(1);
      const obstacles = await page.evaluate(() => {
        const rects = [...document.querySelectorAll('.linear-search, .linear-navigation button, #sessionSidebar .control-field, #loadSession')]
          .filter(node => node.offsetWidth).map(node => node.getBoundingClientRect());
        return rects.some((a,i) => rects.slice(i+1).some(b =>
          Math.min(a.bottom,b.bottom) - Math.max(a.top,b.top) > 1 &&
          Math.min(a.right,b.right) - Math.max(a.left,b.left) > 1));
      });
      expect(obstacles, 'navigation, search and session filters must not overlap').toBe(false);
      if (width === 1440 || width === 390) {
        const labels = await page.locator('.linear-navigation button:visible').evaluateAll(buttons =>
          buttons.map(button => {
            const label = [...button.querySelectorAll('span')].find(s => s.offsetWidth && s.innerText.trim());
            const box = label.getBoundingClientRect();
            return box.top;   // one row of sections in the top bar, at every width
          }));
        expect(labels.length).toBeGreaterThanOrEqual(5);
        expect(Math.max(...labels) - Math.min(...labels)).toBeLessThan(1);
      }
    }
  }
});

test('real recorded laps load in the redesigned workspace without changing values', async ({page}) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await open(page);
  await page.waitForSelector('#gp option', {state: 'attached'});
  await page.evaluate(() => {
    for (const [id, value] of [['gp', '16'], ['session', 'Qualifying']]) {
      const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('change', {bubbles: true}));
    }
  });
  await page.locator('#loadSession').click();
  // Drivers and their laps are chosen in the lap sheet, opened from Choose laps in the toolbar.
  const drivers = page.locator('#lapSelectionBody #driverPills button');
  await expect(drivers.nth(4)).toBeAttached({timeout: 30000});
  await page.locator('#lapWorkspaceToggle').click();
  await expect(drivers.nth(4)).toBeVisible();
  await drivers.nth(0).click(); await drivers.nth(4).click();
  await page.locator('#compareAllFastest').click();
  await expect(page.locator('#loadedLaps .loaded-lap-pill')).toHaveCount(2, {timeout: 30000});
  await expect(page.locator('.driver-run-card')).toHaveCount(2, {timeout: 30000});
  await expect(page.locator('.driver-run-card').first()).toContainText('1:35.130');
  await expect(page.locator('.driver-run-card').nth(1)).toContainText('1:35.666');
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path: `test-results/linear-session-${test.info().project.name}.png`});
  await page.setViewportSize({width: 390, height: 844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path: `test-results/linear-mobile-${test.info().project.name}.png`});
});

test('all eight performance categories work from the page pills with flat bars', async ({page}) => {
  test.setTimeout(90000);
  await isolate(page); await replayFixture(page);
  await page.goto('/apex/cars/pace?year=2026&scope=tracks&races=16,17,18&run=1');
  await expect(page.locator('#performanceMetricPanel')).toBeVisible({timeout: 30000});
  await expect(page.locator('#performanceMetricPanel')).not.toHaveAttribute('aria-busy', 'true', {timeout: 30000});
  for (const metric of ['pace', 'corners', 'straight', 'braking', 'pits', 'tyres', 'trend', 'results']) {
    // After the phone/desktop round trip below, WebKit can drop the first click while it settles the layout: click until
    // the category is selected (as the navigation test does for WebKit's first click).
    await expect(async () => {
      await page.locator(`#performanceResults .performance-mode [data-performance-metric="${metric}"]`).click();
      await expect(page.locator(`#performanceResults .performance-mode [data-performance-metric="${metric}"]`)).toHaveAttribute('aria-selected', 'true', {timeout: 2000});
    }).toPass({timeout: 15000});
    await expect(page.locator('#performanceMetricPanel')).toBeVisible();
    for (const width of [390, 1440]) {
      await page.setViewportSize({width, height: 900});
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
  }
  await page.setViewportSize({width: 1440, height: 900});
  await page.locator('#performanceResults .performance-mode [data-performance-metric="trend"]').click();
  // After an analysis the race picker is folded; Change opens it again.
  await expect(page.locator('#performanceTrackChoices')).toBeHidden();
  await page.locator('#performanceTrackToggle').click();
  const selected = page.locator('#performanceTrackPills .track-pill[aria-pressed="true"]').first();
  await expect(selected).toBeVisible();
  expect(await selected.evaluate(el => getComputedStyle(el).gridTemplateRows.split(' ').length), 'selected track check stays on one row').toBe(1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({path: `test-results/linear-performance-${test.info().project.name}.png`});
});

test('Black appearance: chosen from the Appearance menu, true black surfaces, kept after reload, System clears it', async ({page}) => {
  // Opened without a stored appearance (open() stores dark on every load, which would undo the choice on reload).
  await isolate(page);
  await replayFixture(page, 'session-view.json.gz');
  await page.goto('/apex?year=2026');
  await expect(page.locator('#linearWorkspace')).toBeVisible();
  await page.locator('#themeToggle').click();
  const menu = page.locator('#appearanceMenu');
  await expect(menu).toBeVisible();
  await menu.getByRole('button', {name: 'Black'}).click();
  await expect(menu).toBeHidden();
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(root).toHaveAttribute('data-surface', 'black');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(page.locator('#themeToggle')).toHaveAttribute('aria-label', 'Appearance: Black');
  await page.reload();
  await expect(root).toHaveAttribute('data-surface', 'black');
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', '#000000');
  await page.locator('#themeToggle').click();
  await expect(menu.getByRole('button', {name: 'Black'})).toHaveAttribute('aria-pressed', 'true');
  await menu.getByRole('button', {name: 'System'}).click();
  await expect(root).not.toHaveAttribute('data-surface', 'black');
  expect(await page.evaluate(() => localStorage.getItem('apex-theme'))).toBeNull();
});
