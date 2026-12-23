// Charts, drawn as SVG strings with a shared keyboard and pointer reader (one tab stop per chart, arrows, Home, End, Escape).
import {esc, fixed, range, finite, drawn, pillColours} from './core.js';
import {niceTicks} from '../performance-format.js';

const n1 = v => Number(v.toFixed(1));
export const text = (x, y, value, {anchor = 'start', size = 10.5, weight = 400, fill = 'var(--muted)'} = {}) => `<text x="${n1(x)}" y="${n1(y)}" text-anchor="${anchor}" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(value)}</text>`;
export const rect = (x, y, w, h, fill, r = h / 2, extra = '') => `<rect x="${n1(x)}" y="${n1(y)}" width="${n1(Math.max(.1, w))}" height="${n1(Math.max(.1, h))}" rx="${n1(Math.max(0, Math.min(r, w / 2, h / 2)))}" fill="${fill}" ${extra}/>`;
export const path = (points, stroke, width = 2, extra = '') => `<path d="${line(points)}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round" ${extra}/>`;
/** Points to a path; a null breaks the line. */
export function line(points) { let d = '', open = false; for (const p of points) { if (!p || !finite(p[1])) { open = false; continue; } d += `${open ? 'L' : 'M'}${n1(p[0])},${n1(p[1])}`; open = true; } return d; }
const ticksOf = (lo, hi, count = 4) => (niceTicks(lo, hi, count) || []).filter(v => v >= lo - 1e-9 && v <= hi + 1e-9);

const readers = new WeakMap();
/**
 * Puts a chart in an element, redrawn when its width changes. draw(width) returns {svg, stops: [{x, y, html, label}], w, h}.
 * The nearest stop answers the pointer and the arrow keys; its label is what a screen reader hears. onStop hears of each one, null when it closes.
 */
export function plot(element, label, draw, {onStop} = {}) {
  if (!element) return;
  let chart = null, at = -1, width = 0;
  element.classList.add('plot');
  const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true;
  const say = document.createElement('span'); say.className = 'sr'; say.setAttribute('aria-live', 'polite');
  const show = (i, y) => {
    const stop = chart?.stops?.[i]; at = stop ? i : -1; tip.hidden = !stop; onStop?.(stop || null);
    // The line under the pointer comes forward; the others step back.
    const near = stop?.ys && finite(y) ? stop.ys.map(([s, v], row) => [Math.abs(v - y), s, row]).sort((a, b) => a[0] - b[0])[0] : null, on = near && near[0] < 26 ? near : null;
    element.classList.toggle('picking', Boolean(on)); for (const g of element.querySelectorAll('.series')) g.classList.toggle('on', on !== null && Number(g.dataset.series) === on[1]);
    if (!stop) { say.textContent = ''; return; }
    tip.innerHTML = stop.html; if (on) tip.querySelectorAll('tr')[on[2]]?.classList.add('on'); say.textContent = stop.label || tip.textContent;
    const scale = element.clientWidth / chart.w, x = stop.x * scale;
    tip.style.left = Math.max(0, Math.min(element.clientWidth - tip.offsetWidth, x + 14 + tip.offsetWidth > element.clientWidth ? x - tip.offsetWidth - 14 : x + 14)) + 'px';
    tip.style.top = Math.max(0, stop.y * scale - tip.offsetHeight / 2) + 'px';
  };
  const paint = () => {
    const next = Math.floor(element.clientWidth);
    if (!next || next === width) return;
    width = next; chart = draw(width);
    element.innerHTML = `<svg viewBox="0 0 ${chart.w} ${chart.h}" style="width:${chart.w}px;height:${chart.h}px" aria-hidden="true">${chart.svg}</svg>`;
    element.append(tip, say); tip.hidden = true;
    const interactive = chart.stops?.length > 0;
    element.tabIndex = interactive ? 0 : -1;
    element.setAttribute('role', interactive ? 'application' : 'img');
    element.setAttribute('aria-label', label + (interactive ? '. Arrow keys read the values.' : ''));
  };
  element.addEventListener('pointermove', event => {
    if (!chart?.stops?.length) return;
    const box = element.getBoundingClientRect(), k = chart.w / box.width, x = (event.clientX - box.left) * k, y = (event.clientY - box.top) * k;
    let near = -1, distance = Infinity;
    chart.stops.forEach((s, i) => { const d = chart.columns ? Math.abs(s.x - x) : Math.hypot(s.x - x, s.y - y); if (d < distance) { distance = d; near = i; } });
    show(chart.columns || distance < 40 ? near : -1, y);
  });
  element.addEventListener('pointerleave', () => show(-1));
  element.addEventListener('blur', () => show(-1));
  element.addEventListener('keydown', event => {
    const last = (chart?.stops?.length || 0) - 1, move = {ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at < 0 ? last : at - 1, ArrowUp: at < 0 ? last : at - 1, Home: 0, End: last}[event.key];
    if (event.key === 'Escape') show(-1); else if (move !== undefined && last >= 0) { event.preventDefault(); show(Math.max(0, Math.min(last, move))); }
  });
  paint();
  const watcher = new ResizeObserver(paint); watcher.observe(element); readers.set(element, watcher);
}
export const tipTable = (title, rows) => `<div class="mu">${esc(title)}</div><table>${rows.map(([name, value, colour]) => `<tr><td>${colour ? `<i class="swatch" style="display:inline-block;background:${colour};margin-right:6px"></i>` : ''}${esc(name)}</td><td>${esc(value)}</td></tr>`).join('')}</table>`;

