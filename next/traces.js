// The lap traces: one stack of channels on one distance axis. The plain view is the default; zoom, a full-lap strip,
// channel and lap switches, speed labels, colours, a full-screen view and an image are one press away. Choices are remembered.
import {$, $$, esc, fixed, signed, delta, finite, range, sum, icon} from './core.js';
import {path, text, rect, line, placeTip} from './charts.js';
import {colourOf, wordOf, chooseColour} from './lap-colours.js';
import {filledLines, laterLines} from '../lib/fill-gaps.mjs';

export const STEPS = 720;
const CHANNELS = [['speed', 'Speed', 'km/h', 290], ['gap', 'Gap', 's', 120], ['throttle', 'Throttle', '%', 73], ['brake', 'Brake', '', 0], ['drs', 'DRS', '', 0], ['gear', 'Gear', '', 73], ['rpm', 'RPM', '', 73]];
const PRESETS = [['Speed and gap', ['throttle', 'brake', 'drs', 'gear', 'rpm']], ['Driver inputs', ['gap', 'rpm']], ['All channels', []]];
const KEY = 'apex-next-traces-2', saved = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
/** Wide windows have room for the maps beside the chart. The reader's own choice comes first. */
export const WIDE = matchMedia('(min-width:2000px)'), beside = () => prefs.beside ?? WIDE.matches;
const USUAL = {hidden: ['rpm'], corners: true, speeds: true, level: false, tint: false, tintGap: false, hoverAll: true, axis: true, beside: null, gapScale: 1};
export const prefs = {...USUAL, ...saved};
/** The estimated alignment is never remembered: it is chosen again on every visit. */
export const alignment = {estimate: false};
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private window */ } };
const NARROWEST = .012;
/** Words on a chart carry a thin edge in the panel's colour, so a line behind them never strikes them out. */
const HALO = 'style="paint-order:stroke" stroke="var(--well)" stroke-width="3" stroke-linejoin="round"';

/**
 * A lap as the car sent it: every reading at its own place on the track, with a straight line from one to the next. Nothing is put on a grid, so no peak is cut off however far in.
 * Lines are [place, value]; a pedal, gear or DRS is a list of stretches {from, to, v, before, last}: v holds from its first reading up to the first of another value, before is the reading
 * ahead of it and last its own last one. v is null where the car sent nothing for over a second. gap: the knots of the gap's own model.
 */
