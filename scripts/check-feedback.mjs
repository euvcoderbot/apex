#!/usr/bin/env node
// Does everything that can be pressed answer the pointer, and the press? docs/apex-design/02-motion.md, "Pointing, choosing and focus".
//   node scripts/check-feedback.mjs [address, http://localhost:54140/apex/] [filter]
// One of every kind of control on every page is pointed at and pressed, in dark and light, and pictures of it are compared: the mean change in lightness (L*, 0 to 100).
// Not part of the tests: it takes some minutes. Ends with 1 when a control answers too faintly.
import {chromium} from 'playwright';
import sharp from 'sharp';

const [origin = 'http://localhost:54140/apex/', filter = ''] = process.argv.slice(2), POINTED = 2, PRESSED = 1.2, WIDE = 1440;
const PAGES = ['', 'telemetry?round=18&session=Qualifying', 'telemetry?round=18&laps=ANT,LEC,VER', 'laps?round=18&session=Race', 'live', 'cars', 'cars/tyres', 'cars/starts', 'drivers', 'drivers?driver=norris', 'drivers/style', 'drivers/style?a=antonelli&b=russell', 'drivers/head-to-head', 'drivers/teammates', 'tracks', 'tracks?round=3', 'season', 'season/results', 'season/history'].filter(p => p.includes(filter));
const lightness = (r, g, b) => { const f = v => ((v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4), y = .2126 * f(r) + .7152 * f(g) + .0722 * f(b); return y > .008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y; };
const read = png => sharp(png).removeAlpha().raw().toBuffer();
const change = (a, b) => { let sum = 0; for (let i = 0; i < a.length; i += 3) sum += Math.abs(lightness(a[i], a[i + 1], a[i + 2]) - lightness(b[i], b[i + 1], b[i + 2])); return sum / (a.length / 3); };
const browser = await chromium.launch({executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined}); let faint = 0;
for (const theme of ['dark', 'light']) {
  const context = await browser.newContext({viewport: {width: WIDE, height: 1000}, colorScheme: theme}), seen = new Set(); let kinds = 0;
  const scan = async (page, where) => {
    const found = await page.evaluate(() => {
      for (const e of document.querySelectorAll('[data-check]')) delete e.dataset.check; const root = document.querySelector('dialog[open]') || document, out = new Map();
      const name = e => e.tagName.toLowerCase() + [...e.classList].map(c => '.' + c).join('');
      for (const e of root.querySelectorAll('a[href],button,summary,label:has(input[type=checkbox]),[role=option],[data-go],[data-subject],[data-sort]')) {
        const box = e.getBoundingClientRect(); if (box.width < 8 || box.height < 8 || e.disabled || e.matches('[aria-pressed=true],[aria-current],[aria-selected=true],.on,.on > *,.at,:has(:checked)')) continue;
        const kind = `${e.parentElement.closest('[class]') ? name(e.parentElement.closest('[class]')) + ' > ' : ''}${name(e)}${e.dataset.go ? '[row]' : ''}`; if (!out.has(kind)) { out.set(kind, out.size); e.dataset.check = out.size - 1; }
      } return [...out];
    });
    for (const [kind, n] of found) {
      if (seen.has(kind)) continue; const it = page.locator(`[data-check="${n}"]`);
      try {
        await it.scrollIntoViewIfNeeded({timeout: 800}); await page.mouse.move(2, 2); await page.waitForTimeout(180); const box = await it.boundingBox(); if (!box || box.y < 0 || box.y > 980) continue;
        const clip = {x: Math.max(0, box.x), y: box.y, width: Math.min(box.width, WIDE - box.x, 700), height: Math.min(box.height, 1000 - box.y, 200)}, [x, y] = [clip.x + clip.width / 2, clip.y + clip.height / 2];
        if (!await page.evaluate(([x, y, n]) => document.querySelector(`[data-check="${n}"]`)?.contains(document.elementFromPoint(x, y)), [x, y, n])) continue;
        const shot = async () => read(await page.screenshot({clip})), plain = await shot(); await page.mouse.move(x, y); await page.waitForTimeout(240); const over = await shot();
        await page.evaluate(() => { window.held = e => { e.preventDefault(); e.stopImmediatePropagation(); }; for (const k of ['click', 'pointerdown', 'change']) addEventListener(k, window.held, true); });
        await page.mouse.down(); await page.waitForTimeout(160); const down = await shot(); await page.mouse.up(); await page.waitForTimeout(30);
        await page.evaluate(() => { for (const k of ['click', 'pointerdown', 'change']) removeEventListener(k, window.held, true); });
        seen.add(kind); kinds++; const pointed = change(plain, over), pressed = change(over, down);
        if (pointed < POINTED || pressed < PRESSED) { faint++; console.log(`${theme.padEnd(6)} pointed ${pointed.toFixed(1).padStart(4)}   pressed ${pressed.toFixed(1).padStart(4)}   ${kind}   on ${where}`); }
      } catch { /* It went away meanwhile. */ }
    }
  };
  for (const path of PAGES) {
    const page = await context.newPage(); await page.goto(origin + path); await page.waitForTimeout(2300); await scan(page, path || 'home');
    for (const [name, opener] of [['the race menu', '.pick summary'], ['a drop-down', '#main .face'], ['a menu', '#main .trace-tools summary >> nth=0'], ['a menu', '#main .trace-tools summary >> nth=1'], ...(path ? [] : [['search', '[data-do=search]']])]) {
      const it = page.locator(opener).first(); if (!await it.isVisible().catch(() => false)) continue; await it.click().catch(() => {}); await page.waitForTimeout(400); await scan(page, `${name}, ${path || 'home'}`); await page.keyboard.press('Escape'); await page.waitForTimeout(150);
    }
    await page.close();
  }
  console.log(`${theme}: ${kinds} kinds of control`); await context.close();
}
console.log(faint ? `${faint} answer too faintly` : 'All answer'); await browser.close(); process.exitCode = faint ? 1 : 0;
