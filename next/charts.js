// Charts, drawn as SVG strings with a shared keyboard and pointer reader (one tab stop per chart, arrows, Home, End, Escape).
import {esc, fixed, range, finite, drawn, pillColours, segmented, flag, nameKey} from './core.js';
import {niceTicks} from '../performance-format.js';

// ---------- how many drivers a chart draws: one choice for the whole site, kept in this browser
const MANY = 'apex-next-many'; let many = (() => { try { return ['6', '10', 'all'].includes(localStorage.getItem(MANY)) ? localStorage.getItem(MANY) : '6'; } catch { return '6'; } })();
/** The control for a chart of this many lines. A dozen or fewer, such as the teams, are always all drawn. */
export const manyControl = total => (total > 12 ? segmented('many', [['6', 'Top 6'], ['10', 'Top 10'], ['all', 'All']], many) : '');
export const setMany = value => { many = value; try { localStorage.setItem(MANY, value); } catch { /* private window */ } };
/** The ones to draw, the list being in order. */
export const few = list => (many === 'all' || list.length <= 12 ? list : list.slice(0, Number(many)));
/** Height that leaves every name tag its own place. */
export const roomFor = (count, height) => Math.max(height, count * 18 + 44);

const n1 = v => Number(v.toFixed(1));
export const text = (x, y, value, {anchor = 'start', size = 10.5, weight = 400, fill = 'var(--muted)'} = {}) => `<text x="${n1(x)}" y="${n1(y)}" text-anchor="${anchor}" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(value)}</text>`;
/** A white pill's edge, drawn: without it the pill is lost on a white card. */
export const rim = white => (white ? 'stroke="var(--muted)"' : '');
export const rect = (x, y, w, h, fill, r = h / 2, extra = '') => `<rect x="${n1(x)}" y="${n1(y)}" width="${n1(Math.max(.1, w))}" height="${n1(Math.max(.1, h))}" rx="${n1(Math.max(0, Math.min(r, w / 2, h / 2)))}" fill="${fill}" ${extra}/>`;
export const path = (points, stroke, width = 2, extra = '') => `<path d="${line(points)}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round" ${extra}/>`;
/** Points to a path; a null breaks the line. */
export function line(points) { let d = '', open = false; for (const p of points) { if (!p || !finite(p[1])) { open = false; continue; } d += `${open ? 'L' : 'M'}${n1(p[0])},${n1(p[1])}`; open = true; } return d; }
const ticksOf = (lo, hi, count = 4) => (niceTicks(lo, hi, count) || []).filter(v => v >= lo - 1e-9 && v <= hi + 1e-9);

const readers = new WeakMap(), choices = new Map(), REACH = 11;
/** How far a point is from a line through these points; a null breaks the line. */
const away = (points, x, y) => points.reduce((d, p, i) => { if (!p) return d; const q = points[i + 1], dx = q ? q[0] - p[0] : 0, dy = q ? q[1] - p[1] : 0, t = q ? Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy || 1))) : 0; return Math.min(d, Math.hypot(p[0] + t * dx - x, p[1] + t * dy - y)); }, Infinity);
/** A point: a circle, or a diamond for the second of two drivers. */
export const marker = (x, y, r, colour, shape, edge = 2) => (shape === 'diamond' ? `<path d="M${n1(x)},${n1(y - r * 1.32)}L${n1(x + r * 1.32)},${n1(y)}L${n1(x)},${n1(y + r * 1.32)}L${n1(x - r * 1.32)},${n1(y)}Z" fill="${colour}" stroke="var(--card)" stroke-width="${edge}" stroke-linejoin="round"/>` : `<circle cx="${n1(x)}" cy="${n1(y)}" r="${r}" fill="${colour}" stroke="var(--card)" stroke-width="${edge}"/>`);
// Charts below the window are drawn one after another once the page is up, so the first screen never waits for them.
const waiting = []; let turn = 0;
const next = () => { turn = 0; waiting.shift()?.(); if (waiting.length) turn = setTimeout(next); };
const inTurn = job => { waiting.push(job); turn ||= setTimeout(next); };
/**
 * Puts a chart in an element, redrawn when its width changes. draw(width) returns {svg, stops: [{x, y, html, label}], w, h}.
 * The nearest stop answers the pointer and the arrow keys; its label is what a screen reader hears. onStop hears of each one, null when it closes.
 * A stop says where it is on the chart: guide [top, bottom] is a line down through it, dots [[x, y, colour, series]] a dot on every line there, band [x, y, w, h]
 * a column, cross [left, bottom] lines to both axes, near [[x, y, title, value, colour]] single marks that answer when the pointer is on them.
 * What is drawn for one driver or team sits in groups with data-series (a name tag's group also has the class tag); paths holds each line's points.
 * Pointing at a tag or a line brings that one forward. Pressing it keeps it, along with any others pressed; pressing it again lets it go, and an empty spot or
 * Escape lets all go. pick on a stop is the series its column, row or point stands for. Enter goes through them one by one. memory keeps the choice when the chart is drawn anew.
 * Returns {show(i)}.
 */