/** Name tags down the right edge, moved apart so none overlap, each joined to its line's end. */
/** To the nearest whole screen pixel, so a box and the letters in it round together at any display scale. */
export const snap = v => { const r = devicePixelRatio || 1; return Math.round(v * r) / r; };
function endTags(tags, x, top, bottom) {
  const gap = 18, sorted = tags.filter(t => finite(t.y)).sort((a, b) => a.y - b.y), spots = [];
  for (const t of sorted) spots.push(Math.max(t.y, spots.length ? spots.at(-1) + gap : top + 8));
  for (let i = spots.length - 1, limit = bottom - 8; i >= 0; i--, limit -= gap) spots[i] = Math.min(spots[i], limit);
  return sorted.map((t, i) => { const [fill, ink] = pillColours(t.colour); spots[i] = snap(spots[i] - 8) + 8; return `<g class="series" data-series="${t.series}"><path d="M${n1(x - 9)},${n1(t.y)}L${n1(x - 2)},${n1(spots[i])}" stroke="var(--track)"/>` + rect(x, spots[i] - 8, 28, 16, fill, 6) + text(x + 14, snap(spots[i] - 8) + snap(11.8), t.tag, {anchor: 'middle', weight: 700, fill: ink}) + '</g>'; }).join('');
}
/** Lines over rounds or laps. invert: small values at the top. low: small is good, so tooltips list it first. at: true positions along the axis, when the steps are uneven. join: a line runs on over a missing value. series: [{name, tag, colour, values, dash, quiet}], labels: one per x. */
export function lines(series, labels, {height = 220, invert = false, low = invert, lo, hi, format = v => fixed(v, 2), detail = format, step, titles = labels, area = false, tags = true, dots = false, pick = true, at, ticks, join = false} = {}) {
  return w => {
    const all = series.flatMap(s => s.values).filter(finite); if (!all.length) return {svg: '', w, h: height};
    const min = lo ?? Math.min(...all), max = hi ?? Math.max(...all), left = 36, right = tags ? 40 : 8, top = 8, bottom = height - 22, count = labels.length;
    const X = i => left + (count < 2 ? .5 : at ? (at[i] - at[0]) / (at[count - 1] - at[0]) : i / (count - 1)) * (w - left - right), Y = v => { const f = Math.max(-.02, Math.min(1.02, (v - min) / (max - min || 1))); return top + (invert ? f : 1 - f) * (bottom - top); };
    let svg = (ticks || ticksOf(min, max)).map(v => `<path d="M${left},${n1(Y(v))}H${w - right}" stroke="var(--line)"/>` + text(left - 8, Y(v) + 4, format(v), {anchor: 'end'})).join('');
    // As many labels as fit, and always the last one.
    const room = Math.max(...labels.map(l => String(l).length)) * 6.4 + 7, every = step || Math.max(1, Math.ceil(count * room / (w - left - right))), end = count - 1, laps = !step && count > 30 && labels.every(l => /^\d+$/.test(l)), gap = every > 5 ? 10 : 5;
    // Laps are numbered 1, 5, 10 and on; rounds and anything else at even steps.
    const due = (l, i) => (laps ? i === 0 || Number(l) % gap === 0 : i % every === 0);
    let edge = -99; labels.forEach((l, i) => { if (at ? X(i) - edge > 26 : i === end || (due(l, i) && X(end) - X(i) >= room)) { svg += text(X(i), height - 5, l, {anchor: 'middle'}); edge = X(i); } });
    const ordered = [...series].sort((a, b) => Number(b.quiet || 0) - Number(a.quiet || 0));
    for (const s of ordered) {
      svg += `<g class="series" data-series="${series.indexOf(s)}">`;
      const all = s.values.map((v, i) => (finite(v) ? [X(i), Y(v)] : null)), points = join ? all.filter(Boolean) : all, colour = drawn(s.colour);
      if (area && !s.quiet) svg += `<path d="${line(points)}L${n1(X(points.findLastIndex(Boolean)))},${bottom}L${n1(X(points.findIndex(Boolean)))},${bottom}Z" fill="${colour}" fill-opacity=".1"/>`;
      svg += path(points, colour, s.quiet ? 1.2 : 2, `${s.quiet ? 'stroke-opacity=".3"' : ''} ${s.dash ? 'stroke-dasharray="5 4"' : ''}`);
      points.forEach((p, i) => { if (p && (dots || (!points[i - 1] && !points[i + 1]))) svg += `<circle cx="${n1(p[0])}" cy="${n1(p[1])}" r="3.5" fill="${colour}" stroke="var(--card)" stroke-width="1.5"/>`; }); svg += '</g>';
    }
    // Where every line stops before the right edge, as in a season still running, the tags sit where the lines end.
    const until = Math.max(...series.filter(s => !s.quiet && s.tag).map(s => s.values.findLastIndex(finite)), 0), edgeX = tags && until < count - 2 && X(until) + 44 < w - right ? X(until) : w - right;
    if (tags) svg += endTags(series.filter(s => !s.quiet && s.tag).map(s => { const i = s.values.findLastIndex(finite); return {tag: s.tag, series: series.indexOf(s), colour: s.colour, y: i < 0 ? NaN : Y(s.values[i])}; }), edgeX + 10, top, bottom);
    const stops = labels.map((l, i) => { const here = series.filter(s => finite(s.values[i])).sort((a, b) => (low ? 1 : -1) * (a.values[i] - b.values[i])).slice(0, 12); return here.length ? {x: X(i), y: (top + bottom) / 2, html: tipTable(titles[i], here.map(s => [s.name, detail(s.values[i]), drawn(s.colour)])), ys: pick && series.length > 2 ? here.map(s => [series.indexOf(s), Y(s.values[i])]) : null} : null; }).filter(Boolean);
    return {svg, w, h: height, stops, columns: true};
  };
}
/** Columns. values: numbers or null; colour: one or a function (value, index). */
export function columns(values, labels, {height = 200, colour, format = v => fixed(v, 0), show = true, titles = labels, name = 'Value'} = {}) {
  return w => {
    const known = values.filter(finite), max = Math.max(0, ...known), min = Math.min(0, ...known), left = 6, bottom = height - 20, top = 16, floor = min < 0 ? bottom - 14 : bottom, step = (w - left * 2) / values.length;
    const Y = v => top + (max - v) / (max - min || 1) * (floor - top), of = (v, i) => (typeof colour === 'function' ? colour(v, i) : colour), every = Math.max(1, Math.ceil((Math.max(...labels.map(l => String(l).length)) * 6.4 + 7) / step));
    let svg = `<path d="M${left},${n1(Y(0))}H${w - left}" stroke="var(--track)"/>`;
    values.forEach((v, i) => {
      const x = left + i * step + step * .16, wide = step * .68;
      if (finite(v)) { svg += rect(x, Math.min(Y(0), Y(v)), wide, Math.max(2.5, Math.abs(Y(v) - Y(0))), of(v, i), Math.min(5, wide / 2)); if (show && step > 22) svg += text(x + wide / 2, v >= 0 ? Y(v) - 5 : Y(v) + 12, format(v), {anchor: 'middle', weight: 600, fill: 'var(--ink)'}); }
      if (i % every === 0) svg += text(x + wide / 2, height - 4, labels[i], {anchor: 'middle'});
    });
    return {svg, w, h: height, columns: true, stops: values.map((v, i) => (finite(v) ? {x: left + (i + .5) * step, y: Y(v / 2), html: tipTable(titles[i], [[name, format(v)]])} : null)).filter(Boolean)};
  };
}
/**
 * Points with names. Every point is always drawn at its exact place, on top of everything; its name tag sits beside it, never
 * over any point, and a hairline joins them when the tag had to move further off.
 */
