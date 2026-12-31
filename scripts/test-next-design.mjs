// The new site's design rules that a machine can check (docs/apex-design/README.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';

const css = await readFile(new URL('../next/app.css', import.meta.url), 'utf8');
const tokens = JSON.parse(await readFile(new URL('../docs/apex-design/tokens.json', import.meta.url), 'utf8'));
const tooRound = text => [...text.matchAll(/border-radius:([^;}"'`]+)/g)].flatMap(([, value]) => [...value.matchAll(/(\d+(?:\.\d+)?)px/g)].map(m => Number(m[1]))).filter(px => px > 5);

test('every corner uses the scale, and the scale matches the design system', () => {
  assert.deepEqual(tooRound(css), []);
  for (const {name, value} of tokens.radius.tokens) {
    if (name === 'radius-full') continue;
    assert.ok(css.includes(`--${name.replace('radius-', 'r-')}:${value}`), `${name} is ${value} in the design system`);
  }
});
test('pages do not set their own corners', async () => {
  const folder = new URL('../next/pages/', import.meta.url);
  for (const file of await readdir(folder)) assert.deepEqual(tooRound(await readFile(new URL(file, folder), 'utf8')), [], file);
});
test('dark surfaces and shaded cells are neutral', () => {
  const dark = css.slice(css.indexOf(':root[data-theme=dark]'), css.indexOf('*{box-sizing'));
  for (const name of ['ground', 'card', 'well', 'chip', 'track', 'line', 'hover', 'on', 'lift', 'muted', 'h1', 'h5', 'h9']) {
    const hex = dark.match(new RegExp(`--${name}:#([0-9a-f]{3,6})`))[1], part = hex.length === 3 ? [...hex] : hex.match(/../g);
    assert.ok(part[0] === part[1] && part[1] === part[2], `--${name} is #${hex}`);
  }
});
test('text comes from the scale, by name, in three weights beside plain', async () => {
  const scale = css.match(/--t1:[^}]*?--t10:\d+px/)[0].match(/--t\d+:[\d.]+px/g); assert.equal(scale.length, 10);
  const files = [new URL('../next/app.css', import.meta.url), ...(await Promise.all(['../next/', '../next/pages/', '../next/live/'].map(async f => (await readdir(new URL(f, import.meta.url))).filter(n => n.endsWith('.js') && !n.includes('picture')).map(n => new URL(f + n, import.meta.url))))).flat()];
  for (const file of files) { const text = await readFile(file, 'utf8'); assert.deepEqual(text.match(/font-size:\s*[\d.]+px/g), null, file.pathname); assert.deepEqual([...text.matchAll(/font-weight[:=]"?(\d+)|\bweight: (\d+)/g)].map(m => m[1] || m[2]).filter(w => !['400', '500', '600', '700'].includes(w)), [], file.pathname); }
});
test('pointing at something is one thing everywhere: only where there is a pointer, never an outline or a change of size', () => {
  const plain = css.replace(/@media \(hover:hover\)\{(?:[^{}]*\{[^{}]*\})+\}/g, ''); assert.deepEqual(plain.match(/[^{}]*:hover[^{}]*\{/g)?.filter(x => !/scrollbar|:is\(\.scroll/.test(x)) || [], []);
  for (const [, body] of css.matchAll(/:hover[^{}]*\{([^{}]*)\}/g)) assert.doesNotMatch(body, /outline|font-weight|padding|border|(?:^|;)(?:width|height|transform)/, body);
});
test('what is pointed at can be seen, and stays fainter than what is chosen', () => {
  const light = v => { const y = v.replace('#', '').replace(/^(.)(.)(.)$/, '$1$1$2$2$3$3').match(/../g).map(h => parseInt(h, 16) / 255).map(c => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [.2126, .7152, .0722][i], 0); return y > .008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y; };
  const [first, second] = [css.slice(css.indexOf(':root{'), css.indexOf(':root[data-theme=dark]{')), css.slice(css.indexOf(':root[data-theme=dark]{'))], step = (block, a, b) => { const value = n => light(block.match(new RegExp(`--${n}:(#[0-9a-f]{3,6})`))[1]); return Math.abs(value(a) - value(b)); };
  for (const block of [first, second]) { for (const [ground, over] of [['card', 'hover'], ['chip', 'lift'], ['seg', 'seg-over']]) assert.ok(step(block, ground, over) >= 3, `${over} on ${ground}: ${step(block, ground, over).toFixed(1)}`); assert.ok(step(block, 'card', 'hover') < step(block, 'card', 'on')); }
});