export function plot(element, label, draw, {onStop, memory = ''} = {}) {
  if (!element) return;
  // A filter can replace the chart in the same host. Retire its listeners too.
  readers.get(element)?.disconnect();
  const controller = new AbortController();
  const listen = (type, handler) => element.addEventListener(type, handler, {signal: controller.signal});
  let previousStop, previousPoint, previousOver, previousChoice, revision = 0;
  let chart = null, at = -1, width = 0, over = null; const chosen = new Set(), store = () => { revision++; if (memory) choices.set(memory, new Set([...chosen].map(i => chart?.names?.[i]).filter(Boolean))); };
  element.classList.add('plot');
  const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true;
  const say = document.createElement('span'); say.className = 'sr'; say.setAttribute('aria-live', 'polite');
  const front = () => { const on = new Set(chosen); if (over !== null) on.add(over); return on; };
  /** Brings the chosen ones, and the one pointed at, forward; the rest step back. */
  const light = () => { const on = front(); element.classList.toggle('picking', on.size > 0); for (const g of element.querySelectorAll('[data-series]')) g.classList.toggle('on', on.has(Number(g.dataset.series))); return on; };
  const mark = (stop, one, on) => {
    const g = element.querySelector('.reader'); if (!g) return; if (!stop) { g.innerHTML = ''; return; }
    const line = (x1, y1, x2, y2) => `<path d="M${n1(x1)},${n1(y1)}L${n1(x2)},${n1(y2)}" stroke="var(--muted)" stroke-opacity=".75" stroke-dasharray="3 3"/>`, dot = (x, y, colour, r, shape) => marker(x, y, r, colour, shape);
    const dots = (stop.dots || []).filter(d => !on.size || d[3] === undefined || on.has(d[3])), level = on.size ? dots.filter(d => d[3] === over || on.size === 1) : [];
    g.innerHTML = (stop.band ? rect(...stop.band, 'var(--ink)', 6, 'fill-opacity=".07"') : '') + (stop.guide ? line(stop.x, stop.guide[0], stop.x, stop.guide[1]) : '') + (stop.cross ? line(stop.cross[0], stop.y, stop.x, stop.y) + line(stop.x, stop.y, stop.x, stop.cross[1]) : '')
      + (level.length === 1 && stop.guide ? line(stop.left ?? 0, level[0][1], level[0][0], level[0][1]) : '') + dots.map(d => dot(d[0], d[1], d[2], on.size ? 5.5 : 4, d[4])).join('') + (stop.ring ? `<circle cx="${n1(stop.x)}" cy="${n1(stop.y)}" r="${stop.ring}" fill="none" stroke="var(--ink)" stroke-width="2"/>` : '') + (one ? `<circle cx="${n1(one[0])}" cy="${n1(one[1])}" r="6" fill="${one[4]}" stroke="var(--ink)" stroke-width="2"/>` : '');
  };
  const show = (i, y, x) => {
    const stop = chart?.stops?.[i]; at = stop ? i : -1;
    if (!stop) over = null;
    let single = null, distance = 81;
    if (stop?.near && finite(y)) for (const point of stop.near) {
      const d = (point[0] - x) ** 2 + (point[1] - y) ** 2;
      if (d < distance) { distance = d; single = point; }
    }
    // Keep following the pointer without rebuilding identical SVG and table rows.
    if (previousStop !== stop || previousPoint !== single || previousOver !== over || previousChoice !== revision) {
      previousStop = stop; previousPoint = single; previousOver = over; previousChoice = revision;
      tip.hidden = !stop; onStop?.(stop || null);
      const on = light(); mark(stop, single, on);
      if (!stop) { say.textContent = ''; return; }
      tip.innerHTML = single ? tipTable(single[2], single[3]) : stop.html;
      if (!single && on.size && stop.ys) {
        const rows = tip.querySelectorAll('tr');
        stop.ys.forEach(([k], row) => { if (on.has(k)) rows[row]?.classList.add('on'); });
      }
      say.textContent = stop.label || tip.textContent;
    }
    if (!stop) return;
    const scale = element.clientWidth / chart.w, px = (single ? single[0] : stop.x) * scale, py = (single ? single[1] : stop.y) * scale;
    placeTip(element, tip, px, py, x * scale, y * scale);
  };
  const paint = () => {
    const room = Math.floor(element.clientWidth);
    if (!room || room === width) return;
    width = room; revision++; chart = draw(width);
    element.innerHTML = `<svg viewBox="0 0 ${chart.w} ${chart.h}" style="width:${chart.w}px;height:${chart.h}px" aria-hidden="true">${chart.svg}<g class="reader" pointer-events="none"></g></svg>`;
    element.append(tip, say); tip.hidden = true; const names = memory && choices.get(memory); if (names) { chosen.clear(); chart.names?.forEach((n, i) => { if (names.has(n)) chosen.add(i); }); } light();
    const interactive = chart.stops?.length > 0;
    element.tabIndex = interactive ? 0 : -1;
    element.setAttribute('role', interactive ? 'application' : 'img');
    element.setAttribute('aria-label', label + (interactive ? '. Arrow keys read the values.' : ''));
  };
  /** The stop, the place, and the one series exactly under the pointer: its tag, its line, or the point it stands on. */
  const spot = event => {
    const box = element.getBoundingClientRect(), k = chart.w / box.width, x = (event.clientX - box.left) * k, y = (event.clientY - box.top) * k, tag = event.target.closest?.('.tag[data-series]');
    let near = -1, distance = Infinity, hit = tag ? Number(tag.dataset.series) : null;
    chart.stops.forEach((s, i) => { const d = chart.columns ? Math.abs(s.x - x) : chart.rows ? Math.abs(s.y - y) : Math.hypot(s.x - x, s.y - y); if (d < distance) { distance = d; near = i; } });
    if (hit === null && chart.paths) { let best = Infinity; chart.paths.forEach((path, i) => { const distance = away(path, x, y); if (distance <= REACH && distance < best) { best = distance; hit = i; } }); }
    if (!chart.columns && !chart.rows) { if (hit !== null) near = chart.stops.findIndex(s => s.pick === hit); else if (distance > 24) near = -1; else hit = chart.stops[near].pick ?? null; }
    return {i: near, y, x, hit};
  };
  // Who is pointed at is told to the page, which shows him in the other cards; and what is pointed at there is lit here.
  let told = ''; const tell = () => { const key = over === null ? '' : nameKey(chart?.names?.[over]); if (key !== told) { told = key; element.dispatchEvent(new CustomEvent('apex-over', {bubbles: true, detail: key})); } };
  listen('apex-light', event => { const i = event.detail ? (chart?.names || []).findIndex(n => nameKey(n) === event.detail) : -1; over = i < 0 ? null : i; light(); });
  const point = event => { const p = spot(event); over = p.hit; element.classList.toggle('can-press', p.hit !== null || chart.stops[p.i]?.pick !== undefined); show(p.i, p.y, p.x); if (p.i < 0) { over = p.hit; light(); } if (event.pointerType === 'mouse') tell(); };
  listen('pointermove', event => { if (chart?.stops?.length) point(event); });
  listen('pointerdown', event => { if (chart?.stops?.length && event.pointerType !== 'mouse') point(event); });
  listen('click', event => {
    if (!chart?.stops?.length) return; const p = spot(event), hit = p.hit ?? chart.stops[p.i]?.pick;
    if (hit === undefined || hit === null) chosen.clear(); else if (!chosen.delete(hit)) chosen.add(hit);
    store();
    // Let go by pressing: it stays back until the pointer comes to it again.
    over = hit !== undefined && chosen.has(hit) ? hit : null; show(p.i, p.y, p.x);
  });
  listen('pointerleave', () => { show(-1); tell(); });
  listen('blur', () => show(-1));
  listen('keydown', event => {
    const last = (chart?.stops?.length || 0) - 1, move = {ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at < 0 ? last : at - 1, ArrowUp: at < 0 ? last : at - 1, Home: 0, End: last}[event.key];
    if (event.key === 'Escape') { chosen.clear(); store(); show(-1); }
    else if (event.key === 'Enter') { const all = [...new Set([...element.querySelectorAll('[data-series]')].map(g => Number(g.dataset.series)))].sort((a, b) => a - b), next = all[all.indexOf([...chosen].at(-1)) + 1]; chosen.clear(); if (next !== undefined) chosen.add(next); over = null; store(); show(at); } else if (move !== undefined && last >= 0) { event.preventDefault(); show(Math.max(0, Math.min(last, move))); }
  });
  let queued = element.getBoundingClientRect().top > innerHeight + 200;
  if (queued) inTurn(() => { queued = false; if (!controller.signal.aborted && element.isConnected) paint(); }); else paint();
  const watcher = new ResizeObserver(() => { if (!queued && element.clientWidth !== width) requestAnimationFrame(() => { if (!controller.signal.aborted && element.isConnected) paint(); }); }); watcher.observe(element); readers.set(element, {disconnect() { controller.abort(); watcher.disconnect(); }});
  return {show};
}
const tipRows = rows => `<table>${rows.map(([name, value, colour]) => `<tr><td>${colour ? `<i class="swatch" style="display:inline-block;background:${colour};margin-right:6px"></i>` : ''}${esc(name)}</td><td>${esc(value)}</td></tr>`).join('')}</table>`;
/** A long list goes in two columns, read down the first and then the second. */
export const tipTable = (title, rows) => { const half = rows.length > 12 ? Math.ceil(rows.length / 2) : rows.length; return `<div class="mu">${esc(title)}</div>${half < rows.length ? `<div class="tip-two">${tipRows(rows.slice(0, half))}${tipRows(rows.slice(half))}</div>` : tipRows(rows)}`; };

