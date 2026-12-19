// Screenshots and layout findings for every page state, at chosen widths and both themes (the full UI audit).
//   node scripts/redesign/shoot.mjs <out-dir> [--states a,b] [--widths 390,1440] [--themes dark,light] [--no-shots]
// Writes <out-dir>/<state>@<width>-<theme>.jpg and <out-dir>/findings.json: horizontal page overflow, clipped text,
// controls covered by another element, small touch targets, off-system weights/sizes and uppercase text.
import {spawn} from 'node:child_process';
import {mkdirSync, writeFileSync, existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import * as playwright from 'playwright';
import {redesignStates} from './states.mjs';

const args = process.argv.slice(2), out = path.resolve(args[0] || 'shots');
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const widths = opt('--widths', '390,1440').split(',').map(Number), themes = opt('--themes', 'dark,light').split(',');
const port = 54500 + Math.floor(Math.random() * 300), origin = `http://127.0.0.1:${port}`;
const root = new URL('../..', import.meta.url).pathname;
const server = spawn(process.execPath, ['scripts/serve-static.mjs', String(port)], {cwd: root, stdio: 'ignore'});
await new Promise(r => setTimeout(r, 1500));
const all = redesignStates(origin), names = opt('--states', Object.keys(all).join(',')).split(',');
mkdirSync(out, {recursive: true});
const findingsFile = path.join(out, 'findings.json');
const findings = existsSync(findingsFile) ? JSON.parse(readFileSync(findingsFile, 'utf8')) : {};

// Runs in the page: layout and type findings for what is visible.
const inspect = () => {
  const vw = document.documentElement.clientWidth, phone = vw < 761, out = [];
  const name = el => (el.id ? '#' + el.id : el.tagName.toLowerCase()) + (el.classList.length ? '.' + [...el.classList].slice(0, 3).join('.') : '');
  const pathOf = el => { const parts = []; for (let n = el; n && n !== document.body && parts.length < 4; n = n.parentElement) parts.unshift(name(n)); return parts.join(' > '); };
  const visible = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0; };
  if (document.documentElement.scrollWidth > vw + 1) out.push({kind: 'page-overflow', detail: `${document.documentElement.scrollWidth} > ${vw}`});
  const seen = new Set();
  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el) || el.closest('svg') && el.tagName !== 'svg' || el.closest('[hidden],[aria-hidden="true"],.visually-hidden,.sr-only')
      || [...document.querySelectorAll('details:not([open])')].some(d => d.contains(el) && !d.querySelector(':scope > summary')?.contains(el))) continue;
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    // Wider than the page and not inside a horizontal scroller.
    if (r.right > vw + 1 && r.left < vw && !el.closest('.table-wrap,[class*="scroll"],[style*="overflow"]')) {
      let scroller = false; for (let n = el.parentElement; n; n = n.parentElement) { const o = getComputedStyle(n).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') { scroller = true; break; } }
      if (!scroller) out.push({kind: 'past-right-edge', el: pathOf(el), detail: Math.round(r.right - vw) + 'px'});
    }
    const direct = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (direct) {
      const w = Number(s.fontWeight);
      if (![450, 500, 600].includes(w) && !el.closest('svg,canvas')) out.push({kind: 'weight', el: pathOf(el), detail: String(w)});
      if (s.textTransform === 'uppercase') out.push({kind: 'uppercase', el: pathOf(el)});
      if (parseFloat(s.fontSize) < 11) out.push({kind: 'tiny-text', el: pathOf(el), detail: s.fontSize});
      // Text clipped by its own box (ellipsis is a deliberate truncation and still worth knowing).
      if ((s.overflow === 'hidden' || s.overflowX === 'hidden') && el.scrollWidth > el.clientWidth + 2)
        out.push({kind: s.textOverflow === 'ellipsis' ? 'truncated' : 'clipped-text', el: pathOf(el), detail: el.textContent.trim().slice(0, 40)});
    }
    if (el.matches('button,a[href],select,input:not([type=hidden]),[role=tab],[role=button],summary')) {
      const min = phone ? 32 : 20;
      if ((r.height < min || r.width < min) && r.top < innerHeight * 3 && !el.closest('svg') && !el.matches('.visually-hidden,.skip-link'))
        out.push({kind: 'small-target', el: pathOf(el), detail: `${Math.round(r.width)}x${Math.round(r.height)} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}"`});
      if (r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= vw && s.pointerEvents !== 'none') {
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) out.push({kind: 'covered', el: pathOf(el), detail: 'by ' + pathOf(hit)});
      }
    }
  }
  return out.filter(f => { const k = f.kind + f.el + f.detail; if (seen.has(k)) return false; seen.add(k); return true; });
};

const browser = await playwright.chromium.launch();
try {
  for (const state of names) for (const theme of themes) for (const width of widths) {
    const key = `${state}@${width}-${theme}`;
    const context = await browser.newContext({viewport: {width, height: width < 761 ? 844 : 1000}, colorScheme: theme, deviceScaleFactor: 1});
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    try {
      await all[state](page);
      await page.waitForTimeout(600);
      const found = await page.evaluate(inspect);
      findings[key] = {errors, found};
      if (!args.includes('--no-shots')) {
        // Scroll like a reader and stitch the viewports: sections off screen are not painted in a full-page capture.
        const shots = [], height = width < 761 ? 844 : 1000;
        for (let i = 0; i < 8; i++) {
          const y = await page.evaluate(step => { scrollTo(0, step); return scrollY; }, i * (height - 120));
          if (i && y <= shots.at(-1).y) break;
          await page.waitForTimeout(350);
          shots.push({y, buffer: await page.screenshot({type: 'png'})});
        }
        await page.evaluate(() => scrollTo(0, 0));
        writeFileSync(path.join(out, key + '.json'), JSON.stringify(shots.map(s => s.y)));
        shots.forEach((shot, i) => writeFileSync(path.join(out, `${key}.${i}.png`), shot.buffer));
      }
      console.log(key, found.length, errors.length ? 'errors:' + errors.length : '');
    } catch (error) { findings[key] = {errors: [...errors, 'STATE FAILED: ' + error.message.split('\n')[0]], found: []}; console.log(key, 'FAILED', error.message.split('\n')[0]); }
    writeFileSync(findingsFile, JSON.stringify(findings, null, 1));
    await context.close();
  }
} finally { await browser.close(); server.kill(); }
