// Records what each page state offers: headings, tables and their columns, charts, controls, disclosures, notices and
// links, whether shown or folded away. Run before and after the redesign; scripts/redesign/parity.mjs compares the two.
//   node scripts/redesign/inventory.mjs <out.json> [width] [state-regex]
import {spawn} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import * as playwright from 'playwright';
import {redesignStates} from './states.mjs';

const [out = 'inventory.json', width = '1600', only] = process.argv.slice(2);
const port = 54200 + Math.floor(Math.random() * 300), origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['scripts/serve-static.mjs', String(port)], {cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore'});
await new Promise(r => setTimeout(r, 1500));
const browser = await playwright.chromium.launch();
const result = {};
try {
  for (const [name, load] of Object.entries(redesignStates(origin))) {
    if (only && !new RegExp(only).test(name)) continue;
    const page = await (await browser.newContext({viewport: {width: Number(width), height: 1000}})).newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    try { await load(page); } catch (e) { result[name] = {error: e.message.split('\n')[0]}; await page.context().close(); continue; }
    result[name] = await page.evaluate(() => {
      const clean = t => String(t || '').replace(/\s+/g, ' ').trim();
      const shown = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
      const name = el => clean(el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') || '').split(' ').map(id => document.getElementById(id)?.textContent).join(' ') || el.labels?.[0]?.textContent || el.getAttribute('title') || el.textContent || el.getAttribute('placeholder'));
      const scope = document.body;
      const items = [];
      const add = (kind, label, el, extra = {}) => { label = clean(label); if (label) items.push({kind, label: label.slice(0, 160), shown: shown(el), ...extra}); };
      for (const h of scope.querySelectorAll('h1, h2, h3, h4, [role="heading"]')) add('heading', h.textContent, h);
      for (const t of scope.querySelectorAll('table')) {
        const heads = [...t.querySelectorAll('thead th')].map(th => clean(th.textContent)).filter(Boolean);
        add('table', t.querySelector('caption')?.textContent || t.getAttribute('aria-label') || t.closest('[aria-label]')?.getAttribute('aria-label') || heads.slice(0, 3).join(' · '), t, {columns: heads, rows: t.querySelectorAll('tbody tr').length});
      }
      for (const c of scope.querySelectorAll('canvas[aria-label], svg[aria-label], [role="img"][aria-label], .perf-chart-heading, figure figcaption')) add('chart', c.getAttribute('aria-label') || c.textContent, c);
      for (const b of scope.querySelectorAll('button, [role="button"], [role="tab"], [role="menuitem"], [role="option"]')) if (!b.closest('table tbody, .performance-bar-row, svg')) add('control', name(b), b);
      for (const s of scope.querySelectorAll('select')) add('select', name(s), s, {options: s.options.length});
      for (const i of scope.querySelectorAll('input:not([type="hidden"]), textarea')) add('input', `${i.type}: ${name(i)}`, i);
      for (const d of scope.querySelectorAll('summary')) add('disclosure', d.textContent, d);
      for (const n of scope.querySelectorAll('[role="note"], [role="status"], [role="alert"], .explanation-only, .notice, .data-trust-note')) add('notice', n.textContent.slice(0, 160), n);
      for (const a of scope.querySelectorAll('a[href]')) if (!a.closest('table tbody')) add('link', `${clean(a.textContent) || a.getAttribute('aria-label')} → ${a.getAttribute('href').replace(/\?.*$/, '')}`, a);
      for (const p of scope.querySelectorAll('[popover], dialog')) add('popover', p.getAttribute('aria-label') || p.id, p);
      return {url: location.pathname + location.search, items};
    });
    result[name].errors = errors;
    console.log(name.padEnd(26), result[name].items?.length ?? result[name].error);
    await page.context().close();
  }
} finally { await browser.close(); server.kill(); }
writeFileSync(out, JSON.stringify(result, null, 1));