/**
 * Where one stands among the others: a line a figure, a dot each, this one lit with its value. rows: [{name, of: [[whose, value, whether it is this one, its own words]], say, low}].
 * low: less is better, so the scale runs the other way and further right is always better.
 */
export const among = (rows, colour = 'var(--a)') => w => {
  const ROW = 45, stops = [], said = (row, q) => q[3] ?? row.say(q[1]); let svg = '';
  rows.forEach((row, i) => {
    const y = i * ROW + 31, v = row.of.filter(q => finite(q[1])), way = row.low ? -1 : 1, lo = Math.min(...v.map(q => q[1])), hi = Math.max(...v.map(q => q[1])), X = n => { const f = (n - lo) / (hi - lo || 1); return 7 + (row.low ? 1 - f : f) * (w - 14); }, own = v.find(q => q[2]), rank = 1 + v.filter(q => (q[1] - own[1]) * way > 1e-9).length, high = v.find(q => q[1] === (row.low ? lo : hi)), low = v.find(q => q[1] === (row.low ? hi : lo));
    svg += text(0, y - 14, row.name, {size: 12.5}) + text(w, y - 14, said(row, own), {size: 14, weight: 600, anchor: 'end', fill: 'var(--ink)'}) + rect(0, y - 2, w, 4, 'var(--track)', 2);
    for (const q of v) if (!q[2]) svg += `<circle cx="${n1(X(q[1]))}" cy="${y}" r="4" fill="var(--muted)" fill-opacity=".5"/>`;
    svg += `<circle cx="${n1(X(own[1]))}" cy="${y}" r="7" fill="${colour}" stroke="var(--card)" stroke-width="2.5"/>`;
    stops.push({x: X(own[1]), y, band: [0, y - 31, w, ROW - 1], near: v.map(q => [X(q[1]), y, q[0], [[row.name, said(row, q)]], q[2] ? colour : 'var(--muted)']), html: tipTable(row.name, [[own[0], `${said(row, own)}, ${rank} of ${v.length}`], ...(rank > 1 ? [[high[0], said(row, high)]] : []), ...(rank < v.length ? [[low[0], said(row, low)]] : [])])});
  });
  return {svg, w, h: rows.length * ROW, stops, rows: true};
};

