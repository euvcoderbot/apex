// Every driver on the same scale for one trait after another, each named where he stands: a dot in his team's colour, a diamond for the second driver of a
// team, and his three letters beside it.
import {drawn, esc, finite, fixed, pillColours} from './core.js';
import {marker, rect, text, tipTable} from './charts.js';

const TALL = 16, STEP = 19, n1 = v => Math.round(v * 10) / 10;
/** Whether the line from a dot to its name runs through a name's box. */
const through = ([x1, y1, x2, y2], [cx, cy, wide]) => { for (let i = 1; i < 12; i++) { const t = i / 12; if (Math.abs(x1 + (x2 - x1) * t - cx) < wide / 2 + 1 && Math.abs(y1 + (y2 - y1) * t - cy) < TALL / 2 + 1) return true; } return false; };
/**
 * Names for dots on a line, above it and below, as near their dots as they fit. Each goes where it lies closest without covering a name or a line to one.
 * dots: [{x, wide}], left and right the ends of the room. Returns [{cx, level}], level 1 the first row above the line, -1 the first below.
 */
export function place(dots, left, right) {
  const spots = new Array(dots.length).fill(null), near = dots.map(d => dots.filter(o => Math.abs(o.x - d.x) < 40).length), order = dots.map((_, i) => i).sort((a, b) => near[b] - near[a] || dots[a].x - dots[b].x);
  const settle = i => {
    const {x, wide} = dots[i], others = spots.filter((q, j) => q && j !== i); let best = null, low = Infinity;
    for (let row = 1; row <= 12; row++) for (const side of [1, -1]) for (const shift of [0, -7, 7, -14, 14, -21, 21, -28, 28]) {
      const cx = Math.max(left + wide / 2, Math.min(right - wide / 2, x + shift)), cy = -side * (row * STEP - 1), line = [x, 0, cx, cy + side * TALL / 2], near = row * 12 + row * row + Math.abs(cx - x) * .55 + (side < 0 ? 1 : 0);
      if (near >= low || others.some(b => Math.abs(b.cx - cx) < (b.wide + wide) / 2 + 2 && Math.abs(b.cy - cy) < TALL + 1)) continue;
      const cost = near + others.filter(b => through(line, [b.cx, b.cy, b.wide]) || through(b.line, [cx, cy, wide])).length * 28; if (cost < low) { low = cost; best = {cx, cy, wide, line, level: row * side}; }
    }
    return best || {cx: x, cy: -STEP * 12, wide, line: [x, 0, x, -STEP * 12], level: 12};
  };
  // Once everyone has a place, each looks again with all the others standing: who came late and went far finds a nearer one.
  for (let pass = 0; pass < 4; pass++) for (const i of order) spots[i] = settle(i);
  return spots;
}
/**
 * rows: [{name, low, high, title, of(id) → score from 1 to 99, by(id) → how far it may be off or null}]; people: [{id, name, code, colour}] in their order.
 * Returns draw(width) for plot(): pointing at a driver shows him on every line, and pressing keeps him.
 */
export const traitScales = (rows, people) => w => {
  const narrow = w < 700, left = narrow ? 0 : 156, ends = narrow ? 0 : 70, x0 = left + ends, x1 = w - ends, X = v => x0 + 8 + v / 100 * (x1 - x0 - 16), seen = new Set(), second = people.map(p => (c => (seen.has(c) ? true : (seen.add(c), false)))(drawn(p.colour))), stops = []; let svg = '', y0 = 0;
  rows.forEach((row, r) => {
    const here = people.map((p, i) => ({p, i, v: row.of(p.id)})).filter(q => finite(q.v)).map(q => ({...q, x: X(q.v), wide: 30})), at = place(here, x0 - (narrow ? 0 : 20), x1 + (narrow ? 0 : 20)), up = Math.max(1, ...at.map(a => a.level)), down = Math.max(0, ...at.map(a => -a.level));
    const head = narrow ? 24 : 0, top = y0 + head + 10, y = top + up * STEP + 2, tall = head + 10 + up * STEP + 2 + Math.max(narrow && !down ? 20 : 12, down * STEP + 12);
    if (r) svg += `<path d="M0,${n1(y0)}H${w}" stroke="var(--line)"/>`;
    svg += text(0, narrow ? y0 + 20 : y + 4, row.name, {size: 13, weight: 650, fill: 'var(--ink)'}) + rect(x0, y - 2, x1 - x0, 4, 'var(--track)', 2) + `<path d="M${n1(X(50))},${n1(y - 7)}V${n1(y + 7)}" stroke="var(--muted)" stroke-opacity=".6"/>`;
    svg += narrow ? text(w, y0 + 20, `${row.low} to ${row.high.replace(/^[A-Z](?!-)/, m => m.toLowerCase())}`, {size: 11.5, anchor: 'end'}) : text(x0 - 10, y + 4, row.low, {size: 11.5, anchor: 'end'}) + text(x1 + 10, y + 4, row.high, {size: 11.5});
    let lines = '', dots = '', names = '';
    here.forEach((q, k) => {
      const {cx, level} = at[k], cy = y - Math.sign(level) * (Math.abs(level) * STEP - 1), [fill, ink] = pillColours(q.p.colour), edge = cy + Math.sign(level) * TALL / 2;
      lines += `<path class="series" data-series="${q.i}" d="M${n1(q.x)},${n1(y)}L${n1(cx)},${n1(edge)}" stroke="var(--muted)" stroke-opacity=".6"/>`;
      dots += `<g class="series" data-series="${q.i}">${marker(q.x, y, second[q.i] ? 4.6 : 5, drawn(q.p.colour), second[q.i] ? 'diamond' : '', 1.5)}</g>`;
      names += `<g class="series tag" data-series="${q.i}">${rect(cx - 15, cy - TALL / 2, 30, TALL, fill, 5)}${text(cx, cy + 3.8, q.p.code, {anchor: 'middle', size: 10.5, weight: 700, fill: ink})}</g>`;
    });
    svg += lines + dots + names; const order = [...here].sort((a, b) => b.v - a.v), said = q => [q.p.name, `${fixed(q.v, 0)}${(by => (finite(by) ? ` ± ${fixed(by, 0)}` : ''))(row.by?.(q.p.id))}`];
    stops.push({x: X(50), y, band: [0, y0 + 1, w, tall - 2], near: here.map(q => [q.x, y, q.p.name, [[row.name, said(q)[1]]], drawn(q.p.colour)]), dots: here.map(q => [q.x, y, drawn(q.p.colour), q.i, second[q.i] ? 'diamond' : '']), label: `${row.name}. ${order.map(q => said(q).join(' ')).join(', ')}`, html: tipTable(row.title || row.name, order.map(q => [...said(q), drawn(q.p.colour)])), ys: order.map(q => [q.i])});
    y0 += tall;
  });
  return {svg, w, h: Math.ceil(y0), stops, rows: true, names: people.map(p => esc(p.code))};
};