export function linesOf(samples, gap = []) {
  const total = samples.at(-1)?.Distance || 1, at = p => (finite(p.AlignedFraction) ? p.AlignedFraction : p.Distance / total);
  const line = field => { const out = []; for (const p of samples) if (finite(p[field]) && !(at(p) < (out.at(-1)?.[0] ?? 0))) out.push([at(p), p[field], [p.Speed, p.RPM, p.RawThrottle].every(Number.isInteger)]); return out; };
  const steps = (field, read = v => v) => {
    const out = []; samples.forEach((p, i) => {
      const next = samples[i + 1], from = at(p), to = next ? at(next) : 1, v = finite(p[field]) ? read(p[field]) : null, had = out.at(-1);
      if (had && had.v === v && had.open) { had.to = to; had.last = from; } else out.push({from, to, v, before: i ? at(samples[i - 1]) : from, last: from});
      const own = out.at(-1); own.open = true; if (next && v !== null && next.ElapsedSeconds - p.ElapsedSeconds > 1) { own.to = from; own.open = false; out.push({from, to, v: null, before: from, last: from, open: true}); }
    }); return out;
  };
  const on = v => (v > 0 ? 1 : 0), speed = line('Speed');
  // Between the last reading off the brake and the first on it, the speed bends rather than breaks: a shape-preserving curve there is 27 to 30% nearer the truth in every season
  // from 2018 to 2026, and a straight line is better everywhere else. The curve is drawn in eighths; the readings stay where they are.
  // Only where all four readings the curve rests on were measured, each within a second of the next: never over a reading that is missing or was left out.
  const sent = i => samples[i] && finite(samples[i].Speed), close = i => sent(i) && sent(i + 1) && samples[i + 1].ElapsedSeconds - samples[i].ElapsedSeconds < 1;
  const braked = new Set(samples.filter((p, i) => i > 1 && p.Brake > 0 && samples[i - 1].Brake === 0 && close(i - 2) && close(i - 1) && close(i)).map(at)), curved = [];
  speed.forEach((q, i) => { if (braked.has(q[0]) && i > 1 && i < speed.length - 1) curved.push(...bend(speed.slice(i - 2, i + 2))); curved.push(q); });
  // Where the car sent nothing, his own other laps say how it most likely went: points marked as estimates (fourth place), which no figure is read from.
  const known = filledLines(samples, at), into = (list, more) => { for (const l of more) { const [a, b] = [l[0][0], l.at(-1)[0]], from = list.findIndex(q => q[0] >= a), to = list.findIndex(q => q[0] >= b); if (from >= 0 && to < 0 && b > .98) list.splice(list.at(-1)[0] > a ? from + 1 : list.length, Infinity, ...l.slice(1).map(q => [...q, false, true])); else if (from >= 0 && to > from && b > a) list.splice(from + 1, to - from - 1, ...l.slice(1, -1).map(q => [...q, false, true])); } return list; };
  // When he was where: his readings, and across a stretch without speed the estimate of it.
  const times = samples.filter(p => finite(p.Speed)).map(p => [p.ElapsedSeconds, at(p)]); (samples.filled || []).forEach((g, i) => times.push(...g.points.slice(1, g.open ? undefined : -1).map((q, k) => [q[0], known[i][k + 1][0]]))); times.sort((a, b) => a[0] - b[0]);
  const place = t => { let a = 1, b = times.length - 1; while (a < b) { const m = (a + b) >> 1; if (times[m][0] < t) a = m + 1; else b = m; } const [p, q] = [times[a - 1], times[a]]; return p[1] + (q[1] - p[1]) * Math.max(0, Math.min(1, (t - p[0]) / (q[0] - p[0] || 1))); };
  return {speed: into(curved, known), throttle: into(line('Throttle'), laterLines(samples.filledToo?.Throttle, place)), rpm: into(line('RPM'), laterLines(samples.filledToo?.RPM, place)), brake: steps('Brake', on), drs: steps('DRS', on), gear: steps('nGear', Math.round), gap};
}
/** Seven points between the middle two of four, on a curve through all four that never goes beyond its neighbours (Fritsch and Carlson). */
function bend([a, b, c, d]) {
  const h = [b[0] - a[0], c[0] - b[0], d[0] - c[0]]; if (h.some(x => !(x > 0))) return [];
  const s = [b[1] - a[1], c[1] - b[1], d[1] - c[1]].map((x, i) => x / h[i]), slope = i => { if (s[i] * s[i + 1] <= 0) return 0; const u = 2 * h[i + 1] + h[i], v = h[i + 1] + 2 * h[i]; return (u + v) / (u / s[i] + v / s[i + 1]); }, m = slope(0), n = slope(1);
  return Array.from({length: 7}, (_, k) => { const x = (k + 1) / 8, y = 1 - x; return [b[0] + x * h[1], (1 + 2 * x) * y * y * b[1] + x * y * y * h[1] * m + x * x * (3 - 2 * x) * c[1] - x * x * y * h[1] * n, false]; });
}
/** The first entry of a sorted list that lies beyond f. */
const beyond = (list, f, of) => { let a = 0, b = list.length; while (a < b) { const m = (a + b) >> 1; if (of(list[m]) > f) b = m; else a = m + 1; } return a; };
/** A lap's value in one channel at any place, from the readings either side; null where there is none. */
export function valueAt(s, k, f) {
  const list = s.lines[k]; if (!list?.length) return null; const stretch = !Array.isArray(list[0]), i = beyond(list, f, stretch ? q => q.from : q => q[0]);
  if (stretch) return i ? list[i - 1].v : null;
  if (!i) return list[0][0] - f < .003 ? list[0][1] : null; if (i === list.length) return f - list[i - 1][0] < .003 ? list[i - 1][1] : null;
  const [a, b] = [list[i - 1], list[i]]; return a[1] + (b[1] - a[1]) * (f - a[0]) / (b[0] - a[0] || 1);
}
/** The part of a line between two places, its ends included. */
const between = (s, k, f0, f1) => { const list = s.lines[k], a = beyond(list, f0, q => q[0]), b = beyond(list, f1, q => q[0]), ends = [f0, f1].map(f => [f, valueAt(s, k, f)]); return [ends[0], ...list.slice(a, b), ends[1]].filter(q => finite(q[1])); };
/** The highest or lowest point of a line between two places: [place, value], or null. */
const extreme = (s, k, f0, f1, sign) => between(s, k, f0, f1).filter(q => !q[3]).reduce((m, q) => (!m || (q[1] - m[1]) * sign > 0 ? q : m), null);
/** Where a line first reaches a value going on from f0, or null. */
export const reaches = (s, k, v, f0, f1) => { const list = between(s, k, f0, f1); for (let i = 0; i < list.length; i++) if (list[i][1] >= v) { if (!i) return list[0][0]; const [a, b] = [list[i - 1], list[i]]; return a[0] + (b[0] - a[0]) * (v - a[1]) / (b[1] - a[1]); } return null; };
/** Aligned laps ready to draw: their lines, and values on STEPS even steps for the maps. gaps: whether the first lap is one to measure against. */
export function seriesOf(grid, laps, gaps = true) {
  return laps.map((l, j) => {
    const read = field => range(STEPS + 1).map(i => grid.value(l.samples, i / STEPS, field)), knots = j && gaps ? grid.gapLine(l.samples) : [[0, 0], [1, 0]], s = {...l, lines: linesOf(l.samples, knots)};
    return Object.assign(s, {speed: read('Speed'), throttle: read('Throttle'), brake: read('Brake'), gear: read('nGear'), rpm: read('RPM'), drs: read('DRS'), px: read('X'), py: read('Y'), gap: range(STEPS + 1).map(i => valueAt(s, 'gap', i / STEPS))});
  });
}
/** Stretches where the car sent nothing for a while, as fractions of the lap: the line across them is dashed. */
const FIELD = {speed: 'Speed', throttle: 'Throttle', rpm: 'RPM'};
function dropouts(series, k = 'speed') {
  const s = series.samples, had = (series.dropouts ||= {}); if (had[k] || !s?.length) return had[k] || [];
  const steps = s.slice(1).map((p, i) => p.ElapsedSeconds - s[i].ElapsedSeconds).filter(d => d > 0 && d < 2).sort((a, b) => a - b), usual = steps[steps.length >> 1] || .27, limit = Math.max(.6, usual * 2.2), total = s.at(-1).Distance || 1, at = p => (finite(p.AlignedFraction) ? p.AlignedFraction : p.Distance / total);
  // Samples with no speed are a hole too: from the last reading before them to the first after.
  // One the feed never came back from runs to the line.
  const read = s.filter(p => finite(p[FIELD[k]])), last = read.at(-1), open = last && s.at(-1).ElapsedSeconds - last.ElapsedSeconds > 1 ? [[at(last), 1.01]] : [];
  return (had[k] = read.slice(1).flatMap((p, i) => (p.ElapsedSeconds - read[i].ElapsedSeconds > limit && at(p) > at(read[i]) ? [[at(read[i]), at(p)]] : [])).concat(open));
}
/** One lap's slowest speed in a corner, for the chart and the corner table alike: {value, f and y: where the line has it, dip}, or null where the car sent nothing. */
export function lowest(grid, s, z) {
  const from = Math.max(0, z.start), to = Math.min(1, z.end), least = extreme(s, 'speed', from, to, -1), holes = dropouts(s), f = least?.[0]; if (!least || holes.some(([a, b]) => f > a + .002 && f < b - .002)) return null;
  return {value: holes.some(([a, b]) => b > z.start && a < z.end) ? least[1] : grid.corner(s.samples, z)?.minimumSpeed ?? least[1], f, y: least[1], dip: f > from + 1.5 / STEPS && f < to - 1.5 / STEPS};
}
const zooms = new Map();
/**
 * element: an empty box. series: aligned laps from loadTraces. onDisplay(name): a Display choice the page draws itself. onEstimate(): align again.
 * zones: [[from, to]], stretches of the lap shaded behind the speed.
 * facts(series, index): what the saved picture's lap card says (lap-picture.js).
 * Returns {focus(from, to)}. `memory` keeps the zoom when the same chart is drawn again (Live).
 */