/** Several of those side by side under headings: groups [[title, rows], …]. mountKinds draws them in place, his dot in his team's colour, or in ink for a white team. */
export const kinds = groups => `<div class="kinds">${groups.map(([title], i) => `<section><h3>${title}</h3><div data-kind="${i}"></div></section>`).join('')}</div>`;
export const mountKinds = (root, groups, label, colour) => groups.forEach(([title, rows], i) => plot(root.querySelector(`[data-kind="${i}"]`), `${title}: ${label}`, among(rows, !colour ? undefined : pillColours(colour)[2] ? 'var(--ink)' : drawn(colour))));

/** Name tags down the right edge, moved apart so none overlap, each joined to its line's end: by dots where that line stopped earlier. */
/** To the nearest whole screen pixel, so a box and the letters in it round together at any display scale. */
export const snap = v => { const r = devicePixelRatio || 1; return Math.round(v * r) / r; };
/** How wide a name tag is: three letters fit the usual size, a longer name takes what it needs. */
const tagWide = (name, usual = 28) => usual + Math.max(0, String(name || '').length - 3) * 8;
function endTags(tags, x, top, bottom) {
  const gap = 18, sorted = tags.filter(t => finite(t.y)).sort((a, b) => a.y - b.y), spots = [];
  for (const t of sorted) spots.push(Math.max(t.y, spots.length ? spots.at(-1) + gap : top + 8));
  for (let i = spots.length - 1, limit = bottom - 8; i >= 0; i--, limit -= gap) spots[i] = Math.min(spots[i], limit);
  return sorted.map((t, i) => { const [fill, ink, white] = pillColours(t.colour); spots[i] = snap(spots[i] - 8) + 8; return `<g class="series tag" data-series="${t.series}">${rect(x - 3, spots[i] - 9, tagWide(t.tag) + 6, 18, 'transparent', 0)}<path d="M${n1(x - 9)},${n1(t.y)}L${n1(x - 2)},${n1(spots[i])}" stroke="var(--track)"/>${t.from < x - 18 ? `<path d="M${n1(t.from + 6)},${n1(t.y)}H${n1(x - 9)}" stroke="${drawn(t.colour)}" stroke-opacity=".45" stroke-dasharray="1 5" stroke-linecap="round"/>` : ''}` + rect(x, spots[i] - 8, tagWide(t.tag), 16, fill, 6, rim(white)) + text(x + tagWide(t.tag) / 2, snap(spots[i] - 8) + snap(11.8), t.tag, {anchor: 'middle', weight: 700, fill: ink}) + '</g>'; }).join('');
}
/** The scale of a chart of places: first at the top, the last place always marked, and half a place of room beyond both. */
export const placeScale = last => ({invert: true, lo: .5, hi: last + .5, ticks: [...[1, 5, 10, 15, 20, 25].filter(n => n === 1 || n < last - 1), ...(last > 1 ? [last] : [])]});
/** A race's flag above its code on an axis. */
const flagAt = (event, x, y) => `<foreignObject x="${n1(x - 8)}" y="${n1(y)}" width="16" height="12">${flag(event, 16)}</foreignObject>`;
/** Lines over rounds or laps. flags: the races of the labels, whose flags stand above them. Without lo and hi there is air above and below, so no point sits on the frame; a value beyond hi breaks its line. invert: small values at the top. low: small is good, so tooltips list it first. at: true positions along the axis, when the steps are uneven. join: a line runs on over a missing value; bridge: dots lead over it, and the reader gives the reason in the series' `why`. series: [{name, tag, colour, values, dash, quiet}], labels: one per x. */
export function lines(series, labels, {height = 220, invert = false, low = invert, lo, hi, format = v => fixed(v, 2), detail = format, step, titles = labels, area = false, tags = true, dots = false, pick = true, at, ticks, join = false, bridge = false, flags} = {}) {
  return w => {
    const all = series.flatMap(s => s.values).filter(finite); if (!all.length) return {svg: '', w, h: height};
    const least = lo ?? Math.min(...all), most = hi ?? Math.max(...all), air = (most - least || 1) * .06, min = lo ?? least - air, max = hi ?? most + air, marks = ticks || ticksOf(min, max), left = Math.max(36, Math.ceil(10 + 6.1 * Math.max(...marks.map(v => String(format(v)).length)))), right = tags ? 16 + Math.max(28, ...series.filter(s => !s.quiet && s.tag).map(s => tagWide(s.tag))) : 10, top = 12, bottom = height - (flags ? 44 : 28), count = labels.length;
    const X = i => left + (count < 2 ? .5 : at ? (at[i] - at[0]) / (at[count - 1] - at[0]) : i / (count - 1)) * (w - left - right), Y = v => { const f = Math.max(-.02, Math.min(1.02, (v - min) / (max - min || 1))); return top + (invert ? f : 1 - f) * (bottom - top); }, within = v => finite(v) && (v - min) / (max - min || 1) < 1.02;
    let svg = marks.map(v => `<path d="M${left},${n1(Y(v))}H${w - right}" stroke="var(--line)"/>` + text(left - 8, Y(v) + 4, format(v), {anchor: 'end'})).join('');
    // As many labels as fit, and always the last one.
    const room = Math.max(...labels.map(l => String(l).length)) * 6.4 + 7, every = step || Math.max(1, Math.ceil(count * room / (w - left - right))), end = count - 1, laps = !step && count > 30 && labels.every(l => /^\d+$/.test(l)), gap = every > 5 ? 10 : 5;
    // Laps are numbered 1, 5, 10 and on; rounds and anything else at even steps.
    const due = (l, i) => (laps ? i === 0 || Number(l) % gap === 0 : i % every === 0);
    let edge = -99; labels.forEach((l, i) => { if (at && !laps ? X(i) - edge > 26 : i === end || (due(l, i) && X(end) - X(i) >= room)) { svg += text(X(i), height - 5, l, {anchor: 'middle'}) + (flags?.[i] ? flagAt(flags[i], X(i), height - 29) : ''); edge = X(i); } });
    const ordered = [...series].sort((a, b) => Number(b.quiet || 0) - Number(a.quiet || 0));
    for (const s of ordered) {
      svg += `<g class="series" data-series="${series.indexOf(s)}">`;
      const all = s.values.map((v, i) => (within(v) ? [X(i), Y(v)] : null)), points = join ? all.filter(Boolean) : all, colour = drawn(s.colour);
      if (area && !s.quiet) svg += `<path d="${line(points)}L${n1(X(points.findLastIndex(Boolean)))},${bottom}L${n1(X(points.findIndex(Boolean)))},${bottom}Z" fill="${colour}" fill-opacity=".1"/>`;
      svg += path(points, colour, s.quiet ? 1.2 : 2, `${s.quiet ? 'stroke-opacity=".3"' : ''} ${s.dash ? 'stroke-dasharray="5 4"' : ''}`);
      if (bridge) { let last = -1; points.forEach((p, i) => { if (!p) return; if (last >= 0 && i - last > 1) svg += `<path data-bridge d="${line([points[last], p])}" fill="none" stroke="${colour}" stroke-width="2" stroke-opacity=".6" stroke-dasharray=".1 5" stroke-linecap="round"/>`; last = i; }); }
      points.forEach((p, i) => { if (p && (dots || (!points[i - 1] && !points[i + 1]))) svg += marker(p[0], p[1], 3.5, colour, s.shape, 1.5); }); svg += '</g>';
    }
    // Where every line stops before the right edge, as in a season still running, the tags sit where the lines end.
    const until = Math.max(...series.filter(s => !s.quiet && s.tag).map(s => s.values.findLastIndex(finite)), 0), edgeX = tags && until < count - 2 && X(until) + 48 < w - right ? X(until) : w - right;
    if (tags) svg += endTags(series.filter(s => !s.quiet && s.tag).map(s => { const i = s.values.findLastIndex(within); return {tag: s.tag, series: series.indexOf(s), colour: s.colour, y: i < 0 ? NaN : Y(s.values[i]), from: i < 0 ? NaN : X(i)}; }), edgeX + 14, top, bottom);
    const stops = labels.map((l, i) => { const here = series.filter(s => finite(s.values[i])).sort((a, b) => (low ? 1 : -1) * (a.values[i] - b.values[i])); const absent = series.filter(s => !finite(s.values[i]) && s.why?.[i]); return here.length || absent.length ? {x: X(i), y: (top + bottom) / 2, html: tipTable(titles[i], [...here.map(s => [s.name, detail(s.values[i]), drawn(s.colour)]), ...absent.map(s => [s.name, s.why[i], drawn(s.colour)])]), guide: [top, bottom], left, dots: series.filter(s => within(s.values[i])).map(s => [X(i), Y(s.values[i]), drawn(s.colour), series.indexOf(s), s.shape]), ys: series.length > 1 ? here.map(s => [series.indexOf(s), Y(s.values[i])]) : null} : null; }).filter(Boolean);
    return {svg, w, h: height, stops, columns: true, names: series.map(s => s.name), paths: series.map(s => { const p = s.values.map((v, i) => (within(v) ? [X(i), Y(v)] : null)); return join ? p.filter(Boolean) : p; })};
  };
}
/** Columns. values: numbers or null; colour: one or a function (value, index). The scale is always true: a far outlier is never cut. */
export function columns(values, labels, {height = 200, colour, format = v => fixed(v, 0), show = true, titles = labels, name = 'Value', flags} = {}) {
  return w => {
    const known = values.filter(finite), max = Math.max(0, ...known), min = Math.min(0, ...known), left = 6, tight = (w - left * 2) / values.length, long = Math.max(...labels.map(l => String(l).length)) * 7 + 4, two = tight < long && tight * 2 >= long, tall = flags ? 28 : 12, bottom = height - (two ? tall * 2 + 6 : tall + 8), top = 16, floor = min < 0 ? bottom - 14 : bottom, step = Math.min(values.length < 12 ? 72 : Infinity, (w - left * 2) / values.length);
    const Y = v => top + (max - v) / (max - min || 1) * (floor - top), of = (v, i) => (typeof colour === 'function' ? colour(v, i) : colour), every = two ? 1 : Math.max(1, Math.ceil(long / step));
    let svg = `<path d="M${left},${n1(Y(0))}H${w - left}" stroke="var(--track)"/>`;
    values.forEach((v, i) => {
      const x = left + i * step + step * .16, wide = step * .68;
      if (finite(v)) { svg += `<g class="series" data-series="${i}">` + rect(x, Math.min(Y(0), Y(v)), wide, Math.max(2.5, Math.abs(Y(v) - Y(0))), of(v, i), Math.min(5, wide / 2)); if (show && step > 22) svg += text(x + wide / 2, v >= 0 ? Y(v) - 5 : Y(v) + 12, format(v), {anchor: 'middle', weight: 600, fill: 'var(--ink)'}); svg += '</g>'; }
      if (i % every === 0) { const y = height - (two && i % 2 === 0 ? tall + 4 : 4); svg += text(x + wide / 2, y, labels[i], {anchor: 'middle'}) + (flags?.[i] ? flagAt(flags[i], x + wide / 2, y - 24) : ''); }
    });
    return {svg, w, h: height, columns: true, stops: values.map((v, i) => (finite(v) ? {x: left + (i + .5) * step, y: Y(v / 2), pick: i, band: [left + i * step, 0, step, height - 16], html: tipTable(titles[i], [[name, format(v)]])} : null)).filter(Boolean)};
  };
}
/**
 * Points with names. Every point is always drawn at its exact place, on top of everything; its name tag sits beside it, never
 * over any point, and a hairline joins them when the tag had to move further off.
 */
