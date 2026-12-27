// A clean, signed-out browser runs the same built modules a visitor will get.
// Read only public data. Never use a persisted profile, local compute or shared
// recordings. The document is a visual head start, not an alternative data store.
import {chromium} from '@playwright/test';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve, sep} from 'node:path';
import {gzipSync} from 'node:zlib';
import {firstAsset, firstViews, shellPath} from '../lib/first-view.mjs';
import {DATA_FOLDERS} from '../lib/data-store.mjs';
import {opened, SERVED} from '../lib/served.mjs';

const origin = 'https://app.apexdata.chatgpt.site';

// Runs while parsing, before the module arrives. Only a matching default view
// may be visible. Reformat the schedule for the reader rather than the builder.
function reveal() {
  const root = document.querySelector('[data-first]');
  const now = Date.now();
  if (root.dataset.first === '/apex/telemetry') {
    try { if (sessionStorage.getItem('apex-next-last')) { root.remove(); return; } }
    catch { root.remove(); return; }
  }
  if (location.search || now >= Number(root.dataset.until) || location.pathname.replace(/\/$/, '') !== root.dataset.first) {
    root.remove();
    return;
  }
  const format = new Intl.DateTimeFormat('en-GB', {weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'});
  for (const t of root.querySelectorAll('time[data-local]')) t.textContent = format.format(Number(t.dataset.local));
  for (const t of root.querySelectorAll('[data-countdown]')) {
    const left = Number(t.dataset.countdown) - now;
    if (left < 48 * 36e5) t.hidden = true;
    else t.textContent = 'in ' + Math.ceil(left / 864e5) + ' days';
  }
  root.hidden = false;
  performance.mark('apex-first-view');
}

function capture({path, expires}) {
  const root = document.querySelector('#main > div');
  if (!root || !root.querySelector('h1') || /This page did not load|Not published yet/.test(root.innerText)) throw Error('No usable content for ' + path);
  // Keep the opening lap stats and the first screen of lap times. The
  // complete matrix can exceed 300 KB of markup on its own.
  if (path === 'laps') {
    const matrix = root.querySelector('#every');
    if (matrix) {
      while (matrix.nextElementSibling) matrix.nextElementSibling.remove();
      for (const row of matrix.querySelectorAll('tbody tr:nth-child(n+15)')) row.remove();
    }
  }
  root.classList.remove('page-in');
  root.dataset.first = '/apex' + (path ? '/' + path : '');
  root.dataset.until = expires;
  root.hidden = true;
  root.inert = true;
  // No keyboard or pointer targets until the real handlers are attached.
  // CSS provides layout. The client redraws plots at the exact available width.
  for (const el of root.querySelectorAll('svg[style]')) {
    if (el.style.width.endsWith('px') && el.viewBox.baseVal.width) el.style.width = '100%';
  }
  for (const el of root.querySelectorAll('table')) {
    const zoom = Number(el.style.zoom);
    if (zoom) {
      const row = parseFloat(el.style.getPropertyValue('--row'));
      if (row) el.style.setProperty('--row', Math.round(row * zoom) + 'px');
      for (const prop of ['zoom', '--head', '--px']) el.style.removeProperty(prop);
    }
  }
  for (const el of root.querySelectorAll('script,iframe,object,embed,form,link,meta,base,style')) el.remove();
  for (const el of root.querySelectorAll('*')) {
    for (const attr of el.attributes) {
      if (/^on/i.test(attr.name) || /^(?:href|src|xlink:href)$/i.test(attr.name) && /^\s*javascript:/i.test(attr.value)) throw Error('Unsafe markup');
    }
  }
  return {html:root.outerHTML, side:document.querySelector('#side').innerHTML, tabs:document.querySelector('#tabs').innerHTML};
}

export async function renderFirstViews(dir) {
  const shell = await readFile(resolve(dir, 'index.html'), 'utf8');
  const fallback = resolve(dir, shellPath.slice(6));
  await mkdir(fallback, {recursive:true});
  await writeFile(resolve(fallback, 'index.html'), shell);
  const browser = await chromium.launch();
  const reads = new Map();
  const get = url => {
    if (!reads.has(url)) reads.set(url, fetch(url, {redirect:'error', signal:AbortSignal.timeout(30000)}).then(async res =>
      ({status:res.status, body:Buffer.from(await res.arrayBuffer())})));
    return reads.get(url);
  };
  try {
    const today = new Date(), year = today.getFullYear() - (today.getMonth() < 2);
    const season = await get(origin + '/apex/assets/data/season/index.json?year=' + year + '&as=' + SERVED);
    const rounds = opened(JSON.parse(season.body)).rounds || [];
    const settled = rounds.length && rounds.every(r => r.status === 'done');
    const next = rounds.flatMap(r => r.sessions || []).map(s => Date.parse(s.start)).filter(t => t > +today);
    // A completed championship stays valid through the winter. During a
    // weekend favour fresh data over a long-lived preview.
    const expires = Math.min(Date.UTC(year + 1, 2, 1) - 14 * 36e5, settled ? Infinity : +today + 6 * 36e5, ...next);
    for (const path of firstViews) {
      const page = await browser.newPage({viewport:{width:1280,height:900}, timezoneId:'UTC', reducedMotion:'reduce', serviceWorkers:'block'});
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.route('**/*', async route => {
        const req = route.request(), u = new URL(req.url());
        if (req.method() !== 'GET' || u.origin !== origin || !u.pathname.startsWith('/apex/')) return route.abort();
        if (req.isNavigationRequest()) return route.fulfill({contentType:'text/html',body:shell});
        if (['image','font'].includes(req.resourceType())) return route.abort();
        const local = resolve(dir, u.pathname.slice(6));
        if (!local.startsWith(dir + sep)) return route.abort();
        const folder = u.pathname.split('/')[4];
        try {
          if (u.pathname.startsWith('/apex/assets/data/') && DATA_FOLDERS.includes(folder)) return await route.fulfill(await get(u.href));
          await route.fulfill({path:local});
        } catch (err) {
          if (!page.isClosed()) { errors.push(u.pathname + ' ' + err.message); await route.abort(); }
        }
      });
      try {
        await page.goto(origin + '/apex/' + path);
        await page.locator('#main h1').waitFor();
        await page.locator('#busy').waitFor({state:'hidden'});
        await page.locator('[data-preview]').waitFor({state:'detached'});
        const {html, side, tabs} = await page.evaluate(capture, {path, expires});
        if (errors.length) throw Error(errors.join(', '));
        const result = shell.replace('id="side"></aside>', () => 'id="side">' + side + '</aside>')
          .replace('aria-label="Main, phone"></nav>', () => 'aria-label="Main, phone">' + tabs + '</nav>')
          .replace('</main>', () => html + '<script>(' + reveal.toString() + ')()</script></main>');
        const out = resolve(dir, firstAsset(path).slice(6));
        await mkdir(out, {recursive:true});
        await writeFile(resolve(out, 'index.html'), result);
        console.log('First view', path || 'home', gzipSync(result).length, 'bytes gzipped');
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
}
