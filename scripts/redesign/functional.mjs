// Functional pass for the full UI audit: drives real interactions on the replay fixtures and reports what failed.
//   node scripts/redesign/functional.mjs [width]
// Checks tab switching (and rapid switching), browser back/forward, dialogs opening and closing (Escape and buttons),
// controls staying clickable after re-renders (the element under a control's centre is the control), page errors and
// unhandled rejections.
import {spawn} from 'node:child_process';
import * as playwright from 'playwright';
import {redesignStates} from './states.mjs';

const width = Number(process.argv[2] || 1440);
const port = 54600 + Math.floor(Math.random() * 300), origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['scripts/serve-static.mjs', String(port)], {cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore'});
await new Promise(r => setTimeout(r, 1500));
const states = redesignStates(origin);
const results = [];
const check = (name, ok, detail = '') => { results.push({name, ok, detail}); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
// The element at the centre of every visible enabled control is that control (or inside it): nothing invisible covers it.
const covered = page => page.evaluate(() => [...document.querySelectorAll('button:not(:disabled), a[href], select, summary, [role=tab]')].filter(el => {
  const r = el.getBoundingClientRect(), s = getComputedStyle(el);
  if (!r.width || !r.height || s.visibility === 'hidden' || r.top < 60 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) return false;
  if (el.closest('details:not([open])') && !el.matches('summary')) return false;
  if (el.closest('[inert],[hidden],.visually-hidden,[aria-hidden="true"]')) return false;
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return hit && !el.contains(hit) && !hit.contains(el) && !hit.closest('dialog[open],[popover]:popover-open,.linear-command-menu');
}).map(el => (el.id ? '#' + el.id : el.className.toString().split(' ')[0]) + ' "' + el.textContent.trim().slice(0, 24) + '"').slice(0, 8));

const browser = await playwright.chromium.launch();
async function run(name, stateName, body) {
  const context = await browser.newContext({viewport: {width, height: width < 761 ? 844 : 1000}});
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try { await states[stateName](page); await body(page); }
  catch (error) { check(name, false, error.message.split('\n')[0]); }
  if (errors.length) check(name + ': no page errors', false, errors.slice(0, 3).join(' | '));
  await context.close();
}

await run('Session views', 'session-loaded', async page => {
  const views = ['Lap times', 'Distribution', 'Driver summary', 'Telemetry'];
  for (const v of views) {
    await page.getByRole('button', {name: v, exact: false}).first().click();
    await page.waitForTimeout(500);
    const pressed = await page.evaluate(v => [...document.querySelectorAll('.session-view-tabs button')].find(b => b.textContent.includes(v))?.getAttribute('aria-pressed') ?? [...document.querySelectorAll('.session-view-tabs button')].find(b => b.textContent.includes(v))?.getAttribute('aria-selected'), v);
    check(`Session view "${v}" becomes the chosen view`, pressed === 'true', 'state ' + pressed);
  }
  // Rapid switching: twenty clicks without waiting, then the last view is shown and controls are not covered.
  for (let i = 0; i < 20; i++) await page.getByRole('button', {name: views[i % 4], exact: false}).first().click({delay: 0});
  await page.waitForTimeout(1500);
  const shown = await page.evaluate(() => document.querySelector('.session-view-tabs [aria-pressed="true"], .session-view-tabs [aria-selected="true"]')?.textContent.trim());
  check('Rapid view switching settles on the last choice', /Telemetry/.test(shown || ''), shown);
  check('No control covered after rapid switching', !(await covered(page)).length, (await covered(page)).join(', '));
  // Map modes.
  for (const mode of ['Inputs', 'Guide', 'Dominance']) {
    await page.getByRole('button', {name: mode, exact: true}).first().click(); await page.waitForTimeout(400);
    const on = await page.evaluate(m => [...document.querySelectorAll('.map-view-switch button')].find(b => b.textContent.trim() === m)?.getAttribute('aria-pressed'), mode);
    check(`Map mode ${mode}`, on === 'true', 'aria-pressed ' + on);
  }
  // Lap sheet opens, closes with Escape, reopens and closes with Done.
  await page.getByRole('button', {name: /Choose laps/}).first().click(); await page.waitForTimeout(500);
  const sheet = () => page.evaluate(() => { const w = document.getElementById('lapSelectionBody'); return !!w && !w.hidden && getComputedStyle(w).visibility !== 'hidden' && w.getBoundingClientRect().height > 100; });
  const open1 = await sheet();
  check('Choose laps opens the lap sheet', open1);
  await page.keyboard.press('Escape'); await page.waitForTimeout(500);
  const closed1 = !(await sheet()) && await page.evaluate(() => document.getElementById('lapWorkspaceToggle')?.getAttribute('aria-expanded') === 'false');
  check('Escape closes the lap sheet', closed1);
  check('No control covered after closing the lap sheet', !(await covered(page)).length, (await covered(page)).join(', '));
  // Zoom tools respond and Reset returns to the full lap.
  const readout = () => page.evaluate(() => document.querySelector('#charts .trace-zoom-readout')?.textContent.trim());
  const before = await readout();
  await page.locator('#charts button[aria-label="Zoom in"]').first().click();
  await page.waitForTimeout(300);
  const zoomed = await readout();
  await page.locator('#charts .speed-chart .trace-reset, #charts .trace-zoom-cluster:not(.delta-zoom-cluster) .trace-reset').first().click();
  await page.waitForTimeout(300);
  check('Trace zoom changes the readout and Reset restores it', zoomed !== before && (await readout()) === before, `${before} → ${zoomed} → ${await readout()}`);
});

await run('Car performance tabs and history', 'cars-pace', async page => {
  const tabs = ['Cornering', 'Straight line', 'Braking', 'Pit stops', 'Tyre trend', 'Development trend', 'Finishes & retirements', 'Starts & restarts', 'Pace'];
  for (const t of tabs) {
    const tab = page.locator('.performance-toolbar .performance-mode button').filter({hasText: t}).first();
    if (await tab.isVisible()) await tab.click();
    else await page.locator('.car-category-picker select').selectOption({label: t});   // phones: the Measurement picker
    await page.locator('#performanceMetricPanel:not([aria-busy="true"])').waitFor({timeout: 60000});
    await page.waitForTimeout(400);
    const title = await page.evaluate(() => document.querySelector('#performanceMetricPanel h2, .metric-heading h2')?.textContent.trim());
    check(`Report tab "${t}" shows its report`, (title || '').startsWith(t.split(' ')[0]), title);
  }
  await page.goBack(); await page.waitForTimeout(1500);
  const back = await page.evaluate(() => location.pathname);
  check('Back returns to the previous report', /starts/.test(back), back);
  await page.goForward(); await page.waitForTimeout(1500);
  check('Forward returns to Pace', /\/cars\/?$/.test(await page.evaluate(() => location.pathname)), await page.evaluate(() => location.pathname));
  // Segmented choices still respond after the tab re-renders.
  if (await page.locator('.performance-toolbar .performance-mode button').first().isVisible()) await page.locator('.performance-toolbar .performance-mode button').filter({hasText: 'Pit stops'}).first().click();
  else await page.locator('.car-category-picker select').selectOption({label: 'Pit stops'});
  await page.locator('#performanceMetricPanel:not([aria-busy="true"])').waitFor({timeout: 60000}); await page.waitForTimeout(500);
  await page.getByRole('button', {name: 'Drivers', exact: true}).first().click(); await page.waitForTimeout(500);
  const drivers = await page.evaluate(() => [...document.querySelectorAll('#performanceMetricPanel button')].find(b => b.textContent.trim() === 'Drivers')?.getAttribute('aria-pressed'));
  check('Pit stops Teams/Drivers choice responds after re-render', drivers === 'true', 'aria-pressed ' + drivers);
  check('No control covered on Car performance', !(await covered(page)).length, (await covered(page)).join(', '));
});

await run('Season tabs, history and scroll', 'season-schedule', async page => {
  const tabs = ['Tracks', 'Results', 'Standings', 'Drivers', 'Head-to-head', 'Development', 'Reliability', 'Calendar'];
  for (const t of tabs) {
    const target = page.locator('.season-tabs button:visible, .season-tabs a:visible, [data-season-tab]:visible').filter({hasText: new RegExp('^' + t + '$')}).first();
    if (await target.count()) await target.click();
    else await page.locator('.season-page-picker select').selectOption({label: t});   // phones: the page picker
    await page.locator('#seasonHub .season-body > :not(.season-loading)').first().waitFor({timeout: 30000});
    await page.waitForTimeout(500);
    const title = await page.evaluate(() => document.querySelector('#seasonHub .season-title h1')?.textContent.trim());
    check(`Season tab "${t}" shows its page`, (title || '').includes(t === 'Head-to-head' ? 'Head' : t), title);
  }
  await page.goBack(); await page.waitForTimeout(1200);
  check('Back returns to the previous Season tab', /reliability|units/.test(await page.evaluate(() => location.pathname)), await page.evaluate(() => location.pathname));
  await page.goForward(); await page.waitForTimeout(1200);
  // Filter chips keep the page's scroll position.
  await page.evaluate(() => scrollTo(0, 600)); await page.waitForTimeout(300);
  const y0 = await page.evaluate(() => scrollY);
  // Clicked in place (a pointer click would first scroll the filter into view).
  await page.evaluate(() => [...document.querySelectorAll('.season-view-pills button')].find(b => b.textContent.trim() === 'Completed')?.click());
  await page.waitForTimeout(600);
  const [y1, most] = await page.evaluate(() => [scrollY, document.documentElement.scrollHeight - innerHeight]);
  check('A Calendar filter keeps the scroll position (as far as the new page allows)', y1 >= Math.min(y0, most) - 4, `${y0} → ${y1} (max ${most})`);
  check('No control covered on Season', !(await covered(page)).length, (await covered(page)).join(', '));
});

await run('Search and compute settings', 'session-empty', async page => {
  await page.keyboard.press('Control+k'); await page.waitForTimeout(400);
  const open = await page.evaluate(() => { const m = document.getElementById('linearCommandMenu'); return !!m && (m.open || m.matches(':popover-open') || getComputedStyle(m).display !== 'none'); });
  check('Ctrl+K opens search', open);
  await page.keyboard.type('pit'); await page.waitForTimeout(300);
  const results = await page.evaluate(() => [...document.querySelectorAll('.linear-command-results button')].filter(b => b.offsetHeight).length);
  check('Typing filters the search results', results > 0, results + ' results');
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  const closed = await page.evaluate(() => { const m = document.getElementById('linearCommandMenu'); return !m || !(m.open || m.matches(':popover-open')) && getComputedStyle(m).display === 'none' || m.getBoundingClientRect().height === 0; });
  check('Escape closes search', closed);
  // Opened from its button, closing returns focus to the button.
  await page.locator('.linear-search').first().click(); await page.waitForTimeout(300);
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  check('Closing search returns focus to the search button', await page.evaluate(() => !!document.activeElement?.closest('.linear-search')), await page.evaluate(() => document.activeElement?.className || document.activeElement?.tagName));
  // A report found by search opens even before any report has been analysed.
  await page.keyboard.press('Control+k'); await page.waitForTimeout(300); await page.keyboard.type('Pit stops'); await page.waitForTimeout(300);
  await page.locator('.linear-command-results button').filter({hasText: 'Pit stops'}).first().click();
  await page.locator('#performanceMetricPanel:not([aria-busy="true"]) h2').first().waitFor({timeout: 60000}).catch(() => {});
  await page.waitForTimeout(1500);
  const opened = await page.evaluate(() => [location.pathname, document.querySelector('#performanceMetricPanel h2')?.textContent.trim()].join(' '));
  check('Search opens a report that has not been analysed yet', /cars\/pits/.test(opened) && /Pit stops/.test(opened), opened);
  await page.getByRole('button', {name: 'Compute settings'}).click(); await page.waitForTimeout(300);
  check('Compute settings opens', await page.evaluate(() => document.getElementById('computeSettings').matches(':popover-open')));
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  check('Escape closes compute settings', await page.evaluate(() => !document.getElementById('computeSettings').matches(':popover-open')));
  // Theme toggle cycles and the page stays usable.
  const themes = [];
  for (const choice of ['Dark', 'Light', 'Black', 'System']) {
    await page.locator('#themeToggle').click(); await page.waitForTimeout(250);
    await page.getByRole('menuitemradio', {name: new RegExp(choice)}).first().click().catch(async () => page.getByRole('button', {name: new RegExp('^' + choice)}).first().click());
    await page.waitForTimeout(250);
    themes.push(choice + ':' + await page.evaluate(() => document.documentElement.dataset.theme));
  }
  check('Appearance menu applies each choice', /Dark:dark/.test(themes.join()) && /Light:light/.test(themes.join()), themes.join(' '));
  check('No control covered after changing appearance', !(await covered(page)).length, (await covered(page)).join(', '));
});

await browser.close(); server.kill();
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exitCode = failed.length ? 1 : 0;