export function scatter(points, {height = 250, xLabel, yLabel, format = v => fixed(v, 2), unit = '%', most, least = 0, formatX = format, formatY = format, sayX = formatX, sayY = formatY} = {}) {
  return w => {
    points = points.filter(p => finite(p.x) && finite(p.y)).map((p, i) => ({...p, series: i})); if (!points.length) return {svg: '', w, h: height};
    const left = 54, right = 14, top = 10, bottom = height - 42, mx = most ?? (Math.max(...points.map(p => p.x)) * 1.12 || 1), my = most ?? (Math.max(...points.map(p => p.y)) * 1.12 || 1);
    const X = v => left + 8 + (v - least) / (mx - least) * (w - left - right - 8), Y = v => bottom - 8 - (v - least) / (my - least) * (bottom - top - 8);
    let svg = ticksOf(least, my).map(v => `<path d="M${left},${n1(Y(v))}H${w - right}" stroke="var(--line)"/>` + text(left - 7, Y(v) + 4, formatY(v), {anchor: 'end'})).join('') + ticksOf(least, mx, 5).map(v => text(X(v), height - 22, formatX(v), {anchor: 'middle'})).join('');
    // Each axis is named along itself: upright on the left, centred underneath.
    svg += text((left + w - right) / 2, height - 6, xLabel, {anchor: 'middle', size: 12}) + `<g transform="translate(12,${n1((top + bottom) / 2)}) rotate(-90)">${text(0, 0, yLabel, {anchor: 'middle', size: 12})}</g>`;
    const spots = points.map(p => ({...p, px: X(p.x), py: Y(p.y)})), placed = [];
    const tall = 17, dot = 5;
    // A tag's place is free when it covers no dot (its own included) and no tag, and stays inside the plot.
    const free = (cx, cy, wide) => cx - wide / 2 > left - 2 && cx + wide / 2 < w - 2 && cy - tall / 2 > 2 && cy + tall / 2 < bottom + 4
      && spots.every(s => Math.abs(s.px - cx) > wide / 2 + dot + 1 || Math.abs(s.py - cy) > tall / 2 + dot + 1) && placed.every(q => Math.abs(q[0] - cx) > (wide + q[3]) / 2 + 2 || Math.abs(q[1] - cy) > tall + 2);
    let tags = '', leaders = '';
    // The most crowded points choose first.
    const crowd = s => spots.reduce((n, q) => n + (Math.hypot(q.px - s.px, q.py - s.py) < 46 ? 1 : 0), 0);
    for (const s of [...spots].sort((a, b) => crowd(b) - crowd(a))) {
      let at = null; const wide = tagWide(s.tag, 32);
      for (let gap = 0; gap < 90 && !at; gap += 3) for (const angle of [0, 180, -90, 90, -35, 35, -145, 145, -65, 65, -115, 115]) {
        const rad = angle * Math.PI / 180, cx = s.px + Math.cos(rad) * (wide / 2 + dot + 3 + gap), cy = s.py + Math.sin(rad) * (tall / 2 + dot + 3 + gap);
        if (free(cx, cy, wide)) { at = [cx, cy, gap, wide]; break; }
      }
      if (!at) continue;
      placed.push(at);
      const [fill, ink, white] = pillColours(s.colour);
      if (at[2] > 5) leaders += `<path class="series" data-series="${s.series}" d="M${n1(s.px)},${n1(s.py)}L${n1(at[0])},${n1(at[1])}" stroke="var(--muted)" stroke-opacity=".7"/>`;
      tags += `<g class="series tag" data-series="${s.series}">` + rect(at[0] - wide / 2, at[1] - tall / 2, wide, tall, fill, 6, rim(white)) + text(at[0], at[1] + 3.8, s.tag, {anchor: 'middle', weight: 700, fill: ink}) + '</g>';
    }
    const dots = spots.map(s => `<circle class="series" data-series="${s.series}" cx="${n1(s.px)}" cy="${n1(s.py)}" r="${dot}" fill="${drawn(s.colour)}" stroke="var(--card)" stroke-width="2"/>`).join('');
    return {svg: svg + leaders + tags + dots, w, h: height, names: points.map(p => p.tag || p.name), stops: spots.sort((a, b) => a.px - b.px).map(s => ({x: s.px, y: s.py, cross: [left, bottom], dots: [[s.px, s.py, drawn(s.colour)]], ring: 9, pick: s.series, html: tipTable(s.name, [[xLabel.replace(/, .*/, ''), sayX(s.x) + unit], [yLabel.replace(/, .*/, ''), sayY(s.y) + unit]])}))};
  };
}

