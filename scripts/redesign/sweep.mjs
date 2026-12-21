// Layout measurements for every page state at every viewport of the full pass (docs/redesign/full-pass/plan.md).
//   node scripts/redesign/sweep.mjs <out.json> [--root <checkout>] [--states a,b] [--sizes 1440x900,390x844] [--theme dark|light|black]
// Reports what a reader would notice: page overflow, tables that scroll sideways, headers on several lines, text cut short,
// nested vertical scrollers, large empty areas inside cards and beside them, controls covered or off screen, small targets.
import {spawn} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import * as playwright from 'playwright';
import {redesignStates} from './states.mjs';

const args = process.argv.slice(2), opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const root = opt('--root', new URL('../..', import.meta.url).pathname), theme = opt('--theme', 'dark');
const sizes = opt('--sizes', '2560x1440,1920x1080,1440x900,1280x720,1024x768,768x1024,430x932,390x844,360x800,320x700').split(',').map(s => s.split('x').map(Number));
const port = 56000 + Math.floor(Math.random() * 900), origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['scripts/serve-static.mjs', String(port)], {cwd: root, stdio: 'ignore'});
await new Promise(r => setTimeout(r, 1500));
const all = redesignStates(origin), names = opt('--states', Object.keys(all).join(',')).split(',');

const measure = () => {
  const vw = document.documentElement.clientWidth, phone = vw < 761, out = [];
  const label = n => (n.id ? '#' + n.id : n.tagName.toLowerCase()) + [...n.classList].slice(0, 2).map(c => '.' + c).join('');
  const where = n => [n.parentElement, n].filter(Boolean).map(label).join(' > ');
  const shown = n => n.checkVisibility({opacityProperty: true, visibilityProperty: true}) && n.getBoundingClientRect().width > 1 && n.getBoundingClientRect().height > 1;
  const add = (kind, n, detail) => out.push({kind, at: n ? where(n) : 'page', detail: String(detail)});
  const words = n => n.textContent.trim().replace(/\s+/g, ' ').slice(0, 40);
  if (document.documentElement.scrollWidth > vw + 1) add('page-overflow', null, document.documentElement.scrollWidth - vw);
  for (const n of document.querySelectorAll('body *')) {
    if (n.closest('svg') || !shown(n) || n.closest('.sr-only,.visually-hidden')) continue;
    const s = getComputedStyle(n), r = n.getBoundingClientRect();
    if (/auto|scroll/.test(s.overflowX) && n.scrollWidth > n.clientWidth + 1) add('scrolls-sideways', n, `${n.scrollWidth - n.clientWidth}px of ${n.scrollWidth}`);
    if (/auto|scroll/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 1 && n !== document.documentElement && n !== document.body) add('scrolls-inside', n, `${n.scrollHeight - n.clientHeight}px`);
    if (n.matches('th') && n.offsetHeight) { const range = document.createRange(); range.selectNodeContents(n); const lines = new Set([...range.getClientRects()].filter(b => b.width > 1).map(b => Math.round(b.top / 8))); if (lines.size > 1 && words(n)) add('header-lines', n, words(n)); }
    const text = [...n.childNodes].some(c => c.nodeType === 3 && c.textContent.trim());
    if (text && s.overflowX !== 'visible' && n.scrollWidth > n.clientWidth + 1 && s.textOverflow === 'ellipsis') add('cut-short', n, words(n));
    if (text && parseFloat(s.fontSize) < 10.9) add('tiny-text', n, s.fontSize + ' ' + words(n));
    if (text && s.fontVariantNumeric !== 'tabular-nums' && n.matches('td') && /^[+−-]?\d+[.:]\d/.test(n.textContent.trim())) add('not-tabular', n, words(n));
    if (n.matches('button,a[href],select,summary,[role=button],[role=tab]')) {
      if (phone && (r.height < 24 || r.width < 24) && !n.closest('p')) add('small-target', n, `${Math.round(r.width)}x${Math.round(r.height)} ${words(n)}`);
      if (r.top >= 60 && r.bottom < innerHeight && r.left >= 0 && r.right <= vw && s.pointerEvents !== 'none') {
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (hit && !n.contains(hit) && !hit.contains(n)) add('covered', n, 'by ' + where(hit));
      }
    }
    // A card whose content stops well above its bottom edge.
    if (n.matches('.season-card,.performance-chart-card,.dashboard-card,.metric-card,.overview-card,[class$="-card"]') && r.height > 160) {
      const bottom = Math.max(...[...n.querySelectorAll('*')].filter(c => !c.children.length || c.tagName === 'svg' || c.tagName === 'CANVAS').map(c => c.getBoundingClientRect()).filter(b => b.width && b.height && b.bottom <= r.bottom + 1).map(b => b.bottom), r.top);
      if (r.bottom - bottom > 90) add('empty-in-card', n, `${Math.round(r.bottom - bottom)}px of ${Math.round(r.height)}`);
    }
  }
  const seen = new Set();
  return {height: document.documentElement.scrollHeight, found: out.filter(f => { const k = f.kind + f.at + (f.kind === 'covered' ? '' : f.detail); return seen.has(k) ? false : seen.add(k); })};
};

const file = args[0], results = {};
const browser = await playwright.chromium.launch();
try {
  for (const state of names) {
    // One load per state for each side of the phone breakpoint; widths on the same side are reached by resizing, as a reader would.
    for (const group of [sizes.filter(s => s[0] >= 761), sizes.filter(s => s[0] < 761)]) {
      if (!group.length) continue;
      const context = await browser.newContext({viewport: {width: group[0][0], height: group[0][1]}, colorScheme: theme === 'light' ? 'light' : 'dark'});
      await context.addInitScript(t => { try { localStorage.setItem('apex-theme', t); } catch {} }, theme);
      const page = await context.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
      try {
        await all[state](page);
        for (const [width, height] of group) {
          await page.setViewportSize({width, height}); await page.waitForTimeout(700);
          const key = `${state}@${width}`, got = await page.evaluate(measure);
          results[key] = {...got, errors: errors.splice(0)};
          console.log(key, got.found.length, results[key].errors.length ? 'ERRORS ' + results[key].errors[0] : '');
        }
      } catch (error) { results[`${state}@${group[0][0]}`] = {failed: error.message.split('\n')[0], found: [], errors}; console.log(state, 'FAILED', error.message.split('\n')[0]); }
      writeFileSync(file, JSON.stringify(results, null, 1));
      await context.close();
    }
  }
} finally { await browser.close(); server.kill(); }
