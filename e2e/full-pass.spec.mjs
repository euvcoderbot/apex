// Regressions found in the full interface pass (docs/redesign/full-pass): each test names the fault it guards.
import {test, expect} from '@playwright/test';
import {redesignStates} from '../scripts/redesign/states.mjs';

const open = async (page, baseURL, state, width = 1440) => {
  test.setTimeout(90000);
  await page.setViewportSize({width, height: width < 761 ? 844 : 900});
  await redesignStates(baseURL)[state](page);
};
const boxes = list => list.evaluateAll(es => es.filter(e => e.getBoundingClientRect().width).map(e => { const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height, right: r.right}; }));

test('a lapped finisher reads as laps down, not as seconds behind the winner', async ({page, baseURL}) => {
  await open(page, baseURL, 'season-home');
  const times = await page.locator('.home-table-card').first().locator('tbody tr td:nth-last-child(2)').allTextContents();
  expect(times).toHaveLength(10);
  expect(times.some(t => /^\+\d+ laps?$/.test(t.trim()))).toBe(true);
  // Classified order: once a car is a lap down, no later one shows a smaller gap in seconds.
  const first = times.findIndex(t => /lap/.test(t));
  expect(times.slice(first).every(t => /lap/.test(t))).toBe(true);
});

test('the chosen view keeps its selected colour while the pointer is still on it', async ({page, baseURL}) => {
  await open(page, baseURL, 'session-loaded');
  const tabs = page.locator('.session-view-tabs > button'), fill = b => b.evaluate(e => getComputedStyle(e).backgroundColor);
  const selected = await fill(tabs.first());
  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => fill(tabs.nth(1))).toBe(selected);   // the pointer has not moved since the click
});

test('Pace: four charts, two to a row, none squeezed', async ({page, baseURL}) => {
  await open(page, baseURL, 'cars-pace');
  const cards = await boxes(page.locator('.pace-visual-grid .performance-chart-card'));
  expect(cards).toHaveLength(4);
  expect(new Set(cards.map(c => Math.round(c.y))).size).toBe(2);
  expect(Math.max(...cards.map(c => c.w)) - Math.min(...cards.map(c => c.w))).toBeLessThan(2);
});

test('Cornering: exit acceleration completes the grid of corner bands', async ({page, baseURL}) => {
  await open(page, baseURL, 'cars-corners');
  const cards = await boxes(page.locator('.subject-bands > .performance-chart-card'));
  expect(cards).toHaveLength(4);
  expect(new Set(cards.map(c => Math.round(c.x))).size).toBe(2);
});

for (const width of [320, 390]) test(`the corner-speed table shows all three bands at ${width} px`, async ({page, baseURL}) => {
  await open(page, baseURL, 'cars-corners', width);
  await expect(async () => {   // the report repaints once while its last measurements arrive
    const card = await boxes(page.locator('.corner-profile-table-pane'));
    const cells = await boxes(page.locator('.corner-profile-table tbody tr:first-child td'));
    expect(card).toHaveLength(1); expect(cells).toHaveLength(3);
    for (const cell of cells) expect(cell.right).toBeLessThanOrEqual(card[0].right);
  }).toPass({timeout: 15000});
});

for (const width of [1440, 390]) test(`head-to-head score stays between the two drivers at ${width} px`, async ({page, baseURL}) => {
  await open(page, baseURL, 'season-h2h', width);
  const escapes = await page.locator('.season-h2h-score').evaluate(e => {
    const box = e.getBoundingClientRect();
    return [...e.querySelectorAll('*')].filter(n => n.offsetWidth && (n.getBoundingClientRect().right > box.right + 1 || n.getBoundingClientRect().left < box.left - 1)).length;
  });
  expect(escapes).toBe(0);
});

test('a phone reads the standings through to the gap, and the page never scrolls sideways', async ({page, baseURL}) => {
  await open(page, baseURL, 'season-standings', 390);
  const wrap = page.locator('.season-table-wrap').filter({has: page.locator('.season-standings')}).first();
  expect(await wrap.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test('the championship chart keeps its height on a tablet', async ({page, baseURL}) => {
  await open(page, baseURL, 'season-home', 768);
  const chart = await boxes(page.locator('#seasonHub svg.season-chart'));
  expect(chart[0].h).toBeGreaterThan(200);
});

test('a Season page that fails says so and offers one way on', async ({page, baseURL}) => {
  await open(page, baseURL, 'season-error');
  await expect(page.locator('.season-empty [role=alert]')).toContainText('could not be loaded');
  await expect(page.locator('.season-empty').getByRole('button', {name: /Retry/})).toBeVisible();
});