// ---------- track maps
/** Turns and scales outline points to a box. rotation is the circuit's official map angle. */
export function fitter(points, w, h, pad = 16, rotation = 0) {
  const a = rotation * Math.PI / 180, turn = ([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  const t = points.map(turn), xs = t.map(p => p[0]), ys = t.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const k = Math.min((w - 2 * pad) / (x1 - x0 || 1), (h - 2 * pad) / (y1 - y0 || 1)), ox = (w - k * (x1 - x0)) / 2, oy = (h - k * (y1 - y0)) / 2;
  return p => { const [x, y] = turn(p); return [ox + (x - x0) * k, h - oy - (y - y0) * k]; };
}
/** A lap drawn in pieces of one colour each. colours: one per segment between points. */
export function colouredTrack(points, colours, width) {
  let svg = path(points.concat([points[0]]), 'var(--track)', width + 5), start = 0;
  for (let i = 1; i <= colours.length; i++) if (i === colours.length || colours[i] !== colours[start]) { svg += path(points.slice(start, i + 1), colours[start], width); start = i; }
  return svg;
}
export function cornerTags(points, corners, centre) {
  const placed = [], line = points.flatMap((p, i) => { const q = points[i + 1], n = q ? Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 5)) : 1; return Array.from({length: n}, (_, k) => (q ? [p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n] : p)); });
  return corners.map(c => {
    const out = Math.atan2(c.y - centre[1], c.x - centre[0]), half = 4 + c.label.length * 3; let best = null;
    // The nearest clear spot, outside the track before inside it; where there is none, the clearest.
    search: for (const r of [15, 19, 24, 29]) for (const turn of [0, .4, -.4, .8, -.8, 1.3, -1.3, Math.PI, Math.PI - .6, Math.PI + .6, 1.9, -1.9]) {
      const x = c.x + Math.cos(out + turn) * r, y = c.y + Math.sin(out + turn) * r; if (placed.some(p => Math.abs(p[0] - x) < half + p[2] && Math.abs(p[1] - y) < 12)) continue;
      const room = Math.min(...line.map(p => Math.max(Math.abs(p[0] - x) - half, Math.abs(p[1] - y) - 5)));
      if (!best || room > best[2]) best = [x, y, room]; if (room >= 6) break search;
    }
    if (best) placed.push([best[0], best[1], half]); return best ? text(best[0], best[1] + 3.8, c.label, {anchor: 'middle', weight: 600}) : '';
  }).join('');
}
/** Reads a drawn track: the outline point nearest the pointer, or -1 when the pointer is off it. points: in the drawing's own units. */
export function readTrack(svg, points, onPoint, reach = 34) {
  svg.addEventListener('pointermove', e => { const m = svg.getScreenCTM(); if (!m) return; const x = (e.clientX - m.e) / m.a, y = (e.clientY - m.f) / m.d; let best = -1, far = reach * reach; points.forEach((p, i) => { const dx = p[0] - x, dy = p[1] - y, d = dx * dx + dy * dy; if (d < far) { far = d; best = i; } }); onPoint(best); });
  svg.addEventListener('pointerleave', () => onPoint(-1));
}
export const outline = (points, w, h, {rotation = 0, width = 3, stroke = 'var(--ink)', pad = 8} = {}) => { const f = fitter(points, w, h, pad, rotation), q = points.map(f); return `<svg viewBox="0 0 ${w} ${h}" style="display:block;width:100%;height:${h}px" aria-hidden="true">${path(q.concat([q[0]]), stroke, width)}</svg>`; };
export {range};

/** Keep both the selected mark and the pointer clear, including at the viewport edges. */
export function placeTip(plot, tip, x, y, pointerX, pointerY) {
  const box = plot.getBoundingClientRect();
  const width = tip.offsetWidth, height = tip.offsetHeight;
  const left = 8 - box.left, right = innerWidth - box.left - width - 8;
  const top = 8 - box.top, bottom = innerHeight - box.top - height - 8;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const px = Number.isFinite(pointerX) ? pointerX : x;
  const py = Number.isFinite(pointerY) ? pointerY : y;
  const gap = 16;
  const sides = [Math.max(px, x) + gap, Math.min(px, x) - gap - width];
  if (x > box.width / 2) sides.reverse();
  const side = sides.find(v => v >= left && v <= right);
  const above = Math.min(py, y) - height - gap;
  const below = Math.max(py, y) + gap;
  const vertical = above >= top || below > bottom && py > innerHeight / 2 - box.top ? above : below;
  tip.style.left = clamp(side ?? x - width / 2, left, right) + 'px';
  tip.style.top = clamp(side == null ? vertical : py - height / 2, top, bottom) + 'px';
}
