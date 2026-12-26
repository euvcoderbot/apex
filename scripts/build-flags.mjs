#!/usr/bin/env node
// Draws the flags the pages show into one small picture, assets/flags/all.webp, a flag under a flag in the order of FLAGS (next/flags.js): a page with twenty
// rounds then asks for one file, not twenty. Run it again after a flag is added or changed. Needs Playwright's Chromium (PLAYWRIGHT_CHROMIUM names another).
import {readFileSync, writeFileSync} from 'node:fs';
import {chromium} from 'playwright';
import {FLAGS} from '../next/flags.js';

const W = 80, H = 60, folder = new URL('../assets/flags/', import.meta.url), svg = FLAGS.map(code => 'data:image/svg+xml;base64,' + readFileSync(new URL(code + '.svg', folder)).toString('base64'));
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? {executablePath: process.env.PLAYWRIGHT_CHROMIUM} : {}), page = await browser.newPage();
const made = await page.evaluate(async ({svg, W, H}) => {
  const sheet = Object.assign(document.createElement('canvas'), {width: W, height: H * svg.length}), c = sheet.getContext('2d');
  for (const [i, src] of svg.entries()) { const picture = new Image(W * 4, H * 4); picture.src = src; await picture.decode(); const big = Object.assign(document.createElement('canvas'), {width: W * 4, height: H * 4}); big.getContext('2d').drawImage(picture, 0, 0, W * 4, H * 4); c.imageSmoothingQuality = 'high'; c.drawImage(big, 0, i * H, W, H); }
  return sheet.toDataURL('image/webp', .9);
}, {svg, W, H});
await browser.close(); const bytes = Buffer.from(made.split(',')[1], 'base64'); writeFileSync(new URL('all.webp', folder), bytes); console.log(`${FLAGS.length} flags, ${(bytes.length / 1024).toFixed(1)} KB`);