export function scatter(points, {height = 250, xLabel, yLabel, format = v => fixed(v, 2), unit = '%'} = {}) {
  return w => {
    points = points.filter(p => finite(p.x) && finite(p.y)); if (!points.length) return {svg: '', w, h: height};
    const left = 34, right = 14, top = 22, bottom = height - 38, mx = Math.max(...points.map(p => p.x)) * 1.12 || 1, my = Math.max(...points.map(p => p.y)) * 1.12 || 1;
    const X = v => left + 8 + v / mx * (w - left - right - 8), Y = v => bottom - 8 - v / my * (bottom - top - 8);
    let svg = ticksOf(0, my).map(v => `<path d="M${left},${n1(Y(v))}H${w - right}" stroke="var(--line)"/>` + text(left - 7, Y(v) + 4, format(v), {anchor: 'end'})).join('') + ticksOf(0, mx, 5).map(v => text(X(v), height - 22, format(v), {anchor: 'middle'})).join('');
    svg += text(w - right, height - 5, xLabel, {anchor: 'end', size: 11}) + text(left, 11, yLabel, {size: 11});
    const spots = points.map(p => ({...p, px: X(p.x), py: Y(p.y)})), placed = [];
    const wide = 32, tall = 17, dot = 5;
    // A tag's place is free when it covers no dot (its own included) and no tag, and stays inside the plot.
    const free = (cx, cy) => cx - wide / 2 > left - 2 && cx + wide / 2 < w - 2 && cy - tall / 2 > 14 && cy + tall / 2 < bottom + 4
      && spots.every(s => Math.abs(s.px - cx) > wide / 2 + dot + 1 || Math.abs(s.py - cy) > tall / 2 + dot + 1) && placed.every(q => Math.abs(q[0] - cx) > wide + 2 || Math.abs(q[1] - cy) > tall + 2);
    let tags = '', leaders = '';
    // The most crowded points choose first.
    const crowd = s => spots.reduce((n, q) => n + (Math.hypot(q.px - s.px, q.py - s.py) < 46 ? 1 : 0), 0);
    for (const s of [...spots].sort((a, b) => crowd(b) - crowd(a))) {
      let at = null;
      for (let gap = 0; gap < 90 && !at; gap += 3) for (const angle of [0, 180, -90, 90, -35, 35, -145, 145, -65, 65, -115, 115]) {
        const rad = angle * Math.PI / 180, cx = s.px + Math.cos(rad) * (wide / 2 + dot + 3 + gap), cy = s.py + Math.sin(rad) * (tall / 2 + dot + 3 + gap);
        if (free(cx, cy)) { at = [cx, cy, gap]; break; }
      }
      if (!at) continue;
      placed.push(at);
      const [fill, ink] = pillColours(s.colour);
      if (at[2] > 5) leaders += `<path d="M${n1(s.px)},${n1(s.py)}L${n1(at[0])},${n1(at[1])}" stroke="var(--muted)" stroke-opacity=".7"/>`;
      tags += rect(at[0] - wide / 2, at[1] - tall / 2, wide, tall, fill, 6) + text(at[0], at[1] + 3.8, s.tag, {anchor: 'middle', weight: 700, fill: ink});
    }
    const dots = spots.map(s => `<circle cx="${n1(s.px)}" cy="${n1(s.py)}" r="${dot}" fill="${drawn(s.colour)}" stroke="var(--card)" stroke-width="2"/>`).join('');
    return {svg: svg + leaders + tags + dots, w, h: height, stops: spots.sort((a, b) => a.px - b.px).map(s => ({x: s.px, y: s.py, html: tipTable(s.name, [[xLabel.replace(/, .*/, ''), format(s.x) + unit], [yLabel.replace(/, .*/, ''), format(s.y) + unit]])}))};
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
export const outline = (points, w, h, {rotation = 0, width = 3, stroke = 'var(--ink)', pad = 8} = {}) => { const f = fitter(points, w, h, pad, rotation), q = points.map(f); return `<svg viewBox="0 0 ${w} ${h}" style="display:block;width:100%;height:${h}px" aria-hidden="true">${path(q.concat([q[0]]), stroke, width)}</svg>`; };
export {range};
