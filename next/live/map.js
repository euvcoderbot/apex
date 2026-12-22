// Cars on the circuit. The circuit is the site's own drawing of it, turned as on its page; the path learned from the cars is used
// only where there is none. Between two updates a car moves along the track, not straight across it.
import {pill} from '../core.js';
import {fitter} from '../charts.js';

const NS = 'http://www.w3.org/2000/svg', still = matchMedia('(prefers-reduced-motion: reduce)');
const el = (name, attrs = {}, text) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text !== undefined) e.textContent = text; return e; };

export function liveMap(host) {
  let points = [], cum = [], length = 0, fit = null, svg = null, layer = null, made = '', frame = 0, last = 0, every = 500; const cars = new Map();
  function build(profile, learned) {
    const own = profile?.map?.outline?.length > 20 ? profile.map.outline.map(p => [p[0], p[1]]) : learned?.points || [], w = Math.max(280, Math.round(host.clientWidth || 480)), turned = own.length > 10 ? (a => own.map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]))((profile?.rotation || 0) * Math.PI / 180) : [[0, 0], [1, 1]], span = i => Math.max(...turned.map(p => p[i])) - Math.min(...turned.map(p => p[i])), h = Math.round(Math.min(350, Math.max(240, w * span(1) / (span(0) || 1)))), key = [w, own.length, profile?.circuit, learned?.complete].join(); if (key === made) return own.length > 10; made = key;
    if (own.length <= 10) { host.replaceChildren(Object.assign(document.createElement('p'), {className: 'mu', textContent: 'The map draws itself as the first cars go round.'})); svg = null; return false; }
    points = own.concat([own[0]]); cum = [0]; for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])); length = cum.at(-1); fit = fitter(own, w, h, 26, profile?.rotation || 0); cars.clear();
    svg = el('svg', {viewBox: `0 0 ${w} ${h}`, width: '100%', role: 'img', 'aria-label': 'Cars on track'}); const line = points.map(fit), d = 'M' + line.map(p => p.map(v => v.toFixed(1)).join()).join('L') + 'Z', [x0, y0] = line[0], [x1, y1] = line[1], long = Math.hypot(x1 - x0, y1 - y0) || 1, nx = -(y1 - y0) / long * 9, ny = (x1 - x0) / long * 9;
    svg.append(el('path', {d, fill: 'none', stroke: 'var(--track)', 'stroke-width': 9, 'stroke-linejoin': 'round'}));
    // A path learned from the cars starts wherever the first car was, so only the site's own drawing has a start line.
    if (profile) svg.append(el('path', {d: `M${x0 - nx},${y0 - ny}L${x0 + nx},${y0 + ny}`, stroke: 'var(--ink)', 'stroke-width': 2.5}));
    const cx = line.reduce((s, p) => s + p[0], 0) / line.length, cy = line.reduce((s, p) => s + p[1], 0) / line.length;
    for (const c of profile?.map?.corners || []) { const [x, y] = fit([c.x, c.y]), far = Math.hypot(x - cx, y - cy) || 1; svg.append(el('text', {x: x + (x - cx) / far * 15, y: y + (y - cy) / far * 15 + 3.5, 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 600, fill: 'var(--muted)'}, `${c.number}${c.letter || ''}`)); }
    layer = el('g'); svg.append(layer); host.replaceChildren(svg); return true;
  }
  /** The nearest place on the track, as a distance round it. Close to the last place it looks ahead first, so a car never jumps to a neighbouring straight. */
  function project(x, y, hint) {
    let best = null; const look = (from, to) => { for (let k = from; k < to; k++) { const i = ((k % (points.length - 1)) + points.length - 1) % (points.length - 1), [ax, ay] = points[i], [bx, by] = points[i + 1], dx = bx - ax, dy = by - ay, f = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), off = Math.hypot(ax + f * dx - x, ay + f * dy - y); if (!best || off < best.off) best = {off, i, at: cum[i] + f * (cum[i + 1] - cum[i])}; } };
    if (hint !== undefined) look(hint - 3, hint + 40); if (!best || best.off > 400) look(0, points.length - 1); return best;
  }
  const place = at => { const v = ((at % length) + length) % length; let a = 0, b = cum.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (cum[m] <= v) a = m; else b = m; } const f = (v - cum[a]) / (cum[b] - cum[a] || 1); return [points[a][0] + f * (points[b][0] - points[a][0]), points[a][1] + f * (points[b][1] - points[a][1])]; };
  function step(t) {
    frame = 0; let going = false;
    for (const c of cars.values()) { const f = still.matches ? 1 : Math.min(1, (t - c.t) / every), [x, y] = fit(c.off ? c.off : place(c.from + c.way * f)); if (f < 1 && c.way && !c.off) going = true; c.at = c.from + c.way * f; c.g.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)})`); }
    if (going) frame = requestAnimationFrame(step);
  }
  return {
    /** list: [{number, code, colour, x, y, dim, tagged}], the leader first. */
    update({profile, outline, list}) {
      if (!build(profile, outline)) return; const now = performance.now(), gap = now - last; last = now; if (gap > 200 && gap < 1500) every = every * .6 + gap * .4;
      const seen = new Set();
      for (const d of [...list].reverse()) {
        if (!(d.x || d.y)) continue; seen.add(d.number); let c = cars.get(d.number); const look = [d.colour, d.code, d.tagged].join();
        if (!c) { c = {g: el('g')}; cars.set(d.number, c); }
        if (c.look !== look) { c.look = look; const m = pill('', d.colour).match(/background:([^;]+);color:([^";]+)/) || ['', 'var(--muted)', '#fff']; c.g.replaceChildren(...(d.tagged ? [el('rect', {x: -15.5, y: -8.5, width: 31, height: 17, rx: 5, fill: m[1], stroke: 'var(--card)', 'stroke-width': 1.5}), el('text', {y: 3.8, 'text-anchor': 'middle', 'font-size': 10.5, 'font-weight': 700, fill: m[2]}, d.code)] : [el('circle', {r: 5, fill: m[1], stroke: 'var(--card)', 'stroke-width': 1.5})]), el('title', {}, d.code)); }
        c.g.setAttribute('opacity', d.dim ? .35 : 1); layer.append(c.g);
        const p = project(d.x, d.y, c.i), first = c.at === undefined; c.i = p.i; c.off = p.off > 250 ? [d.x, d.y] : null;
        let way = first ? 0 : ((p.at - c.at) % length + length) % length; if (way > length * .7) way = Math.abs(way - length) < length * .02 ? 0 : (c.at = p.at, 0); c.from = first ? p.at : c.at; c.way = way; c.t = now;
      }
      for (const [n, c] of cars) if (!seen.has(n)) { c.g.remove(); cars.delete(n); }
      if (!frame) frame = requestAnimationFrame(step);
    },
    clear() { cars.forEach(c => c.g.remove()); cars.clear(); }, close() { cancelAnimationFrame(frame); },
  };
}
