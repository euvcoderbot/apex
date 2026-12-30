#!/usr/bin/env node
// How fast each page is on a slowed phone, against the limits in docs/apex-design/02-motion.md.
//   node scripts/check-speed.mjs [address, http://localhost:54140/apex/] [filter]
// Processor four times slower, 10 Mbit/s, 80 ms. Not part of the tests: a busy machine would fail them for its own reasons. Ends with 1 when a page is over.
import {chromium} from 'playwright';

const [origin = 'http://localhost:54140/apex/', filter = ''] = process.argv.slice(2), CONTENT = 1050, BUSY = 150, OWN = {cars: 1300};
const PAGES = ['', 'telemetry', 'laps', 'live', 'cars', 'cars/pace', 'season', 'season/results', 'season/history', 'drivers', 'drivers/head-to-head', 'drivers/style', 'tracks', 'tracks?round=3'].filter(p => p.includes(filter));
const browser = await chromium.launch({executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined}); let over = 0;
const once = async path => {
  const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true}), page = await context.newPage(), cdp = await context.newCDPSession(page); let bytes = 0;
  await cdp.send('Network.enable'); cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; });
  await cdp.send('Network.emulateNetworkConditions', {offline: false, latency: 80, downloadThroughput: 1.25e6, uploadThroughput: 5e5}); await cdp.send('Emulation.setCPUThrottlingRate', {rate: 4});
  await page.addInitScript(() => {
    window.speed = {content: 0, busy: 0, moved: 0}; const watch = (type, take) => new PerformanceObserver(l => l.getEntries().forEach(take)).observe({type, buffered: true});
    watch('largest-contentful-paint', e => { window.speed.content = e.startTime; }); watch('longtask', e => { window.speed.busy += Math.max(0, e.duration - 50); }); watch('layout-shift', e => { if (!e.hadRecentInput) window.speed.moved += e.value; });
  });
  await page.goto(origin + path); await page.waitForTimeout(6000); const read = await page.evaluate(() => window.speed), loaded = await page.locator('#main .card,#main .circuits').count(); await context.close(); return {...read, bytes, loaded};
};
for (const path of PAGES) {
  // The better of two: what the page can do, not what else the machine was doing.
  const runs = [await once(path), await once(path)], least = k => Math.min(...runs.map(r => r[k])), content = least('content'), busy = least('busy'), moved = least('moved'), limit = OWN[path] || CONTENT;
  const faults = [!runs[0].loaded && 'did not load', content > limit && `content over ${limit} ms`, busy > BUSY && `busy over ${BUSY} ms`, moved > .02 && 'moved'].filter(Boolean); over += faults.length ? 1 : 0;
  console.log(`${(path || 'home').padEnd(22)} content ${String(Math.round(content)).padStart(5)} ms   busy ${String(Math.round(busy)).padStart(4)} ms   ${String(Math.round(least('bytes') / 1024)).padStart(4)} KB${faults.length ? '   ' + faults.join(', ') : ''}`);
}
await browser.close(); process.exitCode = over ? 1 : 0;
