// Cars on the circuit. The circuit is the site's own drawing of it, turned as on its page; the path learned from the cars is used
// only where there is none. A car moves along the track, not straight across it.
// F1 sends the cars' places in bursts, about once a second. Drawing each as it arrives makes cars stop and leap, so they are played back a
// moment behind, by the time each place was measured, on a clock that runs evenly and is only ever nudged.
import {pill} from '../core.js';
import {fitter} from '../charts.js';

const NS = 'http://www.w3.org/2000/svg', still = matchMedia('(prefers-reduced-motion: reduce)');
const el = (name, attrs = {}, text) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text !== undefined) e.textContent = text; return e; };

export function liveMap(host) {
  let points = [], cum = [], length = 0, fit = null, svg = null, layer = null, made = '', frame = 0, last = 0, clock = null, rate = 1, heard = [], order = ''; const cars = new Map();
  function build(profile, learned) {
    const own = profile?.map?.outline?.length > 20 ? profile.map.outline.map(p => [p[0], p[1]]) : learned?.points || [], w = Math.max(280, Math.round(host.clientWidth || 480)), turned = own.length > 10 ? (a => own.map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]))((profile?.rotation || 0) * Math.PI / 180) : [[0, 0], [1, 1]], span = i => Math.max(...turned.map(p => p[i])) - Math.min(...turned.map(p => p[i])), h = Math.round(Math.min(350, Math.max(240, w * span(1) / (span(0) || 1)))), key = [w, own.length, profile?.circuit, learned?.complete].join(); if (key === made) return own.length > 10; made = key;
    if (own.length <= 10) { host.replaceChildren(Object.assign(document.createElement('p'), {className: 'mu', textContent: 'The map draws itself as the first cars go round.'})); svg = null; return false; }
    points = own.concat([own[0]]); cum = [0]; for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])); length = cum.at(-1); fit = fitter(own, w, h, 26, profile?.rotation || 0); forget();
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
  /** Takes in one measured place: its time, and how far round the track it is, counted on from lap to lap. */
  function add(c, t, x, y) {
    const was = c.fixes.at(-1); if (was && t <= was.t + .01) return; const p = project(x, y, c.i), off = p.off > 250; c.i = p.i; let s = p.at;
    if (was) {
      let way = ((p.at - was.s) % length + length) % length; if (way > length * .7) way -= length;
      // A hair backwards is noise in the measurement. Further back, or further on than a car can drive, is a cut in the feed.
      if (way < 0 && way > -length * .02) way = 0; if (way < 0 || way > (t - was.t) * 1500 + 600) c.fixes = []; else s = was.s + way;
    }
    c.fixes.push({t, s, x, y, off}); while (c.fixes.length > 3 && clock !== null && c.fixes[2].t < clock) c.fixes.shift(); if (c.fixes.length > 80) c.fixes.shift();
  }
  const spot = f => (f.off ? [f.x, f.y] : place(f.s)), pace = (a, b) => (a && b ? (b.s - a.s) / (b.t - a.t) : null), both = (a, b) => (a === null ? b : b === null ? a : a * b > 0 ? 2 * a * b / (a + b) : 0);
  /** Where a car is at a time: along the track with no sudden change of speed, never overshooting a measured place. */
  function where(c, t) {
    const f = c.fixes; let k = f.length - 1; while (k > 0 && f[k].t > t) k--; const a = f[k], b = f[k + 1]; if (!b || t <= a.t) return spot(a);
    const long = b.t - a.t, u = (t - a.t) / long; if (a.off || b.off) { const p = spot(a), q = spot(b); return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]; }
    const own = pace(a, b), m = both(pace(f[k - 1], a), own), n = both(own, pace(b, f[k + 2])), u2 = u * u, u3 = u2 * u;
    return place((2 * u3 - 3 * u2 + 1) * a.s + (u3 - 2 * u2 + u) * long * m + (3 * u2 - 2 * u3) * b.s + (u3 - u2) * long * n);
  }
  const BEHIND = 1.6, newest = () => Math.max(...[...cars.values()].map(c => c.fixes.at(-1)?.t ?? -Infinity));
  function step(t) {
    frame = 0; const now = t / 1000, end = newest(), goal = now * rate + heard.reduce((n, x) => n + x, 0) / (heard.length || 1) - BEHIND * rate, off = goal - clock; if (!Number.isFinite(end)) return;
    if (still.matches) clock = end; else if (clock === null || Math.abs(off) > 5 * rate) clock = Math.min(goal, end); else clock = Math.min(end, clock + Math.min(.25, Math.max(0, now - last)) * rate * (1 + Math.max(-.25, Math.min(.25, off / rate / 3)))); last = now;
    for (const c of cars.values()) { if (!c.fixes.length) continue; const [x, y] = fit(where(c, clock)), at = `translate(${x.toFixed(2)},${y.toFixed(2)})`; if (at !== c.drawn) c.g.setAttribute('transform', c.drawn = at); }
    if (clock < end - .001) frame = requestAnimationFrame(step);
  }
  function forget() { cars.forEach(c => c.g.remove()); cars.clear(); clock = null; heard = []; order = ''; }
  return {
    /** list: [{number, code, colour, x, y, trail, dim, tagged}], the leader first. trail: [[seconds before time, x, y], …]. speed: a replay's. */
    update({profile, outline, list, time, speed = 1}) {
      if (!build(profile, outline)) return; const now = performance.now() / 1000, at = Number.isFinite(time) ? time : now, before = newest(); if (speed !== rate) { rate = speed; heard = []; }
      // A jump in a replay, either way, starts afresh.
      if (cars.size && Number.isFinite(before) && (at < before - 3 || at > before + 12 * rate + 6)) forget();
      const seen = new Set();
      for (const d of [...list].reverse()) {
        if (!(d.x || d.y)) continue; seen.add(d.number); let c = cars.get(d.number); const look = [d.colour, d.code, d.tagged].join();
        if (!c) { c = {g: el('g'), fixes: []}; cars.set(d.number, c); layer.append(c.g); }
        if (c.look !== look) { c.look = look; const m = pill('', d.colour).match(/background:([^;]+);color:([^";]+)/) || ['', 'var(--muted)', '#fff']; c.g.replaceChildren(...(d.tagged ? [el('rect', {x: -15.5, y: -8.5, width: 31, height: 17, rx: 5, fill: m[1], stroke: 'var(--card)', 'stroke-width': 1.5}), el('text', {y: 3.8, 'text-anchor': 'middle', 'font-size': 10.5, 'font-weight': 700, fill: m[2]}, d.code)] : [el('circle', {r: 5, fill: m[1], stroke: 'var(--card)', 'stroke-width': 1.5})]), el('title', {}, d.code)); }
        c.g.setAttribute('opacity', d.dim ? .35 : 1); if (d.trail?.length) for (const [ago, x, y] of d.trail) { if (x || y) add(c, at - ago, x, y); } else if (d.x !== c.x || d.y !== c.y) add(c, at, d.x, d.y); c.x = d.x; c.y = d.y;
      }
      // The leader is drawn on top; the drawing is put in order only when the order changed.
      const next = list.map(d => d.number).join(); if (next !== order) { order = next; for (const d of [...list].reverse()) if (cars.has(d.number)) layer.append(cars.get(d.number).g); }
      const end = newest(); if (end > before || !Number.isFinite(before)) { heard.push(end - now * rate); if (heard.length > 10) heard.shift(); }
      for (const [n, c] of cars) if (!seen.has(n)) { c.g.remove(); cars.delete(n); }
      if (!frame) { last = now; frame = requestAnimationFrame(step); }
    },
    clear: forget, close() { cancelAnimationFrame(frame); },
  };
}