export function traceChart(element, series, {grid, corners = [], small = false, onMove, onDisplay, onEstimate, skip = [], zones = [], label = 'Lap traces', memory = '', heading = '', flag = '', note = '', facts}) {
  if (!element || !series.length) return {focus() {}, read() {}};
  let pinned = false, tap;
  let view = zooms.get(memory) || [0, 1], width = 0, only = null, geometry = null, at = -1, drag = null; const off = new Set();
  const km = grid.length / 1000, card = element.closest('.card'), has = CHANNELS.filter(([k]) => !skip.includes(k) && (k === 'gap' ? series.length > 1 : series.some(s => s[k].some(finite))) && !(k === 'drs' && !series.some(s => s.drs.some(v => v > 0))));
  const shown = () => { const list = has.filter(([k]) => (only ? only.includes(k) : !prefs.hidden.includes(k))); return list.length ? list : has.slice(0, 1); };
  const laps = () => series.map((s, j) => [s, j]).filter(([, j]) => !off.has(j)), named = (s, j) => s.label || s.code + (series.some((o, i) => i !== j && o.code === s.code) ? ` L${s.lap}` : '');
  /** Speeds are written at the corners for up to six laps; more would leave no room for the lines, and the corner table has them all. */
  const labelled = () => prefs.speeds && laps().length <= 6;
  const button = (act, name, inner, extra = '') => `<button class="tool" data-act="${act}" aria-label="${name}" title="${name}" ${extra}>${inner}</button>`;
  const tick = (name, words, attr = `data-pref="${name}"`) => `<label><span>${words}</span><input type="checkbox" role="switch" ${attr}></label>`, group = (title, rows) => (rows ? `<h3>${title}</h3><div class="options">${rows}</div>` : ''), many = series.length > 1;
  const shot = (kind, words) => `<div class="shot"><button data-shot="${kind}">${words}</button>${globalThis.ClipboardItem && navigator.clipboard?.write ? `<button data-copy="${kind}" aria-label="Copy ${words.toLowerCase()}" title="Copy">${icon('copy', 14)}</button>` : ''}</div>`;
  element.classList.add('traces');
  element.innerHTML = `<div class="trace-bar"><div class="trace-laps">${series.map((s, j) => `<span class="trace-lap"><label title="Colour of ${esc(named(s, j))}"><i style="background:${colourOf(j)}"></i><input type="color" data-colour="${j}" aria-label="Colour of ${esc(named(s, j))}"></label><button data-lap="${j}" aria-pressed="true" title="Show or hide">${esc(named(s, j))}</button></span>`).join('')}</div>
    <div class="trace-tools"><div class="zoom" role="group" aria-label="Zoom">${button('out', 'Zoom out', '−')}<button class="trace-view" data-act="reset">Reset</button>${button('in', 'Zoom in', '+')}</div>
    <details class="menu"><summary class="tool">Display ${icon('down', 11)}</summary><div class="pop display"><div class="presets" role="group" aria-label="Views">${PRESETS.map(([n], i) => `<button data-preset="${i}" aria-pressed="false">${n}</button>`).join('')}</div>
      <h3>Channels</h3><div class="channels">${has.map(([k, n]) => `<label><input type="checkbox" data-channel="${k}"><span>${n}</span></label>`).join('')}</div>
      ${group('Labels', tick('corners', 'Corner numbers') + tick('speeds', 'Speed at each corner') + tick('axis', 'Distance') + tick('hoverAll', 'All channels on hover'))}
      ${group('Colour', tick('tint', 'Fill under the lines') + (many ? tick('tintGap', 'Fill the gap') : '') + (many && onDisplay ? tick('level', 'Grey where level on the map') : ''))}
      ${group('Layout', (onDisplay ? tick('beside', 'Maps beside the chart') : '') + (many ? `<div class="scale"><span>Gap height</span>${button('gap-out', 'Flatter gap', '−')}${button('gap-fit', 'Fit the gap', 'Fit')}${button('gap-in', 'Taller gap', '+')}</div>` : '') + (onEstimate && many ? tick('', '<span title="Each lap\'s own speed over time sets its distance inside the official sectors. Values are not changed.">Estimated alignment</span>', `data-estimate${alignment.estimate ? ' checked' : ''}`) : ''))}
      <button class="usual" data-act="usual" hidden>Reset display</button></div></details>
    <button class="tool" data-act="full" aria-pressed="false">Expand<span class="extra"> charts</span></button>
    <details class="menu"><summary class="tool capture-tool" title="Screenshot">${icon('camera', 16)}<span>Screenshot</span> ${icon('down', 11)}</summary><div class="pop narrow">${many ? shot('speed', 'Speed and gap') : ''}${shot('cards', 'Lap cards, speed and gap')}${shot('all', 'Lap cards, every channel')}</div></details></div></div>
    <div class="plot trace-plot" tabindex="0" role="application" aria-label="${esc(label)}. Arrow keys move along the lap, Home and End jump to its ends, plus and minus zoom, 0 shows the whole lap."></div><div class="trace-over" aria-hidden="true" hidden></div><span class="sr" aria-live="polite"></span>`;
  const plot = $('.trace-plot', element), over = $('.trace-over', element), say = $('.sr[aria-live]', element);

  /** The first lap's peaks: turning points at least 15 km/h above the dips either side. */
  function peaks(speed) {
    const out = []; let low = -1, high = -1, rising = null;
    for (let i = 0; i <= STEPS; i++) {
      const v = speed[i]; if (!finite(v)) continue; if (low < 0 || v < speed[low]) low = i; if (high < 0 || v > speed[high]) high = i;
      if (rising !== false && speed[high] - v >= 15) { if (high > 0) out.push(high); rising = false; low = i; high = i; } else if (rising !== true && v - speed[low] >= 15) { rising = true; high = i; low = i; }
    }
    return out;
  }
  // Every corner's speed: its slowest, measured the way the corner table does it. A bend where nobody's speed
  // dips shows the speed at the corner. All laps in one corner are always measured the same way.
  const turns = corners.length ? grid.sections(corners).filter(z => z.kind === 'corner').map(z => ({z, spots: series.map(s => lowest(grid, s, z))})) : [];
  /** Labels go beside the line, never on it, on each other or on a sector line; one moved further off is joined by a hairline. */
  function speedLabels(X, Y, f0, f1, top, bottom) {
    const live = laps(), tall = live.length * 12, lines = grid.sectors.map(X), boxes = [...(f0 <= 0 && grid.sectors.length ? [0] : []), ...grid.sectors].map(f => [X(f) + 2, top, X(f) + 22, top + 14]), wide = X(f1) - X(f0) >= 480; // A narrow chart keeps only the labels that fit beside their corner; zooming in shows the rest.
    let out = '', joins = '';
    // The laps' own heights within 14 px of x: only the steps under those pixels are looked at.
    const reach = Math.ceil(14 / (X(f1) - X(f0)) * (f1 - f0) * STEPS), heights = x => { const mid = Math.round((f0 + (x - X(f0)) / (X(f1) - X(f0)) * (f1 - f0)) * STEPS), ys = []; for (const [s] of live) for (let q = Math.max(0, mid - reach); q <= Math.min(STEPS, mid + reach); q++) if (finite(s.speed[q]) && Math.abs(X(q / STEPS) - x) < 14) ys.push(Y(s.speed[q])); return ys; };
    const inside = f => f >= f0 && f <= f1, put = (found, at, low, far) => {
      const middle = Math.max(X(f0) + 14, Math.min(X(f1) - 14, at));
      for (let shift = 0; shift <= far; shift += 5) for (const side of far > 45 ? [0, -6, 6, -12, 12, -18, 18] : [0]) {
        let x = middle + side; const split = lines.find(q => Math.abs(q - x) < 15); if (split !== undefined) x = split + (x >= split ? 15 : -15); if (x < X(f0) + 13 || x > X(f1) - 13) continue;
        const ys = heights(x); if (!ys.length) continue;
        const near = low ? Math.max(...found.map(q => q.y)) : Math.min(...found.map(q => q.y)), y = low ? near + 7 + shift : near - 7 - tall - shift, box = [x - 12, y, x + 12, y + tall]; if (y < top + 1 || y + tall > bottom) break;
        if (ys.some(q => q > y - 2 && q < y + tall + 2) || boxes.some(q => q[0] < box[2] && q[2] > box[0] && q[1] < box[3] && q[3] > box[1])) continue;
        boxes.push(box); if (shift > 14) joins += `<path d="M${at.toFixed(1)},${(near + (low ? 3 : -3)).toFixed(1)}L${x.toFixed(1)},${(low ? y : y + tall).toFixed(1)}" stroke="var(--muted)" stroke-opacity=".45"/>`;
        out += found.map((q, n) => text(x, y + 10 + n * 12, fixed(q.value, 0), {anchor: 'middle', size: 11, weight: 600, fill: colourOf(q.j)})).join('') + found.filter(q => q.dot).map(q => `<circle cx="${q.x.toFixed(1)}" cy="${q.y.toFixed(1)}" r="2.5" fill="${colourOf(q.j)}"/>`).join(''); return true;
      }
      return false;
    };
    const mean = list => sum(list.map(q => q.x)) / list.length, corner = (t, dip) => { const found = live.map(([s, j]) => { const q = t.spots[j]; if (!q) return null; const f = dip ? q.f : t.at, v = dip ? q.y : valueAt(s, 'speed', f); return finite(v) ? {value: dip ? q.value : v, j, x: X(f), y: Y(v), dot: true} : null; }).filter(Boolean); return found.length && (put(found, mean(found), true, wide ? 130 : dip ? 44 : 9) || (!dip && wide && put(found, mean(found), false, 90))); };
    const here = turns.map(t => ({...t, at: t.z.apex ?? corners.find(c => c.label === t.z.label)?.fraction ?? (t.z.start + t.z.end) / 2})).filter(t => inside(t.at)), dips = here.filter(t => live.some(([, j]) => t.spots[j]?.dip));
    dips.forEach(t => corner(t, true));
    for (const e of peaks(live[0][0].speed)) {
      if (!inside(e / STEPS)) continue;
      // Each lap shows its own highest speed there, not the first lap's position.
      const found = live.map(([s, j]) => { const q = extreme(s, 'speed', Math.max(0, (e - 9) / STEPS), Math.min(1, (e + 9) / STEPS), 1); return q && {value: q[1], j, x: X(q[0]), y: Y(q[1]), dot: true}; }).filter(Boolean);
      put(found, mean(found), false, 42);
    }
    here.filter(t => !dips.includes(t)).forEach(t => corner(t, false));
    return joins + `<g ${HALO}>${out}</g>`;
  }
  const draw = () => {
    const w = width, roomy = w >= 760, left = roomy ? (named(series[0], 0).length > 3 ? 112 : 94) : 54, right = roomy && shown().some(([k]) => k === 'gap') ? 52 : 10, space = small || w < 560 ? 14 : 20, W = w - left - right, [f0, f1] = view, X = f => left + (f - f0) / (f1 - f0) * W, rows = shown(), live = laps();
    const full = card?.classList.contains('trace-full'), fixed0 = rows.reduce((h, r) => h + space + (r[3] ? 0 : live.length * 13), 130), k0 = full ? Math.max(1, (innerHeight - fixed0) / sum(rows.map(r => r[3]))) : small || w < 560 ? .78 : 1;
    // Corner numbers sit in as many rows as they need, so none is left out.
    const lanes = [], tags = !prefs.corners ? [] : corners.map((c, i) => ({c, i, x: X(c.fraction)})).filter(t => t.c.fraction >= f0 && t.c.fraction <= f1).map(t => { const wide = Math.max(19, t.c.label.length * 7 + 7), need = end => Math.max(0, end + 2 - (t.x - wide / 2)); let lane = lanes.findIndex(end => need(end) <= 12); if (lane < 0) lane = lanes.length; const tag = t.x + need(lanes[lane] ?? -99); lanes[lane] = tag + wide / 2; return {...t, wide, lane, tag}; });
    let y = tags.length ? lanes.length * 20 + 6 : 6, back = '', front = '', defs = ''; const top = y, dots = [];
    const bands = [];
    for (const [k, name, unit, tall] of rows) {
      const pair = k === 'brake' || k === 'drs', h = pair ? live.length * 13 : Math.round(tall * k0); if (bands.length) y += space; bands.push({k, name, y0: y, y1: y + h}); if (!pair) back += rect(left, y, W, h, 'var(--well)', 6);
      const values = pair ? [] : live.flatMap(([s]) => (k === 'gear' ? [] : between(s, k, f0, f1).map(q => q[1]))); let lo, hi, ticks;
      if (k === 'speed') { lo = Math.min(...values); hi = Math.max(...values); const room = labelled() ? live.length * 12 + 14 : 8, each = (hi - lo || 1) / Math.max(40, h - room * 2); lo -= room * each; hi += room * each; ticks = [50, 100, 150, 200, 250, 300, 350].filter(v => v > lo && v < hi && (h > 200 || v % 100 === 0)); }
      else if (k === 'gap') { lo = Math.min(0, ...values); hi = Math.max(0, ...values); const pad = Math.max(.02, (hi - lo) * .08), mid = (lo + hi) / 2, half = ((hi - lo) / 2 + pad) / prefs.gapScale; lo = mid - half; hi = mid + half; const step = [.01, .02, .05, .1, .2, .5, 1, 2, 5].find(s => (hi - lo) / s <= 5) || 10; ticks = range(81).map(i => (i - 40) * step).filter(v => v >= lo && v <= hi); }
      else if (k === 'throttle') { lo = -6; hi = 106; ticks = [0, 50, 100]; } else if (k === 'gear') { lo = .6; hi = 8.4; ticks = [2, 4, 6, 8]; } else { lo = Math.min(...values); hi = Math.max(...values); const pad = (hi - lo) * .06; lo -= pad; hi += pad; ticks = [6000, 8000, 10000, 12000].filter(v => v > lo && v < hi); }
      const base = y; // Kept: y moves on to the next panel, and the reader's dots are placed later.
      if (k === 'speed') for (const [a, b] of zones) if (b > f0 && a < f1) back += rect(X(Math.max(a, f0)), y, X(Math.min(b, f1)) - X(Math.max(a, f0)), h, 'var(--a)', 4, 'fill-opacity=".1"');
      const Y = v => base + h - (v - lo) / (hi - lo || 1) * h, reference = series[0];
      // The name stands beside its own axis: in words down the left on a wide chart, turned along the axis on a narrow one.
      const middle = y + h / 2, under = k === 'gap' ? `to ${named(reference, 0)}, s` : unit;
      if (roomy) front += text(0, under ? middle - 2 : middle + 4.5, name, {size: 13, weight: 600, fill: 'var(--ink)'}) + (under ? text(0, middle + 13, under, {size: 11}) : '');
      else front += h < 40 ? text(0, middle + 4, name, {size: 11, weight: 600, fill: 'var(--ink)'}) : `<text transform="translate(11,${middle.toFixed(1)}) rotate(-90)" text-anchor="middle" font-size="11" font-weight="600" fill="var(--ink)">${esc(name)}${h > 85 && under ? ` <tspan font-weight="400" fill="var(--muted)">${esc(under)}</tspan>` : ''}</text>`;
      if (pair) {
        const tallRow = h / live.length;
        live.forEach(([s, j], n) => { const yy = y + n * tallRow; back += rect(left, yy, W, tallRow - 2, 'var(--chip)', 0); if (roomy) front += text(left - 8, yy + 9.5, named(s, j), {anchor: 'end', size: 10, weight: 600, fill: wordOf(j)}); 
          // On from its first reading to the first without it. Close up, solid is what was read, and faint the way to the readings either side: somewhere in there it began and ended.
          const bar = (a, b, extra) => { const x0 = X(Math.max(a, f0)), x1 = X(Math.min(b, f1)); if (b > f0 && a < f1) front += rect(x0, yy, Math.min(Math.max(3, x1 - x0), left + W - x0), tallRow - 2, colourOf(j), 0, extra); };
          for (const q of s.lines[k]) { if (q.to < f0 || q.from > f1) continue; if (q.v === null) back += rect(X(Math.max(q.from, f0)), yy, Math.max(0, X(Math.min(q.to, f1)) - X(Math.max(q.from, f0))), tallRow - 2, 'var(--card)', 0, 'data-unread'); if (!q.v) continue; const near = X(q.from) - X(q.before) >= 10; if (near) bar(q.before, q.to, 'fill-opacity=".3" data-between'); bar(q.from, near ? q.last : q.to, 'data-on'); } });
      } else {
        for (const v of ticks) back += `<path d="M${left},${Y(v).toFixed(1)}H${left + W}" stroke="var(--line)"/>` + text(left - 8, Y(v) + 4, k === 'rpm' ? v / 1000 + 'k' : k === 'gap' ? signed(v, 2) : v, {anchor: 'end'});
        defs += `<clipPath id="${k}-${memory || 'main'}"><rect x="${left}" y="${y - 1}" width="${W}" height="${h + 2}"/></clipPath>`;
        let ink = '';
        live.forEach(([s, j], n) => {
          if (k === 'gap' && !j) return;
          const part = k === 'gear' ? [] : between(s, k, f0, f1), points = k === 'gear' ? s.lines.gear.filter(q => q.to >= f0 && q.from <= f1).flatMap(q => (q.v === null ? [null] : [[X(q.from), Y(q.v)], [X(q.to), Y(q.v)]])) : part.map(q => [X(q[0]), Y(q[1])]);
          const under = floor => `${line(points)}L${points.at(-1)[0].toFixed(1)},${floor}L${points[0][0].toFixed(1)},${floor}Z`;
          if (k === 'gap' && prefs.tintGap && live.length === 2 && !off.has(0) && points.length > 1) {
            // Two laps: the colour of whichever is ahead at that point, as on the track map.
            const zero = Y(0), shape = under(zero.toFixed(1)), side = memory || 'main';
            defs += `<clipPath id="behind-${side}"><rect x="${left}" y="${y}" width="${W}" height="${Math.max(0, Math.min(h, zero - y))}"/></clipPath><clipPath id="ahead-${side}"><rect x="${left}" y="${Math.max(y, zero)}" width="${W}" height="${Math.max(0, Math.min(h, y + h - zero))}"/></clipPath>`;
            back += `<path d="${shape}" fill="${colourOf(0)}" fill-opacity=".2" clip-path="url(#behind-${side})"/><path d="${shape}" fill="${colourOf(j)}" fill-opacity=".2" clip-path="url(#ahead-${side})"/>`;
          } else if ((k === 'gap' ? prefs.tintGap : prefs.tint && k !== 'gear') && points.length > 1) { const floor = (k === 'gap' ? Y(0) : y + h).toFixed(1); back += `<path d="${under(floor)}" fill="${colourOf(j)}" fill-opacity="${k === 'gap' ? .16 : .1}"${k === 'gap' ? ` clip-path="url(#gap-${memory || 'main'})"` : ''}/>`; }
          ink += path(points, colourOf(j), k === 'speed' || k === 'gap' ? 2 : 1.7);
          if (FIELD[k]) for (const [a, b] of dropouts(s, k)) if (b > f0 && a < f1) { const gone = between(s, k, Math.max(a, f0), Math.min(b, f1)).map(q => [X(q[0]), Y(q[1])]); if (gone.length > 1) ink += path(gone, 'var(--card)', 3, 'stroke-dasharray="3 5"').replace('stroke-linecap="round"', ''); }
          // Close up, each reading shows as a point on its line.
          const read = part.filter(q => q[2]); if (read.length > 1 && (X(read.at(-1)[0]) - X(read[0][0])) / (read.length - 1) >= 14) ink += read.map(q => `<circle cx="${X(q[0]).toFixed(1)}" cy="${Y(q[1]).toFixed(1)}" r="2.5" fill="${colourOf(j)}" data-reading/>`).join('');
        });
        // The reference lap is the line at zero, in its own colour and named at the end.
        if (k === 'gap' && !off.has(0)) ink = `<path d="M${left},${Y(0).toFixed(1)}H${left + W}" stroke="${colourOf(0)}" stroke-width="2" data-reference/>` + ink;
        // Each lap's gap at the right edge of the view, beside the panel so that no line runs through it. A narrow chart has no room; the lap cards say it there.
        if (k === 'gap' && roomy) {
          const ends = live.map(([s, j]) => ({v: j ? valueAt(s, 'gap', f1) : null, j})).filter(e => finite(e.v)).map(e => ({...e, y: Math.max(y + 10, Math.min(y + h - 2, Y(e.v) + 4))})).sort((a, b) => a.y - b.y);
          ends.forEach((e, n) => { if (n) e.y = Math.max(e.y, ends[n - 1].y + 12.5); }); for (let n = ends.length - 1, floor = y + h - 2; n >= 0; n--, floor -= 12.5) ends[n].y = Math.min(ends[n].y, floor);
          front += ends.map(e => text(w, e.y, signed(e.v), {anchor: 'end', size: 11.5, weight: 600, fill: ends.length > 1 ? wordOf(e.j) : e.v < 0 ? 'var(--green)' : 'var(--b-text)'})).join('');
        }
        front += `<g clip-path="url(#${k}-${memory || 'main'})">${ink}</g>`; // Zoomed in, a line runs to the panel's edge and no further.
        live.forEach(([s, j]) => { if (k !== 'gap' || j) dots.push([s, colourOf(j), Y, k, [y, y + h]]); }); if (k === 'speed') { if (labelled()) front += speedLabels(X, Y, f0, f1, y, y + h); }
      }
      y += h;
    }
    const bottom = y; let marks = '';
    if (f0 <= 0 && grid.sectors.length) marks += `<g ${HALO}>${text(left + 5, top + 11, 'S1', {size: 10.5, weight: 600})}</g>`;
    grid.sectors.forEach((f, i) => { if (f > f0 && f < f1) back += `<path d="${bands.map(b => `M${X(f).toFixed(1)},${b.y0}V${b.y1}`).join('')}" stroke="var(--muted)" stroke-opacity=".6" stroke-width="1.5" stroke-dasharray="2 5" stroke-linecap="round"/>` ; if (f > f0 && f < f1) marks += `<g ${HALO}>${text(X(f) + 5, top + 11, `S${i + 2}`, {size: 10.5, weight: 600})}</g>`; });
    // Corner lines stay inside each panel, so the panels read as separate charts.
    if (tags.length) back += `<path d="${tags.map(t => bands.map(b => `M${t.x.toFixed(1)},${b.y0}V${b.y1}`).join('')).join('')}" stroke="var(--track)"/>`;
    for (const t of tags) marks += `<g data-corner="${t.i}" style="cursor:pointer"><title>Turn ${esc(t.c.label)}</title>${rect(t.tag - t.wide / 2, t.lane * 20 + 1, t.wide, 17, 'var(--chip)', 6)}${text(t.tag, t.lane * 20 + 13.5, t.c.label, {anchor: 'middle', size: 11, weight: 600, fill: 'var(--ink)'})}</g>`;
    const step = [.05, .1, .2, .5, 1, 2].find(s => (f1 - f0) * km / s <= W / 80) || 2; let axis = '';
    for (let q = Math.ceil(f0 * km / step) * step; q <= f1 * km + 1e-9; q += step) if (q > 0 && X(q / km) < w - 16 && prefs.axis) axis += text(X(q / km), bottom + 13, `${Number(q.toFixed(2))} km`, {anchor: 'middle'});
    geometry = {X, left, W, dots, bottom, top, w, bands};
    plot.innerHTML = `<svg viewBox="0 0 ${w} ${Math.ceil(bottom) + (prefs.axis ? 18 : 4)}" style="width:${w}px;height:${Math.ceil(bottom) + (prefs.axis ? 18 : 4)}px" aria-hidden="true"><defs>${defs}</defs>${back}${front}${marks}${axis}<rect class="drag" y="${top}" height="${bottom - top}" fill="var(--ink)" fill-opacity=".12" visibility="hidden"/><g class="cursor" visibility="hidden"><path d="M0,${top}V${bottom}" stroke="var(--ink)" stroke-width="1.5" stroke-opacity=".55"/>${dots.map(([, c, , k]) => `<circle r="${k === 'speed' ? 5 : 4}" fill="${c}" stroke="var(--card)" stroke-width="2.5"/>`).join('')}</g></svg><div class="tip" hidden></div>`;
    const base = series[0].speed, sLo = Math.min(...base.filter(finite)), sHi = Math.max(...base.filter(finite)), OX = f => left + f * W, small1 = base.map((v, i) => (i % 3 || !finite(v) ? null : [OX(i / STEPS), 25 - (v - sLo) / (sHi - sLo) * 20])).filter(Boolean);
    over.hidden = f1 - f0 > .999; // Only a zoomed chart needs the strip that shows where it is.
    over.innerHTML = `<svg viewBox="0 0 ${w} 30">${rect(left, 1, W, 28, 'var(--chip)', 6)}${path(small1, 'var(--muted)', 1.3)}${f1 - f0 < .999 ? `<rect x="${OX(f0).toFixed(1)}" y="1" width="${((f1 - f0) * W).toFixed(1)}" height="28" rx="5" fill="var(--ink)" fill-opacity=".14" stroke="var(--ink)" stroke-width="1.5"/>` : ''}</svg>`;
    for (const [act, stop] of [['out', f1 - f0 > .999], ['reset', f1 - f0 > .999], ['in', f1 - f0 <= NARROWEST]]) $(`[data-act=${act}]`, element).disabled = stop;
    readout = null; activeCorner = -1;
    if (at >= 0) move(at);
  };
  let readout, activeCorner;
  // A place pressed stays read, in a table over the chart, until it is let go.
  const dock = document.createElement('div'); dock.className = 'trace-pin'; dock.hidden = true; plot.before(dock);
  dock.addEventListener('click', e => { if (e.target.closest('button')) { pin(-1); plot.focus({preventScroll: true}); } });
  let near = null; // The panel under the pointer, for a tooltip about that channel alone.
  /** i: a place in steps, not only whole ones. */
  function move(i, pointerY) {
    if (pinned && i !== at) return;
    at = i; const cursor = $('.cursor', plot), tip = $('.tip', plot); if (!cursor) return;
    if (i < 0) { activeCorner = -1; cursor.setAttribute('visibility', 'hidden'); tip.hidden = true; $$('[data-corner].on', plot).forEach(g => g.classList.remove('on')); onMove?.(-1); return; }
    const f = i / STEPS, x = geometry.X(f), corner = corners.length ? corners.reduce((a, c) => (Math.abs(c.fraction - f) < Math.abs(a.fraction - f) ? c : a)) : null, live = laps();
    cursor.setAttribute('visibility', 'visible'); cursor.setAttribute('transform', `translate(${x.toFixed(1)},0)`);
    $$('circle', cursor).forEach((c, j) => { const [s, , Y, k, [y0, y1]] = geometry.dots[j], v = valueAt(s, k, f), cy = finite(v) ? Y(v) : NaN; const on = cy >= y0 - 1 && cy <= y1 + 1; c.setAttribute('visibility', on ? 'inherit' : 'hidden'); if (on) c.setAttribute('cy', cy.toFixed(1)); });
    const nearest = corner && Math.abs(corner.fraction - f) * km < .09 ? corners.indexOf(corner) : -1;
    if (nearest !== activeCorner) {
      activeCorner = nearest;
      $$('[data-corner]', plot).forEach(g => g.classList.toggle('on', Number(g.dataset.corner) === nearest));
    }
    const value = (k, s) => { const v = valueAt(s, k, f); return k === 'gap' ? (s === series[0] ? '' : delta(v)) : !finite(v) ? '–' : FIELD[k] && dropouts(s, k).some(([a, b]) => f > a && f < b) ? '≈' + fixed(v, 0) : k === 'brake' || k === 'drs' ? (v ? 'On' : 'Off') : fixed(v, 0); };
    const channel = prefs.hoverAll ? null : near || shown()[0][0];
    if (!readout || readout.channel !== channel) {
      tip.innerHTML = `<table><tr><td class="mu"></td>${live.map(([s, j]) => `<td style="color:${wordOf(j)}">${esc(named(s, j))}</td>`).join('')}</tr>${has.filter(([k]) => !channel || channel === k).map(([, name]) => `<tr><td>${name}</td>${'<td></td>'.repeat(live.length)}</tr>`).join('')}</table>`;
      readout = {channel, rows: $('table', tip).rows, keys: has.filter(([k]) => !channel || channel === k).map(([k]) => k)};
    }
    const update = (cell, text, formatted = false) => { const key = formatted ? 'innerHTML' : 'textContent'; if (cell[key] !== text) cell[key] = text; };
    update(readout.rows[0].cells[0], `${(f * km).toFixed(2)} km${corner && Math.abs(corner.fraction - f) * km < .12 ? `, T${corner.label}` : ''}`);
    readout.keys.forEach((k, row) => live.forEach(([s], col) => update(readout.rows[row + 1].cells[col + 1], value(k, s), k === 'gap')));
    if(pinned){
      tip.hidden=true;
      const grid=readout.rows;
      dock.innerHTML=`<button class="btn">Unpin</button><div><table><tbody>${Array.from(grid[0].cells,(_,col)=>'<tr>'+Array.from(grid,row=>row.cells[col].outerHTML).join('')+'</tr>').join('')}</tbody></table></div>`;
      dock.hidden=false;onMove?.(Math.round(i));return;
    }
    tip.hidden = false; const scale = plot.clientWidth / geometry.w, sx = x * scale;
    placeTip(plot, tip, sx, pointerY ?? geometry.top + 24); onMove?.(Math.round(i));
  }
  // The first change is drawn at once; more within the same frame, as from a wheel or a drag, are drawn together at the next.
  let framed = false, stale = false; const redraw = () => { if (framed) { stale = true; return; } framed = true; draw(); requestAnimationFrame(() => { framed = false; if (stale) { stale = false; redraw(); } }); };
  const setView = (a, b) => { pinned = false; dock.hidden=true; const wide = Math.max(NARROWEST, Math.min(1, b - a)); a = Math.max(0, Math.min(1 - wide, a)); view = [a, a + wide]; if (memory) zooms.set(memory, view); at = -1; onMove?.(-1); redraw(); };
  const zoom = (factor, centre = (view[0] + view[1]) / 2) => { const wide = (view[1] - view[0]) * factor, share = (centre - view[0]) / (view[1] - view[0]); setView(centre - wide * share, centre + wide * (1 - share)); };
  const under = (event, b = plot.getBoundingClientRect()) => { const x = (event.clientX - b.left) * geometry.w / b.width; return Math.max(view[0], Math.min(view[1], view[0] + (x - geometry.left) / geometry.W * (view[1] - view[0]))); };
  plot.addEventListener('pointerdown', e => { if (e.button || e.target.closest('[data-corner]') || e.pointerType !== 'mouse') return; drag = {from: under(e), x: e.clientX, on: false}; plot.setPointerCapture(e.pointerId); });
  plot.addEventListener('pointermove', e => {
    if (!geometry) return; const box = plot.getBoundingClientRect(), f = under(e, box), py = (e.clientY - box.top) * geometry.w / box.width; near = geometry.bands.reduce((a, b) => { const far = q => Math.max(q.y0 - py, py - q.y1, 0); return far(b) < far(a) ? b : a; }).k;
    if (drag && (drag.on || Math.abs(e.clientX - drag.x) > 5)) { drag.on = true; drag.to = f; const r = $('.drag', plot), a = geometry.X(Math.min(drag.from, f)), b = geometry.X(Math.max(drag.from, f)); r.setAttribute('visibility', 'visible'); r.setAttribute('x', a); r.setAttribute('width', Math.max(1, b - a)); }
    move(f * STEPS, e.clientY - box.top);
  });
  const drop = () => { const d = drag; drag = null; if (!d?.on) return; const a = Math.min(d.from, d.to), b = Math.max(d.from, d.to); setView(a, b); };
  plot.addEventListener('pointerdown', e => { tap = !e.button && !e.target.closest('[data-corner]') ? [e.clientX,e.clientY] : null; });
  const pin = i => { dock.hidden=i<0; pinned=i>=0; at=i; move(i); };
  plot.addEventListener('pointerup', e => {
    if (tap && !drag?.on && Math.hypot(tap[0]-e.clientX,tap[1]-e.clientY)<5) pin(pinned ? -1 : under(e) * STEPS);
    tap=null; drop();
  }); plot.addEventListener('pointercancel', () => { drag = null; draw(); });
  plot.addEventListener('dblclick', () => setView(0, 1));
  plot.addEventListener('pointerleave', () => { if (!drag) move(-1); });
  plot.addEventListener('blur', () => move(-1));
  plot.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey) return; e.preventDefault(); if (e.shiftKey) { const d = (view[1] - view[0]) * Math.sign(e.deltaY || e.deltaX) * .15; setView(view[0] + d, view[1] + d); } else zoom(e.deltaY > 0 ? 1.25 : .8, under(e)); }, {passive: false});
  plot.addEventListener('click', e => { const mark = e.target.closest('[data-corner]'); if (mark) { const c = corners[mark.dataset.corner], half = 260 / grid.length; setView(c.fraction - half, c.fraction + half); } });
  plot.addEventListener('keydown', e => {
    if (e.key === 'Enter' && at>=0) { e.preventDefault(); pin(pinned?-1:at); return; }
    if (e.key === 'Escape' && pinned) {pin(-1);e.stopPropagation();return;}
    if (e.key === 'Escape') { if (view[1] - view[0] < .999) setView(0, 1); else if (card?.classList.contains('trace-full')) return; else move(-1); e.stopPropagation(); return; }
    if (e.key === '+' || e.key === '=') return zoom(.6); if (e.key === '-') return zoom(1 / .6); if (e.key === '0') return setView(0, 1);
    const step = (e.shiftKey ? 20 : 3) * (view[1] - view[0]), from = at < 0 ? view[0] * STEPS : at, next = {ArrowRight: from + step, ArrowLeft: from - step, Home: view[0] * STEPS, End: view[1] * STEPS}[e.key];
    if (next === undefined) return; e.preventDefault(); (pinned ? pin : move)(Math.max(view[0] * STEPS, Math.min(view[1] * STEPS, next)));
    say.textContent = `${(at / STEPS * km).toFixed(2)} km. ` + laps().map(([s, j]) => `${named(s, j)} ${fixed(valueAt(s, 'speed', at / STEPS), 0)} km/h${j ? ', gap ' + signed(valueAt(s, 'gap', at / STEPS)) : ''}`).join('. ');
  });
  // The strip: drag inside the window to move it, at its edges to stretch it, elsewhere to choose a new one.
  let strip = null; const spot = e => { const b = over.getBoundingClientRect(), x = (e.clientX - b.left) * geometry.w / b.width; return Math.max(0, Math.min(1, (x - geometry.left) / geometry.W)); };
  over.addEventListener('pointerdown', e => { const f = spot(e), near = 9 / geometry.W; over.setPointerCapture(e.pointerId); strip = {f, view, how: view[1] - view[0] > .999 ? 'new' : Math.abs(f - view[0]) < near ? 'start' : Math.abs(f - view[1]) < near ? 'end' : f > view[0] && f < view[1] ? 'move' : 'new'}; });
  over.addEventListener('pointermove', e => { if (!strip) return; const f = spot(e), [a, b] = strip.view; if (strip.how === 'move') setView(a + f - strip.f, b + f - strip.f); else if (strip.how === 'start') setView(Math.min(f, b - NARROWEST), b); else if (strip.how === 'end') setView(a, Math.max(f, a + NARROWEST)); else if (Math.abs(f - strip.f) > NARROWEST) setView(Math.min(f, strip.f), Math.max(f, strip.f)); });
  over.addEventListener('pointerup', () => { strip = null; }); over.addEventListener('dblclick', () => setView(0, 1));

  const sync = () => { $$('[data-channel]', element).forEach(b => { b.checked = !prefs.hidden.includes(b.dataset.channel); }); $$('[data-pref]', element).forEach(b => { b.checked = b.dataset.pref === 'beside' ? beside() : prefs[b.dataset.pref]; }); $('.usual', element).hidden = Object.entries(USUAL).every(([k, v]) => String(prefs[k]) === String(v)); const drawn = has.map(([k]) => k).filter(k => !prefs.hidden.includes(k)).join(); $$('[data-preset]', element).forEach(b => b.setAttribute('aria-pressed', String(drawn === has.map(([k]) => k).filter(k => !PRESETS[b.dataset.preset][1].includes(k)).join()))); $$('[data-lap]', element).forEach(b => b.setAttribute('aria-pressed', String(!off.has(Number(b.dataset.lap))))); };
  const full = on => { card?.classList.toggle('trace-full', on); document.body.classList.toggle('no-scroll', on); $('[data-act=full]', element).setAttribute('aria-pressed', String(on)); $('[data-act=full]', element).innerHTML = on ? 'Close' : 'Expand<span class="extra"> charts</span>'; draw(); };
  // One menu open at a time; a press anywhere else closes it.
  const shut = e => { if (!element.isConnected) return document.removeEventListener('pointerdown', shut); $$('details.menu[open]', element).forEach(d => { if (!d.contains(e.target)) d.open = false; }); };
  document.addEventListener('pointerdown', shut);
  const escape = e => { if (!element.isConnected) { document.removeEventListener('keydown', escape); document.body.classList.remove('no-scroll'); return; } const menu = e.key === 'Escape' && $('details.menu[open]', element); if (menu) { menu.open = false; $('summary', menu).focus(); return; } if (e.key === 'Escape' && card?.classList.contains('trace-full')) full(false); };
  document.addEventListener('keydown', escape);
  element.addEventListener('change', e => {
    const {channel, pref, colour} = e.target.dataset;
    if (channel) { prefs.hidden = e.target.checked ? prefs.hidden.filter(k => k !== channel) : [...prefs.hidden, channel]; keep(); sync(); draw(); }
    if (pref) { prefs[pref] = e.target.checked; keep(); sync(); onDisplay?.(pref); if (pref !== 'level') draw(); }
    if ('estimate' in e.target.dataset) { alignment.estimate = e.target.checked; onEstimate(); }
    if (colour !== undefined) chooseColour(Number(colour), e.target.value);
  });
  element.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; const {act, lap, preset, shot, copy} = b.dataset;
    if (lap !== undefined) { const j = Number(lap); if (off.has(j)) off.delete(j); else if (off.size < series.length - 1) off.add(j); sync(); draw(); }
    if (preset !== undefined) { prefs.hidden = [...PRESETS[preset][1]]; keep(); sync(); draw(); }
    if (act === 'in') zoom(.6); if (act === 'out') zoom(1 / .6); if (act === 'reset') setView(0, 1);
    if (act?.startsWith('gap-')) { prefs.gapScale = act === 'gap-fit' ? 1 : Math.max(.25, Math.min(8, prefs.gapScale * (act === 'gap-in' ? 1.4 : 1 / 1.4))); keep(); sync(); draw(); }
    if (act === 'full') full(!card?.classList.contains('trace-full')); if (act === 'usual') { const moved = beside(), level = prefs.level; Object.assign(prefs, USUAL, {hidden: [...USUAL.hidden]}); keep(); sync(); if (beside() !== moved) onDisplay?.('beside'); if (level) onDisplay?.('level'); draw(); }
    if (shot || copy) void picture(shot || copy, Boolean(copy), b);
  });
  /** Saves or copies a PNG. speed: speed and gap; cards: the same under the lap cards; all: every channel under the lap cards. */
  async function picture(what, copy, pressed) {
    // A narrow screen still saves a picture wide enough to read.
    const own = width; width = Math.max(1000, own); only = what === 'all' ? has.map(([k]) => k) : ['speed', 'gap']; draw(); move(-1); const svg = $('svg', plot).cloneNode(true); only = null; width = own; draw(); $$('.cursor,.drag', svg).forEach(n => n.remove());
    const list = laps(), made = import('./lap-picture.js').then(m => m.lapPicture(svg, list.map(([s, j]) => ({...facts(s, j), own: colourOf(j)})), {heading, flag, note, cards: what !== 'speed'})).then(canvas => new Promise(done => { canvas.toBlob(done, 'image/png'); }));
    const menu = pressed.closest('details'), say = words => { const summary = $('summary', menu), was = summary.innerHTML; menu.open = false; summary.textContent = words; setTimeout(() => { summary.innerHTML = was; }, 1600); };
    try {
      if (copy) { await navigator.clipboard.write([new ClipboardItem({'image/png': made})]); return say('Copied'); }
      const link = document.createElement('a'), url = URL.createObjectURL(await made); link.download = `${heading || 'laps'} ${list.map(([s]) => s.code).join(' ')}.png`.replace(/[^\p{L}\p{N}. _-]+/gu, ''); link.href = url; link.click(); setTimeout(() => URL.revokeObjectURL(url), 10000); say('Saved');
    } catch (error) { console.error(error); say(copy ? 'Could not copy' : 'Could not save'); }
  }
  sync();
  $$('[data-colour]', element).forEach(input => { const c = getComputedStyle(input.parentElement.firstElementChild).backgroundColor.match(/\d+/g); if (c) input.value = '#' + c.slice(0, 3).map(v => Number(v).toString(16).padStart(2, '0')).join(''); });
  const resize = () => { const w = plot.clientWidth; if (w && w !== width) { width = w; draw(); } };
  resize();
  const observer = new ResizeObserver(() => { if (plot.clientWidth !== width) requestAnimationFrame(resize); });
  observer.observe(plot);
  function close() {
    observer.disconnect();
    document.removeEventListener('pointerdown', shut);
    document.removeEventListener('keydown', escape);
    if (card?.classList.contains('trace-full')) document.body.classList.remove('no-scroll');
  }
  return {close, pin, range:()=>view.slice(), focus: setView, read: i => { near = null; const f = i / STEPS; if (i >= 0 && (f < view[0] || f > view[1])) { move(-1); onMove?.(i); } else move(i); }};
}
