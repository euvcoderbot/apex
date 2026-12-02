// Shared chart and number helpers: statistics, axis ticks, lap-time labels, tyre colours and chart keyboard navigation.
// One implementation for every view (session analysis, Season, Car performance, Live, the React views), so two charts
// cannot round, scale or step through points differently.
//
// Loaded as a classic script before the views, and imported for its side effect by ES modules (performance-format.js
// re-exports the statistics). Both read globalThis.ApexChartKit. No page state; keyboard helpers take the elements.
(() => {
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const sorted = values => values.filter(finite).sort((a, b) => a - b);

  // ---------- statistics (missing values are left out, never turned into NaN) ----------
  const mean = values => { const a = values.filter(finite); return a.length ? a.reduce((s, v) => s + v, 0) / a.length : null; };
  const median = values => { const a = sorted(values), i = Math.floor(a.length / 2); return a.length ? a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2 : null; };
  /** Linear interpolation between the closest ranks of already sorted values (the same definition everywhere). */
  const quantileSorted = (a, fraction) => {
    if (!a.length) return null;
    const position = (a.length - 1) * fraction, lower = Math.floor(position), upper = Math.ceil(position);
    return a[lower] + (a[upper] - a[lower]) * (position - lower);
  };
  const percentile = (values, fraction) => quantileSorted(sorted(values), fraction);

  // ---------- axis ticks ----------
  /**
   * Round ticks covering lo..hi with at most `count` intervals: steps of 1, 2, 2.5 or 5 times a power of ten.
   * outward: the first and last tick enclose the data (axes that start at a tick); otherwise they stay inside it.
   */
  function niceTicks(lo, hi, count, {outward = true} = {}) {
    const span = hi - lo || 1, raw = span / Math.max(1, count), mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].find(m => m * mag >= raw - 1e-12) * mag;
    const first = (outward ? Math.floor(lo / step + 1e-9) : Math.ceil(lo / step - 1e-9)) * step;
    const last = (outward ? Math.ceil(hi / step - 1e-9) : Math.floor(hi / step + 1e-9)) * step;
    const out = []; for (let v = first; v <= last + step * 1e-6; v += step) out.push(Math.round(v * 1e6) / 1e6 || 0); // no -0
    return out;
  }
  /** Decimals a tick step needs (0.25 → 2, 0.5 → 1, 2 → 0). */
  const stepDecimals = step => { const text = String(+(+step).toPrecision(6)); return (text.split('.')[1] || '').length; };

  // ---------- lap times ----------
  /** Seconds as m:ss.sss (decimals 0-3). Rounds first, so 59.9996 s reads 1:00.000, never 0:60.000. */
  function lapClock(seconds, decimals = 3) {
    if (!finite(seconds)) return '—';
    const scale = 10 ** decimals, rounded = Math.round(seconds * scale) / scale, minutes = Math.floor(rounded / 60);
    return `${minutes}:${(rounded - minutes * 60).toFixed(decimals).padStart(decimals ? 3 + decimals : 2, '0')}`;
  }

  // ---------- tyres ----------
  // Pirelli's compound colours, as F1's graphics draw them.
  const TYRE_COLOURS = Object.freeze({SOFT: '#ff493e', MEDIUM: '#ffd735', HARD: '#f5f5f7', INTERMEDIATE: '#43cf79', INTER: '#43cf79', WET: '#3395ff'});
  const tyreColour = (compound, fallback = null) => TYRE_COLOURS[String(compound || '').trim().toUpperCase()] || fallback;

  // ---------- keyboard: one tab stop per plot ----------
  const NAV_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
  /** Make `active` the plot's one tab stop. */
  function rovingTabStop(marks, active) {
    for (const mark of marks) mark.setAttribute('tabindex', mark === active ? '0' : '-1');
  }
  /**
   * Arrow keys step through a plot's marks (Right/Down next, Left/Up previous, Home/End the ends), moving the single tab
   * stop and focus. Returns true when it handled the key.
   */
  function stepMarks(event, marks, current) {
    if (!NAV_KEYS.includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return false;
    const index = marks.indexOf(current);
    if (index < 0 || !marks.length) return false;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? marks.length - 1
      : Math.max(0, Math.min(marks.length - 1, index + (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1)));
    event.preventDefault();
    rovingTabStop(marks, marks[next]);
    marks[next].focus();
    return true;
  }

  globalThis.ApexChartKit = Object.freeze({finite, mean, median, quantileSorted, percentile, niceTicks, stepDecimals, lapClock,
    TYRE_COLOURS, tyreColour, NAV_KEYS, rovingTabStop, stepMarks});
})();
