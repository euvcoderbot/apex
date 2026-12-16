// Loads one page state and prints the result of an expression evaluated in the page (a development aid for the redesign).
//   node scripts/redesign/probe.mjs <state> <file-with-expression> [width] [screenshot.png]
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import * as playwright from 'playwright';
import {redesignStates} from './states.mjs';

const [state, file, width = '1600', shot] = process.argv.slice(2);
const port = 54500 + Math.floor(Math.random() * 300), origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['scripts/serve-static.mjs', String(port)], {cwd: new URL('../..', import.meta.url).pathname, stdio: 'ignore'});
await new Promise(r => setTimeout(r, 1500));
const browser = await playwright.chromium.launch();
try {
  const page = await (await browser.newContext({viewport: {width: Number(width), height: 1000}})).newPage();
  page.on('pageerror', e => console.error('pageerror:', e.message));
  await redesignStates(origin)[state](page);
  const value = await page.evaluate(readFileSync(file, 'utf8'));
  console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 1));
  if (shot) await page.screenshot({path: shot, fullPage: true});
} finally { await browser.close(); server.kill(); }
