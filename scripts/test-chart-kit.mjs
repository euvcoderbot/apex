import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../chart-kit.js';

const K = globalThis.ApexChartKit;

test('statistics leave missing values out and share one quantile definition', () => {
  assert.equal(K.median([3, null, 1, NaN, 2]), 2);
  assert.equal(K.median([4, 1, 3, 2]), 2.5);
  assert.equal(K.mean([1, null, 3]), 2);
  assert.equal(K.mean([]), null);
  assert.equal(K.percentile([1, 2, 3, 4, 5], .25), 2);
  assert.equal(K.quantileSorted([0, 10], .3), 3);
});

test('lap times round before they carry into the minute', () => {
  assert.equal(K.lapClock(90.1234), '1:30.123');
  assert.equal(K.lapClock(59.9996), '1:00.000');
  assert.equal(K.lapClock(76, 0), '1:16');
  assert.equal(K.lapClock(76.25, 2), '1:16.25');
  assert.equal(K.lapClock(null), '—');
});

test('ticks are the 1-2-2.5-5 steps the old Car performance helper produced, inside or around the range', () => {
  // The retired helper: smallest listed step giving at most `most` intervals, ticks inside [a, b].
  const old = (a, b, most) => { const step = [.001, .002, .0025, .005, .01, .02, .025, .05, .1, .2, .25, .5, 1, 2].find(st => (b - a) / st <= most) || 5;
    const out = []; for (let v = Math.ceil(a / step - 1e-9) * step; v <= b + 1e-12; v += step) out.push(+v.toFixed(4) + 0); return out; }; // + 0: its -0 printed as 0 too
  for (const [a, b, most] of [[-.12, .31, 7], [0, 1.7, 4], [-2.3, 4.1, 7], [.004, .019, 4], [-.6, .6, 7]])
    assert.deepEqual(K.niceTicks(a, b, most, {outward: false}), old(a, b, most), `${a}..${b}`);
  assert.deepEqual(K.niceTicks(0.3, 9.6, 4), [0, 2.5, 5, 7.5, 10]);
  assert.equal(K.stepDecimals(.25), 2);assert.equal(K.stepDecimals(2), 0);
});

test('one tab stop per plot; arrows, Home and End move it', () => {
  const marks = [0, 1, 2, 3].map(i => ({i, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, focus() { focused = this; }}));
  let focused = null;
  K.rovingTabStop(marks, marks[1]);
  assert.deepEqual(marks.map(m => m.attrs.tabindex), ['-1', '0', '-1', '-1']);
  const key = k => ({key: k, preventDefault() { this.prevented = true; }});
  assert.equal(K.stepMarks(key('ArrowRight'), marks, marks[1]), true);assert.equal(focused.i, 2);
  K.stepMarks(key('End'), marks, marks[2]);assert.equal(focused.i, 3);
  K.stepMarks(key('ArrowDown'), marks, marks[3]);assert.equal(focused.i, 3, 'stops at the end');
  K.stepMarks(key('Home'), marks, marks[3]);assert.equal(focused.i, 0);
  assert.equal(K.stepMarks({key: 'ArrowLeft', metaKey: true, preventDefault() {}}, marks, marks[0]), false);
  assert.equal(K.stepMarks(key('Enter'), marks, marks[0]), false);
});

test('views use the kit instead of their own copies', () => {
  const copies = [
    [/m \* 60\)\.toFixed\(3\)\.padStart\(6, '0'\)|\(t % 60\)\.toFixed\(3\)/, 'lap-time formatter'],
    [/SOFT: '#ff493e'|soft: '#ff493e'|soft:\['S','#ff493e'\]/, 'tyre colours'],
    [/\[1, 2, 2\.5, 5, 10\]\.find/, 'tick steps'],
  ];
  for (const file of ['season.js', 'session-state.js', 'session-overview.js', 'live.js', 'car-performance.js', 'dashboard-ui.js'])
    for (const [pattern, what] of copies) assert.doesNotMatch(readFileSync(file, 'utf8'), pattern, `${file} keeps its own ${what}`);
  const page = readFileSync('index.html', 'utf8');
  assert.ok(page.indexOf('chart-kit.js') < page.indexOf('dashboard-ui.js'));
  // The session lap chart has one tab stop per plot, like every other chart (CLAUDE.md).
  assert.match(readFileSync('session-overview.js', 'utf8'), /kit\.rovingTabStop\(points/);
});

test('timestamps without an offset are UTC, wherever the visitor is; offsets of either sign are kept', () => {
  assert.equal(K.parseUtc('2025-03-16 04:00:00'), Date.UTC(2025, 2, 16, 4));
  assert.equal(K.parseUtc('2025-03-16T04:00:00'), Date.UTC(2025, 2, 16, 4));
  assert.equal(K.parseUtc('2025-06-15 14:00:00-04:00'), Date.UTC(2025, 5, 15, 18));
  assert.equal(K.parseUtc('2025-03-16T15:00:00+11:00'), Date.UTC(2025, 2, 16, 4));
  assert.ok(Number.isNaN(K.parseUtc('')) && Number.isNaN(K.parseUtc(null)));
});

test('one signed-number format and one HTML escape for every view', () => {
  assert.equal(K.signed(-0.1234, 3, ' s'), '−0.123 s');
  assert.equal(K.signed(0.1234, 3, '%'), '+0.123%');
  assert.equal(K.signed(0.0004, 3), '0.000', 'rounds to zero: no sign either way');
  assert.equal(K.signed(-0.0004, 3), '0.000');
  assert.equal(K.signed(NaN), '—');
  assert.equal(K.escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  for (const file of ['season.js', 'dashboard-ui.js', 'performance-format.js', 'session-state.js', 'session-overview.js'])
    assert.doesNotMatch(readFileSync(file, 'utf8'), /replace\(\/\[&<>"'\]\/g/, `${file} has its own HTML escape`);
  // The session overview never falls back to unescaped text.
  assert.doesNotMatch(readFileSync('session-overview.js', 'utf8'), /String\(value \?\? ''\)\)/);
});
